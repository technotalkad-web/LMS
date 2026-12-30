-- scripts/refresh-timing/seed.sql
-- The timed refresh test's synthetic rows (ADR 0024 step 71; see README.md
-- in this folder). Set-based, driven by one scale number: the session
-- setting refresh_timing.scale is the number of course_attempts rows.
-- refresh_timing.statements, when set, is the number of xapi_statements
-- rows; otherwise the architect's shape gives 13 statements for every 6
-- attempts (12 answered, 1 responded). Run as the database owner on a
-- database at 0107 + 0112 + 0108 (run.mjs builds one), never on staging or
-- production. Synthetic only: no name, no address, no real id.
--
-- The shape, scaled from the architect's assumptions for 6 million attempts
-- (recorded with every result by run.mjs):
--   20 organisations, the first holding 60% of the learners, courses, paths
--   and journeys; learners = scale / 200 (at least 50); courses = scale /
--   15000 (60 to 400; one cmi5 version each, one in four requires a pass);
--   paths = scale / 100000 (4 to 60) of up to 6 steps; journey programs =
--   scale / 600000 (1 to 10) of 30 days.
--   Attempts: 55% Individual, 35% path, 8% journey, 2% course preview (a
--   path or journey attempt whose organisation has no path or journey reads
--   Individual); 15% revision rows (not previews); 70% completed (passed,
--   failed or no verdict, a third each), 3% abandoned, the rest in
--   progress. Only the newest in-progress row of a (learner, version,
--   context) stays in progress (the one-open-row key of 0107); the others
--   read abandoned, so the abandoned share grows with the collisions of a
--   small scale (run.mjs prints the mix it got).
--   Every completed row is marked settled (side_effects_sig = settle_sig), so
--   the completion sweep of the refresh functions finds no candidate and the
--   timing is the views'.
--   Statements, on completed rows that are not previews, ten questions per
--   course: answered (the shape mv_course_interaction_breakdown and
--   mv_course_interaction_top_wrong read: object id and name, result success
--   and response) and responded (the shape v_course_feedback_responses
--   reads: a likert object with its description, result response and a
--   timestamp), both copied from the rehearsal's seeds.
--   Enrolments: a user assignment for every (learner, course) of an
--   Individual row, a third of them due in the past; one org-wide assignment
--   per organisation on its first course; a path assignment for every
--   (learner, path) of a path row, a third of them due too; a journey
--   enrolment for every (learner, program) of a journey row.
--   Points: one course_completed event per completed official row (not a
--   preview, not a revision row), and a user_gamification row per learner.

-- ---------------------------------------------------------------------------
-- parameters
-- ---------------------------------------------------------------------------
create temporary table rt_params as
select s as scale,
       coalesce(nullif(current_setting('refresh_timing.statements', true), '')::bigint,
                round(s * 13.0 / 6)::bigint) as statements,
       greatest(50, s / 200) as learners,
       least(400, greatest(60, s / 15000)) as courses,
       least(60, greatest(4, s / 100000)) as paths,
       least(10, greatest(1, s / 600000)) as journeys
from (select current_setting('refresh_timing.scale')::bigint as s) x;

-- ---------------------------------------------------------------------------
-- organisations, learners, courses
-- ---------------------------------------------------------------------------
create temporary table rt_orgs as
select o, gen_random_uuid() as id from generate_series(1, 20) o;
insert into public.organizations (id, name, slug)
select id, 'Timing org ' || o, 'timing-org-' || o from rt_orgs;
-- no plan caps on the synthetic organisations (the per-tenant grace period
-- of 0038 lifts them)
insert into public.tenant_subscriptions (organization_id, manual_grace_period_until)
select id, now() + interval '1 day' from rt_orgs;

create temporary table rt_learners as
select u, gen_random_uuid() as id,
       case when u <= ceil((select learners from rt_params) * 0.6) then 1 else 2 + (u % 19) end as o
from generate_series(1, (select learners from rt_params)) u;
create index on rt_learners (u);
-- a synthetic login name, not an address (profiles.email is not null)
insert into auth.users (id, email) select id, 'timing-learner-' || u from rt_learners;
insert into public.organization_members (organization_id, user_id, role)
select r.id, l.id, 'user' from rt_learners l join rt_orgs r on r.o = l.o;

create temporary table rt_courses as
select c, id, pkg, ver, o,
       (row_number() over (partition by o order by c) - 1)::int as k,
       (count(*) over (partition by o))::int as n
from (
  select c, gen_random_uuid() as id, gen_random_uuid() as pkg, gen_random_uuid() as ver,
         case when c <= ceil((select courses from rt_params) * 0.6) then 1 else 2 + (c % 19) end as o
  from generate_series(1, (select courses from rt_params)) c
) x;
create index on rt_courses (o, k);
insert into public.courses (id, organization_id, title, slug, pass_required)
select x.id, r.id, 'Timing course ' || x.c, 'timing-course-' || x.c, x.c % 4 = 0
from rt_courses x join rt_orgs r on r.o = x.o;
insert into public.course_packages (id, course_id, language, is_active)
select pkg, id, null, true from rt_courses;
insert into public.course_versions (id, course_id, package_id, version_number, manifest_type, launch_url,
                                    storage_prefix, manifest_data)
select ver, id, pkg, 1, 'cmi5', 'index.html', 'courses/timing-' || c || '/v1/', '{"title":"Timing"}'
from rt_courses;
update public.course_packages p set current_version_id = x.ver from rt_courses x where p.id = x.pkg;
update public.courses c set current_version_id = x.ver from rt_courses x where c.id = x.id;

-- ---------------------------------------------------------------------------
-- paths (up to 6 steps from the organisation's courses) and journeys (30
-- days from the organisation's courses)
-- ---------------------------------------------------------------------------
create temporary table rt_paths as
select p, gen_random_uuid() as id,
       case when p <= ceil((select paths from rt_params) * 0.6) then 1 else 2 + (p % 19) end as o
from generate_series(1, (select paths from rt_params)) p;
insert into public.learning_paths (id, organization_id, name, slug, is_active, visibility)
select x.id, r.id, 'Timing path ' || x.p, 'timing-path-' || x.p, true, 'private'
from rt_paths x join rt_orgs r on r.o = x.o;

create temporary table rt_steps as
select path_id, o, course_id, (row_number() over (partition by path_id order by s) - 1)::int as step0
from (
  select distinct on (x.id, c.id) x.id as path_id, x.o, c.id as course_id, s
  from rt_paths x
  cross join generate_series(0, 5) s
  join rt_courses c on c.o = x.o and c.k = (x.p * 6 + s) % c.n
  order by x.id, c.id, s
) y;
insert into public.learning_path_courses (path_id, course_id, step_number)
select path_id, course_id, step0 + 1 from rt_steps;

-- the paths of each organisation, numbered, and their step counts
create temporary table rt_org_paths as
select x.id as path_id, x.o, (row_number() over (partition by x.o order by x.p) - 1)::int as k,
       (count(*) over (partition by x.o))::int as n,
       (select count(*) from rt_steps s where s.path_id = x.id)::int as steps
from rt_paths x;

create temporary table rt_programs as
select j, gen_random_uuid() as id, gen_random_uuid() as ver,
       case when j <= ceil((select journeys from rt_params) * 0.6) then 1 else 2 + (j % 19) end as o
from generate_series(1, (select journeys from rt_params)) j;
-- one program per organisation is used (the lowest j)
delete from rt_programs a using rt_programs b where a.o = b.o and a.j > b.j;
insert into public.journey_programs (id, organization_id, name, days_total)
select x.id, r.id, 'Timing journey ' || x.j, 30 from rt_programs x join rt_orgs r on r.o = x.o;
create temporary table rt_days as
select x.id as program_id, x.ver, x.o, d, gen_random_uuid() as day_id, c.id as course_id
from rt_programs x
cross join generate_series(1, 30) d
join rt_courses c on c.o = x.o and c.k = (x.j * 30 + d) % c.n;
insert into public.journey_days (id, program_id, organization_id, day_number, course_id)
select y.day_id, y.program_id, r.id, y.d, y.course_id from rt_days y join rt_orgs r on r.o = y.o;
insert into public.journey_versions (id, program_id, organization_id, version_number, name, days_total, count_sundays,
                                     completion_title, days, day_ids, day_ids_source)
select x.ver, x.id, r.id, 1, 'Timing journey ' || x.j, 30, false, 'Timing',
       (select jsonb_agg(jsonb_build_object('day', y.d, 'course_id', y.course_id, 'mission_title', null) order by y.d)
          from rt_days y where y.program_id = x.id),
       (select jsonb_object_agg(y.d::text, y.day_id) from rt_days y where y.program_id = x.id),
       'editor'
from rt_programs x join rt_orgs r on r.o = x.o;
update public.journey_programs p set current_version_id = x.ver from rt_programs x where p.id = x.id;

-- ---------------------------------------------------------------------------
-- attempts
-- ---------------------------------------------------------------------------
create temporary table rt_att0 as
select g, l.id as user_id, l.o,
       case when g % 100 < 55 then 'individual' when g % 100 < 90 then 'path'
            when g % 100 < 98 then 'journey' else 'preview' end as want,
       abs(hashtext('h' || g)) % 100 as h,
       abs(hashtext('r' || g)) % 100 < 15 as rev
from generate_series(1::bigint, (select scale from rt_params)) g
join rt_learners l on l.u = 1 + abs(hashtext('u' || g)) % (select learners from rt_params);

create temporary table rt_att as
select a.g, gen_random_uuid() as id, a.user_id, a.o,
       x.kind, x.course_id, x.ver, x.path_id, x.program_id, x.day_number, x.day_id,
       a.h, (a.rev and x.kind <> 'preview') as rev
from rt_att0 a
cross join lateral (
  select
    case when a.want = 'path' and p.path_id is not null then 'path'
         when a.want = 'journey' and jd.day_id is not null then 'journey'
         when a.want = 'preview' then 'preview'
         else 'individual' end as kind,
    case when a.want = 'path' and p.path_id is not null then sc.id
         when a.want = 'journey' and jd.day_id is not null then jc.id
         else ic.id end as course_id,
    case when a.want = 'path' and p.path_id is not null then sc.ver
         when a.want = 'journey' and jd.day_id is not null then jc.ver
         else ic.ver end as ver,
    case when a.want = 'path' and p.path_id is not null then p.path_id end as path_id,
    case when a.want = 'journey' and jd.day_id is not null then jd.program_id end as program_id,
    case when a.want = 'journey' and jd.day_id is not null then jd.d end as day_number,
    case when a.want = 'journey' and jd.day_id is not null then jd.day_id end as day_id
  from (select 1) one
  left join rt_courses ic on ic.o = a.o and ic.k = abs(hashtext('c' || a.g)) % ic.n
  left join rt_org_paths p on p.o = a.o and p.k = (a.g / 7) % p.n
  left join rt_steps st on st.path_id = p.path_id and st.step0 = (a.g / 3) % greatest(p.steps, 1)
  left join rt_courses sc on sc.id = st.course_id
  left join rt_days jd on jd.o = a.o and jd.d = 1 + abs(hashtext('d' || a.g)) % 30
  left join rt_courses jc on jc.id = jd.course_id
) x;

-- journey enrolments, one per (learner, program) used
create temporary table rt_enr as
select program_id, user_id, gen_random_uuid() as id
from (select distinct program_id, user_id from rt_att where kind = 'journey') d;
insert into public.journey_enrollments (id, program_id, version_id, organization_id, user_id, start_date, status)
select e.id, e.program_id, x.ver, r.id, e.user_id, current_date - 60, 'active'
from rt_enr e join rt_programs x on x.id = e.program_id join rt_orgs r on r.o = x.o;

-- the status of each row; only the newest open row of a (learner, version,
-- context) stays open
create temporary table rt_rows as
select t.*,
       case when t.h < 70 then 'completed' when t.h < 73 then 'abandoned'
            when row_number() over (partition by t.user_id, t.ver, t.ctx, (t.h >= 73) order by t.g desc) = 1
              then 'in_progress'
            else 'abandoned' end as st
from (
  select a.*, e.id as enrollment_id,
         case a.kind when 'path' then 'path:' || a.path_id::text
                     when 'journey' then 'journey:' || e.id::text || ':' || a.day_id::text
                     else a.kind end as ctx
  from rt_att a
  left join rt_enr e on e.program_id = a.program_id and e.user_id = a.user_id
) t;

insert into public.course_attempts
  (id, course_version_id, user_id, organization_id, status, completion_status, success_status, score,
   started_at, completed_at, last_activity_at, context_kind, learning_path_id, journey_enrollment_id, journey_day,
   journey_day_id, is_preview, preview_kind, is_revision, launch_mode)
select r.id, r.ver, r.user_id, o.id,
       case r.st when 'completed' then case r.h % 3 when 0 then 'passed' when 1 then 'failed' else 'completed' end
                 else r.st end,
       case when r.st = 'completed' then 'completed' else 'in_progress' end,
       case when r.st = 'completed' then case r.h % 3 when 0 then 'passed' when 1 then 'failed' else 'unknown' end
            else 'unknown' end,
       case when r.st = 'completed' and r.h % 3 < 2 then round((r.g % 101) / 100.0, 2) end,
       now() - make_interval(days => (r.g % 365)::int, mins => (r.g % 1440)::int),
       case when r.st = 'completed' then now() - make_interval(days => (r.g % 365)::int, mins => (r.g % 1440)::int - 10) end,
       now() - make_interval(days => (r.g % 365)::int, mins => (r.g % 1440)::int - 10),
       r.kind, r.path_id, case when r.kind = 'journey' then r.enrollment_id end,
       case when r.kind = 'journey' then r.day_number end, case when r.kind = 'journey' then r.day_id end,
       r.kind = 'preview', case when r.kind = 'preview' then 'course' end, r.rev,
       case when r.rev then 'Review' else 'Normal' end
from rt_rows r join rt_orgs o on o.o = r.o;

-- every completed row settled, as 0107's backfill marks history: the
-- completion sweep finds no candidate
update public.course_attempts
   set side_effects_sig = settle_sig,
       side_effects_at  = coalesce(completed_at, started_at)
 where (completion_status = 'completed' or success_status = 'passed')
   and side_effects_sig is distinct from settle_sig;

-- ---------------------------------------------------------------------------
-- enrolments
-- ---------------------------------------------------------------------------
insert into public.course_assignments (course_id, organization_id, assignee_type, user_id, due_at)
select d.course_id, o.id, 'user', d.user_id,
       case when abs(hashtext(d.user_id::text || d.course_id::text)) % 3 = 0 then now() - interval '30 days' end
from (select distinct course_id, user_id, o from rt_rows where kind = 'individual') d
join rt_orgs o on o.o = d.o;
insert into public.course_assignments (course_id, organization_id, assignee_type, user_id, due_at)
select c.id, o.id, 'org', null, null
from rt_courses c join rt_orgs o on o.o = c.o
where c.k = 0
on conflict do nothing;
insert into public.learning_path_assignments (path_id, organization_id, assignee_type, user_id, due_at)
select d.path_id, o.id, 'user', d.user_id,
       case when abs(hashtext(d.user_id::text || d.path_id::text)) % 3 = 0 then now() - interval '30 days' end
from (select distinct path_id, user_id, o from rt_rows where kind = 'path') d
join rt_orgs o on o.o = d.o;

-- ---------------------------------------------------------------------------
-- statements
-- ---------------------------------------------------------------------------
create temporary table rt_done as
select (row_number() over (order by g))::bigint as n, id, course_id, started_at
from (select r.g, r.id, r.course_id, now() - make_interval(days => (r.g % 365)::int) as started_at
        from rt_rows r where r.st = 'completed' and r.kind <> 'preview') x;
create index on rt_done (n);

insert into public.xapi_statements (attempt_id, statement_id, verb, stored, raw)
select d.id, gen_random_uuid(),
       case when i % 13 = 0 then 'http://adlnet.gov/expapi/verbs/responded' else 'http://adlnet.gov/expapi/verbs/answered' end,
       d.started_at + make_interval(secs => (i % 600)::int),
       case when i % 13 = 0 then
         jsonb_build_object(
           'verb', jsonb_build_object('id', 'http://adlnet.gov/expapi/verbs/responded'),
           'object', jsonb_build_object(
             'id', 'https://kivo.example/course/' || d.course_id::text || '/au/1/feedback-' || (1 + i % 3),
             'objectType', 'Activity',
             'definition', jsonb_build_object(
               'type', 'http://adlnet.gov/expapi/activities/cmi.interaction',
               'interactionType', 'likert',
               'name', jsonb_build_object('en-US', 'Feedback ' || (1 + i % 3)),
               'description', jsonb_build_object('en-US', 'How useful was this module?'))),
           'result', jsonb_build_object('response', 'likert_' || (1 + i % 5)),
           'timestamp', to_char(d.started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
       else
         jsonb_build_object(
           'verb', jsonb_build_object('id', 'http://adlnet.gov/expapi/verbs/answered'),
           'object', jsonb_build_object(
             'id', 'https://kivo.example/course/' || d.course_id::text || '/q/' || (1 + i % 10),
             'objectType', 'Activity',
             'definition', jsonb_build_object('name', jsonb_build_object('en-US', 'Question ' || (1 + i % 10)))),
           'result', jsonb_build_object('success', i % 3 <> 0, 'response', 'choice_' || (i % 4)))
       end
from generate_series(1::bigint, (select statements from rt_params)) i
join rt_done d on d.n = 1 + (i * 7) % (select count(*) from rt_done);

-- ---------------------------------------------------------------------------
-- points
-- ---------------------------------------------------------------------------
insert into public.xp_events (organization_id, user_id, rule, xp, course_id, attempt_id, dedupe_key, created_at)
select o.id, r.user_id, 'course_completed', 50, r.course_id, r.id, 'timing:' || r.id::text, now() - make_interval(days => (r.g % 365)::int)
from rt_rows r join rt_orgs o on o.o = r.o
where r.st = 'completed' and r.kind <> 'preview' and not r.rev;
insert into public.user_gamification (organization_id, user_id, total_xp, courses_completed)
select o.id, l.id,
       coalesce((select sum(e.xp) from public.xp_events e where e.user_id = l.id), 0),
       coalesce((select count(*) from public.xp_events e where e.user_id = l.id), 0)
from rt_learners l join rt_orgs o on o.o = l.o;

-- no analyze here: the timer takes the statistics, because it also measures a
-- database that has none
