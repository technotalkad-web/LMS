-- 0122_scoring_one_pass.sql — the two scoring views read the scored rows
-- once (ADR 0024 step 9). Hand-apply in the SQL editor with the role selector
-- on postgres, staging first; never `supabase db push` (the CLI is linked to
-- production).
--
-- WHY. 0107's v_context_attempt_scoring and v_course_attempt_scoring name
-- their `scored` rows twice: once to pick the official attempt (the CTE
-- official) and once for the counts. Postgres computes a CTE that is read
-- twice on its own, for the whole table, and no filter of the reader reaches
-- inside it. So the official result of ONE learner in ONE context scored
-- every attempt in the database, and record_learning_activity asks for it
-- on every recorded completion.
--
-- WHAT IT DOES (two views, nothing else; one transaction):
--   1. v_context_attempt_scoring and 2. v_course_attempt_scoring, recreated
--      from 0107 (its sections 4a and 4c). The CTEs completed, ranked,
--      policy and scored are 0107's text without a change, so what admits a
--      row is as it was. The CTE official becomes a flag on the row:
--      eligible holds its where clause, picked numbers the candidates by its
--      order by, and is_official is the first of them. The three official
--      columns are read from the flagged row; every other column is
--      unchanged. The CTE scored is read once, so a filter on the course,
--      the learner and the context reaches course_attempts.
--   The rows are the same, column by column. Names, column order and types
--   are the same too (create or replace view refuses any other), and so are
--   the option, the comment and the grants. A window lets a condition
--   through only on the columns it is partitioned by, so each window here is
--   partitioned by the course, the learner and (in the first view) the
--   context; a later change of these views must do the same.
--   Every reader keeps its text: the two summaries, the path views,
--   official_attempt_in_context, record_learning_activity, launch_context
--   and the report matviews.
--
-- THE GUARD IN THE FILE. Both views' rows are copied to temporary tables
-- before the replace and compared with the new views' rows after it, both
-- ways, duplicates counted. One differing row raises, and nothing changes.
-- An attempt written by the app while the file runs can differ too: paste
-- the file again. If it refuses twice, stop and report it.
--
-- ORDER (the owner's yes to the file, staging first, and the reasons: ADR
-- 0024, note of 2026-12-29; the production paste needs its own yes):
--   Staging: once this file and its rehearsal are reviewed, in a window
--   clear of the harness runs that 0107's header lists.
--   Production: in the owner's sitting of step 74, directly after 0112:
--   0105, 0106 if not yet pasted, 0107, 0112, THIS FILE, the release tag,
--   0108, 0109.
--
-- REQUIRES 0107 (section 0 refuses without it). It reads nothing of 0112 or
-- 0108 and may be pasted before or after them; staging holds both.
--
-- RE-PASTE. Idempotent: a second paste writes the same two views. After ANY
-- later paste of 0107 (possible on staging until 0109), paste 0112 and then
-- this file: 0107 puts its own two bodies back. The answers stay right in
-- between; only the cost returns. 0107's never-paste list stands; this file
-- adds nothing to it.
--
-- Row writes: none (the two temporary tables go with the transaction).
-- Locks: ACCESS EXCLUSIVE on the two views until commit, which waits for a
-- running reader of them (a report refresh) and holds new readers back; no
-- lock on a table beyond a reader's. lock_timeout 5 s, and if a lock is not
-- granted the whole file rolls back and can simply be pasted again. The file
-- reads both views three times in full (once before, twice after).
--
-- Grants: no new relation. 0107's own revoke and grant lines are restated, so
-- scripts/check-migration-grants.mjs, which counts create statements file by
-- file, reads two more and finds both granted.
--
-- AFTER the apply (read-only; the after-checks of section 4 run inside this
-- file and raise on failure). To read the result by hand:
--   select v, position('is_official' in pg_get_viewdef(v::regclass)) > 0 as one_pass
--     from (values ('public.v_context_attempt_scoring'), ('public.v_course_attempt_scoring')) t(v);
--   (two rows, one_pass true on both)
--
-- REVERSE: ops/0122-reverse.sql puts 0107's two bodies back, word for word.
-- ops/0107-reverse.sql needs no change: it drops the context view and puts
-- the older body of v_course_attempt_scoring back, whichever is there.

begin;

-- A lock wait must never queue the app's reads behind this file: if a lock is
-- not granted within 5 s the whole transaction rolls back cleanly and can
-- simply be applied again.
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 0. Prerequisite: 0107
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
  if cardinality(v_refused) > 0 then
    raise exception '0122 refused: %. Nothing changed.', array_to_string(v_refused, '; ')
      using hint = 'ADR 0024 step 9: 0122 goes after 0107 (and directly after 0112 in a sitting).';
  end if;
end
$$;

-- the rows the views answer now, for the comparison of section 3
create temporary table scoring_context_before on commit drop as
  select * from public.v_context_attempt_scoring;
create temporary table scoring_course_before on commit drop as
  select * from public.v_course_attempt_scoring;

-- ---------------------------------------------------------------------------
-- 1. v_context_attempt_scoring: 0107's section 4a in one pass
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
eligible as (
  -- Whether the row may be the official attempt: the newest completed retake,
  -- otherwise the basis rule over the base window. A null reads false, as it
  -- did in the where clause of 0107's official CTE.
  select
    s.*,
    coalesce(
      (s.has_retake and s.is_retake and s.retake_rank = 1)
      or (not s.has_retake and not s.is_retake and s.base_no <= s.max_scored_attempts
          and case s.official_basis
                when 'best'   then true
                when 'latest' then s.base_no = s.last_base_no
                when 'nth'    then s.base_no = coalesce(s.official_attempt_number, 1)
                else               s.base_no = 1
              end),
      false) as is_candidate
  from scored s
),
picked as (
  -- At most one row per (course, user, context): the first candidate.
  select
    e.*,
    (e.is_candidate
     and row_number() over (
           partition by e.course_id, e.user_id, e.context_key
           order by (not e.is_candidate),
                    -- 'best' keeps every base-window row: highest score first, ties → earliest.
                    (case when e.official_basis = 'best' then -coalesce(e.score, -1) else 0 end),
                    e.base_no
         ) = 1) as is_official
  from eligible e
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
  max(x.score) filter (where x.is_official) as official_score,
  -- New trailing columns (0090). NULL when the policy designates no official
  -- attempt yet (e.g. an 'nth' basis beyond the completed count) — the TS
  -- engine then reports in_progress, never "completed".
  case
    when max(x.attempt_id::text) filter (where x.is_official) is null then null
    when max(x.success_status) filter (where x.is_official) = 'passed' then 'passed'
    when max(x.success_status) filter (where x.is_official) = 'failed' then 'failed'
    else 'completed'
  end as official_status,
  (max(x.attempt_id::text) filter (where x.is_official))::uuid as official_attempt_id,
  -- 0107: the context, and whether some row of the scored window passed
  -- (note N12; never the summary's ever_passed, which also counts practice
  -- and abandoned rows)
  x.context_key,
  coalesce(bool_or(x.in_window and x.success_status = 'passed'), false) as passed_in_window
from picked x
group by x.course_id, x.user_id, x.context_key, x.max_scored_attempts, x.official_basis, x.official_attempt_number;

alter view public.v_context_attempt_scoring set (security_invoker = on);

comment on view public.v_context_attempt_scoring is
  'The official attempt per (course, learner, context_key) (ADR 0024 step 9): the 0103 scoring rules within one context, over rows that are not revision rows, not previews and not abandoned. passed_in_window: some row of the scored window passed.';

revoke all on public.v_context_attempt_scoring from public, anon, authenticated, service_role;
grant select on public.v_context_attempt_scoring to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. v_course_attempt_scoring: 0107's section 4c in one pass (the Individual
--    context; the same rule without the context key)
-- ---------------------------------------------------------------------------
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
eligible as (
  -- Whether the row may be the official attempt: the newest completed retake,
  -- otherwise the basis rule over the base window. A null reads false, as it
  -- did in the where clause of 0107's official CTE.
  select
    s.*,
    coalesce(
      (s.has_retake and s.is_retake and s.retake_rank = 1)
      or (not s.has_retake and not s.is_retake and s.base_no <= s.max_scored_attempts
          and case s.official_basis
                when 'best'   then true
                when 'latest' then s.base_no = s.last_base_no
                when 'nth'    then s.base_no = coalesce(s.official_attempt_number, 1)
                else               s.base_no = 1
              end),
      false) as is_candidate
  from scored s
),
picked as (
  -- At most one row per (course, user): the first candidate.
  select
    e.*,
    (e.is_candidate
     and row_number() over (
           partition by e.course_id, e.user_id
           order by (not e.is_candidate),
                    -- 'best' keeps every base-window row: highest score first, ties → earliest.
                    (case when e.official_basis = 'best' then -coalesce(e.score, -1) else 0 end),
                    e.base_no
         ) = 1) as is_official
  from eligible e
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
  max(x.score) filter (where x.is_official) as official_score,
  -- New trailing columns (0090). NULL when the policy designates no official
  -- attempt yet (e.g. an 'nth' basis beyond the completed count) — the TS
  -- engine then reports in_progress, never "completed".
  case
    when max(x.attempt_id::text) filter (where x.is_official) is null then null
    when max(x.success_status) filter (where x.is_official) = 'passed' then 'passed'
    when max(x.success_status) filter (where x.is_official) = 'failed' then 'failed'
    else 'completed'
  end as official_status,
  (max(x.attempt_id::text) filter (where x.is_official))::uuid as official_attempt_id
from picked x
group by x.course_id, x.user_id, x.max_scored_attempts, x.official_basis, x.official_attempt_number;

alter view public.v_course_attempt_scoring set (security_invoker = on);

-- 0107's grant (create or replace keeps the privileges the view has)
grant select on public.v_course_attempt_scoring to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The guard: the same rows, both ways, or nothing changes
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
    raise exception '0122 refused: the rows changed (v_context_attempt_scoring %, v_course_attempt_scoring % differing). Nothing changed.',
                    n_context, n_course
      using hint = 'If an attempt was written while the file ran, paste it again. If it refuses twice, stop: the two bodies disagree on a stored row.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. After-checks (the catalog only)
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
    if (position('is_official' in pg_get_viewdef(to_regclass(r.v))) > 0) is distinct from true then
      bad := bad || format('%s does not hold the one-pass body', r.v);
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
    raise exception '0122 after-check failed: %. Nothing changed.', array_to_string(bad, '; ')
      using hint = 'ADR 0024 step 9. The file rolled back whole; correct the cause and paste it again.';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
