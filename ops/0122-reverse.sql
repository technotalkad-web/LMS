-- ops/0122-reverse.sql — the reverse of 0122_scoring_one_pass.sql: 0107's
-- bodies of v_context_attempt_scoring and v_course_attempt_scoring come back,
-- word for word (ADR 0024 step 9). Hand-apply in the SQL editor with the role
-- selector on postgres; never `supabase db push` and never the Supabase CLI
-- (the CLI is linked to production).
--
-- WHEN: 0122 has to come out. The rows are the same with and without it, so
-- the only thing that comes back is the cost: one official result scores
-- every attempt again. With learners on the database that grows with every
-- attempt, so a defect is better mended by a new migration.
--
-- WHAT IT DOES, one transaction: refuses without 0107, and while 0109 is
-- applied (its journey SQL reads one learner's result twice per enrolment, and
-- each read would score every attempt again; ops/0109-reverse.sql goes first);
-- writes 0107's two
-- create statements, options, comment and grants again, copied without a
-- change; compares the rows before and after, as 0122 does; checks the
-- catalog. ops/0107-reverse.sql does not need this script first.
--
-- RE-PASTE. Idempotent. Pasting 0122 again after this script restores the
-- one pass.
--
-- Row writes: none. Locks: as 0122's header says. lock_timeout 5 s.

begin;

set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 0. Prerequisites: 0107 is there, 0109 is not
-- ---------------------------------------------------------------------------
do $$
declare
  v_refused text[] := '{}';
begin
  if to_regprocedure('public.record_learning_activity(uuid,boolean)') is null then
    v_refused := v_refused || 'public.record_learning_activity(uuid, boolean) is missing (apply 0107 first)'::text;
  end if;
  if to_regclass('public.v_context_attempt_scoring') is null then
    v_refused := v_refused || 'public.v_context_attempt_scoring is missing (apply 0107 first)'::text;
  end if;
  if to_regclass('public.v_course_attempt_scoring') is null then
    v_refused := v_refused || 'public.v_course_attempt_scoring is missing (apply 0107 first)'::text;
  end if;
  if to_regclass('public.report_refresh_log') is not null then
    v_refused := v_refused || 'public.report_refresh_log is present, so 0109 is applied: paste ops/0109-reverse.sql first'::text;
  end if;
  if cardinality(v_refused) > 0 then
    raise exception '0122 reverse refused: %. Nothing changed.', array_to_string(v_refused, '; ')
      using hint = 'ADR 0024 step 9: without 0107 the context view does not exist, and its body must not come back alone.';
  end if;
end
$$;

create temporary table scoring_context_before on commit drop as
  select * from public.v_context_attempt_scoring;
create temporary table scoring_course_before on commit drop as
  select * from public.v_course_attempt_scoring;

-- ---------------------------------------------------------------------------
-- 1. 0107's two views (its sections 4a and 4c), without a change
-- ---------------------------------------------------------------------------
create or replace view public.v_context_attempt_scoring with (security_invoker = on) as
with completed as (
  select
    cv.course_id,
    ca.user_id,
    ca.context_key,
    ca.id as attempt_id,
    ca.score,
    ca.success_status,
    -- A consumed admin grant marks this attempt as an official RETAKE (0083).
    exists (
      select 1 from public.attempt_requests ar
       where ar.used_attempt_id = ca.id and ar.status = 'approved'
    ) as is_retake,
    row_number() over (
      partition by cv.course_id, ca.user_id, ca.context_key
      order by coalesce(ca.completed_at, ca.started_at), ca.started_at, ca.id
    ) as attempt_no
  from public.course_attempts ca
  join public.course_versions cv on cv.id = ca.course_version_id
  -- 0103: parenthesised, so a revision row leaves both branches (ADR 0014 step 2)
  where (ca.completion_status = 'completed' or ca.success_status = 'passed') and not ca.is_revision
    -- 0107: the official rule (ADR 0024 step 9 (b), note N8)
    and ca.context_kind <> 'preview' and ca.status <> 'abandoned'
),
ranked as (
  select
    c.*,
    -- Slot among NON-retake completed attempts (the base scored window).
    case when not c.is_retake then
      row_number() over (partition by c.course_id, c.user_id, c.context_key, c.is_retake order by c.attempt_no)
    end as base_no,
    -- 1 = the NEWEST completed retake (it is THE official result).
    case when c.is_retake then
      row_number() over (partition by c.course_id, c.user_id, c.context_key, c.is_retake order by c.attempt_no desc)
    end as retake_rank
  from completed c
),
policy as (
  select c.id as course_id, p.max_scored_attempts, p.official_basis, p.official_attempt_number
    from public.courses c
   cross join lateral public.effective_attempt_policy(c.id) p
),
scored as (
  select
    r.*,
    p.max_scored_attempts,
    p.official_basis,
    p.official_attempt_number,
    -- Scored window = first max_scored non-retake attempts + every completed retake.
    (r.is_retake or r.base_no <= p.max_scored_attempts) as in_window,
    bool_or(r.is_retake) over (partition by r.course_id, r.user_id, r.context_key) as has_retake,
    max(r.base_no) filter (where r.base_no <= p.max_scored_attempts)
      over (partition by r.course_id, r.user_id, r.context_key) as last_base_no
  from ranked r
  join policy p on p.course_id = r.course_id
),
official as (
  -- Exactly one row per (course, user, context): the official attempt. The
  -- newest completed retake wins; otherwise the basis rule over the base window.
  select distinct on (s.course_id, s.user_id, s.context_key)
    s.course_id, s.user_id, s.context_key, s.attempt_id, s.score, s.success_status
  from scored s
  where (s.has_retake and s.is_retake and s.retake_rank = 1)
     or (not s.has_retake and not s.is_retake and s.base_no <= s.max_scored_attempts
         and case s.official_basis
               when 'best'   then true
               when 'latest' then s.base_no = s.last_base_no
               when 'nth'    then s.base_no = coalesce(s.official_attempt_number, 1)
               else               s.base_no = 1
             end)
  order by s.course_id, s.user_id, s.context_key,
           -- 'best' keeps every base-window row: highest score first, ties → earliest.
           (case when s.official_basis = 'best' then -coalesce(s.score, -1) else 0 end),
           s.base_no
)
select
  x.course_id,
  x.user_id,
  x.max_scored_attempts,
  x.official_basis,
  x.official_attempt_number,
  (count(*))::integer as completed_attempts,
  (count(*) filter (where x.in_window))::integer as scored_attempts,
  (count(*) filter (where not x.in_window))::integer as practice_attempts,
  max(x.score) filter (where x.attempt_no = 1) as first_score,
  max(x.score) filter (where x.in_window) as best_score,
  -- Newest in the window; a completed retake is always newer than the base
  -- window (mirrors computeScoring's scored = [...baseWindow, ...retakes]).
  (array_agg(x.score order by x.is_retake desc, x.attempt_no desc) filter (where x.in_window))[1] as latest_score,
  max(o.score) as official_score,
  -- New trailing columns (0090). NULL when the policy designates no official
  -- attempt yet (e.g. an 'nth' basis beyond the completed count) — the TS
  -- engine then reports in_progress, never "completed".
  case
    when max(o.attempt_id::text) is null then null
    when max(o.success_status) = 'passed' then 'passed'
    when max(o.success_status) = 'failed' then 'failed'
    else 'completed'
  end as official_status,
  max(o.attempt_id::text)::uuid as official_attempt_id,
  -- 0107: the context, and whether some row of the scored window passed
  -- (note N12; never the summary's ever_passed, which also counts practice
  -- and abandoned rows)
  x.context_key,
  coalesce(bool_or(x.in_window and x.success_status = 'passed'), false) as passed_in_window
from scored x
left join official o on o.course_id = x.course_id and o.user_id = x.user_id and o.context_key = x.context_key
group by x.course_id, x.user_id, x.context_key, x.max_scored_attempts, x.official_basis, x.official_attempt_number;

alter view public.v_context_attempt_scoring set (security_invoker = on);

comment on view public.v_context_attempt_scoring is
  'The official attempt per (course, learner, context_key) (ADR 0024 step 9): the 0103 scoring rules within one context, over rows that are not revision rows, not previews and not abandoned. passed_in_window: some row of the scored window passed.';

revoke all on public.v_context_attempt_scoring from public, anon, authenticated, service_role;
grant select on public.v_context_attempt_scoring to authenticated, service_role;

create or replace view public.v_course_attempt_scoring with (security_invoker = on) as
with completed as (
  select
    cv.course_id,
    ca.user_id,
    ca.id as attempt_id,
    ca.score,
    ca.success_status,
    -- A consumed admin grant marks this attempt as an official RETAKE (0083).
    exists (
      select 1 from public.attempt_requests ar
       where ar.used_attempt_id = ca.id and ar.status = 'approved'
    ) as is_retake,
    row_number() over (
      partition by cv.course_id, ca.user_id
      order by coalesce(ca.completed_at, ca.started_at), ca.started_at, ca.id
    ) as attempt_no
  from public.course_attempts ca
  join public.course_versions cv on cv.id = ca.course_version_id
  -- 0103: parenthesised, so a revision row leaves both branches (ADR 0014 step 2)
  where (ca.completion_status = 'completed' or ca.success_status = 'passed') and not ca.is_revision
    -- 0107: the Individual context under the official rule (ADR 0024 step 9)
    and ca.context_kind = 'individual' and ca.status <> 'abandoned'
),
ranked as (
  select
    c.*,
    -- Slot among NON-retake completed attempts (the base scored window).
    case when not c.is_retake then
      row_number() over (partition by c.course_id, c.user_id, c.is_retake order by c.attempt_no)
    end as base_no,
    -- 1 = the NEWEST completed retake (it is THE official result).
    case when c.is_retake then
      row_number() over (partition by c.course_id, c.user_id, c.is_retake order by c.attempt_no desc)
    end as retake_rank
  from completed c
),
policy as (
  select c.id as course_id, p.max_scored_attempts, p.official_basis, p.official_attempt_number
    from public.courses c
   cross join lateral public.effective_attempt_policy(c.id) p
),
scored as (
  select
    r.*,
    p.max_scored_attempts,
    p.official_basis,
    p.official_attempt_number,
    -- Scored window = first max_scored non-retake attempts + every completed retake.
    (r.is_retake or r.base_no <= p.max_scored_attempts) as in_window,
    bool_or(r.is_retake) over (partition by r.course_id, r.user_id) as has_retake,
    max(r.base_no) filter (where r.base_no <= p.max_scored_attempts)
      over (partition by r.course_id, r.user_id) as last_base_no
  from ranked r
  join policy p on p.course_id = r.course_id
),
official as (
  -- Exactly one row per (course, user): the official attempt. The newest
  -- completed retake wins; otherwise the basis rule over the base window.
  select distinct on (s.course_id, s.user_id)
    s.course_id, s.user_id, s.attempt_id, s.score, s.success_status
  from scored s
  where (s.has_retake and s.is_retake and s.retake_rank = 1)
     or (not s.has_retake and not s.is_retake and s.base_no <= s.max_scored_attempts
         and case s.official_basis
               when 'best'   then true
               when 'latest' then s.base_no = s.last_base_no
               when 'nth'    then s.base_no = coalesce(s.official_attempt_number, 1)
               else               s.base_no = 1
             end)
  order by s.course_id, s.user_id,
           -- 'best' keeps every base-window row: highest score first, ties → earliest.
           (case when s.official_basis = 'best' then -coalesce(s.score, -1) else 0 end),
           s.base_no
)
select
  x.course_id,
  x.user_id,
  x.max_scored_attempts,
  x.official_basis,
  x.official_attempt_number,
  (count(*))::integer as completed_attempts,
  (count(*) filter (where x.in_window))::integer as scored_attempts,
  (count(*) filter (where not x.in_window))::integer as practice_attempts,
  max(x.score) filter (where x.attempt_no = 1) as first_score,
  max(x.score) filter (where x.in_window) as best_score,
  -- Newest in the window; a completed retake is always newer than the base
  -- window (mirrors computeScoring's scored = [...baseWindow, ...retakes]).
  (array_agg(x.score order by x.is_retake desc, x.attempt_no desc) filter (where x.in_window))[1] as latest_score,
  max(o.score) as official_score,
  -- New trailing columns (0090). NULL when the policy designates no official
  -- attempt yet (e.g. an 'nth' basis beyond the completed count) — the TS
  -- engine then reports in_progress, never "completed".
  case
    when max(o.attempt_id::text) is null then null
    when max(o.success_status) = 'passed' then 'passed'
    when max(o.success_status) = 'failed' then 'failed'
    else 'completed'
  end as official_status,
  max(o.attempt_id::text)::uuid as official_attempt_id
from scored x
left join official o on o.course_id = x.course_id and o.user_id = x.user_id
group by x.course_id, x.user_id, x.max_scored_attempts, x.official_basis, x.official_attempt_number;

alter view public.v_course_attempt_scoring set (security_invoker = on);

grant select on public.v_course_attempt_scoring to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. The same rows, both ways, or nothing changes
-- ---------------------------------------------------------------------------
do $$
declare
  n_context bigint;
  n_course  bigint;
begin
  select count(*) into n_context from (
    (select * from pg_temp.scoring_context_before except all select * from public.v_context_attempt_scoring)
    union all
    (select * from public.v_context_attempt_scoring except all select * from pg_temp.scoring_context_before)
  ) d;
  select count(*) into n_course from (
    (select * from pg_temp.scoring_course_before except all select * from public.v_course_attempt_scoring)
    union all
    (select * from public.v_course_attempt_scoring except all select * from pg_temp.scoring_course_before)
  ) d;
  if n_context > 0 or n_course > 0 then
    raise exception '0122 reverse refused: the rows changed (v_context_attempt_scoring %, v_course_attempt_scoring % differing). Nothing changed.',
                    n_context, n_course
      using hint = 'If an attempt was written while the file ran, paste it again. If it refuses twice, stop: the two bodies disagree on a stored row.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. After-checks (the catalog only)
-- ---------------------------------------------------------------------------
do $$
declare
  bad text[] := '{}';
  r   record;
  p   text;
begin
  for r in
    select * from (values
      ('public.v_context_attempt_scoring', 16, true),
      ('public.v_course_attempt_scoring',  14, false)
    ) as t(v, cols, is_strict)
  loop
    if (select count(*) from pg_attribute a
         where a.attrelid = to_regclass(r.v) and a.attnum > 0 and not a.attisdropped) <> r.cols then
      bad := bad || format('%s does not have %s columns', r.v, r.cols);
    end if;
    if not exists (select 1 from pg_class c
                    where c.oid = to_regclass(r.v) and 'security_invoker=on' = any(coalesce(c.reloptions, '{}'))) then
      bad := bad || format('%s is not security_invoker', r.v);
    end if;
    if (position('is_official' in pg_get_viewdef(to_regclass(r.v))) > 0) is distinct from false then
      bad := bad || format('%s still holds the one-pass body', r.v);
    end if;
    foreach p in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      -- the context view: select for the two roles and nothing else; the
      -- older view: the select it is granted (0107's own after-check A5)
      if r.is_strict and has_table_privilege('anon', r.v, p) then
        bad := bad || format('anon holds %s on %s', p, r.v);
      end if;
      if (r.is_strict or p = 'SELECT') and has_table_privilege('authenticated', r.v, p) <> (p = 'SELECT') then
        bad := bad || format('authenticated: %s on %s is not as granted', p, r.v);
      end if;
      if (r.is_strict or p = 'SELECT') and has_table_privilege('service_role', r.v, p) <> (p = 'SELECT') then
        bad := bad || format('service_role: %s on %s is not as granted', p, r.v);
      end if;
    end loop;
  end loop;

  if cardinality(bad) > 0 then
    raise exception '0122 reverse after-check failed: %. Nothing changed.', array_to_string(bad, '; ')
      using hint = 'ADR 0024 step 9. The file rolled back whole; correct the cause and paste it again.';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
