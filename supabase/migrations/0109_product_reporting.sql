-- 0109_product_reporting.sql — reports per product (ADR 0024 phase 7, step 21).
-- STATUS: DRAFT, slice 1 of 12, NOT PASTEABLE.
--
-- What it is: the one file that makes every report follow each product's own
-- rule (ADR 0024 step 21, section I, steps 49 to 52; ADR 0033 section 1 and
-- step 8 keep it one file, its journey SQL included and written last). It is
-- built in slices on one branch; until its last slice the draft lock of
-- section 0 refuses every paste outside the local rehearsal, and this header
-- is completed by that last slice. Hand-apply in the SQL editor with the
-- role selector on postgres, staging first; never `supabase db push` and
-- never the Supabase CLI (the CLI is linked to production).
--
-- WHAT SLICE 1 HOLDS (one transaction):
--   0. Prerequisites: the draft lock, then 0107 whole, 0112, 0108's end state
--      and 0106's feedback objects. One block collects every reason and
--      raises once, so a refused paste changes nothing.
--   1. public.report_refresh_log, new: one row per refreshed view per run
--      (name, time, duration, row count, error text), no learner data: the
--      refresh functions (a later slice) must write only the error's main
--      message (SQLERRM), never its detail text. Row level security on with
--      one deny-all policy; service_role reads it; no API role writes it
--      (only the two refresh functions will, as security definer, in a later
--      slice).
--   2. public.v_individual_enrollment_status, new, security_invoker: one row
--      per (course, learner) of v_course_enrollments_expanded, with the
--      Individual status in four words (not_started, in_progress, completed,
--      failed; step 52), passed, the official score, started_at,
--      completed_at, due_at and overdue.
--   3. After-checks, in this file: they raise on any failure, which rolls
--      the whole file back.
--
-- ORDER (ADR 0024 steps 73 and 74; ADR 0033 step 8):
--   Staging: after 0107, 0112 and 0108, and after the phase 7 reader code is
--   on both staging deployments (the Workers staging and Cloud Run) and in
--   every open pull-request branch: each branch's e2e job runs its own code
--   against the staging database. Code first, then this file.
--   Production (recommended; the owner's answer pending): in the owner's
--   sitting of step 74: 0105, 0106, 0107, 0112, the release tag, 0108, THIS
--   FILE.
--
-- REQUIRES 0107 whole, 0112, and 0108's end state (and 0106's feedback view
-- and function). The DO block of section 0 refuses without any of them.
--
-- RE-PASTE. Idempotent: `create table if not exists`, `create index if not
-- exists`, `drop policy if exists` before `create policy`, `create or
-- replace view`, and the revoke and grant repeat cleanly; a second paste
-- changes nothing and keeps every row of report_refresh_log.
--
-- NEVER PASTE AGAIN after this file: 0031, 0035, 0049, 0053, 0056, 0059,
-- 0073, 0087, 0090, 0099, 0106, 0107 and 0112 (the lists of 0103 and 0107
-- stand).
--
-- Row writes at paste: none.
--
-- Locks (grows with each slice): slice 1 creates one table, its index and
-- one view; creating the view takes ACCESS SHARE on the relations it reads
-- until commit, which conflicts only with an ACCESS EXCLUSIVE lock. A second
-- paste also takes ACCESS EXCLUSIVE briefly on report_refresh_log (row level
-- security, the policy's drop and create) and on the view (create or replace
-- view), both covered by the 5 s lock_timeout.
-- lock_timeout 5 s: if a lock is not granted the whole file rolls back and
-- can simply be pasted again.
--
-- Grants (grows with each slice; literal, none relies on default
-- privileges; scripts/check-migration-grants.mjs): report_refresh_log:
-- every privilege revoked from public, anon, authenticated and service_role,
-- then select granted to service_role. v_individual_enrollment_status:
-- every privilege revoked from public, anon, authenticated and service_role,
-- then select granted to authenticated and service_role (the form of 0107's
-- new views; authenticated reads it on the learner's session).
--
-- RETENTION: report_refresh_log rows are kept 90 days. The owner removes
-- older rows with one statement, in the SQL editor with the role selector on
-- postgres (monthly is enough):
--   delete from public.report_refresh_log where refreshed_at < now() - interval '90 days';
--
-- BEFORE the apply (grows with each slice; read-only; record the answers
-- with the paste):
--   select to_regclass('public.report_refresh_log') as has_log,
--          to_regclass('public.v_individual_enrollment_status') as has_view,
--          to_regclass('public.context_derive_log') as derive_log_still_there,
--          to_regprocedure('public.sweep_completion_side_effects_timed(integer,integer)') as has_0112;
--   (expected: null, null, null, not null)
--
-- AFTER the apply (grows with each slice): the after-checks of section 3 run
-- inside this file. To read the result by hand:
--   select r.rol, p.priv, has_table_privilege(r.rol, 'public.report_refresh_log', p.priv) as on_log,
--          has_table_privilege(r.rol, 'public.v_individual_enrollment_status', p.priv) as on_view
--   from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
--   cross join (values ('select'), ('insert'), ('update'), ('delete')) as p(priv);
--   (on_log true only for service_role select; on_view true only for select
--   by authenticated and service_role)
--   select status, count(*) from public.v_individual_enrollment_status group by 1 order by 1;
--
-- REVERSE (grows with each slice): ops/0109-reverse.sql, staging only. It
-- drops the view and the table; save report_refresh_log's rows first (its
-- header). A code rollback never needs it.

begin;

-- A lock wait must never queue the app's reads and writes behind this file:
-- if a lock is not granted within 5 s the whole transaction rolls back
-- cleanly and can simply be applied again.
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 0. Prerequisites: the draft lock, 0107 whole, 0112, 0108's end state, 0106
-- ---------------------------------------------------------------------------
-- Every test reads the catalog only, by to_regclass, to_regprocedure and
-- pg_attribute, pg_trigger and pg_proc rows, and is null-safe: a missing
-- object reads as missing, never as a null that passes.
do $$
declare
  v_refused text[] := '{}';
  v_missing text[];
  v_name    text;
begin
  -- (a) the draft lock (slice 1 of 12): only the local rehearsal sets it
  if current_setting('adr0024.rehearsal_0109', true) is distinct from 'on' then
    v_refused := v_refused || ('draft: slice 1 of 12 of this file is not pasteable (the draft lock '
                               || 'adr0024.rehearsal_0109 is not on)')::text;
  end if;

  -- (b) 0107 whole
  v_missing := '{}';
  if not exists (select 1 from pg_attribute a
                  where a.attrelid = to_regclass('public.course_attempts') and a.attname = 'context_kind'
                    and a.attnotnull and not a.attisdropped) then
    v_missing := v_missing || 'course_attempts.context_kind (not null)'::text;
  end if;
  if to_regprocedure('public.launch_context(uuid,uuid,uuid,uuid,uuid,uuid,integer)') is null then
    v_missing := v_missing || 'launch_context(uuid, uuid, uuid, uuid, uuid, uuid, integer)'::text;
  end if;
  if to_regprocedure('public.record_learning_activity(uuid,boolean)') is null then
    v_missing := v_missing || 'record_learning_activity(uuid, boolean)'::text;
  end if;
  foreach v_name in array array['v_context_attempt_summary', 'v_path_step_status', 'v_path_progress',
                                'v_course_enrollment_terms', 'learning_path_completions'] loop
    if to_regclass('public.' || v_name) is null then
      v_missing := v_missing || v_name;
    end if;
  end loop;
  if cardinality(v_missing) > 0 then
    v_refused := v_refused || format('0107 is not applied whole (missing: %s)', array_to_string(v_missing, ', '));
  end if;

  -- (c) 0112: the timed sweep, and both refresh bodies call it with its box
  v_missing := '{}';
  if to_regprocedure('public.sweep_completion_side_effects_timed(integer,integer)') is null then
    v_missing := v_missing || 'sweep_completion_side_effects_timed(integer, integer)'::text;
  end if;
  foreach v_name in array array['public.refresh_report_views()', 'public.refresh_gamification_views()'] loop
    if coalesce((select position('sweep_completion_side_effects_timed(200, 1500)' in p.prosrc)
                   from pg_proc p where p.oid = to_regprocedure(v_name)), 0) = 0 then
      v_missing := v_missing || format('the 1500 ms box in %s', v_name);
    end if;
  end loop;
  if cardinality(v_missing) > 0 then
    v_refused := v_refused || format('0112 is not applied (missing: %s)', array_to_string(v_missing, ', '));
  end if;

  -- (d) 0108's end state: the paste window is closed
  v_missing := '{}';
  if to_regclass('public.context_derive_log') is not null then
    v_missing := v_missing || 'context_derive_log is still present'::text;
  end if;
  if exists (select 1 from pg_trigger t
              where t.tgrelid = to_regclass('public.course_attempts')
                and t.tgname = 'course_attempts_context_derive' and not t.tgisinternal) then
    v_missing := v_missing || 'the trigger course_attempts_context_derive is still present'::text;
  end if;
  if not exists (select 1 from pg_attribute a
                  where a.attrelid = to_regclass('public.journey_versions') and a.attname = 'day_ids'
                    and a.attnotnull and not a.attisdropped) then
    v_missing := v_missing || 'journey_versions.day_ids still allows null'::text;
  end if;
  if cardinality(v_missing) > 0 then
    v_refused := v_refused || format('0108 is not applied (%s)', array_to_string(v_missing, '; '));
  end if;

  -- (e) 0106: the feedback view and its summary function
  v_missing := '{}';
  if to_regclass('public.v_course_feedback_responses') is null then
    v_missing := v_missing || 'v_course_feedback_responses'::text;
  end if;
  if to_regprocedure('public.course_feedback_summary(uuid)') is null then
    v_missing := v_missing || 'course_feedback_summary(uuid)'::text;
  end if;
  if cardinality(v_missing) > 0 then
    v_refused := v_refused || format('0106 is not applied (missing: %s)', array_to_string(v_missing, ', '));
  end if;

  if cardinality(v_refused) > 0 then
    raise exception '0109 refused: %. Nothing changed.', array_to_string(v_refused, '; ')
      using hint = 'ADR 0024 step 21: 0109 goes after 0107, 0112 and 0108, and only once its last slice has '
                || 'removed the draft lock.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 1. public.report_refresh_log (step 21): one row per refreshed view per run
-- ---------------------------------------------------------------------------
create table if not exists public.report_refresh_log (
  id           uuid primary key default gen_random_uuid(),
  view_name    text not null,
  refreshed_at timestamptz not null default now(),
  duration_ms  numeric not null,
  rows         bigint,
  error        text
);

create index if not exists report_refresh_log_view_time_idx
  on public.report_refresh_log (view_name, refreshed_at desc);

comment on table public.report_refresh_log is
  'One row per refreshed view per run of a refresh function (ADR 0024 step 21): the view''s name, the time, the duration in ms, the row count and the error text, null when it refreshed. No learner data: the refresh functions (a later slice) must write only the error''s main message (SQLERRM), never its detail text. Written only by the refresh functions; service_role reads it.';

alter table public.report_refresh_log enable row level security;
drop policy if exists "no direct access to report_refresh_log" on public.report_refresh_log;
create policy "no direct access to report_refresh_log" on public.report_refresh_log
  for all
  using (false)
  with check (false);

-- service_role is named in the revoke (the 0103 form), so a project's default
-- privileges cannot leave it a write the record does not grant.
revoke all on public.report_refresh_log from public, anon, authenticated, service_role;
grant select on public.report_refresh_log to service_role;

-- ---------------------------------------------------------------------------
-- 2. public.v_individual_enrollment_status (step 52): the Individual status
-- ---------------------------------------------------------------------------
-- One row per (course, learner) of v_course_enrollments_expanded. organization_id
-- and pass_required are the course's (courses, by join; no view calls
-- instance_pass_required, whose execute a learner does not hold). The
-- official result is v_course_attempt_summary's, the Individual context of
-- 0107. status is one of four words, tested in this order (the four-way split
-- of step 52 on top of courseStatus() and officialDone()):
--   1. in_progress  an official attempt exists and a granted retake is live:
--                   the reading of v_path_step_status (0107, section 4f),
--                   with the Individual context's key
--   2. failed       an official attempt exists and its result is failed,
--                   whatever the course's pass rule
--   3. completed    an official attempt exists and it passed, or the course
--                   does not require a pass
--   4. in_progress  an official attempt exists (a pass is required and the
--                   package gave no pass or fail yet)
--   5. in_progress  some attempt of the context is live (the summary's
--                   live_attempt_count above 0, the 0099 meaning)
--   6. not_started  otherwise: no row, or only reset rows
-- passed keeps what completed does not say: the official result passed.
-- done is the Individual rule's "the official result is done" (step 52):
-- an official attempt exists and it passed, or the course does not require
-- a pass. It is the standing result's and does not follow status: while a
-- granted retake is live, status reads in_progress and done keeps the
-- standing result (ADR 0014 steps 7 and 10; the reading of v_path_progress,
-- 0107 section 4g, build note N11), and a failed result on a course that
-- requires no pass reads failed and is done.
-- started_at is the earliest started_at of the learner's Individual rows
-- that are not revision rows and not abandoned (the Individual key holds no
-- preview). completed_at is the standing official attempt's completed_at
-- when done, else null. due_at is v_course_enrollment_terms' (decision A9);
-- overdue is a past due date on an enrolment that is not done.
-- A reader that splits every enrolment once reads status; no reader takes
-- done from status.
create or replace view public.v_individual_enrollment_status with (security_invoker = on) as
select
  e.course_id,
  e.user_id,
  c.organization_id,
  st.status,
  coalesce(s.official_status = 'passed', false) as passed,
  s.official_score,
  sa.started_at,
  case when d.done then oa.completed_at end as completed_at,
  t.due_at,
  (t.due_at is not null and t.due_at < now() and not d.done) as overdue
from public.v_course_enrollments_expanded e
join public.courses c on c.id = e.course_id
left join public.v_course_attempt_summary s
  on s.course_id = e.course_id and s.user_id = e.user_id
left join public.v_course_enrollment_terms t
  on t.course_id = e.course_id and t.user_id = e.user_id
left join public.course_attempts oa
  on oa.id = s.official_attempt_id
left join (
  select
    cv.course_id,
    ca.user_id,
    min(ca.started_at) as started_at
  from public.course_attempts ca
  join public.course_versions cv on cv.id = ca.course_version_id
  where ca.context_key = 'individual'
    and not ca.is_revision
    and ca.status <> 'abandoned'
  group by cv.course_id, ca.user_id
) sa
  on sa.course_id = e.course_id and sa.user_id = e.user_id
cross join lateral (
  select
    bool_or(ca.completion_status is distinct from 'completed'
            and ca.success_status is distinct from 'passed'
            and exists (
              select 1 from public.attempt_requests ar
               where ar.used_attempt_id = ca.id
                 and ar.status = 'approved'
            )) as retake_live
  from public.course_attempts ca
  join public.course_versions cv on cv.id = ca.course_version_id
  where ca.user_id = e.user_id
    and cv.course_id = e.course_id
    and ca.context_key = 'individual'
    and ca.status = 'in_progress'
    and not ca.is_revision
) a
cross join lateral (
  select (s.official_attempt_id is not null
          and (coalesce(s.official_status = 'passed', false) or not c.pass_required)) as done
) d
cross join lateral (
  select case
    when s.official_attempt_id is not null and coalesce(a.retake_live, false) then 'in_progress'
    when s.official_attempt_id is not null and s.official_status = 'failed' then 'failed'
    when d.done then 'completed'
    when s.official_attempt_id is not null then 'in_progress'
    when coalesce(s.live_attempt_count, 0) > 0 then 'in_progress'
    else 'not_started'
  end as status
) st;

alter view public.v_individual_enrollment_status set (security_invoker = on);

comment on view public.v_individual_enrollment_status is
  'One row per (course, learner) enrolled on the course as an Individual course (ADR 0024 step 52): the status in four words (not_started, in_progress, completed, failed) from the official attempt of the Individual context, passed, the official score, started_at, completed_at, due_at and overdue. completed_at and overdue read whether the standing official result is done, not status: a live granted retake changes neither (ADR 0014 steps 7 and 10).';

revoke all on public.v_individual_enrollment_status from public, anon, authenticated, service_role;
grant select on public.v_individual_enrollment_status to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. After-checks (from the catalog; the paste handles no row)
-- ---------------------------------------------------------------------------
do $$
declare
  bad  text[] := '{}';
  m    record;
  v    text;
  n    bigint;
begin
  -- both objects exist once, of their kind
  select count(*) into n from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname = 'report_refresh_log' and c.relkind = 'r';
  if n <> 1 then
    bad := bad || format('public.report_refresh_log: %s table(s) of that name, not 1', n);
  end if;
  select count(*) into n from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname = 'v_individual_enrollment_status' and c.relkind = 'v';
  if n <> 1 then
    bad := bad || format('public.v_individual_enrollment_status: %s view(s) of that name, not 1', n);
  end if;

  -- row level security on public.report_refresh_log, and exactly its one
  -- policy: for all commands, permissive, its two conditions false
  if not coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.report_refresh_log')), false) then
    bad := bad || 'public.report_refresh_log: row level security is off'::text;
  end if;
  select string_agg(format('%s|%s|%s|%s|%s', p.polname, p.polcmd, p.polpermissive::text,
                           coalesce(pg_get_expr(p.polqual, p.polrelid), ''),
                           coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')), '; ' order by p.polname)
    into v
    from pg_policy p where p.polrelid = to_regclass('public.report_refresh_log');
  if v is distinct from 'no direct access to report_refresh_log|*|true|false|false' then
    bad := bad || format('public.report_refresh_log: its policy rows read %s, not the one deny-all policy', coalesce(v, 'none'));
  end if;

  -- the privilege matrix, each privilege tested: on the table service_role
  -- holds select only; on the view authenticated and service_role hold select
  -- only; anon holds nothing on either
  for m in
    select o.obj, r.rol, p.priv
    from (values ('public.report_refresh_log'), ('public.v_individual_enrollment_status')) as o(obj)
    cross join (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(priv)
    where to_regclass(o.obj) is not null
      and has_table_privilege(r.rol, o.obj, p.priv)
          is distinct from (p.priv = 'select'
                            and (r.rol = 'service_role'
                                 or (r.rol = 'authenticated' and o.obj = 'public.v_individual_enrollment_status')))
  loop
    bad := bad || format('%s: %s %s differs from the expectation', m.obj, m.rol, m.priv);
  end loop;
  for m in
    select o.obj
    from (values ('public.report_refresh_log'), ('public.v_individual_enrollment_status')) as o(obj)
    join pg_class c on c.oid = to_regclass(o.obj)
    where exists (select 1 from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x where x.grantee = 0)
  loop
    bad := bad || format('%s: PUBLIC holds a privilege', m.obj);
  end loop;

  -- the view is security_invoker, and its columns are exactly the ten, in order
  if not exists (select 1 from pg_class c, unnest(c.reloptions) o
                  where c.oid = to_regclass('public.v_individual_enrollment_status')
                    and o in ('security_invoker=on', 'security_invoker=true')) then
    bad := bad || 'public.v_individual_enrollment_status is not security_invoker'::text;
  end if;
  select string_agg(a.attname, ',' order by a.attnum) into v
    from pg_attribute a
   where a.attrelid = to_regclass('public.v_individual_enrollment_status') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'course_id,user_id,organization_id,status,passed,official_score,started_at,completed_at,due_at,overdue' then
    bad := bad || format('public.v_individual_enrollment_status has the columns %s', coalesce(v, 'none'));
  end if;

  if cardinality(bad) > 0 then
    raise exception '0109 after-check failed: %. Nothing changed.', array_to_string(bad, '; ')
      using hint = 'ADR 0024 step 21. The file rolled back whole; correct the cause and paste it again.';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
