-- ops/0109-reverse.sql — the reverse of 0109_product_reporting.sql (ADR 0024
-- step 61, with the note of 2026-11-16, S8). STAGING ONLY: on production
-- 0109 is never reversed once it holds a learner (step 61). Hand-apply in the
-- SQL editor with the role selector on postgres; never `supabase db push`
-- and never the Supabase CLI (the CLI is linked to production).
-- STATUS: DRAFT, it follows 0109's slices (slice 6 of 12).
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
--       v_path_step_status, else the earlier one), which definition each
--       question matview holds (0109's when it has a column context_kind,
--       else the earlier one), which definition each leaderboard matview
--       holds (0109's when it reads v_context_attempt_summary, else the
--       earlier one) and which definition attention_overdue_count(uuid)
--       holds (0109's when its body reads v_individual_enrollment_status,
--       else the earlier one).
--   (2) Restores mv_path_enrollment_status from 0099 (section 3b),
--       mv_path_performance from 0090 (section 4),
--       mv_course_interaction_breakdown from 0031 (section 6),
--       mv_course_interaction_top_wrong from 0035, and mv_leaderboard and
--       mv_learner_metrics from 0073 (section 6), each statement copied
--       without a change, with its unique index; and
--       attention_overdue_count(uuid) from 0087, the statement and its two
--       grants copied without a change, with its comment set back to null,
--       before part (3) drops the view the 0109 body reads. When 0109 is
--       whole, this part also restores 0112's bodies of refresh_report_views()
--       and refresh_gamification_views() (never 0107's, never older ones), and
--       the definitions each other object 0109 recreates had on a database
--       at 0107 + 0112 + 0108 (from the 0099, 0090, 0031, 0035, 0073, 0087
--       and 0106 bodies), with their grants.
--   (3) Drops every object 0109 creates, each `if exists`:
--       mv_product_leaderboard, v_individual_enrollment_status and
--       report_refresh_log.
--
-- RE-PASTE. Idempotent: a second paste drops and creates the same six
-- matviews again and finds nothing else to drop. It replaces
-- attention_overdue_count(uuid) again with the same statement, grants and
-- null comment.
--
-- Row writes: none but the rows of report_refresh_log, which go with the
-- table (save them first, above); the six restored matviews are filled at
-- the paste (derived rows). Locks: ACCESS EXCLUSIVE on the three dropped
-- objects, on the two path matviews, on the two question matviews and on
-- the two leaderboard matviews until commit; restoring the matviews runs
-- their queries once, with ACCESS SHARE on the relations they read, and the
-- two question matviews scan public.xapi_statements once each. The question
-- matviews have page readers: a page read waits until the commit. The two
-- leaderboard matviews have readers on learner pages (the leaderboard page,
-- the Verticals board and the dashboard strip, whose get_my_gamification
-- reads mv_leaderboard on every dashboard load): a read waits until the
-- commit, and a 15-minute refresh that holds one makes the paste wait up to
-- 5 s and roll back. lock_timeout 5 s: if a lock is not granted the whole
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
    from unnest(array['public.report_refresh_log', 'public.v_individual_enrollment_status',
                      'public.mv_product_leaderboard']) r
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
  raise notice '0109 reverse: present before the drops: %. %.', coalesce(v_names, 'nothing of 0109'), v_defs;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Restores: the two path report matviews, from 0099 and 0090, the two
-- question matviews, from 0031 and 0035, the two leaderboard matviews, from
-- 0073, and the Attention Center's overdue count, from 0087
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

-- ---------------------------------------------------------------------------
-- 3. Drops
-- ---------------------------------------------------------------------------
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

  if cardinality(bad) > 0 then
    raise exception '0109 reverse after-check failed: %. Nothing changed.', array_to_string(bad, '; ');
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
