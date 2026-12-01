-- 0109_product_reporting.sql — reports per product (ADR 0024 phase 7, step 21).
-- STATUS: DRAFT, slice 4 of 12, NOT PASTEABLE.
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
-- WHAT THE FILE HOLDS SO FAR (slices 1, 3 and 4; one transaction):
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
--   3. public.mv_path_enrollment_status and public.mv_path_performance,
--      dropped and created again on the path's own rule (step 21): since
--      0107 they counted Individual results for path learners (step 59).
--      Every count is read in the path's context, 'path:' || path_id: a
--      step's done is v_path_step_status.done (passed_ever, step 44);
--      completed and total_completed count the learners whose every current
--      step is done (v_path_progress.steps_done); in_progress and
--      not_started read the live attempts of the path's key
--      (v_context_attempt_summary.live_attempt_count); total_failed reads
--      v_path_step_status.failed. No count reads v_path_progress.status.
--      One row per path with at least one step, as before; same names,
--      columns, column order, types and unique indexes. Select for
--      service_role only.
--   4. mv_course_enrollment_status (0099) and mv_course_performance (0090)
--      are NOT recreated: their bodies do not change. Since 0107 the two
--      views they read are the Individual product's (step 59), so they keep
--      their definition, index, rows and privileges.
--   5. public.mv_course_interaction_breakdown and
--      public.mv_course_interaction_top_wrong, dropped and created again per
--      product kind (steps 21 and 49): one row per course, product kind and
--      question (individual, path, journey), and one roll-up row per course
--      and question with context_kind 'all', whose distinct learners are
--      counted once across products and never summed, and whose top three
--      wrong responses are ranked over all products' answers. Counted are
--      the answered statements of attempts that are not revision visits
--      (ADR 0014 step 2), not previews and not reset; an open attempt's
--      answers count, and no enrolment is read. The earlier columns keep
--      their names, types and order, and context_kind is the last column;
--      the unique indexes keep their names and gain context_kind. Select for
--      service_role only.
--   6. After-checks, in this file (section 5): they read the catalog only
--      and compare no row. So far they cover relations and no function:
--      report_refresh_log, v_individual_enrollment_status,
--      mv_path_enrollment_status, mv_path_performance,
--      mv_course_interaction_breakdown and mv_course_interaction_top_wrong.
--      They raise on any failure, which rolls the whole file back.
--
-- completed in mv_path_enrollment_status (and total_completed in
-- mv_path_performance) means every current step is done. It is not
-- v_path_progress.completed, which says a stored completion exists (step
-- 14): a step added later does not undo that one, and a path finished
-- before 0107 has none (note N22).
--
-- ORDER (ADR 0024 steps 73 and 74; ADR 0033 step 8):
--   Staging: after 0107, 0112 and 0108, and after the phase 7 reader code is
--   on the Workers staging (the only deployed test environment, ADR 0037)
--   and in every open pull-request branch: each branch's e2e job runs its
--   own code against the staging database. Code first, then this file. The
--   two question matviews are why the order is strict: a reader from before
--   phase 7 lists each question once per product kind and once more for the
--   roll-up.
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
-- changes nothing and keeps every row of report_refresh_log. The four
-- matviews (the two path and the two question matviews) are dropped and
-- created again, so a second paste rebuilds their rows (the same rows, a new
-- refreshed_at) and changes nothing else.
--
-- NEVER PASTE AGAIN after this file: 0031, 0035, 0049, 0053, 0056, 0059,
-- 0073, 0087, 0090, 0099, 0106, 0107 and 0112 (the lists of 0103 and 0107
-- stand).
--
-- Row writes at paste: none in any table; the four matviews are filled at
-- the paste (derived rows).
--
-- Locks (grows with each slice): slice 1 creates one table, its index and
-- one view; creating the view takes ACCESS SHARE on the relations it reads
-- until commit, which conflicts only with an ACCESS EXCLUSIVE lock. A second
-- paste also takes ACCESS EXCLUSIVE briefly on report_refresh_log (row level
-- security, the policy's drop and create) and on the view (create or replace
-- view), both covered by the 5 s lock_timeout. Slice 3 drops and creates two
-- materialized views: ACCESS EXCLUSIVE on each until commit. Only the
-- refresh function reads them; a refresh that holds one makes the paste
-- wait up to 5 s and roll back. Creating them runs their queries once, with
-- ACCESS SHARE on the tables the path views read; on staging about the time
-- of the nightly refresh of these two views. Slice 4 takes ACCESS EXCLUSIVE
-- on the two question matviews until commit, and creating them scans
-- public.xapi_statements twice inside the paste. Unlike the path matviews
-- these two have page readers (the course Reports page and the course lens
-- of Learner Analytics): a page read waits until the commit. Paste in the
-- window with no nightly, no e2e job and no harness.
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
-- mv_path_enrollment_status and mv_path_performance: every privilege
-- revoked from public, anon, authenticated and service_role, then select
-- granted to service_role (nothing for anon or authenticated, as 0049
-- ordered). mv_course_interaction_breakdown and
-- mv_course_interaction_top_wrong: every privilege revoked from public,
-- anon, authenticated and service_role, then select granted to service_role
-- (0049's state).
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
--   select c.relname, c.relacl from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('mv_path_enrollment_status', 'mv_path_performance', 'mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong');
--   select * from public.mv_path_enrollment_status order by path_id;
--   select * from public.mv_path_performance order by path_id;
--   (the numbers change at the paste: they move from Individual results to
--   the path's own; the reverse script gives back select for service_role
--   and nothing else)
--   select count(*) as rows, sum(total_responses) as answers from public.mv_course_interaction_breakdown;
--   select count(*) from public.mv_course_interaction_top_wrong;
--   select count(*) from public.xapi_statements where verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered');
--   (the answers drop at the paste: previews, revision visits and reset
--   attempts are no longer counted; and they split by product kind)
--
-- AFTER the apply (grows with each slice): the after-checks of section 5 run
-- inside this file. To read the result by hand:
--   select r.rol, p.priv, has_table_privilege(r.rol, 'public.report_refresh_log', p.priv) as on_log,
--          has_table_privilege(r.rol, 'public.v_individual_enrollment_status', p.priv) as on_view,
--          has_table_privilege(r.rol, 'public.mv_path_enrollment_status', p.priv) as on_path_status,
--          has_table_privilege(r.rol, 'public.mv_path_performance', p.priv) as on_path_performance,
--          has_table_privilege(r.rol, 'public.mv_course_interaction_breakdown', p.priv) as on_breakdown,
--          has_table_privilege(r.rol, 'public.mv_course_interaction_top_wrong', p.priv) as on_top_wrong
--   from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
--   cross join (values ('select'), ('insert'), ('update'), ('delete')) as p(priv);
--   (on_log, on_path_status, on_path_performance, on_breakdown and
--   on_top_wrong true only for service_role select; on_view true only for
--   select by authenticated and service_role)
--   select status, count(*) from public.v_individual_enrollment_status group by 1 order by 1;
--   select c.relname, c.relacl from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('mv_path_enrollment_status', 'mv_path_performance');
--   select * from public.mv_path_enrollment_status order by path_id;
--   select * from public.mv_path_performance order by path_id;
--   select m.path_id, m.total_enrolled, m.completed, v.enrolled, v.all_done
--     from public.mv_path_enrollment_status m
--     full join (select path_id, count(*) as enrolled, count(*) filter (where steps_done >= steps_total) as all_done
--                  from public.v_path_progress where steps_total > 0 group by path_id) v using (path_id)
--    where m.total_enrolled is distinct from v.enrolled or m.completed is distinct from v.all_done;
--   (expected: no row, right after the paste)
--   select context_kind, count(*) as rows, sum(total_responses) as answers from public.mv_course_interaction_breakdown group by 1 order by 1;
--   select count(*) from (
--     select course_id, interaction_id,
--            sum(total_responses)   filter (where context_kind <> 'all') as kinds_total,
--            max(total_responses)   filter (where context_kind = 'all')  as all_total,
--            sum(distinct_learners) filter (where context_kind <> 'all') as kinds_learners,
--            max(distinct_learners) filter (where context_kind <> 'all') as top_kind_learners,
--            max(distinct_learners) filter (where context_kind = 'all')  as all_learners
--       from public.mv_course_interaction_breakdown group by 1, 2) x
--    where all_total is distinct from kinds_total or all_learners > kinds_learners or all_learners < top_kind_learners;
--   (expected: 0)
--
-- REVERSE (grows with each slice): ops/0109-reverse.sql, staging only. It
-- restores mv_path_enrollment_status (0099), mv_path_performance (0090),
-- mv_course_interaction_breakdown (0031) and mv_course_interaction_top_wrong
-- (0035) statement for statement, with select for service_role only, and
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
  -- (a) the draft lock (slice 4 of 12): only the local rehearsal sets it
  if current_setting('adr0024.rehearsal_0109', true) is distinct from 'on' then
    v_refused := v_refused || ('draft: slice 4 of 12 of this file is not pasteable (the draft lock '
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
-- 3. The two path report matviews, on the path's own rule (step 21)
-- ---------------------------------------------------------------------------
-- mv_path_enrollment_status (last defined in 0099, section 3b) and
-- mv_path_performance (last defined in 0090, section 4) read
-- v_course_attempt_summary, which since 0107 is the Individual product's, so
-- they counted Individual results for path learners (step 59). Both are
-- recreated with the same names, columns, column order, types and unique
-- indexes, and every count is read in the path's own context,
-- 'path:' || path_id:
--   total_enrolled           the path's enrolled learners (v_path_progress,
--                            resp. v_path_step_status; both are driven by
--                            v_path_enrollments_expanded)
--   completed,               the learners whose every current step is done:
--   total_completed,         a step's done is v_path_step_status.done
--   completion_rate          (passed_ever, step 44), counted by
--                            v_path_progress.steps_done
--   in_progress              a live attempt of the path's key on a current
--                            step (v_context_attempt_summary.live_attempt_count
--                            above 0, the 0099 meaning) and not every step
--                            done
--   not_started              no live attempt of the path's key
--   total_passed             every step's standing result is passed (0090's
--                            meaning, on the path's key)
--   total_failed             some step is failed (v_path_step_status.failed,
--                            step 44) and not every step done
--   average_score            the mean over learners of the mean of their
--                            steps' standing scores (v_path_progress.path_score
--                            by its definition)
--   average_time_minutes     the time of the path's own attempts
--                            (v_context_attempt_summary.total_time_seconds on
--                            the path's key; 0090's expression)
--   overall_rating,          ratings given on the path, as before
--   rating_count
-- No count reads v_path_progress.status or its completed column, and
-- neither matview holds a pass rule of its own. A path with no step has no
-- row, as before. A materialized view cannot be replaced in place, so each
-- is dropped and created again; nothing depends on either, and no
-- application code reads them (the refresh functions name them in dynamic
-- SQL, which needs only the name and the unique index for its concurrent
-- refresh). mv_course_enrollment_status (0099) and mv_course_performance
-- (0090) are not recreated: their bodies do not change, and since 0107 the
-- views they read are the Individual product's (step 59).
drop materialized view if exists public.mv_path_enrollment_status;
create materialized view public.mv_path_enrollment_status as
with live as (
  select
    lpc.path_id,
    s.user_id,
    bool_or(coalesce(s.live_attempt_count, 0) > 0) as any_attempt
  from public.learning_path_courses lpc
  join public.v_context_attempt_summary s
    on s.course_id = lpc.course_id
   and s.context_key = 'path:' || lpc.path_id::text
  group by lpc.path_id, s.user_id
)
select
  p.path_id,
  count(distinct p.user_id) as total_enrolled,
  count(distinct p.user_id) filter (where p.steps_done >= p.steps_total) as completed,
  count(distinct p.user_id) filter (
    where coalesce(lv.any_attempt, false) and p.steps_done < p.steps_total
  ) as in_progress,
  count(distinct p.user_id) filter (where not coalesce(lv.any_attempt, false)) as not_started,
  now() as refreshed_at
from public.v_path_progress p
left join live lv
  on lv.path_id = p.path_id and lv.user_id = p.user_id
where p.steps_total > 0
group by p.path_id;
create unique index mv_path_enrollment_status_idx
  on public.mv_path_enrollment_status (path_id);
comment on materialized view public.mv_path_enrollment_status is
  'Per path with at least one step (ADR 0024 step 21): the enrolled learners, and how many have every current step done (completed), have a live attempt and not every step done (in_progress), or have no live attempt (not_started), all read in the path''s own context. A step''s done is v_path_step_status.done (passed_ever, step 44). completed is not v_path_progress.completed (a stored completion) and no count reads its status. Service role only.';
revoke all on public.mv_path_enrollment_status from public, anon, authenticated, service_role;
grant select on public.mv_path_enrollment_status to service_role;

drop materialized view if exists public.mv_path_performance;
create materialized view public.mv_path_performance as
with path_user_summary as (
  select
    st.path_id,
    st.user_id,
    avg(st.latest_score) as user_avg_score,
    sum(s.total_time_seconds) as user_total_time,
    bool_and(coalesce(st.latest_result = 'passed', false)) as all_passed,
    bool_or(st.failed) as any_failed,
    count(*) filter (where st.done) as completed_courses,
    count(*) as total_courses
  from public.v_path_step_status st
  left join public.v_context_attempt_summary s
    on s.course_id = st.course_id
   and s.user_id = st.user_id
   and s.context_key = 'path:' || st.path_id::text
  group by st.path_id, st.user_id
),
rating_agg as (
  select path_id, avg(rating)::numeric(3,2) as average_rating, count(*) as rating_count
  from public.course_ratings
  where path_id is not null
  group by path_id
)
select
  pus.path_id,
  count(distinct pus.user_id) as total_enrolled,
  count(distinct case when pus.completed_courses >= pus.total_courses then pus.user_id end) as total_completed,
  count(distinct case when pus.all_passed then pus.user_id end) as total_passed,
  count(distinct case when pus.any_failed and pus.completed_courses < pus.total_courses then pus.user_id end) as total_failed,
  case
    when count(distinct pus.user_id) > 0
    then (count(distinct case when pus.completed_courses >= pus.total_courses then pus.user_id end))::numeric
         / count(distinct pus.user_id)
    else 0
  end as completion_rate,
  avg(pus.user_avg_score)::numeric(5,4) as average_score,
  (avg(nullif(pus.user_total_time, 0)) / 60.0)::numeric(10,2) as average_time_minutes,
  coalesce(r.average_rating, null) as overall_rating,
  coalesce(r.rating_count, 0) as rating_count,
  now() as refreshed_at
from path_user_summary pus
left join rating_agg r on r.path_id = pus.path_id
group by pus.path_id, r.average_rating, r.rating_count;
create unique index mv_path_performance_idx
  on public.mv_path_performance (path_id);
comment on materialized view public.mv_path_performance is
  'Per path with at least one step (ADR 0024 step 21): enrolled learners; those with every current step done (total_completed); those whose every step''s standing result is passed (total_passed); those with a failed step (v_path_step_status.failed, step 44) and not every step done (total_failed); the mean of the learners'' path scores; time from the path''s own attempts; ratings given on the path. Service role only.';
revoke all on public.mv_path_performance from public, anon, authenticated, service_role;
grant select on public.mv_path_performance to service_role;

-- ---------------------------------------------------------------------------
-- 4. The two question matviews, per product kind (steps 21 and 49)
-- ---------------------------------------------------------------------------
-- mv_course_interaction_breakdown (last defined in 0031, section 6) and
-- mv_course_interaction_top_wrong (last defined in 0035) counted every
-- answered statement of every attempt, with no product kind. Both are
-- recreated per product kind: one row per course, product kind and question
-- (individual, path, journey), and one roll-up row per course and question
-- with context_kind 'all', built in the same statement by grouping sets.
-- The roll-up's distinct learners are counted once across products, never
-- summed (step 49), and its top three wrong responses are ranked over all
-- products' answers, never merged from the per-kind lists. A kind with no
-- answer has no row. Counted are the answered statements of attempts that
-- are not revision visits (ADR 0014 step 2), not previews and not reset
-- (abandoned); an open attempt's answers count. Neither body reads an
-- enrolment or a result of the attempt. The earlier columns keep their
-- names, types and order, and context_kind is appended as the last column;
-- the unique indexes keep their names and gain context_kind after
-- course_id. The privileges are those 0049 states: select for service_role
-- only. A materialized view cannot be replaced in place, so each is dropped
-- and created again; nothing depends on either. The refresh functions name
-- both in dynamic SQL, which needs only the name and the unique index for
-- its concurrent refresh. The attempt's kind is aliased "kind" so that each
-- group by names an input column only.
drop materialized view if exists public.mv_course_interaction_breakdown;
create materialized view public.mv_course_interaction_breakdown as
with answered as (
  select
    cv.course_id,
    ca.context_kind as kind,
    s.raw->'object'->>'id' as interaction_id,
    s.raw->'object'->'definition'->'name'->>'en-US' as interaction_label,
    ca.user_id,
    (s.raw->'result'->>'success')::boolean as success
  from public.xapi_statements s
  join public.course_attempts ca on ca.id = s.attempt_id
  join public.course_versions cv on cv.id = ca.course_version_id
  where s.verb in (
    'http://adlnet.gov/expapi/verbs/answered',
    'answered'
  )
    and s.raw->'object'->>'id' is not null
    and not ca.is_revision
    and ca.context_kind <> 'preview'
    and ca.status <> 'abandoned'
)
select
  course_id,
  interaction_id,
  max(interaction_label) as interaction_label,
  count(*) as total_responses,
  count(distinct user_id) as distinct_learners,
  count(*) filter (where success is true) as correct_count,
  count(*) filter (where success is false) as incorrect_count,
  case when count(*) > 0
    then (count(*) filter (where success is true))::numeric / count(*)
    else 0
  end as correct_rate,
  now() as refreshed_at,
  case when grouping(kind) = 1 then 'all' else kind end as context_kind
from answered
group by grouping sets ((course_id, kind, interaction_id), (course_id, interaction_id));
create unique index mv_course_interaction_breakdown_idx
  on public.mv_course_interaction_breakdown (course_id, context_kind, interaction_id);
comment on materialized view public.mv_course_interaction_breakdown is
  'Per course, product kind and question (ADR 0024 steps 21 and 49): the answered statements, distinct learners, correct and incorrect answers of the question in the Individual product (individual), in learning paths (path) and in journeys (journey), and one roll-up row per course and question (context_kind = ''all'') whose distinct learners are counted once across products, never summed. Counted: answered statements of attempts that are not revision visits, not previews and not reset; an open attempt''s answers count. The label is the en-US name only. Service role only.';
revoke all on public.mv_course_interaction_breakdown from public, anon, authenticated, service_role;
grant select on public.mv_course_interaction_breakdown to service_role;

drop materialized view if exists public.mv_course_interaction_top_wrong;
create materialized view public.mv_course_interaction_top_wrong as
with wrong_responses as (
  select
    cv.course_id,
    ca.context_kind as kind,
    s.raw->'object'->>'id'       as interaction_id,
    s.raw->'result'->>'response' as response
  from public.xapi_statements s
  join public.course_attempts ca on ca.id = s.attempt_id
  join public.course_versions cv on cv.id = ca.course_version_id
  where s.verb in (
    'http://adlnet.gov/expapi/verbs/answered',
    'answered'
  )
    and s.raw->'object'->>'id' is not null
    and (s.raw->'result'->>'success')::boolean is false
    and s.raw->'result'->>'response' is not null
    and length(s.raw->'result'->>'response') > 0
    and not ca.is_revision
    and ca.context_kind <> 'preview'
    and ca.status <> 'abandoned'
),
counted as (
  select
    course_id,
    case when grouping(kind) = 1 then 'all' else kind end as context_kind,
    interaction_id,
    response,
    count(*) as freq
  from wrong_responses
  group by grouping sets ((course_id, kind, interaction_id, response), (course_id, interaction_id, response))
),
ranked as (
  select
    course_id,
    context_kind,
    interaction_id,
    response,
    freq,
    row_number() over (
      partition by course_id, context_kind, interaction_id
      order by freq desc, response asc
    ) as rank
  from counted
)
select
  course_id,
  interaction_id,
  rank,
  response,
  freq,
  now() as refreshed_at,
  context_kind
from ranked
where rank <= 3;
create unique index mv_course_interaction_top_wrong_idx
  on public.mv_course_interaction_top_wrong (course_id, context_kind, interaction_id, rank);
comment on materialized view public.mv_course_interaction_top_wrong is
  'Per course, product kind and question (ADR 0024 steps 21 and 49): the three most frequent wrong responses (rank 1 to 3, by frequency, then by the response text), per product kind (individual, path, journey) and in one roll-up over the three (context_kind = ''all''), ranked over all products'' answers and not merged from the per-kind lists. The same attempts as mv_course_interaction_breakdown. Service role only.';
revoke all on public.mv_course_interaction_top_wrong from public, anon, authenticated, service_role;
grant select on public.mv_course_interaction_top_wrong to service_role;

-- ---------------------------------------------------------------------------
-- 5. After-checks (from the catalog; the paste handles no row)
-- ---------------------------------------------------------------------------
do $$
declare
  bad   text[] := '{}';
  m     record;
  v     text;
  n     bigint;
  reads text[];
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

  -- the two path report matviews (section 3): one of each name, a filled
  -- materialized view; its columns and types; exactly one index, unique,
  -- valid, on path_id alone; it reads the path view and the context summary
  -- and none of the earlier sources; it reads no column named status or
  -- pass_required. No row is compared: a write between the create and this
  -- check must never refuse the paste.
  for m in
    select * from (values
      ('mv_path_enrollment_status', 'v_path_progress',
       'path_id uuid, total_enrolled bigint, completed bigint, in_progress bigint, not_started bigint, '
       || 'refreshed_at timestamp with time zone'),
      ('mv_path_performance', 'v_path_step_status',
       'path_id uuid, total_enrolled bigint, total_completed bigint, total_passed bigint, total_failed bigint, '
       || 'completion_rate numeric, average_score numeric(5,4), average_time_minutes numeric(10,2), '
       || 'overall_rating numeric, rating_count bigint, refreshed_at timestamp with time zone')
    ) as t(name, path_view, cols)
  loop
    select count(*) into n from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relname = m.name;
    if n <> 1 or not exists (select 1 from pg_class c
                              where c.oid = to_regclass('public.' || m.name) and c.relkind = 'm' and c.relispopulated) then
      bad := bad || format('public.%s: %s relation(s) of that name, not one filled materialized view', m.name, n);
      continue;
    end if;

    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.' || m.name) and a.attnum > 0 and not a.attisdropped;
    if v is distinct from m.cols then
      bad := bad || format('public.%s has the columns %s', m.name, coalesce(v, 'none'));
    end if;

    select string_agg(format('%s|%s|%s|%s|%s|%s', ic.relname, i.indisunique::text, i.indisvalid::text,
                             i.indnatts, coalesce(a.attname::text, '?'),
                             (i.indexprs is null and i.indpred is null)::text), '; ')
      into v
      from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
      left join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
     where i.indrelid = to_regclass('public.' || m.name);
    if v is distinct from format('%s_idx|true|true|1|path_id|true', m.name) then
      bad := bad || format('public.%s: its indexes read %s, not the one unique index on path_id', m.name, coalesce(v, 'none'));
    end if;

    select coalesce(array_agg(distinct rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.' || m.name);
    if not (reads @> array[m.path_view, 'v_context_attempt_summary']) then
      bad := bad || format('public.%s does not read %s and v_context_attempt_summary', m.name, m.path_view);
    end if;
    if reads && array['v_course_attempt_summary', 'v_course_attempt_scoring', 'v_path_enrollments_expanded', 'courses'] then
      bad := bad || format('public.%s still reads an earlier source (it reads %s)', m.name, array_to_string(reads, ', '));
    end if;

    if exists (select 1 from pg_rewrite w
                 join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                 and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
                 join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
                where w.ev_class = to_regclass('public.' || m.name) and a.attname in ('status', 'pass_required')) then
      bad := bad || format('public.%s reads a column named status or pass_required', m.name);
    end if;
  end loop;

  -- the two question matviews (section 4): one of each name, a filled
  -- materialized view; its columns and types, context_kind last; exactly one
  -- index, unique, valid, on plain columns, whose key columns are course_id,
  -- context_kind and interaction_id (and rank); it reads course_attempts,
  -- course_versions and xapi_statements and nothing else; it reads the three
  -- columns of the attempt rule (is_revision, context_kind and status of
  -- course_attempts) and no column that says a result is done. No row is
  -- compared.
  for m in
    select * from (values
      ('mv_course_interaction_breakdown',
       'course_id uuid, interaction_id text, interaction_label text, total_responses bigint, '
       || 'distinct_learners bigint, correct_count bigint, incorrect_count bigint, correct_rate numeric, '
       || 'refreshed_at timestamp with time zone, context_kind text',
       'course_id,context_kind,interaction_id'),
      ('mv_course_interaction_top_wrong',
       'course_id uuid, interaction_id text, rank bigint, response text, freq bigint, '
       || 'refreshed_at timestamp with time zone, context_kind text',
       'course_id,context_kind,interaction_id,rank')
    ) as t(name, cols, key)
  loop
    select count(*) into n from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relname = m.name;
    if n <> 1 or not exists (select 1 from pg_class c
                              where c.oid = to_regclass('public.' || m.name) and c.relkind = 'm' and c.relispopulated) then
      bad := bad || format('public.%s: %s relation(s) of that name, not one filled materialized view', m.name, n);
      continue;
    end if;

    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.' || m.name) and a.attnum > 0 and not a.attisdropped;
    if v is distinct from m.cols then
      bad := bad || format('public.%s has the columns %s', m.name, coalesce(v, 'none'));
    end if;

    select string_agg(format('%s|%s|%s|%s|%s', ic.relname, i.indisunique::text, i.indisvalid::text,
                             (i.indexprs is null and i.indpred is null)::text,
                             (select string_agg(pg_get_indexdef(i.indexrelid, g.k, false), ',' order by g.k)
                                from generate_series(1, i.indnkeyatts) as g(k))), '; ')
      into v
      from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
     where i.indrelid = to_regclass('public.' || m.name);
    if v is distinct from format('%s_idx|true|true|true|%s', m.name, m.key) then
      bad := bad || format('public.%s: its indexes read %s, not the one unique index on %s', m.name, coalesce(v, 'none'), m.key);
    end if;

    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.' || m.name);
    if reads is distinct from array['course_attempts', 'course_versions', 'xapi_statements'] then
      bad := bad || format('public.%s reads %s, not exactly course_attempts, course_versions and xapi_statements',
                           m.name, array_to_string(reads, ', '));
    end if;

    select count(distinct a.attname) into n
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
      join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
     where w.ev_class = to_regclass('public.' || m.name)
       and d.refobjid = to_regclass('public.course_attempts')
       and a.attname in ('is_revision', 'context_kind', 'status');
    if n <> 3 then
      bad := bad || format('public.%s reads %s of the three columns of the attempt rule (is_revision, context_kind, status)', m.name, n);
    end if;

    if exists (select 1 from pg_rewrite w
                 join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                 and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
                 join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
                where w.ev_class = to_regclass('public.' || m.name)
                  and d.refobjid = to_regclass('public.course_attempts')
                  and a.attname in ('completion_status', 'success_status', 'completed_at', 'score')) then
      bad := bad || format('public.%s reads a column that says a result is done', m.name);
    end if;
  end loop;

  -- the privileges of the four matviews: the matrix, each privilege tested,
  -- true only for service_role select; and from the ACL, by grantee
  -- (privilege names as text): nothing for PUBLIC, anon or authenticated,
  -- and exactly SELECT for service_role. Only these four grantees are judged.
  for m in
    select o.obj, r.rol, p.priv
    from (values ('public.mv_path_enrollment_status'), ('public.mv_path_performance'),
                 ('public.mv_course_interaction_breakdown'), ('public.mv_course_interaction_top_wrong')) as o(obj)
    cross join (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(priv)
    where to_regclass(o.obj) is not null
      and has_table_privilege(r.rol, o.obj, p.priv) is distinct from (p.priv = 'select' and r.rol = 'service_role')
  loop
    bad := bad || format('%s: %s %s differs from the expectation', m.obj, m.rol, m.priv);
  end loop;
  for m in
    select o.obj, g.who,
           (select coalesce(string_agg(x.privilege_type, ',' order by x.privilege_type), '')
              from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
             where c.oid = to_regclass(o.obj)
               and x.grantee = case when g.who = 'PUBLIC' then 0::oid
                                    else (select ro.oid from pg_roles ro where ro.rolname = g.who) end) as privs
    from (values ('public.mv_path_enrollment_status'), ('public.mv_path_performance'),
                 ('public.mv_course_interaction_breakdown'), ('public.mv_course_interaction_top_wrong')) as o(obj)
    cross join (values ('PUBLIC'), ('anon'), ('authenticated'), ('service_role')) as g(who)
    where to_regclass(o.obj) is not null
  loop
    if m.privs is distinct from (case when m.who = 'service_role' then 'SELECT' else '' end) then
      bad := bad || format('%s: the ACL gives %s %s', m.obj, m.who, coalesce(nullif(m.privs, ''), 'nothing'));
    end if;
  end loop;

  if cardinality(bad) > 0 then
    raise exception '0109 after-check failed: %. Nothing changed.', array_to_string(bad, '; ')
      using hint = 'ADR 0024 step 21. The file rolled back whole; correct the cause and paste it again.';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
