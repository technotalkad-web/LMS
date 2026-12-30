-- ops/0109-reverse.sql — the reverse of 0109_product_reporting.sql (ADR 0024
-- step 61, with the note of 2026-11-16, S8). STAGING ONLY: on production
-- 0109 is never reversed once it holds a learner (step 61). Hand-apply in the
-- SQL editor with the role selector on postgres; never `supabase db push`
-- and never the Supabase CLI (the CLI is linked to production).
-- STATUS: complete; it reverses the whole of 0109.
--
-- WHEN: 0109 is on staging and has to come out (a defect in its objects). A
-- code rollback never needs this script: the phase 7 readers work on the
-- objects of a database without 0109 (code first, then the paste).
--
-- SAVE FIRST (read-only; the rows of the run log and of the Overview's daily
-- counts go with their tables):
--   select * from public.report_refresh_log order by refreshed_at, view_name;
--   select * from public.product_metrics_daily order by organization_id, snapshot_date, product_kind, instance_id;
--   (download each result as CSV before the paste)
--
-- WHAT IT DOES, one transaction:
--   (1) Refuses, and changes nothing, while 0122's one-pass scoring views are
--       not in place: this script ends at the state from before 0109, which
--       holds 0122, and the six matviews it fills read those views. Paste
--       0122 again first. Nothing else is refused (nothing else a drop or a
--       restore could fail on). Then the
--       block prints what of 0109 is present and which definition each path
--       matview holds (0109's when it reads v_path_progress or
--       v_path_step_status, else the earlier one), which definition each
--       question matview holds (0109's when it has a column context_kind,
--       else the earlier one), which definition each leaderboard matview
--       holds (0109's when it reads v_context_attempt_summary, else the
--       earlier one), which definition attention_overdue_count(uuid)
--       holds (0109's when its body reads v_individual_enrollment_status,
--       else the earlier one), which definition v_path_step_status holds
--       (0109's when its text holds offset 0, else the earlier one), which
--       definition v_course_feedback_responses
--       holds (0109's when it has a column context_kind, else the earlier
--       one), which definition each refresh function holds (0109's when its
--       body writes report_refresh_log or calls refresh_report_views_part,
--       else the earlier one), and whether
--       course_feedback_summary(uuid, text, uuid) is present. The journey SQL's five objects (journey_enrollment_state,
--       v_journey_progress, mv_journey_progress, mv_journey_enrollment_status and
--       journey_day_funnel_svc) and the seven Overview objects
--       (product_metrics_daily, v_product_enrollments, mv_product_dashboard,
--       mv_product_dashboard_agg, overview_unique_learners,
--       snapshot_product_metrics and product_metrics_daily_append_only) are
--       in its list of what is present, and it prints how many rows
--       product_metrics_daily holds.
--   (2) Restores mv_path_enrollment_status from 0099 (section 3b),
--       mv_path_performance from 0090 (section 4),
--       mv_course_interaction_breakdown from 0031 (section 6),
--       mv_course_interaction_top_wrong from 0035, and mv_leaderboard and
--       mv_learner_metrics from 0073 (section 6), each statement copied
--       without a change, with its unique index; and
--       attention_overdue_count(uuid) from 0087, the statement and its two
--       grants copied without a change, with its comment set back to null,
--       before part (3) drops the view the 0109 body reads. It restores
--       v_path_step_status from 0107 (section 4f), the statement, option,
--       comment and grants copied without a change. It drops
--       v_course_feedback_responses and creates it from 0106, and restores
--       course_feedback_summary(uuid) from 0106, each statement, comment and
--       grant copied without a change. It restores
--       refresh_report_views() and refresh_gamification_views() from 0112
--       (never 0107's bodies, never older ones), each statement, comment and
--       grant copied without a change, before part (3) drops the matviews,
--       the snapshot, the run log and refresh_report_views_part(integer),
--       which the 0109 bodies name. So every object
--       0109 recreates ends with the definition it had on a database at
--       0107 + 0112 + 0108.
--   (3) Drops every object 0109 creates, each `if exists`, none with
--       cascade: first the time zone guard of gamification_settings, its
--       trigger and then its function (every stored value stays), and
--       learning_path_complete_finished(uuid) (the path
--       completions and claims it wrote stay, as ADR 0024 step 14 never
--       undoes a completion), and refresh_report_views_part(integer); then the Overview objects, in the order their dependants
--       require (snapshot_product_metrics(), overview_unique_learners(uuid),
--       mv_product_dashboard_agg, mv_product_dashboard,
--       v_product_enrollments, product_metrics_daily, whose drop takes its
--       trigger, its access rule, its constraints and its index, and
--       product_metrics_daily_append_only()); then the journey SQL, in the
--       order its dependants require (mv_journey_enrollment_status, mv_journey_progress,
--       v_journey_progress, journey_enrollment_state(uuid),
--       journey_day_funnel_svc(uuid, uuid)); then
--       course_feedback_summary(uuid, text, uuid), mv_product_leaderboard,
--       v_individual_enrollment_status and report_refresh_log. The Overview
--       objects and the journey SQL have no earlier definition to restore,
--       and journey_day_funnel(uuid) of 0059, which 0109 never touches,
--       stays.
--
-- RE-PASTE. Idempotent: a second paste drops and creates the same six
-- matviews again and finds nothing else to drop. It replaces
-- attention_overdue_count(uuid) again with the same statement, grants and
-- null comment, and v_path_step_status again with 0107's. It drops and
-- creates v_course_feedback_responses again and
-- replaces course_feedback_summary(uuid) again with the same statements,
-- comments and grants. It replaces the two refresh functions again with the
-- same statements, comments and grants. The seven Overview drops, the
-- journey SQL's five and the drop of refresh_report_views_part(integer) find
-- nothing the second time.
--
-- Row writes: none but the rows of report_refresh_log and of
-- product_metrics_daily, which go with their tables (save them first,
-- above); the six restored matviews are filled at the paste (derived rows).
-- Dropping the time zone guard's trigger takes ACCESS EXCLUSIVE on
-- public.gamification_settings until the commit: a read of the settings waits.
-- Dropping product_metrics_daily removes its foreign key, which takes
-- ACCESS EXCLUSIVE on public.organizations until the commit: every read of
-- an organisation, and so nearly every page, waits until then, and a read
-- that holds the table makes the paste wait up to 5 s and roll back. Locks:
-- ACCESS EXCLUSIVE on the three dropped
-- objects, on the two path matviews, on the two question matviews and on
-- the two leaderboard matviews until commit; restoring the matviews runs
-- their queries once, with ACCESS SHARE on the relations they read, and the
-- two question matviews scan public.xapi_statements once each. The question
-- matviews have page readers: a page read waits until the commit. The two
-- leaderboard matviews have readers on learner pages (the leaderboard page,
-- the Verticals board and the dashboard strip, whose get_my_gamification
-- reads mv_leaderboard on every dashboard load): a read waits until the
-- commit, and a 15-minute refresh that holds one makes the paste wait up to
-- 5 s and roll back. ACCESS EXCLUSIVE on v_path_step_status from its restore
-- to the commit: a launch inside a learning path and a result that arrives
-- wait. ACCESS EXCLUSIVE on v_course_feedback_responses from
-- its drop to the commit; a read of the Learner feedback section waits.
-- Dropping the journey SQL takes ACCESS EXCLUSIVE on its view and matview
-- until commit; no page reads them. Dropping the Overview objects takes
-- ACCESS EXCLUSIVE on their table, view and two matviews until commit; no
-- page reads them. Replacing the two refresh functions locks no table; a
-- nightly or 15-minute run that is still going holds locks on the matviews
-- it refreshed, so paste between two runs.
-- lock_timeout 5 s: if a lock is not granted the whole
-- script rolls back; paste it again, clear of the staging crons and harness
-- runs listed in 0107's header.
--
-- Grants: the dropped objects take theirs with them. Each restored matview
-- ends with select for service_role and nothing for public, anon or
-- authenticated, which is what 0099 and 0090 state for the path matviews
-- and 0049 for the question matviews. Privileges other than
-- select that a project's default privileges gave anon or authenticated
-- when the matview was first created are not given back: none of them reads
-- the rows (insert, update, delete, truncate, references and trigger do not
-- apply to a materialized view, and maintain, on Postgres 17 and later,
-- allows only its upkeep, such as a refresh). The revoke names public,
-- anon, authenticated and service_role, so the end is the same under any
-- default privileges. 0073 states select for service_role and nothing for
-- anon or authenticated on the two leaderboard matviews. Where a project's
-- default privileges had given service_role more than select on them, that
-- is not given back; the service role only reads them.
-- attention_overdue_count(uuid) ends with execute for service_role and
-- nothing for public, anon or authenticated, which is what 0087 states.
-- v_path_step_status ends with select for authenticated and service_role and
-- nothing for public or anon, which is what 0107 states.
-- v_course_feedback_responses ends with select for service_role and
-- course_feedback_summary(uuid) with execute for service_role, and nothing
-- for public, anon or authenticated on either, which is what 0106 states.
-- refresh_report_views() and refresh_gamification_views() end with execute
-- for service_role and nothing for public, anon or authenticated, which is
-- what 0112 states.
-- The journey SQL's five objects, the seven Overview objects,
-- refresh_report_views_part(integer) and
-- learning_path_complete_finished(uuid) take their grants with them.

begin;

set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Refusal: 0122's one-pass views; then what of 0109 is present
-- ---------------------------------------------------------------------------
do $$
declare
  v_names text;
  v_defs  text;
  v_rows  bigint;
begin
  -- 0122, read as 0109's own section 0 reads it: null-safe, a missing view
  -- reads as not in place
  select string_agg(v, ', ' order by v) into v_names
    from unnest(array['v_context_attempt_scoring', 'v_course_attempt_scoring']) v
   where coalesce(position('is_official' in pg_get_viewdef(to_regclass('public.' || v))), 0) = 0;
  if v_names is not null then
    raise exception '0109 reverse refused: 0122 is not applied (not in one pass: %). Nothing changed.', v_names
      using hint = 'ADR 0024 step 9: paste 0122_scoring_one_pass.sql first (it changes no row), then this script again.';
  end if;

  select string_agg(r, ', ' order by r) into v_names
    from unnest(array['public.report_refresh_log', 'public.v_individual_enrollment_status',
                      'public.mv_product_leaderboard', 'public.course_feedback_summary(uuid, text, uuid)',
                      'public.journey_enrollment_state(uuid)', 'public.v_journey_progress',
                      'public.mv_journey_progress',
                      'public.mv_journey_enrollment_status', 'public.journey_day_funnel_svc(uuid, uuid)',
                      'public.product_metrics_daily', 'public.v_product_enrollments',
                      'public.mv_product_dashboard', 'public.mv_product_dashboard_agg',
                      'public.overview_unique_learners(uuid)', 'public.snapshot_product_metrics()',
                      'public.product_metrics_daily_append_only()',
                      'public.learning_path_complete_finished(uuid)',
                      'public.refresh_report_views_part(integer)',
                      'public.gamification_settings_timezone_guard()']) r
   where case when r like '%(%' then to_regprocedure(r) is not null else to_regclass(r) is not null end;
  -- the daily counts go with the table: say how many (dynamic SQL, so the
  -- block also runs once the table is gone)
  if to_regclass('public.product_metrics_daily') is not null then
    execute 'select count(*) from public.product_metrics_daily' into v_rows;
  end if;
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
  select v_defs || '; ' || string_agg(format('%s holds %s', m.name,
                                             case
                                               when to_regclass('public.' || m.name) is null then 'no definition (absent)'
                                               when exists (select 1 from pg_attribute a
                                                             where a.attrelid = to_regclass('public.' || m.name)
                                                               and a.attname = 'context_kind' and not a.attisdropped)
                                                 then '0109''s definition'
                                               else 'the earlier definition'
                                             end), '; ' order by m.name)
    into v_defs
    from unnest(array['mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong']) as m(name);
  select v_defs || '; ' || string_agg(format('%s holds %s', m.name,
                                             case
                                               when to_regclass('public.' || m.name) is null then 'no definition (absent)'
                                               when exists (select 1
                                                              from pg_rewrite w
                                                              join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                                                              and d.refclassid = 'pg_class'::regclass
                                                              join pg_class rc on rc.oid = d.refobjid
                                                             where w.ev_class = to_regclass('public.' || m.name)
                                                               and rc.relnamespace = 'public'::regnamespace
                                                               and rc.relname = 'v_context_attempt_summary')
                                                 then '0109''s definition'
                                               else 'the earlier definition'
                                             end), '; ' order by m.name)
    into v_defs
    from unnest(array['mv_leaderboard', 'mv_learner_metrics']) as m(name);
  select v_defs || '; ' || format('attention_overdue_count holds %s',
                                  case
                                    when to_regprocedure('public.attention_overdue_count(uuid)') is null
                                      then 'no definition (absent)'
                                    when exists (select 1 from pg_proc p
                                                  where p.oid = to_regprocedure('public.attention_overdue_count(uuid)')
                                                    and position('v_individual_enrollment_status' in p.prosrc) > 0)
                                      then '0109''s definition'
                                    else 'the earlier definition'
                                  end)
    into v_defs;
  select v_defs || '; ' || format('v_path_step_status holds %s',
                                  case
                                    when to_regclass('public.v_path_step_status') is null
                                      then 'no definition (absent)'
                                    when pg_get_viewdef(to_regclass('public.v_path_step_status')) ~* 'offset 0'
                                      then '0109''s definition'
                                    else 'the earlier definition'
                                  end)
    into v_defs;
  select v_defs || '; ' || format('v_course_feedback_responses holds %s',
                                  case
                                    when to_regclass('public.v_course_feedback_responses') is null
                                      then 'no definition (absent)'
                                    when exists (select 1 from pg_attribute a
                                                  where a.attrelid = to_regclass('public.v_course_feedback_responses')
                                                    and a.attname = 'context_kind' and not a.attisdropped)
                                      then '0109''s definition'
                                    else 'the earlier definition'
                                  end)
    into v_defs;
  select v_defs || '; ' || string_agg(format('%s holds %s', m.name,
                                             case
                                               when to_regprocedure('public.' || m.name || '()') is null
                                                 then 'no definition (absent)'
                                               when exists (select 1 from pg_proc p
                                                             where p.oid = to_regprocedure('public.' || m.name || '()')
                                                               and p.prosrc ~ '(report_refresh_log|refresh_report_views_part)')
                                                 then '0109''s definition'
                                               else 'the earlier definition'
                                             end), '; ' order by m.name)
    into v_defs
    from unnest(array['refresh_gamification_views', 'refresh_report_views']) as m(name);
  raise notice '0109 reverse: present before the drops: %. %. product_metrics_daily holds %.',
    coalesce(v_names, 'nothing of 0109'), v_defs, coalesce(v_rows::text || ' row(s)', 'no table');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Restores: the two path report matviews, from 0099 and 0090, the two
-- question matviews, from 0031 and 0035, the two leaderboard matviews, from
-- 0073, the Attention Center's overdue count, from 0087, the path steps
-- view, from 0107, the Learner feedback view and its summary, from 0106, and
-- the two refresh functions, from 0112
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

-- mv_course_interaction_breakdown: the 0031 statement (section 6) and its
-- unique index, copied without a change, and mv_course_interaction_top_wrong:
-- the 0035 statement and its unique index, copied without a change. Their
-- "if not exists" is the source's own text and can skip nothing here,
-- because the drop comes first in the same transaction. The privileges are
-- those 0049 states: select for service_role only.
drop materialized view if exists public.mv_course_interaction_breakdown;
create materialized view if not exists public.mv_course_interaction_breakdown as
with answered as (
  select
    cv.course_id,
    -- The xAPI object id is the question/activity identifier the authoring
    -- tool stamps. Used as the stable group key.
    s.raw->'object'->>'id' as interaction_id,
    s.raw->'object'->'definition'->'name'->>'en-US' as interaction_label,
    ca.user_id,
    (s.raw->'result'->>'success')::boolean as success,
    s.raw->'result'->>'response' as response,
    s.stored
  from public.xapi_statements s
  join public.course_attempts ca on ca.id = s.attempt_id
  join public.course_versions cv on cv.id = ca.course_version_id
  where s.verb in (
    'http://adlnet.gov/expapi/verbs/answered',
    'answered'
  )
    and s.raw->'object'->>'id' is not null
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
  now() as refreshed_at
from answered
group by course_id, interaction_id;
create unique index if not exists mv_course_interaction_breakdown_idx
  on public.mv_course_interaction_breakdown (course_id, interaction_id);
revoke all on public.mv_course_interaction_breakdown from public, anon, authenticated, service_role;
grant select on public.mv_course_interaction_breakdown to service_role;

drop materialized view if exists public.mv_course_interaction_top_wrong;
create materialized view if not exists public.mv_course_interaction_top_wrong as
with wrong_responses as (
  select
    cv.course_id,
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
    -- success must be explicitly false. NULL / missing means the AU
    -- didn't report pass/fail (e.g. open-ended), so we can't classify.
    and (s.raw->'result'->>'success')::boolean is false
    and s.raw->'result'->>'response' is not null
    and length(s.raw->'result'->>'response') > 0
),
counted as (
  select
    course_id,
    interaction_id,
    response,
    count(*) as freq
  from wrong_responses
  group by course_id, interaction_id, response
),
ranked as (
  select
    course_id,
    interaction_id,
    response,
    freq,
    row_number() over (
      partition by course_id, interaction_id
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
  now() as refreshed_at
from ranked
where rank <= 3;
create unique index if not exists mv_course_interaction_top_wrong_idx
  on public.mv_course_interaction_top_wrong (course_id, interaction_id, rank);
revoke all on public.mv_course_interaction_top_wrong from public, anon, authenticated, service_role;
grant select on public.mv_course_interaction_top_wrong to service_role;

-- mv_leaderboard and mv_learner_metrics: the 0073 statements (section 6)
-- and their unique indexes, copied without a change (never 0053's or 0056's
-- older ones). The privileges are those 0073 states: select for
-- service_role only.
drop materialized view if exists public.mv_leaderboard;
create materialized view public.mv_leaderboard as
with settings as (
  select organization_id, allow_opt_out from public.gamification_settings
),
xp_windows as (
  select e.organization_id, e.user_id,
    coalesce(sum(e.xp) filter (where e.created_at >= now() - interval '30 days'), 0) as xp_30d,
    coalesce(sum(e.xp) filter (where e.created_at >= now() - interval '60 days'
                                 and e.created_at <  now() - interval '30 days'), 0) as xp_prev_30d,
    count(*) filter (where e.rule = 'daily_activity'
                       and e.created_at >= now() - interval '30 days') as active_days_30d,
    max(e.created_at) as last_event_at
  from public.xp_events e
  group by 1, 2
),
scores as (
  -- Official score per completed course, scoped to the course's own org.
  select c.organization_id, s.user_id,
    avg(s.official_score) filter (where s.ever_completed) as avg_score
  from public.v_course_attempt_summary s
  join public.courses c on c.id = s.course_id
  group by 1, 2
),
badge_counts as (
  select organization_id, user_id, count(*) as badges_count
  from public.user_badges where revoked_at is null
  group by 1, 2
),
base as (
  select
    ug.organization_id, ug.user_id,
    p.first_name, p.last_name, p.email, p.avatar_url,
    ug.total_xp, ug.current_level, ug.current_streak_days, ug.longest_streak_days,
    ug.courses_completed,
    coalesce(b.badges_count, 0) as badges_count,
    coalesce(w.xp_30d, 0) as xp_30d,
    coalesce(w.xp_prev_30d, 0) as xp_prev_30d,
    coalesce(w.active_days_30d, 0) as active_days_30d,
    sc.avg_score,
    w.last_event_at,
    (ug.opted_out and coalesce(s.allow_opt_out, true)) as hidden
  from public.user_gamification ug
  join public.profiles p on p.id = ug.user_id
  left join settings s on s.organization_id = ug.organization_id
  left join xp_windows w
    on w.organization_id = ug.organization_id and w.user_id = ug.user_id
  left join scores sc
    on sc.organization_id = ug.organization_id and sc.user_id = ug.user_id
  left join badge_counts b
    on b.organization_id = ug.organization_id and b.user_id = ug.user_id
)
select
  base.*,
  case when hidden then null else
    rank() over (partition by organization_id, hidden
      order by total_xp desc, courses_completed desc, last_event_at asc nulls last, user_id)
  end as rank_overall,
  case when hidden then null else
    rank() over (partition by organization_id, hidden
      order by active_days_30d desc, xp_30d desc, user_id)
  end as rank_most_active,
  case when hidden or avg_score is null then null else
    rank() over (partition by organization_id, hidden, (avg_score is null)
      order by avg_score desc nulls last, courses_completed desc, user_id)
  end as rank_highest_scorer,
  case when hidden or xp_prev_30d < 50 then null else
    rank() over (partition by organization_id, hidden, (xp_prev_30d >= 50)
      order by (xp_30d - xp_prev_30d) desc, xp_30d desc, user_id)
  end as rank_most_improved,
  case when hidden then null else
    rank() over (partition by organization_id, hidden
      order by current_streak_days desc, longest_streak_days desc, user_id)
  end as rank_longest_streak,
  now() as refreshed_at
from base;
create unique index mv_leaderboard_idx on public.mv_leaderboard (organization_id, user_id);
revoke all on public.mv_leaderboard from public, anon, authenticated, service_role;
grant select on public.mv_leaderboard to service_role;

drop materialized view if exists public.mv_learner_metrics;
create materialized view public.mv_learner_metrics as
with ent as (
  select c.organization_id, e.course_id, e.user_id
  from public.v_course_enrollments_expanded e
  join public.courses c on c.id = e.course_id and c.is_active
  union
  select c.organization_id, lpc.course_id, pe.user_id
  from public.v_path_enrollments_expanded pe
  join public.learning_path_courses lpc on lpc.path_id = pe.path_id
  join public.courses c on c.id = lpc.course_id and c.is_active
),
done as (
  select distinct cv.course_id, ca.user_id
  from public.course_attempts ca
  join public.course_versions cv on cv.id = ca.course_version_id
  where ca.completion_status = 'completed' or ca.success_status = 'passed'
)
select
  om.organization_id,
  om.user_id,
  count(distinct ent.course_id)::int as courses_assigned,
  count(distinct ent.course_id) filter (where d.user_id is not null)::int as courses_completed,
  avg(s.official_score) filter (where s.official_score is not null)::numeric(6, 4) as avg_score,
  now() as refreshed_at
from public.organization_members om
left join ent
  on ent.organization_id = om.organization_id and ent.user_id = om.user_id
left join done d
  on d.user_id = om.user_id and d.course_id = ent.course_id
left join public.v_course_attempt_summary s
  on s.user_id = om.user_id and s.course_id = ent.course_id
group by om.organization_id, om.user_id;
create unique index mv_learner_metrics_idx
  on public.mv_learner_metrics (organization_id, user_id);
revoke all on public.mv_learner_metrics from public, anon, authenticated, service_role;
grant select on public.mv_learner_metrics to service_role;

-- attention_overdue_count(uuid): the 0087 statement and its two grants,
-- copied without a change (the round trip compares the stored body, so the
-- copy keeps every character and line break). 0087 gave the function no
-- comment, so the comment 0109 adds is set back to null. This comes before
-- part 3, which drops the view the 0109 body reads.
create or replace function public.attention_overdue_count(p_org uuid)
returns table (overdue_count integer, latest_due timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  with expanded as (
    select ca.course_id, m.user_id, min(ca.due_at) as due_at
      from public.course_assignments ca
      join public.organization_members m
        on m.organization_id = ca.organization_id
       and m.status = 'active'
       and (
            ca.assignee_type = 'org'
         or (ca.assignee_type = 'user' and ca.user_id = m.user_id)
         or (ca.assignee_type = 'team' and exists (
               select 1 from public.team_members tm
                where tm.team_id = ca.team_id and tm.user_id = m.user_id))
       )
     where ca.organization_id = p_org
       and ca.due_at is not null
       and ca.due_at < now()
     group by ca.course_id, m.user_id
  ),
  outstanding as (
    select e.due_at
      from expanded e
     where not exists (
            select 1
              from public.course_attempts a
              join public.course_versions v on v.id = a.course_version_id
             where v.course_id = e.course_id
               and a.user_id = e.user_id
               and (a.completion_status = 'completed' or a.success_status = 'passed')
           )
  )
  select coalesce(count(*), 0)::int as overdue_count, max(due_at) as latest_due
    from outstanding;
$$;

revoke all on function public.attention_overdue_count(uuid) from public, anon, authenticated;
grant execute on function public.attention_overdue_count(uuid) to service_role;
comment on function public.attention_overdue_count(uuid) is null;

-- v_path_step_status: 0107's statement (section 4f), its option, comment,
-- revoke and grant, copied without a change. 0109 replaced it in place with
-- the same columns and rows, so a create or replace takes it back and the
-- views and functions that read it stay.
create or replace view public.v_path_step_status with (security_invoker = on) as
select
  pe.path_id,
  pe.user_id,
  lpc.course_id,
  lp.organization_id,
  lpc.step_number,
  lpc.release_at,
  r.pass_required,
  (r.passed_by_rule or f.done_at is not null) as passed_ever,
  r.passed_by_rule,
  f.done_at as done_recorded_at,
  s.official_status as latest_result,
  s.official_score as latest_score,
  (r.passed_by_rule or f.done_at is not null) as done,
  s.official_attempt_id,
  coalesce(a.retake_live, false) as retake_live,
  (not (r.passed_by_rule or f.done_at is not null)
   and coalesce(s.official_status = 'failed', false)
   and not coalesce(a.retake_live, false)) as failed,
  coalesce(a.open_attempt, false) as open_attempt,
  coalesce(s.passed_in_window, false) as passed_in_window
from public.v_path_enrollments_expanded pe
join public.learning_paths lp on lp.id = pe.path_id
join public.learning_path_courses lpc on lpc.path_id = pe.path_id
join public.courses c on c.id = lpc.course_id
left join public.v_context_attempt_summary s
  on s.course_id = lpc.course_id
 and s.user_id = pe.user_id
 and s.context_key = 'path:' || pe.path_id::text
left join public.learning_path_step_completions f
  on f.path_id = pe.path_id
 and f.user_id = pe.user_id
 and f.course_id = lpc.course_id
cross join lateral (
  select
    coalesce(lpc.pass_required, c.pass_required) as pass_required,
    case when coalesce(lpc.pass_required, c.pass_required)
         then coalesce(s.passed_in_window, false)
         else coalesce(s.scored_attempts, 0) > 0
    end as passed_by_rule
) r
cross join lateral (
  select
    bool_or(ca.completion_status is distinct from 'completed'
            and ca.success_status is distinct from 'passed'
            and exists (
              select 1 from public.attempt_requests ar
               where ar.used_attempt_id = ca.id
                 and ar.status = 'approved'
            )) as retake_live,
    bool_or(true) as open_attempt
  from public.course_attempts ca
  join public.course_versions cv on cv.id = ca.course_version_id
  where ca.user_id = pe.user_id
    and cv.course_id = lpc.course_id
    and ca.context_key = 'path:' || pe.path_id::text
    and ca.status = 'in_progress'
    and not ca.is_revision
) a;

alter view public.v_path_step_status set (security_invoker = on);

comment on view public.v_path_step_status is
  'One row per (path, enrolled learner, step) (ADR 0024 steps 9 and 44; build notes N10, N12, O1-d): the step''s resolved pass rule and its done (passed_ever = passed_by_rule or a stored step fact), with the standing official result in path:P, a live granted retake, failed and an open attempt; passed_in_window last (note of 2026-11-14, O4-b): some row of the scored window passed, whatever the rule.';

revoke all on public.v_path_step_status from public, anon, authenticated, service_role;
grant select on public.v_path_step_status to authenticated, service_role;

-- v_course_feedback_responses and course_feedback_summary(uuid): 0106's
-- statements, comments and grants, copied without a change (the round trip
-- compares the view's definition and the function's stored body, so the
-- copy keeps every character and line break). The view is dropped first:
-- a view cannot lose columns, so a create or replace cannot take back the
-- four 0109 appended. No object depends on it (the functions' bodies are
-- text). It comes before the function, because the restored body is
-- checked against the view when it is created. The three-argument form,
-- whose body reads 0109's columns, is dropped in part 3.
drop view if exists public.v_course_feedback_responses;

create or replace view public.v_course_feedback_responses with (security_invoker = on) as
select
  s.id                                                   as statement_row_id,
  s.statement_id,
  s.attempt_id,
  ca.user_id,
  ca.organization_id,
  cv.course_id,
  ca.course_version_id,
  cv.package_id,
  cp.language                                            as slot_language,
  cp.display_name                                        as slot_display_name,
  p.email,
  p.first_name,
  p.last_name,
  m.employee_id,
  s.stored,
  nullif(s.raw->>'timestamp', '')                        as responded_at,
  s.raw->'object'->>'id'                                 as interaction_id,
  s.raw->'object'->'definition'->>'interactionType'      as interaction_type,
  s.raw->'object'->'definition'->'description'           as question,
  s.raw->'object'->'definition'->'name'                  as question_name,
  s.raw->'object'->'definition'->'scale'                 as scale,
  s.raw->'object'->'definition'->'choices'               as choices,
  s.raw->'result'->>'response'                           as response,
  coalesce(
    s.raw->'result'->'extensions'->'https://ambak.com/xapi/ext/question/unanswered' = to_jsonb(true),
    false)                                               as unanswered,
  row_number() over (
    partition by cv.course_id, ca.user_id, s.raw->'object'->>'id'
    order by s.stored desc, s.id desc
  ) = 1                                                  as is_latest
from public.xapi_statements s
join public.course_attempts ca on ca.id = s.attempt_id
join public.course_versions cv on cv.id = ca.course_version_id
left join public.course_packages cp on cp.id = cv.package_id
left join public.profiles p on p.id = ca.user_id
left join public.organization_members m
  on m.organization_id = ca.organization_id and m.user_id = ca.user_id
where s.verb in ('http://adlnet.gov/expapi/verbs/responded', 'responded')
  and s.raw->'object'->>'id' is not null
  and ca.is_revision = false
  and ca.is_preview = false
  and ca.status is distinct from 'abandoned';

alter view public.v_course_feedback_responses set (security_invoker = on);

comment on view public.v_course_feedback_responses is
  'Eligible learner feedback statements with the learner''s profile (ADR 0021): read by the service role only, behind canManage; never written.';

revoke all on public.v_course_feedback_responses from public, anon, authenticated, service_role;
grant select on public.v_course_feedback_responses to service_role;

create or replace function public.course_feedback_summary(p_course_id uuid)
returns table (
  interaction_id   text,
  interaction_type text,
  response         text,
  learners         bigint,
  responses        bigint,
  first_at         timestamptz,
  last_at          timestamptz,
  question         jsonb,
  question_name    jsonb,
  scale            jsonb,
  choices          jsonb,
  slot_languages   text[]
)
language sql
stable
security invoker
set search_path = public
as $$
  with eligible as (
    select v.*
    from public.v_course_feedback_responses v
    where v.course_id = p_course_id
  ),
  totals as (
    select e.interaction_id, count(*) as responses
    from eligible e
    group by e.interaction_id
  ),
  newest as (
    select distinct on (e.interaction_id)
      e.interaction_id, e.question, e.question_name, e.scale, e.choices
    from eligible e
    order by e.interaction_id, e.stored desc, e.statement_row_id desc
  ),
  latest as (
    select
      e.interaction_id,
      coalesce(e.interaction_type, 'other') as interaction_type,
      case
        when e.response is null then null
        when e.interaction_type in ('long-fill-in', 'fill-in') then '__text__'
        else e.response
      end as bucket,
      e.user_id,
      e.stored,
      e.slot_language
    from eligible e
    where e.is_latest
  )
  select
    l.interaction_id,
    l.interaction_type,
    l.bucket                                    as response,
    count(*)::bigint                            as learners,
    t.responses::bigint                         as responses,
    min(l.stored)                               as first_at,
    max(l.stored)                               as last_at,
    n.question,
    n.question_name,
    n.scale,
    n.choices,
    coalesce(
      array_agg(distinct l.slot_language) filter (where l.slot_language is not null),
      '{}'::text[])                             as slot_languages
  from latest l
  join totals t on t.interaction_id = l.interaction_id
  join newest n on n.interaction_id = l.interaction_id
  group by l.interaction_id, l.interaction_type, l.bucket, t.responses,
           n.question, n.question_name, n.scale, n.choices
  order by l.interaction_id, l.bucket;
$$;

comment on function public.course_feedback_summary(uuid) is
  'Learner feedback figures per question and bucket for one course (ADR 0021); service role only, behind canManage; KIVO comments (long-fill-in, fill-in) are bucketed as __text__, never carried as text.';

revoke all on function public.course_feedback_summary(uuid) from public, anon, authenticated, service_role;
grant execute on function public.course_feedback_summary(uuid) to service_role;

-- the two refresh functions, 0112's statements: from here on they name none
-- of the objects part 3 drops
create or replace function public.refresh_report_views()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  result jsonb := '[]'::jsonb;
  view_name text;
  t0 timestamptz;
  rowcount bigint;
  ms numeric;
  err text;
  sweep jsonb;
  sweep_ms numeric;
  sweep_err text;
begin
  -- 0107: the completion sweep first (ADR 0024 step 16)
  t0 := clock_timestamp();
  begin
    sweep := public.sweep_completion_side_effects_timed(200, 1500);
  exception when others then
    sweep_err := sqlerrm;
  end;
  sweep_ms := extract(milliseconds from (clock_timestamp() - t0));

  foreach view_name in array array[
    'mv_course_enrollment_status',
    'mv_path_enrollment_status',
    'mv_course_performance',
    'mv_path_performance',
    'mv_course_interaction_breakdown',
    'mv_course_interaction_top_wrong'
  ]
  loop
    t0 := clock_timestamp();
    err := null;
    rowcount := null;
    begin
      execute format('refresh materialized view concurrently public.%I', view_name);
      execute format('select count(*) from public.%I', view_name) into rowcount;
    exception when others then
      err := sqlerrm;
    end;
    ms := extract(milliseconds from (clock_timestamp() - t0));
    result := result || jsonb_build_object(
      'view', view_name,
      'ms', ms,
      'rows', rowcount,
      'error', err
    );
  end loop;

  -- 0107: the sweep's entry, last
  result := result || jsonb_build_object(
    'view', 'completion_sweep',
    'ms', sweep_ms,
    'rows', (sweep ->> 'handled')::bigint,
    'error', sweep_err,
    'sweep', sweep
  );
  return result;
end;
$$;

comment on function public.refresh_report_views() is
  'Refreshes the six report matviews, each in its own exception block, after one run of the completion sweep with a 1500 ms box (ADR 0024 step 16, note of 2026-11-16), whose answer is the last entry, completion_sweep. Never deletes Preview data. Service role only.';

revoke execute on function public.refresh_report_views() from public, anon, authenticated;
grant execute on function public.refresh_report_views() to service_role;

create or replace function public.refresh_gamification_views()
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  view_name text;
  t0 timestamptz;
  ms numeric;
  rowcount bigint;
  err text;
  result jsonb := '[]'::jsonb;
  sweep jsonb;
  sweep_ms numeric;
  sweep_err text;
begin
  -- 0107: the completion sweep first (ADR 0024 step 16)
  t0 := clock_timestamp();
  begin
    sweep := public.sweep_completion_side_effects_timed(200, 1500);
  exception when others then
    sweep_err := sqlerrm;
  end;
  sweep_ms := extract(milliseconds from (clock_timestamp() - t0));

  foreach view_name in array array['mv_leaderboard', 'mv_learner_metrics']
  loop
    t0 := clock_timestamp(); err := null; rowcount := null;
    begin
      execute format('refresh materialized view concurrently public.%I', view_name);
      execute format('select count(*) from public.%I', view_name) into rowcount;
    exception when others then
      err := sqlerrm;
    end;
    ms := extract(milliseconds from (clock_timestamp() - t0));
    result := result || jsonb_build_object('view', view_name, 'ms', ms, 'rows', rowcount, 'error', err);
  end loop;

  -- 0107: the sweep's entry, last
  result := result || jsonb_build_object('view', 'completion_sweep', 'ms', sweep_ms,
                                         'rows', (sweep ->> 'handled')::bigint, 'error', sweep_err,
                                         'sweep', sweep);
  return result;
end;
$$;

comment on function public.refresh_gamification_views() is
  'Refreshes mv_leaderboard and mv_learner_metrics, each in its own exception block, after one run of the completion sweep with a 1500 ms box (ADR 0024 step 16, note of 2026-11-16), whose answer is the last entry, completion_sweep. Never deletes Preview data. Service role only.';

revoke execute on function public.refresh_gamification_views() from public, anon, authenticated;
grant execute on function public.refresh_gamification_views() to service_role;

-- ---------------------------------------------------------------------------
-- 3. Drops
-- ---------------------------------------------------------------------------
-- The Overview objects first: the snapshot reads the aggregate and writes
-- the table, the aggregate reads the dashboard, the dashboard reads the
-- view, and the view reads v_journey_progress and
-- v_individual_enrollment_status, dropped below. The table's drop takes its
-- trigger, its access rule, its constraints and its index; its trigger
-- function goes after it. learning_path_complete_finished is read by nothing;
-- the completions and claims it wrote stay. The time zone guard's trigger goes
-- before its function. refresh_report_views_part names the matviews and the
-- snapshot; since part 2 nothing calls it.
drop trigger if exists gamification_settings_timezone_guard on public.gamification_settings;
drop function if exists public.gamification_settings_timezone_guard();
drop function if exists public.learning_path_complete_finished(uuid);
drop function if exists public.refresh_report_views_part(integer);
drop function if exists public.snapshot_product_metrics();
drop function if exists public.overview_unique_learners(uuid);
drop materialized view if exists public.mv_product_dashboard_agg;
drop materialized view if exists public.mv_product_dashboard;
drop view if exists public.v_product_enrollments;
drop table if exists public.product_metrics_daily;
drop function if exists public.product_metrics_daily_append_only();
drop materialized view if exists public.mv_journey_enrollment_status;
drop materialized view if exists public.mv_journey_progress;
drop view if exists public.v_journey_progress;
drop function if exists public.journey_enrollment_state(uuid);
drop function if exists public.journey_day_funnel_svc(uuid, uuid);
drop function if exists public.course_feedback_summary(uuid, text, uuid);
drop materialized view if exists public.mv_product_leaderboard;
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
  v     text;
begin
  if to_regclass('public.v_individual_enrollment_status') is not null
     or to_regclass('public.report_refresh_log') is not null
     or to_regclass('public.mv_product_leaderboard') is not null then
    bad := bad || 'an object of 0109 is still present'::text;
  end if;

  if to_regprocedure('public.learning_path_complete_finished(uuid)') is not null then
    bad := bad || 'public.learning_path_complete_finished(uuid) of 0109 is still present'::text;
  end if;
  if to_regprocedure('public.refresh_report_views_part(integer)') is not null then
    bad := bad || 'public.refresh_report_views_part(integer) of 0109 is still present'::text;
  end if;
  if to_regprocedure('public.gamification_settings_timezone_guard()') is not null then
    bad := bad || 'public.gamification_settings_timezone_guard() of 0109 is still present'::text;
  end if;

  -- the journey SQL's five objects are absent; journey_day_funnel(uuid) of
  -- 0059 is present
  if to_regprocedure('public.journey_enrollment_state(uuid)') is not null
     or to_regclass('public.v_journey_progress') is not null
     or to_regclass('public.mv_journey_progress') is not null
     or to_regclass('public.mv_journey_enrollment_status') is not null
     or to_regprocedure('public.journey_day_funnel_svc(uuid, uuid)') is not null then
    bad := bad || 'an object of the journey SQL of 0109 is still present'::text;
  end if;
  if to_regprocedure('public.journey_day_funnel(uuid)') is null then
    bad := bad || 'public.journey_day_funnel(uuid) of 0059 is missing'::text;
  end if;

  -- the seven Overview objects are absent
  if to_regclass('public.product_metrics_daily') is not null
     or to_regclass('public.v_product_enrollments') is not null
     or to_regclass('public.mv_product_dashboard') is not null
     or to_regclass('public.mv_product_dashboard_agg') is not null
     or to_regprocedure('public.overview_unique_learners(uuid)') is not null
     or to_regprocedure('public.snapshot_product_metrics()') is not null
     or to_regprocedure('public.product_metrics_daily_append_only()') is not null then
    bad := bad || 'an Overview object of 0109 is still present'::text;
  end if;

  -- v_path_step_status is 0107's again
  if coalesce(pg_get_viewdef(to_regclass('public.v_path_step_status')) ~* 'offset 0', true) then
    bad := bad || 'public.v_path_step_status is missing or does not hold 0107''s definition'::text;
  end if;

  -- each path matview exists, is filled and holds the earlier definition (it
  -- reads v_path_enrollments_expanded and v_course_attempt_summary, not
  -- v_path_progress or v_path_step_status)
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
  end loop;

  -- each question matview exists, is filled and holds the earlier definition
  -- (no column named context_kind; its one index is unique, valid, on plain
  -- columns, keyed course_id and interaction_id, and rank for the top wrong
  -- responses)
  for m in
    select * from (values
      ('mv_course_interaction_breakdown', 'course_id,interaction_id'),
      ('mv_course_interaction_top_wrong', 'course_id,interaction_id,rank')
    ) as t(name, key)
  loop
    if not exists (select 1 from pg_class c
                    where c.oid = to_regclass('public.' || m.name) and c.relkind = 'm' and c.relispopulated) then
      bad := bad || format('public.%s is not a filled materialized view', m.name);
      continue;
    end if;
    if exists (select 1 from pg_attribute a
                where a.attrelid = to_regclass('public.' || m.name) and a.attname = 'context_kind' and not a.attisdropped) then
      bad := bad || format('public.%s has a column context_kind, not the earlier definition', m.name);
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
  end loop;

  -- each leaderboard matview exists, is filled and holds the earlier
  -- definition (it reads v_course_attempt_summary, not
  -- v_context_attempt_summary; its one index is unique, valid, on plain
  -- columns, keyed organization_id and user_id)
  for m in select unnest(array['mv_leaderboard', 'mv_learner_metrics']) as name loop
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
    if not (reads @> array['v_course_attempt_summary']) or reads && array['v_context_attempt_summary'] then
      bad := bad || format('public.%s reads %s, not the earlier definition', m.name, array_to_string(reads, ', '));
    end if;
    select string_agg(format('%s|%s|%s|%s|%s', ic.relname, i.indisunique::text, i.indisvalid::text,
                             (i.indexprs is null and i.indpred is null)::text,
                             (select string_agg(pg_get_indexdef(i.indexrelid, g.k, false), ',' order by g.k)
                                from generate_series(1, i.indnkeyatts) as g(k))), '; ')
      into v
      from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
     where i.indrelid = to_regclass('public.' || m.name);
    if v is distinct from format('%s_idx|true|true|true|organization_id,user_id', m.name) then
      bad := bad || format('public.%s: its indexes read %s, not the one unique index on organization_id,user_id', m.name, coalesce(v, 'none'));
    end if;
  end loop;

  -- the overdue count holds the earlier definition: its body reads
  -- course_assignments and completion_status and not
  -- v_individual_enrollment_status; it carries no comment; and among
  -- PUBLIC, anon, authenticated and service_role only service_role holds a
  -- privilege on it: execute
  if to_regprocedure('public.attention_overdue_count(uuid)') is null then
    bad := bad || 'public.attention_overdue_count(uuid) is missing'::text;
  else
    select p.prosrc into v from pg_proc p where p.oid = to_regprocedure('public.attention_overdue_count(uuid)');
    if position('course_assignments' in v) = 0 or position('completion_status' in v) = 0
       or position('v_individual_enrollment_status' in v) > 0 then
      bad := bad || 'public.attention_overdue_count(uuid) does not hold the earlier definition'::text;
    end if;
    if obj_description(to_regprocedure('public.attention_overdue_count(uuid)'), 'pg_proc') is not null then
      bad := bad || 'public.attention_overdue_count(uuid) still carries a comment'::text;
    end if;
    if exists (select 1
                 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                where p.oid = to_regprocedure('public.attention_overdue_count(uuid)')
                  and (x.grantee = 0
                       or x.grantee in (select ro.oid from pg_roles ro where ro.rolname in ('anon', 'authenticated'))
                       or (x.grantee in (select ro.oid from pg_roles ro where ro.rolname = 'service_role')
                           and x.privilege_type <> 'EXECUTE')))
       or not exists (select 1
                        from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                       where p.oid = to_regprocedure('public.attention_overdue_count(uuid)')
                         and x.grantee in (select ro.oid from pg_roles ro where ro.rolname = 'service_role')
                         and x.privilege_type = 'EXECUTE') then
      bad := bad || 'public.attention_overdue_count(uuid): its privileges for PUBLIC, anon, authenticated and service_role are not execute for service_role only'::text;
    end if;
  end if;

  -- among PUBLIC, anon, authenticated and service_role only service_role
  -- holds a privilege on each of the six matviews: select
  for m in select unnest(array['mv_path_enrollment_status', 'mv_path_performance',
                               'mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong',
                               'mv_leaderboard', 'mv_learner_metrics']) as name loop
    if to_regclass('public.' || m.name) is null then
      continue;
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

  -- the feedback view holds the earlier definition (25 columns, no column
  -- context_kind), is security_invoker, and among PUBLIC, anon,
  -- authenticated and service_role only service_role holds a privilege on
  -- it: select; exactly one function named course_feedback_summary remains,
  -- taking uuid: its body reads the view, it carries 0106's comment, and
  -- among the same four only service_role holds a privilege on it: execute
  if to_regclass('public.v_course_feedback_responses') is null then
    bad := bad || 'public.v_course_feedback_responses is missing'::text;
  else
    if (select count(*) from pg_attribute a
         where a.attrelid = to_regclass('public.v_course_feedback_responses') and a.attnum > 0 and not a.attisdropped) <> 25
       or exists (select 1 from pg_attribute a
                   where a.attrelid = to_regclass('public.v_course_feedback_responses') and a.attname = 'context_kind'
                     and not a.attisdropped) then
      bad := bad || 'public.v_course_feedback_responses does not hold the earlier definition (25 columns, no context_kind)'::text;
    end if;
    if not exists (select 1 from pg_class c, unnest(c.reloptions) o
                    where c.oid = to_regclass('public.v_course_feedback_responses')
                      and o in ('security_invoker=on', 'security_invoker=true')) then
      bad := bad || 'public.v_course_feedback_responses is not security_invoker'::text;
    end if;
    if exists (select 1
                 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
                where c.oid = to_regclass('public.v_course_feedback_responses')
                  and (x.grantee = 0
                       or x.grantee in (select ro.oid from pg_roles ro where ro.rolname in ('anon', 'authenticated'))
                       or (x.grantee in (select ro.oid from pg_roles ro where ro.rolname = 'service_role')
                           and x.privilege_type <> 'SELECT')))
       or not exists (select 1
                        from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
                       where c.oid = to_regclass('public.v_course_feedback_responses')
                         and x.grantee in (select ro.oid from pg_roles ro where ro.rolname = 'service_role')
                         and x.privilege_type = 'SELECT') then
      bad := bad || 'public.v_course_feedback_responses: its privileges for PUBLIC, anon, authenticated and service_role are not select for service_role only'::text;
    end if;
  end if;
  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'course_feedback_summary') <> 1
     or to_regprocedure('public.course_feedback_summary(uuid)') is null then
    bad := bad || 'public.course_feedback_summary: not exactly the one function taking uuid'::text;
  else
    select p.prosrc into v from pg_proc p where p.oid = to_regprocedure('public.course_feedback_summary(uuid)');
    if position('v_course_feedback_responses' in v) = 0 then
      bad := bad || 'public.course_feedback_summary(uuid) does not hold the earlier definition'::text;
    end if;
    if coalesce(obj_description(to_regprocedure('public.course_feedback_summary(uuid)'), 'pg_proc'), '')
       not like 'Learner feedback figures per question and bucket for one course (ADR 0021)%' then
      bad := bad || 'public.course_feedback_summary(uuid) does not carry the earlier comment'::text;
    end if;
    if exists (select 1
                 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                where p.oid = to_regprocedure('public.course_feedback_summary(uuid)')
                  and (x.grantee = 0
                       or x.grantee in (select ro.oid from pg_roles ro where ro.rolname in ('anon', 'authenticated'))
                       or (x.grantee in (select ro.oid from pg_roles ro where ro.rolname = 'service_role')
                           and x.privilege_type <> 'EXECUTE')))
       or not exists (select 1
                        from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                       where p.oid = to_regprocedure('public.course_feedback_summary(uuid)')
                         and x.grantee in (select ro.oid from pg_roles ro where ro.rolname = 'service_role')
                         and x.privilege_type = 'EXECUTE') then
      bad := bad || 'public.course_feedback_summary(uuid): its privileges for PUBLIC, anon, authenticated and service_role are not execute for service_role only'::text;
    end if;
  end if;

  -- each refresh function holds 0112's definition: its body calls the timed
  -- sweep with its box and names nothing 0109 creates; it is a security
  -- definer function; among PUBLIC, anon, authenticated and service_role
  -- only service_role holds a privilege on it: execute
  for m in select unnest(array['public.refresh_report_views()', 'public.refresh_gamification_views()']) as sig loop
    if to_regprocedure(m.sig) is null then
      bad := bad || format('%s is missing', m.sig);
      continue;
    end if;
    select p.prosrc into v from pg_proc p where p.oid = to_regprocedure(m.sig);
    if position('sweep_completion_side_effects_timed(200, 1500)' in v) = 0
       or v ~ '(report_refresh_log|refresh_report_views_part|snapshot_product_metrics|mv_product_|mv_journey_)' then
      bad := bad || format('%s does not hold the earlier definition', m.sig);
    end if;
    if not (select p.prosecdef from pg_proc p where p.oid = to_regprocedure(m.sig)) then
      bad := bad || format('%s is not security definer', m.sig);
    end if;
    if exists (select 1
                 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                where p.oid = to_regprocedure(m.sig)
                  and (x.grantee = 0
                       or x.grantee in (select ro.oid from pg_roles ro where ro.rolname in ('anon', 'authenticated'))))
       or not has_function_privilege('service_role', m.sig, 'execute') then
      bad := bad || format('%s: its privileges for PUBLIC, anon, authenticated and service_role are not execute for service_role only', m.sig);
    end if;
  end loop;

  if cardinality(bad) > 0 then
    raise exception '0109 reverse after-check failed: %. Nothing changed.', array_to_string(bad, '; ');
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
