-- ops/0109-reverse.sql — the reverse of 0109_product_reporting.sql (ADR 0024
-- step 61, with the note of 2026-11-16, S8). STAGING ONLY: on production
-- 0109 is never reversed once it holds a learner (step 61). Hand-apply in the
-- SQL editor with the role selector on postgres; never `supabase db push`
-- and never the Supabase CLI (the CLI is linked to production).
-- STATUS: DRAFT, it follows 0109's slices (slice 3 of 12).
--
-- WHEN: 0109 is on staging and has to come out (a defect in its objects). A
-- code rollback never needs this script: the phase 7 readers work on the
-- objects of a database without 0109 (code first, then the paste).
--
-- SAVE FIRST (read-only; the rows of the run log go with the table):
--   select * from public.report_refresh_log order by refreshed_at, view_name;
--   (download the result as CSV before the paste)
--
-- WHAT IT DOES, one transaction (grows with each slice of 0109):
--   (1) Refusals: none yet (nothing a drop or a restore could fail on); the
--       block prints what of 0109 is present and which definition each path
--       matview holds (0109's when it reads v_path_progress or
--       v_path_step_status, else the earlier one).
--   (2) Restores mv_path_enrollment_status from 0099 (section 3b) and
--       mv_path_performance from 0090 (section 4), each statement copied
--       without a change, with its unique index. When 0109 is whole, this
--       part also restores 0112's bodies of refresh_report_views() and
--       refresh_gamification_views() (never 0107's, never older ones), and
--       the definitions each other object 0109 recreates had on a database
--       at 0107 + 0112 + 0108 (from the 0099, 0090, 0031, 0035, 0073, 0087
--       and 0106 bodies), with their grants.
--   (3) Drops every object 0109 creates, each `if exists`:
--       v_individual_enrollment_status and report_refresh_log.
--
-- RE-PASTE. Idempotent: a second paste drops and creates the same two
-- matviews again and finds nothing else to drop.
--
-- Row writes: none but the rows of report_refresh_log, which go with the
-- table (save them first, above); the two restored matviews are filled from
-- the views at the paste (derived rows). Locks: ACCESS EXCLUSIVE on the two
-- dropped objects and on the two path matviews until commit; restoring the
-- matviews runs their queries once, with ACCESS SHARE on the relations they
-- read. lock_timeout 5 s: if a lock is not granted the whole script rolls
-- back; paste it again, clear of the staging crons and harness runs listed
-- in 0107's header.
--
-- Grants: the dropped objects take theirs with them. Each restored matview
-- ends with select for service_role and nothing for public, anon or
-- authenticated, which is what 0099 and 0090 state. Privileges other than
-- select that a project's default privileges gave anon or authenticated
-- when the matview was first created are not given back: none of them reads
-- the rows (insert, update, delete, truncate, references and trigger do not
-- apply to a materialized view, and maintain, on Postgres 17 and later,
-- allows only its upkeep, such as a refresh). The revoke names public,
-- anon, authenticated and service_role, so the end is the same under any
-- default privileges.

begin;

set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Refusals (none yet): what of 0109 is present
-- ---------------------------------------------------------------------------
do $$
declare
  v_names text;
  v_defs  text;
begin
  select string_agg(r, ', ' order by r) into v_names
    from unnest(array['public.report_refresh_log', 'public.v_individual_enrollment_status']) r
   where to_regclass(r) is not null;
  select string_agg(format('%s holds %s', m.name,
                           case
                             when to_regclass('public.' || m.name) is null then 'no definition (absent)'
                             when exists (select 1
                                            from pg_rewrite w
                                            join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                                            and d.refclassid = 'pg_class'::regclass
                                            join pg_class rc on rc.oid = d.refobjid
                                           where w.ev_class = to_regclass('public.' || m.name)
                                             and rc.relnamespace = 'public'::regnamespace
                                             and rc.relname in ('v_path_progress', 'v_path_step_status'))
                               then '0109''s definition'
                             else 'the earlier definition'
                           end), '; ' order by m.name)
    into v_defs
    from unnest(array['mv_path_enrollment_status', 'mv_path_performance']) as m(name);
  raise notice '0109 reverse: present before the drops: %. %.', coalesce(v_names, 'nothing of 0109'), v_defs;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Restores: the two path report matviews, from 0099 and 0090
-- ---------------------------------------------------------------------------
-- mv_path_enrollment_status: the 0099 statement (section 3b), copied without
-- a change.
drop materialized view if exists public.mv_path_enrollment_status;
create materialized view public.mv_path_enrollment_status as
with path_course_count as (
  select path_id, count(*) as total_courses
  from public.learning_path_courses
  group by path_id
),
user_path_progress as (
  select
    pe.path_id,
    pe.user_id,
    pcc.total_courses,
    count(distinct lpc.course_id) filter (
      where case when coalesce(c.pass_required, false)
                 then coalesce(s.official_status = 'passed', false)
                 else s.ever_completed end
    ) as completed_courses,
    bool_or(coalesce(s.live_attempt_count, 0) > 0) as any_attempt
  from public.v_path_enrollments_expanded pe
  join public.learning_path_courses lpc on lpc.path_id = pe.path_id
  join path_course_count pcc on pcc.path_id = pe.path_id
  join public.courses c on c.id = lpc.course_id
  left join public.v_course_attempt_summary s
    on s.course_id = lpc.course_id and s.user_id = pe.user_id
  group by pe.path_id, pe.user_id, pcc.total_courses
)
select
  path_id,
  count(distinct user_id) as total_enrolled,
  count(distinct user_id) filter (where completed_courses >= total_courses) as completed,
  count(distinct user_id) filter (where any_attempt and completed_courses < total_courses) as in_progress,
  count(distinct user_id) filter (where not any_attempt) as not_started,
  now() as refreshed_at
from user_path_progress
group by path_id;
create unique index mv_path_enrollment_status_idx
  on public.mv_path_enrollment_status (path_id);
revoke all on public.mv_path_enrollment_status from public, anon, authenticated, service_role;
grant select on public.mv_path_enrollment_status to service_role;

-- mv_path_performance: the 0090 statement (section 4), copied without a
-- change.
drop materialized view if exists public.mv_path_performance;
create materialized view public.mv_path_performance as
with path_user_summary as (
  select
    pe.path_id,
    pe.user_id,
    avg(s.official_score) as user_avg_score,
    sum(s.total_time_seconds) as user_total_time,
    bool_and(coalesce(s.official_status = 'passed', false)) as all_passed,
    bool_or(coalesce(s.official_status = 'failed', false)) as any_failed,
    count(distinct case when s.ever_completed then s.course_id end) as completed_courses,
    (select count(*) from public.learning_path_courses where path_id = pe.path_id) as total_courses
  from public.v_path_enrollments_expanded pe
  join public.learning_path_courses lpc on lpc.path_id = pe.path_id
  left join public.v_course_attempt_summary s
    on s.course_id = lpc.course_id and s.user_id = pe.user_id
  group by pe.path_id, pe.user_id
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
revoke all on public.mv_path_performance from public, anon, authenticated, service_role;
grant select on public.mv_path_performance to service_role;

-- ---------------------------------------------------------------------------
-- 3. Drops
-- ---------------------------------------------------------------------------
drop view if exists public.v_individual_enrollment_status;
drop table if exists public.report_refresh_log;

-- ---------------------------------------------------------------------------
-- 4. After-check
-- ---------------------------------------------------------------------------
do $$
declare
  bad   text[] := '{}';
  m     record;
  reads text[];
begin
  if to_regclass('public.v_individual_enrollment_status') is not null
     or to_regclass('public.report_refresh_log') is not null then
    bad := bad || 'an object of 0109 is still present'::text;
  end if;

  -- each path matview exists, is filled, holds the earlier definition (it
  -- reads v_path_enrollments_expanded and v_course_attempt_summary, not
  -- v_path_progress or v_path_step_status), and among PUBLIC, anon,
  -- authenticated and service_role only service_role holds a privilege:
  -- select
  for m in select unnest(array['mv_path_enrollment_status', 'mv_path_performance']) as name loop
    if not exists (select 1 from pg_class c
                    where c.oid = to_regclass('public.' || m.name) and c.relkind = 'm' and c.relispopulated) then
      bad := bad || format('public.%s is not a filled materialized view', m.name);
      continue;
    end if;
    select coalesce(array_agg(distinct rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.' || m.name);
    if not (reads @> array['v_path_enrollments_expanded', 'v_course_attempt_summary'])
       or reads && array['v_path_progress', 'v_path_step_status'] then
      bad := bad || format('public.%s reads %s, not the earlier definition', m.name, array_to_string(reads, ', '));
    end if;
    if exists (select 1
                 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
                where c.oid = to_regclass('public.' || m.name)
                  and (x.grantee = 0
                       or x.grantee in (select ro.oid from pg_roles ro where ro.rolname in ('anon', 'authenticated'))
                       or (x.grantee in (select ro.oid from pg_roles ro where ro.rolname = 'service_role')
                           and x.privilege_type <> 'SELECT')))
       or not exists (select 1
                        from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
                       where c.oid = to_regclass('public.' || m.name)
                         and x.grantee in (select ro.oid from pg_roles ro where ro.rolname = 'service_role')
                         and x.privilege_type = 'SELECT') then
      bad := bad || format('public.%s: its privileges for PUBLIC, anon, authenticated and service_role are not select for service_role only', m.name);
    end if;
  end loop;

  if cardinality(bad) > 0 then
    raise exception '0109 reverse after-check failed: %. Nothing changed.', array_to_string(bad, '; ');
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
