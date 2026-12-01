-- scripts/migration-rehearsal/assert-0109.sql
-- Scenario "0107-0112-0108-then-0109" (after 0109's two pastes, and again
-- after its reverse and a third paste): what slices 1, 3, 4, 5 and 6 of
-- 0109_product_reporting.sql (ADR 0024 phase 7, step 21; steps 49 and 52)
-- must have done.
--   (0) the two objects, read again from outside the file: the table's
--       columns, defaults, index, comment, row level security and its one
--       deny-all policy; the view's ten columns, security_invoker and
--       comment; the privilege matrix of both. Then real refusals: as anon a
--       select on each raises 42501; as authenticated a select and an
--       insert on the table raise 42501; as service_role an insert, an
--       update and a delete on the table each raise 42501. Each has a
--       control that shows the check can fail (a read the role holds; the
--       same writes passing once the privilege is granted, and taken back
--       right after; a granted select of anon and authenticated reading no
--       row, the policy). Then the four course and path report matviews
--       (ADR 0024 step 21), mv_course_enrollment_status,
--       mv_course_performance, mv_path_enrollment_status and
--       mv_path_performance, from the catalog: the columns with their types,
--       populated, the one unique index, the privilege matrix of the three
--       API roles (maintain included) and PUBLIC's, the relations each
--       definition reads (pg_depend, an exact set each: the two path
--       matviews read the path views and v_context_attempt_summary, the two
--       course matviews what they read before 0109), and whether each is
--       the object before-0109.sql found (its oid, kept in
--       pg_temp.pre_0109_matviews): the course matviews are, the path
--       matviews are recreated. Neither path matview reads a column named
--       status, pass_required or completed (the control: the path views
--       have such columns), and each carries a comment that names step 21.
--       Then the two question matviews (ADR 0024 steps 21 and 49),
--       mv_course_interaction_breakdown and mv_course_interaction_top_wrong,
--       from the catalog in the same way: recreated, the earlier columns
--       unchanged (the column lists before-0109.sql kept) with context_kind
--       appended last, the one unique index keyed course_id, context_kind
--       and interaction_id (and rank), reading exactly course_attempts,
--       course_versions and xapi_statements; each reads is_revision,
--       context_kind and status of course_attempts and none of
--       completion_status, success_status, completed_at and score (the
--       control: course_attempts has those four columns), and carries a
--       comment that names step 21. Then the two leaderboard matviews (ADR
--       0024 steps 21 and 35), mv_leaderboard and mv_learner_metrics, last
--       defined in 0073, from the catalog in the same way: recreated with the
--       columns and types before-0109.sql kept, the unique index on
--       (organization_id, user_id), and the exact set of relations each
--       definition reads (v_context_attempt_summary in place of
--       v_course_attempt_summary, and mv_learner_metrics no longer reads
--       course_attempts or course_versions); and mv_product_leaderboard, new
--       (no row in pre_0109_matviews): filled, its seven columns and types,
--       its unique index on (organization_id, context_kind, instance_id,
--       user_id), reading exactly courses, organization_members and
--       v_context_attempt_summary. Each of the three reads official_attempt_id
--       of v_context_attempt_summary and none of status, completion_status,
--       success_status, latest_completion, latest_success,
--       latest_live_completion, latest_live_success, ever_completed,
--       ever_passed, official_status and pass_required (the control:
--       v_context_attempt_summary has ever_completed and official_status),
--       and carries a comment that names step 21. The privilege matrix and
--       PUBLIC's cover the nine matviews. Then the Attention Center's
--       overdue count, public.attention_overdue_count(uuid) (ADR 0024 step
--       21, last defined in 0087), from the catalog: one function of that
--       name, its argument, result, language, volatility, security definer,
--       set-returning and pinned search_path, each equal to the row
--       before-0109.sql kept in pg_temp.pre_0109_functions, the same oid
--       (it is replaced in place), and a definition other than the one
--       before-0109.sql found: 0109's, whose comment names step 21 and whose
--       body (comments dropped) reads v_individual_enrollment_status,
--       v_path_progress and journey_enrollments, tests status = 'active' and
--       names none of course_attempts, course_assignments,
--       learning_path_assignments, completion_status and success_status;
--       execute for service_role only and nothing for PUBLIC. Then real
--       refusals: as anon and as authenticated a select on each path, each
--       question and each leaderboard matview, and a call of the overdue
--       count, raise 42501; the controls: service_role reads all seven and
--       calls the function (one row), and so does anon once granted (taken
--       back right after); 47 role cases (pinned)
--   (1) the view on the 0107 seed: learner I (Individual), learner B (the
--       Individual side only: a live granted retake after a pass, which
--       keeps its completed_at) and learner S read the status the six tests
--       give; learner P (path only)
--       has no row. The 0107 seed enrols S on no course, so this transaction
--       assigns K to S (a user row): S's official row on K is completed with
--       no verdict and K requires no pass; S's previews are no attempt
--   (2) one fixture learner per test, on two fixture courses (one that
--       requires a pass, one that does not): a live granted retake after a
--       pass, on each course (the control: the same rows with no grant read
--       completed); a failed official result on a course that needs no
--       pass, and on one that needs a pass, the latter also with a live
--       granted retake after it; a passed result; a completion with no
--       verdict on a course that needs a pass, and on one that does not; an
--       open first attempt; only reset rows (due in the past); no row.
--       status, passed, started_at, completed_at and overdue (a due date in
--       the past and in the future) are asserted;
--       completed_at and overdue read whether the standing official result
--       is done, not status, so a live granted retake changes neither (ADR
--       0014 steps 7 and 10), and a live retake's completed_at is the
--       standing official attempt's
--   (3) as authenticated: a learner reads their own row as postgres reads
--       it and no other; an admin of the organisation reads the
--       organisation's rows as postgres reads them; a member of another
--       organisation reads none of them (the control: their own row)
--   (4) every row of the view has exactly one of the four words; overdue
--       is never null, and no row that reads completed or has a
--       completed_at is overdue; the view has exactly one row per row of
--       v_course_enrollments_expanded
--   (5) the parity pair individual (ADR 0024 steps 52 and 62): the cases of
--       fixtures/parity-individual.cases.json, which the scenario's cases
--       step loads into pg_temp.parity_cases, run against the view. The
--       world is inserted once and each case in a subtransaction undone
--       after it. The fields compared are status, done, passed, the official
--       score, started_at, completed_at, due_at and overdue. The view has no
--       done column (step 21 fixes its ten columns), and every case is due
--       in the past, so done is read as not overdue and checked against
--       completed_at. A control case with done and status flipped must
--       report exactly those two fields. 25 cases (pinned), and nothing left
--       behind.
--   (6) the path report matviews count by the path's own rule (ADR 0024
--       step 21): fixture paths PX, PY (two steps each) and PW (no step),
--       learners whose rows separate a step done from the path's status,
--       from the stored completion and from the Individual rule (a pass in
--       the Individual product only, a granted retake that failed after a
--       pass, a step done by its stored fact, a live retake on a path with a
--       stored completion); after a plain refresh, the rows of PX, PY, PW
--       and the seed's P1 and P2, four controls that must differ from the
--       matviews, and over every path: the matviews agree with
--       v_path_progress and with each other, with no null count
--   (7) the question matviews count by product kind and by the official
--       rule (ADR 0024 steps 21 and 49): answered statements on the 0107
--       seed's attempts of every kind, after a plain refresh. An open first
--       attempt counts; a first attempt and a live granted retake both
--       count, and the learner once; a learner in two products counts once
--       in the roll-up; a revision row, a reset row, a preview with a path
--       tag and one with a journey tag count nowhere; a kind with no answer
--       has no row; both verb spellings count; feedback and a statement
--       with no object id do not; an answer with no success is a response,
--       neither correct nor incorrect; an empty response is no wrong-answer
--       row; the label is the en-US name only, the group's max. Five
--       controls must differ from the matviews: the earlier breakdown body,
--       a count over official attempts only, the kinds' learners summed, a
--       roll-up merged from the per-kind lists, and the earlier top-wrong
--       body. Over every row: the roll-up agrees with the kinds, a recount
--       from the base tables agrees by kind, and the ranks run from 1
--   (8) the leaderboard matviews read each product's own results (ADR 0024
--       steps 21 and 35): two assignments (S on C2, J on C1) and nine points
--       rows (F3 opted out), then a plain and a concurrent refresh of
--       mv_leaderboard, mv_learner_metrics and mv_product_leaderboard; their
--       rows on the seed and the fixtures of (1), (2) and (6): a path score
--       is averaged; two contexts of one course give two scores and one
--       course; a result in another product, a reset result, a journey
--       result and a staff preview complete nothing; a fail on a course that
--       requires a pass still counts; a completion with no score counts and
--       adds no score; a live granted retake keeps the standing result; a
--       granted retake that failed is the result; an opted-out learner has
--       no rank. The 0073 bodies, written inline, give the same
--       courses_assigned on every row and the same points, streak and rank
--       columns, and differ where the section says; mv_product_leaderboard
--       equals a recount of v_context_attempt_summary, and its roll-up rows
--       (the zero uuid) equal their instances
-- The fixture rows have ids whose last group starts 000109; (5)'s rows are
-- the parity file's, ids 00000000-0000-0000-0107-... Every new
-- attempt names its context_kind. The whole file is one transaction that
-- ends in ROLLBACK. Every check raises 'assert-0109: (n) ...' on failure;
-- the runner then reports the file as failed and stops the scenario.
-- PGlite runs as postgres. Due dates compared with now() are 2000-01-01 or
-- 2999-01-01.
begin;

create function pg_temp.as_owner_state(p_stmt text) returns text
language plpgsql as $$
declare
  got text := 'no error';
  n   bigint;
begin
  begin
    execute p_stmt;
    get diagnostics n = row_count;
    got := 'no error, ' || n || ' row(s)';
  exception when others then
    got := sqlstate;
  end;
  return got;
end
$$;

create function pg_temp.id_0109(p_tail text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || p_tail)::uuid
$$;

-- One enrolment of the view, rendered: status, passed, score, whether
-- started_at and completed_at are set, due_at and overdue; 'none' when the
-- reader sees no row.
create function pg_temp.row_0109(p_course uuid, p_user uuid) returns text language sql stable as $$
  select coalesce((
    select format('%s passed=%s score=%s started=%s completed=%s due=%s overdue=%s', v.status, v.passed::text,
                  coalesce(v.official_score::text, '-'), (v.started_at is not null)::text,
                  (v.completed_at is not null)::text,
                  coalesce(to_char(v.due_at at time zone 'UTC', 'YYYY-MM-DD'), '-'), v.overdue::text)
      from public.v_individual_enrollment_status v
     where v.course_id = p_course and v.user_id = p_user), 'none')
$$;

-- Every row of one organisation, rendered in one text (what an admin reads).
create function pg_temp.org_0109(p_org uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s/%s %s %s %s %s', right(v.course_id::text, 6), right(v.user_id::text, 6),
                                    v.status, v.passed, coalesce(v.official_score::text, '-'), v.overdue),
                             '; ' order by v.course_id, v.user_id), 'none')
    from public.v_individual_enrollment_status v
   where v.organization_id = p_org
$$;

-- ---------------------------------------------------------------------------
-- (0) the two objects, from outside the file
-- ---------------------------------------------------------------------------
do $$
declare
  bad text[] := '{}';
  v   text;
  m   record;
begin
  select string_agg(format('%s %s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
                           case when a.attnotnull then ' not null' else '' end,
                           coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '')), ', ' order by a.attnum)
    into v
    from pg_attribute a
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attrelid = to_regclass('public.report_refresh_log') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'id uuid not null default gen_random_uuid(), view_name text not null, '
                        || 'refreshed_at timestamp with time zone not null default now(), duration_ms numeric not null, '
                        || 'rows bigint, error text' then
    bad := bad || format('report_refresh_log columns: %s', coalesce(v, 'none'));
  end if;

  select string_agg(pg_get_indexdef(i.indexrelid), ' | ' order by pg_get_indexdef(i.indexrelid)) into v
    from pg_index i where i.indrelid = to_regclass('public.report_refresh_log');
  if v is distinct from 'CREATE INDEX report_refresh_log_view_time_idx ON public.report_refresh_log USING btree (view_name, refreshed_at DESC) | '
                        || 'CREATE UNIQUE INDEX report_refresh_log_pkey ON public.report_refresh_log USING btree (id)' then
    bad := bad || format('report_refresh_log indexes: %s', coalesce(v, 'none'));
  end if;

  if coalesce(obj_description(to_regclass('public.report_refresh_log'), 'pg_class'), '') !~ 'No learner data'
     or coalesce(obj_description(to_regclass('public.v_individual_enrollment_status'), 'pg_class'), '') !~ 'step 52' then
    bad := bad || 'a comment is missing on the table or the view'::text;
  end if;

  if not coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.report_refresh_log')), false) then
    bad := bad || 'report_refresh_log: row level security is off'::text;
  end if;
  select string_agg(format('%s|%s|%s|%s|%s|%s', p.polname, p.polcmd, p.polpermissive::text,
                           coalesce((select string_agg(case when x = 0 then 'public' else pg_get_userbyid(x) end, ',')
                                       from unnest(p.polroles) x), ''),
                           coalesce(pg_get_expr(p.polqual, p.polrelid), ''),
                           coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')), '; ')
    into v
    from pg_policy p where p.polrelid = to_regclass('public.report_refresh_log');
  if v is distinct from 'no direct access to report_refresh_log|*|true|public|false|false' then
    bad := bad || format('report_refresh_log policy rows: %s', coalesce(v, 'none'));
  end if;

  select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
    from pg_attribute a
   where a.attrelid = to_regclass('public.v_individual_enrollment_status') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'course_id uuid, user_id uuid, organization_id uuid, status text, passed boolean, '
                        || 'official_score numeric, started_at timestamp with time zone, '
                        || 'completed_at timestamp with time zone, due_at timestamp with time zone, overdue boolean' then
    bad := bad || format('v_individual_enrollment_status columns: %s', coalesce(v, 'none'));
  end if;
  if not exists (select 1 from pg_class c, unnest(c.reloptions) o
                  where c.oid = to_regclass('public.v_individual_enrollment_status')
                    and o in ('security_invoker=on', 'security_invoker=true')) then
    bad := bad || 'v_individual_enrollment_status is not security_invoker'::text;
  end if;

  -- the privilege matrix, every privilege of the three API roles and PUBLIC
  for m in
    select o.obj, r.rol, p.priv
    from (values ('public.report_refresh_log'), ('public.v_individual_enrollment_status')) as o(obj)
    cross join (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(priv)
    where has_table_privilege(r.rol, o.obj, p.priv)
          is distinct from (p.priv = 'select'
                            and (r.rol = 'service_role'
                                 or (r.rol = 'authenticated' and o.obj = 'public.v_individual_enrollment_status')))
  loop
    bad := bad || format('%s: %s %s differs from the expectation', m.obj, m.rol, m.priv);
  end loop;
  if exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
              where c.oid in (to_regclass('public.report_refresh_log'), to_regclass('public.v_individual_enrollment_status'))
                and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege on the table or the view'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) the four course and path report matviews, the two question matviews
-- and the three leaderboard matviews (ADR 0024 steps 21, 35 and 49), from
-- the catalog: kept is whether the matview must be the object
-- before-0109.sql found (same oid) or a recreated one; the columns of each
-- are the ones before-0109.sql kept, and a question matview's gain
-- context_kind, last; mv_product_leaderboard is new
do $$
declare
  bad text[] := '{}';
  v   text;
  pc  text;
  m   record;
  r   record;
  k   oid;
begin
  if to_regclass('pg_temp.pre_0109_matviews') is null then
    raise exception 'assert-0109: (0) the matview oids were not kept (before-0109.sql comes before this file)';
  end if;
  for r in
    select * from (values
      ('mv_course_enrollment_status', 'course_id',
       'course_id uuid, total_enrolled bigint, completed bigint, in_progress bigint, not_started bigint, '
       || 'refreshed_at timestamp with time zone',
       '{v_course_attempt_summary,v_course_enrollments_expanded}', true),
      ('mv_course_performance', 'course_id',
       'course_id uuid, total_enrolled bigint, total_completed bigint, total_passed bigint, total_failed bigint, '
       || 'completion_rate numeric, average_score numeric(5,4), average_time_minutes numeric(10,2), '
       || 'overall_rating numeric, rating_count bigint, refreshed_at timestamp with time zone',
       '{course_ratings,v_course_attempt_summary,v_course_enrollments_expanded}', true),
      ('mv_path_enrollment_status', 'path_id',
       'path_id uuid, total_enrolled bigint, completed bigint, in_progress bigint, not_started bigint, '
       || 'refreshed_at timestamp with time zone',
       '{learning_path_courses,v_context_attempt_summary,v_path_progress}', false),
      ('mv_path_performance', 'path_id',
       'path_id uuid, total_enrolled bigint, total_completed bigint, total_passed bigint, total_failed bigint, '
       || 'completion_rate numeric, average_score numeric(5,4), average_time_minutes numeric(10,2), '
       || 'overall_rating numeric, rating_count bigint, refreshed_at timestamp with time zone',
       '{course_ratings,v_context_attempt_summary,v_path_step_status}', false),
      ('mv_course_interaction_breakdown', 'course_id, context_kind, interaction_id',
       'course_id uuid, interaction_id text, interaction_label text, total_responses bigint, '
       || 'distinct_learners bigint, correct_count bigint, incorrect_count bigint, correct_rate numeric, '
       || 'refreshed_at timestamp with time zone, context_kind text',
       '{course_attempts,course_versions,xapi_statements}', false),
      ('mv_course_interaction_top_wrong', 'course_id, context_kind, interaction_id, rank',
       'course_id uuid, interaction_id text, rank bigint, response text, freq bigint, '
       || 'refreshed_at timestamp with time zone, context_kind text',
       '{course_attempts,course_versions,xapi_statements}', false),
      ('mv_leaderboard', 'organization_id, user_id',
       'organization_id uuid, user_id uuid, first_name text, last_name text, email text, avatar_url text, '
       || 'total_xp integer, current_level integer, current_streak_days integer, longest_streak_days integer, '
       || 'courses_completed integer, badges_count bigint, xp_30d bigint, xp_prev_30d bigint, active_days_30d bigint, '
       || 'avg_score numeric, last_event_at timestamp with time zone, hidden boolean, rank_overall bigint, '
       || 'rank_most_active bigint, rank_highest_scorer bigint, rank_most_improved bigint, rank_longest_streak bigint, '
       || 'refreshed_at timestamp with time zone',
       '{courses,gamification_settings,profiles,user_badges,user_gamification,v_context_attempt_summary,xp_events}', false),
      ('mv_learner_metrics', 'organization_id, user_id',
       'organization_id uuid, user_id uuid, courses_assigned integer, courses_completed integer, avg_score numeric(6,4), '
       || 'refreshed_at timestamp with time zone',
       '{courses,learning_path_courses,organization_members,v_context_attempt_summary,v_course_enrollments_expanded,'
       || 'v_path_enrollments_expanded}', false)
    ) as t(name, key, cols, reads, kept)
  loop
    if not exists (select 1 from pg_class c
                    where c.oid = to_regclass('public.' || r.name) and c.relkind = 'm' and c.relispopulated) then
      bad := bad || format('%s is not a populated materialized view', r.name);
      continue;
    end if;

    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.' || r.name) and a.attnum > 0 and not a.attisdropped;
    if v is distinct from r.cols then
      bad := bad || format('%s columns: %s', r.name, coalesce(v, 'none'));
    end if;

    -- the columns kept, proven against the object before 0109: the course and
    -- path matviews' are the same; a question matview's are the same with
    -- context_kind appended
    select p.cols into pc from pg_temp.pre_0109_matviews p where p.name = r.name;
    if pc is null then
      bad := bad || format('%s: before-0109.sql kept no column list', r.name);
    elsif v is distinct from (case when r.name like 'mv\_course\_interaction\_%' then pc || ', context_kind text' else pc end) then
      bad := bad || format('%s columns: %s (before 0109: %s)', r.name, coalesce(v, 'none'), pc);
    end if;

    select string_agg(pg_get_indexdef(i.indexrelid), ' | ' order by pg_get_indexdef(i.indexrelid)) into v
      from pg_index i where i.indrelid = to_regclass('public.' || r.name);
    if v is distinct from format('CREATE UNIQUE INDEX %s_idx ON public.%s USING btree (%s)', r.name, r.name, r.key) then
      bad := bad || format('%s indexes: %s', r.name, coalesce(v, 'none'));
    end if;

    -- the relations the definition reads, through the matview's rewrite rule
    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}')::text into v
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.' || r.name);
    if v is distinct from r.reads then
      bad := bad || format('%s reads %s (expected %s)', r.name, v, r.reads);
    end if;

    -- the object before-0109.sql found, or a recreated one
    select p.rel_oid into k from pg_temp.pre_0109_matviews p where p.name = r.name;
    if k is null then
      bad := bad || format('%s: before-0109.sql kept no oid', r.name);
    elsif r.kept and k <> to_regclass('public.' || r.name)::oid then
      bad := bad || format('%s was recreated (expected the object before-0109.sql found)', r.name);
    elsif not r.kept and k = to_regclass('public.' || r.name)::oid then
      bad := bad || format('%s is the object before-0109.sql found (expected a recreated one)', r.name);
    end if;
  end loop;

  -- the privilege matrix of the three API roles (maintain included), and
  -- PUBLIC's: select for service_role only
  for m in
    select o.name, ro.rol, p.priv
    from unnest(array['mv_course_enrollment_status', 'mv_course_performance',
                      'mv_path_enrollment_status', 'mv_path_performance',
                      'mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong',
                      'mv_leaderboard', 'mv_learner_metrics', 'mv_product_leaderboard']) as o(name)
    cross join (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger'),
                       ('maintain')) as p(priv)
    where to_regclass('public.' || o.name) is not null
      and has_table_privilege(ro.rol, 'public.' || o.name, p.priv)
          is distinct from (p.priv = 'select' and ro.rol = 'service_role')
  loop
    bad := bad || format('%s: %s %s differs from the expectation', m.name, m.rol, m.priv);
  end loop;
  if exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
              where c.oid in (to_regclass('public.mv_course_enrollment_status'), to_regclass('public.mv_course_performance'),
                              to_regclass('public.mv_path_enrollment_status'), to_regclass('public.mv_path_performance'),
                              to_regclass('public.mv_course_interaction_breakdown'),
                              to_regclass('public.mv_course_interaction_top_wrong'),
                              to_regclass('public.mv_leaderboard'), to_regclass('public.mv_learner_metrics'),
                              to_regclass('public.mv_product_leaderboard'))
                and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege on a report or leaderboard matview'::text;
  end if;

  -- each question matview reads is_revision, context_kind and status of
  -- course_attempts (the attempt rule) and none of completion_status,
  -- success_status, completed_at and score (no result; the control: those
  -- four are columns of course_attempts), and carries a comment that names
  -- step 21
  for r in
    select n.name,
           (select count(distinct a.attname)
              from pg_rewrite w
              join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                              and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
              join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
             where w.ev_class = to_regclass('public.' || n.name)
               and d.refobjid = to_regclass('public.course_attempts')
               and a.attname in ('is_revision', 'context_kind', 'status')) as rule_cols,
           (select coalesce(string_agg(distinct a.attname::text, ',' order by a.attname::text), '')
              from pg_rewrite w
              join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                              and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
              join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
             where w.ev_class = to_regclass('public.' || n.name)
               and d.refobjid = to_regclass('public.course_attempts')
               and a.attname in ('completion_status', 'success_status', 'completed_at', 'score')) as result_cols,
           coalesce(obj_description(to_regclass('public.' || n.name), 'pg_class'), '') as note
      from unnest(array['mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong']) as n(name)
  loop
    if r.rule_cols <> 3 then
      bad := bad || format('%s reads %s of is_revision, context_kind and status of course_attempts (expected 3)', r.name, r.rule_cols);
    end if;
    if r.result_cols <> '' then
      bad := bad || format('%s reads course_attempts.%s, a column that says a result is done', r.name, r.result_cols);
    end if;
    -- the comment reads "ADR 0024 steps 21 and 49"
    if r.note !~ 'ADR 0024 steps? 21\M' then
      bad := bad || format('%s carries no comment that names step 21', r.name);
    end if;
  end loop;
  if (select count(*) from pg_attribute a
       where a.attrelid = to_regclass('public.course_attempts') and not a.attisdropped
         and a.attname in ('completion_status', 'success_status', 'completed_at', 'score')) <> 4 then
    bad := bad || 'the control: course_attempts lacks completion_status, success_status, completed_at or score'::text;
  end if;

  -- neither path matview reads a column named status, pass_required or
  -- completed (the control: the path views they read have such columns),
  -- and each carries a comment that names step 21
  for r in
    select n.name, rc.relname::text as rel, a.attname::text as col
      from unnest(array['mv_path_enrollment_status', 'mv_path_performance']) as n(name)
      join pg_rewrite w on w.ev_class = to_regclass('public.' || n.name)
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
      join pg_class rc on rc.oid = d.refobjid
      join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
     where a.attname in ('status', 'pass_required', 'completed')
  loop
    bad := bad || format('%s reads %s.%s', r.name, r.rel, r.col);
  end loop;
  if (select count(*) from pg_attribute a
       where (a.attrelid = to_regclass('public.v_path_progress') and a.attname in ('status', 'completed'))
          or (a.attrelid = to_regclass('public.v_path_step_status') and a.attname = 'pass_required')) <> 3 then
    bad := bad || 'the control: v_path_progress has no status or completed, or v_path_step_status no pass_required'::text;
  end if;
  if coalesce(obj_description(to_regclass('public.mv_path_enrollment_status'), 'pg_class'), '') !~ 'step 21'
     or coalesce(obj_description(to_regclass('public.mv_path_performance'), 'pg_class'), '') !~ 'step 21' then
    bad := bad || 'a path matview carries no comment that names step 21'::text;
  end if;

  -- mv_product_leaderboard (new, so not in pre_0109_matviews): a filled
  -- materialized view, its columns and types, its one unique index and the
  -- exact set of relations it reads
  if not exists (select 1 from pg_class c
                  where c.oid = to_regclass('public.mv_product_leaderboard') and c.relkind = 'm' and c.relispopulated) then
    bad := bad || 'mv_product_leaderboard is not a populated materialized view'::text;
  end if;
  if exists (select 1 from pg_temp.pre_0109_matviews p where p.name = 'mv_product_leaderboard') then
    bad := bad || 'mv_product_leaderboard existed before 0109'::text;
  end if;
  select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
    from pg_attribute a
   where a.attrelid = to_regclass('public.mv_product_leaderboard') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'organization_id uuid, context_kind text, instance_id uuid, user_id uuid, completions integer, '
                        || 'avg_score numeric(6,4), refreshed_at timestamp with time zone' then
    bad := bad || format('mv_product_leaderboard columns: %s', coalesce(v, 'none'));
  end if;
  select string_agg(pg_get_indexdef(i.indexrelid), ' | ' order by pg_get_indexdef(i.indexrelid)) into v
    from pg_index i where i.indrelid = to_regclass('public.mv_product_leaderboard');
  if v is distinct from 'CREATE UNIQUE INDEX mv_product_leaderboard_idx ON public.mv_product_leaderboard USING btree '
                        || '(organization_id, context_kind, instance_id, user_id)' then
    bad := bad || format('mv_product_leaderboard indexes: %s', coalesce(v, 'none'));
  end if;
  select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}')::text into v
    from pg_rewrite w
    join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                    and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
    join pg_class rc on rc.oid = d.refobjid
   where w.ev_class = to_regclass('public.mv_product_leaderboard');
  if v is distinct from '{courses,organization_members,v_context_attempt_summary}' then
    bad := bad || format('mv_product_leaderboard reads %s (expected {courses,organization_members,v_context_attempt_summary})', v);
  end if;

  -- each of the three leaderboard matviews reads official_attempt_id of
  -- v_context_attempt_summary, and no column named for a status, a
  -- completion or a pass rule (the control: v_context_attempt_summary has
  -- ever_completed and official_status), and carries a comment that names
  -- step 21
  for r in
    select n.name,
           exists (select 1
                     from pg_rewrite w
                     join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                     and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
                     join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
                    where w.ev_class = to_regclass('public.' || n.name)
                      and d.refobjid = to_regclass('public.v_context_attempt_summary')
                      and a.attname = 'official_attempt_id') as reads_official,
           (select coalesce(string_agg(distinct rc.relname || '.' || a.attname, ',' order by rc.relname || '.' || a.attname), '')
              from pg_rewrite w
              join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                              and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
              join pg_class rc on rc.oid = d.refobjid
              join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
             where w.ev_class = to_regclass('public.' || n.name)
               and a.attname in ('status', 'completion_status', 'success_status', 'latest_completion', 'latest_success',
                                 'latest_live_completion', 'latest_live_success', 'ever_completed', 'ever_passed',
                                 'official_status', 'pass_required')) as done_cols,
           coalesce(obj_description(to_regclass('public.' || n.name), 'pg_class'), '') as note
      from unnest(array['mv_leaderboard', 'mv_learner_metrics', 'mv_product_leaderboard']) as n(name)
  loop
    if not r.reads_official then
      bad := bad || format('%s does not read official_attempt_id of v_context_attempt_summary', r.name);
    end if;
    if r.done_cols <> '' then
      bad := bad || format('%s reads %s, a status, a completion or a pass rule', r.name, r.done_cols);
    end if;
    if r.note !~ 'ADR 0024 steps? 21\M' then
      bad := bad || format('%s carries no comment that names step 21', r.name);
    end if;
  end loop;
  if (select count(*) from pg_attribute a
       where a.attrelid = to_regclass('public.v_context_attempt_summary') and not a.attisdropped
         and a.attname in ('ever_completed', 'official_status')) <> 2 then
    bad := bad || 'the control: v_context_attempt_summary lacks ever_completed or official_status'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) the Attention Center's overdue count, public.attention_overdue_count(uuid)
-- (ADR 0024 step 21), last defined in 0087, from the catalog: exactly one
-- function of that name; its argument, result, language, volatility,
-- security definer, set-returning and pinned search_path, each read here
-- and equal to the row before-0109.sql kept (pg_temp.pre_0109_functions),
-- and the same oid; kept is whether its definition must be the one
-- before-0109.sql found (0087's, with no comment) or 0109's, replaced in
-- place: a definition other than the one kept, a comment that names step
-- 21, a body (comments dropped) that reads v_individual_enrollment_status,
-- v_path_progress and journey_enrollments and tests status = 'active', and
-- names none of course_attempts, course_assignments,
-- learning_path_assignments, completion_status and success_status. Then its
-- execute privilege: anon and authenticated may not call it, service_role
-- may, and PUBLIC holds nothing.
do $$
declare
  bad  text[] := '{}';
  kept constant boolean := false;
  n    bigint;
  src  text;
  f    record;
  p    record;
  m    record;
begin
  if to_regclass('pg_temp.pre_0109_functions') is null then
    raise exception 'assert-0109: (0) the function was not kept (before-0109.sql comes before this file)';
  end if;
  select count(*) into n from pg_proc pr
   where pr.pronamespace = 'public'::regnamespace and pr.proname = 'attention_overdue_count';
  if n <> 1 then
    bad := bad || format('%s function(s) named public.attention_overdue_count, not 1', n);
  end if;
  select pr.oid as fn_oid, pg_get_function_identity_arguments(pr.oid) as args,
         pg_get_function_result(pr.oid) as result, l.lanname::text as lang, pr.provolatile::text as volatile,
         pr.prosecdef as secdef, pr.proretset as retset, array_to_string(pr.proconfig, ',') as config,
         replace(pg_get_functiondef(pr.oid), chr(13), '') as def, obj_description(pr.oid, 'pg_proc') as note
    into f
    from pg_proc pr
    join pg_language l on l.oid = pr.prolang
   where pr.oid = to_regprocedure('public.attention_overdue_count(uuid)');
  if f.fn_oid is null then
    raise exception 'assert-0109: (0) public.attention_overdue_count(uuid) is missing';
  end if;
  select * into p from pg_temp.pre_0109_functions where name = 'attention_overdue_count';
  if p.fn_oid is null then
    raise exception 'assert-0109: (0) before-0109.sql kept no row for attention_overdue_count';
  end if;

  if concat_ws('|', f.args, f.result, f.lang, f.volatile, f.secdef::text, f.retset::text, f.config)
     is distinct from 'p_org uuid|TABLE(overdue_count integer, latest_due timestamp with time zone)|sql|s|true|true|search_path=public' then
    bad := bad || format('attention_overdue_count reads %s',
                         concat_ws('|', f.args, f.result, f.lang, f.volatile, f.secdef::text, f.retset::text, f.config));
  end if;
  if (f.fn_oid, f.args, f.result, f.lang, f.volatile, f.secdef, f.retset, f.config)
     is distinct from (p.fn_oid, p.args, p.result, p.lang, p.volatile, p.secdef, p.retset, p.config) then
    bad := bad || format('attention_overdue_count: its oid or an attribute differs from the row before-0109.sql kept (%s)',
                         concat_ws('|', p.fn_oid, p.args, p.result, p.lang, p.volatile, p.secdef::text, p.retset::text, p.config));
  end if;
  if kept then
    if f.def is distinct from p.def then
      bad := bad || 'attention_overdue_count: its definition is not the one before-0109.sql found'::text;
    end if;
    if f.note is not null then
      bad := bad || format('attention_overdue_count carries a comment (none expected): %s', f.note);
    end if;
  else
    if f.def is not distinct from p.def then
      bad := bad || 'attention_overdue_count: its definition is still the one before-0109.sql found'::text;
    end if;
    if coalesce(f.note, '') !~ 'ADR 0024 steps? 21\M' then
      bad := bad || 'attention_overdue_count carries no comment that names step 21'::text;
    end if;
    select regexp_replace(regexp_replace(pr.prosrc, '/\*.*?\*/', ' ', 'g'), '-{2}.*$', ' ', 'gn') into src
      from pg_proc pr where pr.oid = f.fn_oid;
    if not (src ~ '\mv_individual_enrollment_status\M' and src ~ '\mv_path_progress\M'
            and src ~ '\mjourney_enrollments\M' and src ~* 'status\s*=\s*''active''') then
      bad := bad || 'attention_overdue_count does not read v_individual_enrollment_status, v_path_progress and journey_enrollments with an active status test'::text;
    end if;
    if src ~ '\m(course_attempts|course_assignments|learning_path_assignments|completion_status|success_status)\M' then
      bad := bad || 'attention_overdue_count reads an attempt or an assignment itself, not the product views'::text;
    end if;
  end if;

  for m in
    select r.rol from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
     where has_function_privilege(r.rol, 'public.attention_overdue_count(uuid)', 'execute')
           is distinct from (r.rol = 'service_role')
  loop
    bad := bad || format('attention_overdue_count: execute for %s differs from the expectation', m.rol);
  end loop;
  if exists (select 1 from pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
              where pr.oid = to_regprocedure('public.attention_overdue_count(uuid)') and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege on attention_overdue_count'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) real refusals, as each API role, in a savepoint. One row of the log
-- exists (written as postgres), so a read that passes reads it.
insert into public.report_refresh_log (view_name, duration_ms, rows, error)
values ('assert-0109', 1, 0, null);

savepoint s0;
grant usage on schema public to anon, authenticated, service_role;
create temporary table r0109_roles (who text, what text, got text);
grant select, insert on pg_temp.r0109_roles to anon, authenticated, service_role;
grant execute on all functions in schema pg_temp to anon, authenticated, service_role;

set local role anon;
insert into pg_temp.r0109_roles
select 'anon', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the table', 'select 1 from public.report_refresh_log'),
  ('select the view', 'select 1 from public.v_individual_enrollment_status'),
  ('select a table it holds select on (control)', 'select 1 from public.courses where false'),
  ('select the path status matview', 'select 1 from public.mv_path_enrollment_status where false'),
  ('select the path performance matview', 'select 1 from public.mv_path_performance where false'),
  ('select the question breakdown matview', 'select 1 from public.mv_course_interaction_breakdown where false'),
  ('select the question top-wrong matview', 'select 1 from public.mv_course_interaction_top_wrong where false'),
  ('select the leaderboard matview', 'select 1 from public.mv_leaderboard where false'),
  ('select the learner metrics matview', 'select 1 from public.mv_learner_metrics where false'),
  ('select the product leaderboard matview', 'select 1 from public.mv_product_leaderboard where false'),
  ('call the overdue count', 'select * from public.attention_overdue_count(''00000000-0000-0000-0000-00000000000a'')')
) as s(what, stmt);
reset role;

set local role authenticated;
insert into pg_temp.r0109_roles
select 'authenticated', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the table', 'select 1 from public.report_refresh_log'),
  ('insert into the table', 'insert into public.report_refresh_log (view_name, duration_ms) values (''x'', 1)'),
  ('select the view (control)', 'select 1 from public.v_individual_enrollment_status where false'),
  ('select the path status matview', 'select 1 from public.mv_path_enrollment_status where false'),
  ('select the path performance matview', 'select 1 from public.mv_path_performance where false'),
  ('select the question breakdown matview', 'select 1 from public.mv_course_interaction_breakdown where false'),
  ('select the question top-wrong matview', 'select 1 from public.mv_course_interaction_top_wrong where false'),
  ('select the leaderboard matview', 'select 1 from public.mv_leaderboard where false'),
  ('select the learner metrics matview', 'select 1 from public.mv_learner_metrics where false'),
  ('select the product leaderboard matview', 'select 1 from public.mv_product_leaderboard where false'),
  ('call the overdue count', 'select * from public.attention_overdue_count(''00000000-0000-0000-0000-00000000000a'')')
) as s(what, stmt);
reset role;

set local role service_role;
insert into pg_temp.r0109_roles
select 'service_role', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('insert into the table', 'insert into public.report_refresh_log (view_name, duration_ms) values (''x'', 1)'),
  ('update the table', 'update public.report_refresh_log set error = ''x'''),
  ('delete from the table', 'delete from public.report_refresh_log'),
  ('select the table (control)', 'select 1 from public.report_refresh_log'),
  ('select the path status matview (control)', 'select 1 from public.mv_path_enrollment_status where false'),
  ('select the path performance matview (control)', 'select 1 from public.mv_path_performance where false'),
  ('select the question breakdown matview (control)', 'select 1 from public.mv_course_interaction_breakdown where false'),
  ('select the question top-wrong matview (control)', 'select 1 from public.mv_course_interaction_top_wrong where false'),
  ('select the leaderboard matview (control)', 'select 1 from public.mv_leaderboard where false'),
  ('select the learner metrics matview (control)', 'select 1 from public.mv_learner_metrics where false'),
  ('select the product leaderboard matview (control)', 'select 1 from public.mv_product_leaderboard where false'),
  ('call the overdue count (control)', 'select * from public.attention_overdue_count(''00000000-0000-0000-0000-00000000000a'')')
) as s(what, stmt);
reset role;

-- the controls: once the privileges are granted (and taken back right
-- after, as postgres), an anon and an authenticated select read no row of
-- the one the table holds (the policy), and the service_role writes pass,
-- so each 42501 above is the missing privilege
grant select on public.report_refresh_log to anon, authenticated;
grant insert, update, delete on public.report_refresh_log to service_role;
set local role anon;
insert into pg_temp.r0109_roles
values ('anon', 'select the table, granted (control: the policy)',
        pg_temp.as_owner_state('select 1 from public.report_refresh_log'));
reset role;
set local role authenticated;
insert into pg_temp.r0109_roles
values ('authenticated', 'select the table, granted (control: the policy)',
        pg_temp.as_owner_state('select 1 from public.report_refresh_log'));
reset role;
set local role service_role;
insert into pg_temp.r0109_roles
select 'service_role', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('insert into the table, granted (control)', 'insert into public.report_refresh_log (view_name, duration_ms) values (''x'', 1)'),
  ('update the table, granted (control)', 'update public.report_refresh_log set error = ''x'''),
  ('delete from the table, granted (control)', 'delete from public.report_refresh_log')
) as s(what, stmt);
reset role;
revoke select on public.report_refresh_log from anon, authenticated;
revoke insert, update, delete on public.report_refresh_log from service_role;

-- the control of the path matviews' 42501: once anon is granted select (and
-- it is taken back right after, as postgres), both reads pass
grant select on public.mv_path_enrollment_status, public.mv_path_performance to anon;
set local role anon;
insert into pg_temp.r0109_roles
select 'anon', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the path status matview, granted (control)', 'select 1 from public.mv_path_enrollment_status where false'),
  ('select the path performance matview, granted (control)', 'select 1 from public.mv_path_performance where false')
) as s(what, stmt);
reset role;
revoke select on public.mv_path_enrollment_status, public.mv_path_performance from anon;

-- the control of the question matviews' 42501, in the same way
grant select on public.mv_course_interaction_breakdown, public.mv_course_interaction_top_wrong to anon;
set local role anon;
insert into pg_temp.r0109_roles
select 'anon', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the question breakdown matview, granted (control)', 'select 1 from public.mv_course_interaction_breakdown where false'),
  ('select the question top-wrong matview, granted (control)', 'select 1 from public.mv_course_interaction_top_wrong where false')
) as s(what, stmt);
reset role;
revoke select on public.mv_course_interaction_breakdown, public.mv_course_interaction_top_wrong from anon;

-- the control of the leaderboard matviews' 42501, in the same way
grant select on public.mv_leaderboard, public.mv_learner_metrics, public.mv_product_leaderboard to anon;
set local role anon;
insert into pg_temp.r0109_roles
select 'anon', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the leaderboard matview, granted (control)', 'select 1 from public.mv_leaderboard where false'),
  ('select the learner metrics matview, granted (control)', 'select 1 from public.mv_learner_metrics where false'),
  ('select the product leaderboard matview, granted (control)', 'select 1 from public.mv_product_leaderboard where false')
) as s(what, stmt);
reset role;
revoke select on public.mv_leaderboard, public.mv_learner_metrics, public.mv_product_leaderboard from anon;

-- the control of the overdue count's 42501: once anon is granted execute
-- (and it is taken back right after, as postgres), the call answers its one
-- row
grant execute on function public.attention_overdue_count(uuid) to anon;
set local role anon;
insert into pg_temp.r0109_roles
values ('anon', 'call the overdue count, granted (control)', pg_temp.as_owner_state('select * from public.attention_overdue_count(''00000000-0000-0000-0000-00000000000a'')'));
reset role;
revoke execute on function public.attention_overdue_count(uuid) from anon;

do $$
declare
  bad text[] := '{}';
  r   record;
  exp text;
begin
  if (select count(*) from pg_temp.r0109_roles) <> 47 then
    bad := bad || format('%s of the 47 role cases ran', (select count(*) from pg_temp.r0109_roles));
  end if;
  for r in select * from pg_temp.r0109_roles loop
    exp := case r.who || '/' || r.what
      when 'anon/select a table it holds select on (control)' then 'no error, 0 row(s)'
      when 'authenticated/select the view (control)' then 'no error, 0 row(s)'
      when 'service_role/select the table (control)' then 'no error, 1 row(s)'
      when 'service_role/insert into the table, granted (control)' then 'no error, 1 row(s)'
      when 'service_role/update the table, granted (control)' then 'no error, 2 row(s)'
      when 'service_role/delete from the table, granted (control)' then 'no error, 2 row(s)'
      when 'authenticated/select the table, granted (control: the policy)' then 'no error, 0 row(s)'
      when 'anon/select the table, granted (control: the policy)' then 'no error, 0 row(s)'
      when 'service_role/select the path status matview (control)' then 'no error, 0 row(s)'
      when 'service_role/select the path performance matview (control)' then 'no error, 0 row(s)'
      when 'anon/select the path status matview, granted (control)' then 'no error, 0 row(s)'
      when 'anon/select the path performance matview, granted (control)' then 'no error, 0 row(s)'
      when 'service_role/select the question breakdown matview (control)' then 'no error, 0 row(s)'
      when 'service_role/select the question top-wrong matview (control)' then 'no error, 0 row(s)'
      when 'anon/select the question breakdown matview, granted (control)' then 'no error, 0 row(s)'
      when 'anon/select the question top-wrong matview, granted (control)' then 'no error, 0 row(s)'
      when 'service_role/select the leaderboard matview (control)' then 'no error, 0 row(s)'
      when 'service_role/select the learner metrics matview (control)' then 'no error, 0 row(s)'
      when 'anon/select the leaderboard matview, granted (control)' then 'no error, 0 row(s)'
      when 'anon/select the learner metrics matview, granted (control)' then 'no error, 0 row(s)'
      when 'service_role/select the product leaderboard matview (control)' then 'no error, 0 row(s)'
      when 'anon/select the product leaderboard matview, granted (control)' then 'no error, 0 row(s)'
      when 'service_role/call the overdue count (control)' then 'no error, 1 row(s)'
      when 'anon/call the overdue count, granted (control)' then 'no error, 1 row(s)'
      else '42501'
    end;
    if r.got is distinct from exp then
      bad := bad || format('as %s, %s: %s (expected %s)', r.who, r.what, coalesce(r.got, 'null'), exp);
    end if;
  end loop;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s0;

-- ---------------------------------------------------------------------------
-- (1) the view on the 0107 seed
-- ---------------------------------------------------------------------------
insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, assigned_by, due_at)
values (pg_temp.id_0109('000109020001'), '00000000-0000-0000-0000-000107040001', '00000000-0000-0000-0000-00000000000a',
        'user', '00000000-0000-0000-0000-000107010006', '00000000-0000-0000-0000-0000000000a2', null);

do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  li  constant uuid := '00000000-0000-0000-0000-000107010001';
  lp  constant uuid := '00000000-0000-0000-0000-000107010002';
  lb  constant uuid := '00000000-0000-0000-0000-000107010003';
  ls  constant uuid := '00000000-0000-0000-0000-000107010006';
  c1  constant uuid := '00000000-0000-0000-0000-0000000000c1';
  c2  constant uuid := '00000000-0000-0000-0000-0000000000c2';
  k   constant uuid := '00000000-0000-0000-0000-000107040001';
begin
  for r in
    select * from (values
      -- test 3: an official pass (the revision row is no attempt)
      ('I on C1', c1, li, 'completed passed=true score=0.9 started=true completed=true due=- overdue=false'),
      -- test 5: an open first attempt, no official attempt
      ('I on C2', c2, li, 'in_progress passed=false score=- started=true completed=false due=- overdue=false'),
      -- test 1: a live granted retake after a pass (B's path rows are not read)
      ('B on C1', c1, lb, 'in_progress passed=true score=0.95 started=true completed=true due=- overdue=false'),
      -- test 3: completed with no verdict on a course that requires no pass
      -- (S's previews, one of them a grant's target, are no attempt)
      ('S on K', k, ls, 'completed passed=false score=- started=true completed=true due=- overdue=false')
    ) as t(who, course, usr, want)
  loop
    got := pg_temp.row_0109(r.course, r.usr);
    if got is distinct from r.want then
      bad := bad || format('%s: %s (expected %s)', r.who, got, r.want);
    end if;
  end loop;

  -- the completed_at of a completed row is its official attempt's
  if (select completed_at from public.v_individual_enrollment_status where course_id = c1 and user_id = li)
     is distinct from (select completed_at from public.course_attempts where id = '00000000-0000-0000-0000-000107070001') then
    bad := bad || 'I on C1: completed_at is not the official attempt''s'::text;
  end if;
  -- started_at is the earliest live Individual row (B's abandoned and path rows are not read)
  if (select started_at from public.v_individual_enrollment_status where course_id = c1 and user_id = lb)
     is distinct from (select started_at from public.course_attempts where id = '00000000-0000-0000-0000-000107070007') then
    bad := bad || 'B on C1: started_at is not the earliest Individual row''s'::text;
  end if;

  -- P (path only) has no row; I, B and S have exactly the rows above
  if exists (select 1 from public.v_individual_enrollment_status where user_id = lp) then
    bad := bad || 'P (path only) has a row'::text;
  end if;
  if (select count(*) from public.v_individual_enrollment_status where user_id in (li, lb, ls)) <> 4 then
    bad := bad || format('I, B and S read %s rows (expected 4)',
                         (select count(*) from public.v_individual_enrollment_status where user_id in (li, lb, ls)));
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (1) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (2) one fixture learner per test
-- ---------------------------------------------------------------------------
-- Courses CN (no pass required) and CR (pass required), each with one
-- SCORM 1.2 version; learners F1 to F12, members of Org A, each assigned one
-- course by a user row. F9 is the control of test 1: F1's two rows without
-- the grant. F10 and F11 are on CR: a failed result, and the same result
-- with a live granted retake after it. F12 is test 1 on CR: F1's rows on a
-- course that needs a pass.
do $$
declare
  org constant uuid := '00000000-0000-0000-0000-00000000000a';
  i   int;
begin
  for i in 1..12 loop
    -- a synthetic login name, not an address (profiles.email is not null)
    insert into auth.users (id, email)
    values (pg_temp.id_0109('0001090100' || lpad(i::text, 2, '0')), format('learner-f%s-0109', i));
    insert into public.organization_members (organization_id, user_id, role)
    values (org, pg_temp.id_0109('0001090100' || lpad(i::text, 2, '0')), 'user');
  end loop;
  insert into public.courses (id, organization_id, title, slug, pass_required) values
    (pg_temp.id_0109('000109030001'), org, 'CN (0109)', 'cn-0109', false),
    (pg_temp.id_0109('000109030002'), org, 'CR (0109)', 'cr-0109', true);
  insert into public.course_packages (id, course_id, language, is_active) values
    (pg_temp.id_0109('000109031001'), pg_temp.id_0109('000109030001'), null, true),
    (pg_temp.id_0109('000109031002'), pg_temp.id_0109('000109030002'), null, true);
  insert into public.course_versions (id, course_id, package_id, version_number, manifest_type, launch_url,
                                      storage_prefix, manifest_data) values
    (pg_temp.id_0109('000109032001'), pg_temp.id_0109('000109030001'), pg_temp.id_0109('000109031001'), 1, 'scorm12',
     'index.html', 'courses/cn-0109/v1/', '{"title":"CN (0109)"}'),
    (pg_temp.id_0109('000109032002'), pg_temp.id_0109('000109030002'), pg_temp.id_0109('000109031002'), 1, 'scorm12',
     'index.html', 'courses/cr-0109/v1/', '{"title":"CR (0109)"}');
end
$$;

-- assignments: (learner, course, due date)
insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, assigned_by, due_at)
select pg_temp.id_0109('0001090400' || lpad(t.f::text, 2, '0')), pg_temp.id_0109(t.course),
       '00000000-0000-0000-0000-00000000000a', 'user', pg_temp.id_0109('0001090100' || lpad(t.f::text, 2, '0')),
       '00000000-0000-0000-0000-0000000000a2', t.due::timestamptz
from (values
  (1, '000109030001', '2000-01-01 00:00:00+00'),
  (2, '000109030001', '2000-01-01 00:00:00+00'),
  (3, '000109030002', '2000-01-01 00:00:00+00'),
  (4, '000109030002', '2000-01-01 00:00:00+00'),
  (5, '000109030001', null),
  (6, '000109030001', '2999-01-01 00:00:00+00'),
  (7, '000109030001', '2000-01-01 00:00:00+00'),
  (8, '000109030001', '2000-01-01 00:00:00+00'),
  (9, '000109030001', null),
  (10, '000109030002', '2000-01-01 00:00:00+00'),
  (11, '000109030002', '2000-01-01 00:00:00+00'),
  (12, '000109030002', '2000-01-01 00:00:00+00')
) as t(f, course, due);

-- attempts, each naming its context: (n, learner, version, status,
-- completion, success, score, minutes ago)
insert into public.course_attempts (id, course_version_id, user_id, organization_id, status, completion_status,
                                    success_status, score, started_at, completed_at, context_kind, is_preview,
                                    is_revision, launch_mode)
select pg_temp.id_0109('0001090500' || lpad(t.n::text, 2, '0')), pg_temp.id_0109(t.ver),
       pg_temp.id_0109('0001090100' || lpad(t.f::text, 2, '0')), '00000000-0000-0000-0000-00000000000a',
       t.st, t.comp, t.succ, t.score, now() - make_interval(mins => t.ago),
       case when t.comp = 'completed' then now() - make_interval(mins => t.ago - 1) end,
       'individual', false, false, 'Normal'
from (values
  -- F1, CN: a pass, then the retake a grant names, open
  (1, 1, '000109032001', 'passed',      'completed',   'passed',  0.9::numeric, 300),
  (2, 1, '000109032001', 'in_progress', 'in_progress', 'unknown', null,         60),
  -- F2, CN: a failed official result
  (3, 2, '000109032001', 'failed',      'completed',   'failed',  0.2,          300),
  -- F3, CR: a pass
  (4, 3, '000109032002', 'passed',      'completed',   'passed',  0.8,          300),
  -- F4, CR: completed with no verdict
  (5, 4, '000109032002', 'completed',   'completed',   'unknown', null,         300),
  -- F5, CN: completed with no verdict
  (6, 5, '000109032001', 'completed',   'completed',   'unknown', null,         300),
  -- F6, CN: an open first attempt
  (7, 6, '000109032001', 'in_progress', 'in_progress', 'unknown', null,         60),
  -- F7, CN: only reset rows, one of them completed
  (8, 7, '000109032001', 'abandoned',   'in_progress', 'unknown', null,         300),
  (9, 7, '000109032001', 'abandoned',   'completed',   'passed',  1.0,          200),
  -- F9, CN: F1's two rows, and no grant names the open one
  (10, 9, '000109032001', 'passed',     'completed',   'passed',  0.9,          300),
  (11, 9, '000109032001', 'in_progress', 'in_progress', 'unknown', null,        60),
  -- F10, CR: a failed official result
  (12, 10, '000109032002', 'failed',     'completed',   'failed',  0.2,          300),
  -- F11, CR: the same failed result, then the retake a grant names, open
  (13, 11, '000109032002', 'failed',     'completed',   'failed',  0.2,          300),
  (14, 11, '000109032002', 'in_progress', 'in_progress', 'unknown', null,        60),
  -- F12, CR: a pass, then the retake a grant names, open
  (15, 12, '000109032002', 'passed',     'completed',   'passed',  0.9,          300),
  (16, 12, '000109032002', 'in_progress', 'in_progress', 'unknown', null,        60)
) as t(n, f, ver, st, comp, succ, score, ago);

insert into public.attempt_requests (id, organization_id, course_id, user_id, status, decided_at, used_at, used_attempt_id)
values (pg_temp.id_0109('000109060001'), '00000000-0000-0000-0000-00000000000a', pg_temp.id_0109('000109030001'),
        pg_temp.id_0109('000109010001'), 'approved', now() - interval '2 hours', now() - interval '1 hour',
        pg_temp.id_0109('000109050002')),
       (pg_temp.id_0109('000109060002'), '00000000-0000-0000-0000-00000000000a', pg_temp.id_0109('000109030002'),
        pg_temp.id_0109('000109010011'), 'approved', now() - interval '2 hours', now() - interval '1 hour',
        pg_temp.id_0109('000109050014')),
       (pg_temp.id_0109('000109060003'), '00000000-0000-0000-0000-00000000000a', pg_temp.id_0109('000109030002'),
        pg_temp.id_0109('000109010012'), 'approved', now() - interval '2 hours', now() - interval '1 hour',
        pg_temp.id_0109('000109050016'));

do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  cn  constant uuid := pg_temp.id_0109('000109030001');
  cr  constant uuid := pg_temp.id_0109('000109030002');
begin
  for r in
    select * from (values
      ('test 1, F1: a live granted retake after a pass, due in the past', cn, 1,
       'in_progress passed=true score=0.9 started=true completed=true due=2000-01-01 overdue=false'),
      ('test 2, F2: a failed result on a course that needs no pass, due in the past', cn, 2,
       'failed passed=false score=0.2 started=true completed=true due=2000-01-01 overdue=false'),
      ('test 3, F3: a passed result, due in the past', cr, 3,
       'completed passed=true score=0.8 started=true completed=true due=2000-01-01 overdue=false'),
      ('test 4, F4: completed with no verdict on a course that needs a pass, due in the past', cr, 4,
       'in_progress passed=false score=- started=true completed=false due=2000-01-01 overdue=true'),
      ('test 3, F5: completed with no verdict on a course that needs no pass', cn, 5,
       'completed passed=false score=- started=true completed=true due=- overdue=false'),
      ('test 5, F6: an open first attempt, due in the future', cn, 6,
       'in_progress passed=false score=- started=true completed=false due=2999-01-01 overdue=false'),
      ('test 6, F7: only reset rows, due in the past', cn, 7,
       'not_started passed=false score=- started=false completed=false due=2000-01-01 overdue=true'),
      ('test 6, F8: no row, due in the past', cn, 8,
       'not_started passed=false score=- started=false completed=false due=2000-01-01 overdue=true'),
      ('control of test 1, F9: the same rows as F1 and no grant', cn, 9,
       'completed passed=true score=0.9 started=true completed=true due=- overdue=false'),
      ('test 2, F10: a failed result on a course that needs a pass, due in the past', cr, 10,
       'failed passed=false score=0.2 started=true completed=false due=2000-01-01 overdue=true'),
      ('test 1, F11: a live granted retake after a failed result on a course that needs a pass, due in the past', cr, 11,
       'in_progress passed=false score=0.2 started=true completed=false due=2000-01-01 overdue=true'),
      ('test 1, F12: a live granted retake after a pass on a course that needs a pass, due in the past', cr, 12,
       'in_progress passed=true score=0.9 started=true completed=true due=2000-01-01 overdue=false')
    ) as t(what, course, f, want)
  loop
    got := pg_temp.row_0109(r.course, pg_temp.id_0109('0001090100' || lpad(r.f::text, 2, '0')));
    if got is distinct from r.want then
      bad := bad || format('%s: %s (expected %s)', r.what, got, r.want);
    end if;
  end loop;

  -- while the granted retake is live, completed_at is the standing official
  -- attempt's (ADR 0014 steps 7 and 10)
  if (select completed_at from public.v_individual_enrollment_status
       where course_id = cn and user_id = pg_temp.id_0109('000109010001'))
     is distinct from (select completed_at from public.course_attempts where id = pg_temp.id_0109('000109050001')) then
    bad := bad || 'F1: completed_at is not the standing official attempt''s'::text;
  end if;
  if (select completed_at from public.v_individual_enrollment_status
       where course_id = cr and user_id = pg_temp.id_0109('000109010012'))
     is distinct from (select completed_at from public.course_attempts where id = pg_temp.id_0109('000109050015')) then
    bad := bad || 'F12: completed_at is not the standing official attempt''s'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (2) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (3) as authenticated
-- ---------------------------------------------------------------------------
-- a3, a member of QA Org, is assigned QA Org's course, so their own row
-- exists (the control of "reads none of Org A's rows").
insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, assigned_by, due_at)
values (pg_temp.id_0109('000109020002'), '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-00000000000b',
        'user', '00000000-0000-0000-0000-0000000000a3', null, null);

create temporary table r0109_reads (who text, what text, got text);
grant select, insert on pg_temp.r0109_reads to authenticated;
grant execute on all functions in schema pg_temp to authenticated;

-- F3, a learner
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-000109010003", "role": "authenticated"}', true);
set local role authenticated;
insert into pg_temp.r0109_reads values
  ('F3', 'own row', pg_temp.row_0109(pg_temp.id_0109('000109030002'), pg_temp.id_0109('000109010003'))),
  ('F3', 'other learners'' rows', pg_temp.as_owner_state(
     'select 1 from public.v_individual_enrollment_status where user_id <> ''00000000-0000-0000-0000-000109010003''')),
  ('F3', 'all rows', pg_temp.as_owner_state('select 1 from public.v_individual_enrollment_status'));
reset role;

-- S, an admin of Org A
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-000107010006", "role": "authenticated"}', true);
set local role authenticated;
insert into pg_temp.r0109_reads values
  ('S', 'Org A rows', pg_temp.org_0109('00000000-0000-0000-0000-00000000000a'));
reset role;

-- a3, a member of QA Org
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000000a3", "role": "authenticated"}', true);
set local role authenticated;
insert into pg_temp.r0109_reads values
  ('a3', 'Org A rows', pg_temp.as_owner_state(
     'select 1 from public.v_individual_enrollment_status where organization_id = ''00000000-0000-0000-0000-00000000000a''')),
  ('a3', 'own row (control)', pg_temp.as_owner_state(
     'select 1 from public.v_individual_enrollment_status where user_id = ''00000000-0000-0000-0000-0000000000a3'''));
reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare
  bad text[] := '{}';
  r   record;
  exp text;
begin
  if (select count(*) from pg_temp.r0109_reads) <> 6 then
    bad := bad || format('%s of the 6 read cases ran', (select count(*) from pg_temp.r0109_reads));
  end if;
  for r in select * from pg_temp.r0109_reads loop
    exp := case r.who || '/' || r.what
      when 'F3/own row' then pg_temp.row_0109(pg_temp.id_0109('000109030002'), pg_temp.id_0109('000109010003'))
      when 'F3/other learners'' rows' then 'no error, 0 row(s)'
      when 'F3/all rows' then 'no error, 1 row(s)'
      when 'S/Org A rows' then pg_temp.org_0109('00000000-0000-0000-0000-00000000000a')
      when 'a3/Org A rows' then 'no error, 0 row(s)'
      when 'a3/own row (control)' then 'no error, 1 row(s)'
    end;
    if r.got is distinct from exp then
      bad := bad || format('as %s, %s: %s (expected %s)', r.who, r.what, coalesce(r.got, 'null'), coalesce(exp, 'no case'));
    end if;
  end loop;
  -- the controls: the learner's own row is not empty, and the admin reads
  -- more than one learner
  if (select got from pg_temp.r0109_reads where who = 'F3' and what = 'own row') = 'none' then
    bad := bad || 'F3 reads no own row'::text;
  end if;
  if (select count(distinct user_id) from public.v_individual_enrollment_status
       where organization_id = '00000000-0000-0000-0000-00000000000a') < 13 then
    bad := bad || 'Org A has fewer than 13 learners in the view as postgres'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (3) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (4) one of four words, one row per enrolment
-- ---------------------------------------------------------------------------
do $$
declare
  bad text[] := '{}';
  n_view bigint;
  n_enr  bigint;
  n_pair bigint;
begin
  if exists (select 1 from public.v_individual_enrollment_status
              where status is null or status not in ('not_started', 'in_progress', 'completed', 'failed')) then
    bad := bad || 'a row reads a status outside the four words'::text;
  end if;
  if exists (select 1 from public.v_individual_enrollment_status
              where passed is null or overdue is null or organization_id is null) then
    bad := bad || 'a row reads a null passed, overdue or organization_id'::text;
  end if;
  -- overdue reads done, never status alone: a completed row, and a row whose
  -- completed_at is set, is never overdue (the control: some row is overdue)
  if exists (select 1 from public.v_individual_enrollment_status where status = 'completed' and overdue) then
    bad := bad || 'a row reads completed and overdue'::text;
  end if;
  if exists (select 1 from public.v_individual_enrollment_status where completed_at is not null and overdue) then
    bad := bad || 'a row reads a completed_at and overdue'::text;
  end if;
  if not exists (select 1 from public.v_individual_enrollment_status where overdue) then
    bad := bad || 'no row reads overdue (the control of the two checks above)'::text;
  end if;
  select count(*), count(distinct (course_id, user_id)) into n_view, n_pair from public.v_individual_enrollment_status;
  select count(*) into n_enr from public.v_course_enrollments_expanded;
  if n_view <> n_enr or n_pair <> n_view or n_view < 17 then
    bad := bad || format('the view has %s rows over %s (course, learner) pairs; v_course_enrollments_expanded has %s',
                         n_view, n_pair, n_enr);
  end if;
  if exists (select 1 from public.v_course_enrollments_expanded e
              where not exists (select 1 from public.v_individual_enrollment_status v
                                 where v.course_id = e.course_id and v.user_id = e.user_id)) then
    bad := bad || 'an enrolment of v_course_enrollments_expanded has no row'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (4) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (5) parity: the Individual status against its TypeScript twin
-- ---------------------------------------------------------------------------
-- The cases of fixtures/parity-individual.cases.json (ADR 0024 steps 52 and
-- 62), loaded by the scenario's cases step, run against the view: the world
-- once, each case in a subtransaction undone after it. Every case is due in
-- the past, so done is read as not overdue and checked against completed_at.
-- The scaffold is assert-0107-parity.sql's, cut to the tables this pair uses;
-- p109_diff is its par_diff renamed, and tests/unit/context-parity.test.ts
-- compares the two bodies.

-- The insert order: parents first (a grant after the attempt it names).
create function pg_temp.p109_tables() returns text[] language sql immutable as $$
  select array['organizations', 'users', 'courses', 'course_versions', 'learning_paths', 'course_assignments',
               'course_attempts', 'attempt_requests']
$$;

-- The NOT NULL columns a case does not care about; the row overrides each.
create function pg_temp.p109_defaults(p_table text, r jsonb) returns jsonb language sql immutable as $$
  select (case p_table
    when 'organizations' then jsonb_build_object('name', 'parity', 'slug', 'parity-' || (r ->> 'id'))
    when 'courses' then jsonb_build_object('title', 'parity', 'slug', 'parity-' || (r ->> 'id'))
    when 'course_versions' then jsonb_build_object(
      'version_number', 1, 'manifest_type', 'scorm12', 'launch_url', 'index.html',
      'storage_prefix', 'parity/' || (r ->> 'id') || '/', 'manifest_data', '{}'::jsonb,
      'package_id', md5((r ->> 'id') || 'pkg')::uuid)
    when 'learning_paths' then jsonb_build_object('name', 'parity', 'slug', 'parity-' || (r ->> 'id'))
    else '{}'::jsonb
  end) || r
$$;

-- One row into one table, through jsonb_populate_record: the insert names
-- exactly the row's keys and the defaults', never a generated column; then
-- each generated column the row names is compared with the stored value.
-- users is the scaffold's own: an auth.users row (a synthetic login name, not
-- an address, as section (2) writes) and, with organization_id, an
-- organization_members row.
create function pg_temp.p109_put(p_table text, r jsonb) returns void language plpgsql as $$
declare
  v_row  jsonb;
  v_gen  text[];
  v_cols text[];
  v_bad  text[];
  v_list text;
  g      text;
  v_got  text;
begin
  if p_table = 'users' then
    insert into auth.users (id, email)
    values ((r ->> 'id')::uuid, 'parity-' || right(r ->> 'id', 12) || '-0109');
    if r ? 'organization_id' then
      insert into public.organization_members (organization_id, user_id, role, status)
      values ((r ->> 'organization_id')::uuid, (r ->> 'id')::uuid,
              coalesce(r ->> 'role', 'user')::public.org_role, coalesce(r ->> 'status', 'active'));
    end if;
    return;
  end if;
  if p_table = 'course_versions' then
    insert into public.course_packages (id, course_id)
    values (md5((r ->> 'id') || 'pkg')::uuid, (r ->> 'course_id')::uuid)
    on conflict (id) do nothing;
  end if;
  v_row := pg_temp.p109_defaults(p_table, r);
  select coalesce(array_agg(a.attname::text), '{}') into v_gen
    from pg_attribute a
   where a.attrelid = ('public.' || p_table)::regclass and a.attnum > 0 and not a.attisdropped
     and a.attgenerated <> '';
  select coalesce(array_agg(k order by k), '{}') into v_cols
    from jsonb_object_keys(v_row) as k
   where not (k = any(v_gen));
  select coalesce(array_agg(k), '{}') into v_bad
    from unnest(v_cols) as k
   where not exists (select 1 from pg_attribute a
                      where a.attrelid = ('public.' || p_table)::regclass and a.attname = k
                        and a.attnum > 0 and not a.attisdropped);
  if cardinality(v_bad) > 0 then
    raise exception 'assert-0109: (5) % has no column %', p_table, array_to_string(v_bad, ', ');
  end if;
  select string_agg(format('%I', k), ', ') into v_list from unnest(v_cols) as k;
  execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)',
                 p_table, v_list, v_list, p_table)
    using v_row;
  foreach g in array v_gen loop
    if r ? g then
      execute format('select %I::text from public.%I where id = $1', g, p_table) into v_got using (r ->> 'id')::uuid;
      if v_got is distinct from (r ->> g) then
        raise exception 'assert-0109: (5) %.% of % is generated as % (the fixture says %)',
          p_table, g, r ->> 'id', coalesce(v_got, 'null'), coalesce(r ->> g, 'null');
      end if;
    end if;
  end loop;
end
$$;

-- Every table of a world or of a case's given, in the scaffold's order.
create function pg_temp.p109_load(p_tables jsonb) returns void language plpgsql as $$
declare
  t text;
  r jsonb;
  v_unknown text;
begin
  if p_tables is null or p_tables = '{}'::jsonb then
    return;
  end if;
  select string_agg(k, ', ') into v_unknown
    from jsonb_object_keys(p_tables) as k
   where not (k = any(pg_temp.p109_tables()));
  if v_unknown is not null then
    raise exception 'assert-0109: (5) the scaffold has no table %', v_unknown;
  end if;
  foreach t in array pg_temp.p109_tables() loop
    for r in select x from jsonb_array_elements(coalesce(p_tables -> t, '[]'::jsonb)) as x loop
      perform pg_temp.p109_put(t, r);
    end loop;
  end loop;
end
$$;

-- The comparator, assert-0107-parity.sql's par_diff renamed: objects key by
-- key (a key on one side only is a mismatch), arrays in order, numbers at 4
-- decimals, an ISO time against an ISO time as timestamptz, anything else as
-- jsonb.
create function pg_temp.p109_diff(p text, want jsonb, got jsonb) returns setof text language plpgsql as $$
declare
  k  text;
  i  int;
  tw text := jsonb_typeof(want);
  tg text := jsonb_typeof(got);
  c_time constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}';
begin
  if tw = 'object' and tg = 'object' then
    for k in select x from jsonb_object_keys(want) as x union select x from jsonb_object_keys(got) as x order by 1 loop
      if not want ? k then
        return next format('%s.%s: not in expect (got %s)', p, k, got -> k);
      elsif not got ? k then
        return next format('%s.%s: expected %s, not produced', p, k, want -> k);
      else
        return query select * from pg_temp.p109_diff(p || '.' || k, want -> k, got -> k);
      end if;
    end loop;
  elsif tw = 'array' and tg = 'array' then
    if jsonb_array_length(want) <> jsonb_array_length(got) then
      return next format('%s: expected %s, got %s', p, want, got);
    else
      for i in 0 .. jsonb_array_length(want) - 1 loop
        return query select * from pg_temp.p109_diff(p || '[' || i || ']', want -> i, got -> i);
      end loop;
    end if;
  elsif tw = 'number' and tg = 'number' then
    if round((want #>> '{}')::numeric, 4) <> round((got #>> '{}')::numeric, 4) then
      return next format('%s: expected %s, got %s', p, want, got);
    end if;
  elsif tw = 'string' and tg = 'string' and (want #>> '{}') ~ c_time and (got #>> '{}') ~ c_time then
    if (want #>> '{}')::timestamptz <> (got #>> '{}')::timestamptz then
      return next format('%s: expected %s, got %s', p, want, got);
    end if;
  elsif want is distinct from got then
    return next format('%s: expected %s, got %s', p, coalesce(want::text, 'absent'), coalesce(got::text, 'absent'));
  end if;
end
$$;

-- The SQL answer of one case: the view's row for the call's (course,
-- learner), with done read as not overdue (every case is due in the past),
-- then three checks of the row itself: the due date is in the past,
-- completed_at agrees with done, and organization_id is the course's.
create function pg_temp.p109_read(c jsonb) returns setof text language plpgsql as $$
declare
  v_user   uuid := (c #>> '{call,user_id}')::uuid;
  v_course uuid := (c #>> '{call,course_id}')::uuid;
  v        record;
  n        int;
begin
  select count(*) into n from public.v_individual_enrollment_status x
   where x.course_id = v_course and x.user_id = v_user;
  if n <> 1 then
    return next format('the view has %s rows for the enrolment (expected 1)', n);
    return;
  end if;
  select * into v from public.v_individual_enrollment_status x
   where x.course_id = v_course and x.user_id = v_user;
  return query select * from pg_temp.p109_diff('expect', c -> 'expect', jsonb_build_object(
    'status', v.status, 'done', not v.overdue, 'passed', v.passed, 'official_score', v.official_score,
    'started_at', v.started_at, 'completed_at', v.completed_at, 'due_at', v.due_at, 'overdue', v.overdue));
  if v.due_at is null or v.due_at >= now() then
    return next format('due_at %s is not in the past', coalesce(v.due_at::text, 'null'));
  end if;
  if (v.completed_at is not null) is distinct from (not v.overdue) then
    return next format('completed_at %s and overdue %s disagree on done', coalesce(v.completed_at::text, 'null'), v.overdue);
  end if;
  if v.organization_id is distinct from (select co.organization_id from public.courses co where co.id = v_course) then
    return next format('organization_id %s is not the course''s', coalesce(v.organization_id::text, 'null'));
  end if;
end
$$;

-- One case in a subtransaction undone after it: its rows, its read, its
-- mismatches (a local variable keeps them past the undo).
create function pg_temp.p109_case(c jsonb) returns text[] language plpgsql as $$
declare
  bad text[] := '{}';
begin
  begin
    perform pg_temp.p109_load(c -> 'given');
    bad := array(select * from pg_temp.p109_read(c));
    raise exception using errcode = 'R0109', message = 'assert-0109: undo';
  exception when others then
    if sqlstate <> 'R0109' then
      bad := bad || format('error %s: %s', sqlstate, sqlerrm);
    end if;
  end;
  return bad;
end
$$;

-- The world, every case the SQL side runs and the control, all undone; the
-- results are kept in a local variable and checked after the undo.
do $$
declare
  d        jsonb;
  c        jsonb;
  res      jsonb := '[]'::jsonb;
  ctl      text[];
  failed   text;
  n_ran    int;
  n_file   int;
  n_before bigint;
begin
  if to_regclass('pg_temp.parity_cases') is null then
    raise exception 'assert-0109: (5) the individual parity cases are not loaded (the cases step comes before this file)';
  end if;
  if not exists (select 1 from pg_temp.parity_cases where pair = 'individual') then
    raise exception 'assert-0109: (5) the individual parity cases are not loaded (the cases step comes before this file)';
  end if;
  select doc into d from pg_temp.parity_cases where pair = 'individual';
  select count(*) into n_before from public.v_individual_enrollment_status;
  begin
    perform pg_temp.p109_load(d -> 'world');
    for c in select x from jsonb_array_elements(d -> 'cases') as x where x -> 'sides' ? 'sql' loop
      res := res || jsonb_build_array(jsonb_build_object('name', c ->> 'name', 'bad', to_jsonb(pg_temp.p109_case(c))));
    end loop;
    -- the control: a live granted retake after a pass, with done and status
    -- flipped, reports exactly those two fields (p109_diff walks the keys in
    -- sorted order, so done comes before status)
    select x into c from jsonb_array_elements(d -> 'cases') as x
     where x ->> 'name' = 'individual/a live granted retake after a pass, pass required';
    if c is null then
      res := res || jsonb_build_array(jsonb_build_object('name', '(the control)',
                                                         'bad', jsonb_build_array('the control case is missing')));
    else
      ctl := pg_temp.p109_case(jsonb_set(jsonb_set(c, '{expect,done}', 'false'), '{expect,status}', '"completed"'));
      if not (cardinality(ctl) = 2 and ctl[1] ~ '^expect\.done: ' and ctl[2] ~ '^expect\.status: ') then
        res := res || jsonb_build_array(jsonb_build_object('name', '(the control)',
          'bad', jsonb_build_array('the flipped case reported ' || coalesce(nullif(array_to_string(ctl, ' | '), ''), 'nothing'))));
      end if;
    end if;
    raise exception using errcode = 'R0109', message = 'assert-0109: undo';
  exception when others then
    if sqlstate <> 'R0109' then
      res := res || jsonb_build_array(jsonb_build_object('name', '(the world)',
                                                         'bad', jsonb_build_array(format('error %s: %s', sqlstate, sqlerrm))));
    end if;
  end;
  select string_agg(format('%s: %s', x ->> 'name',
                           (select string_agg(b, ' | ') from jsonb_array_elements_text(x -> 'bad') as b)),
                    '; ' order by x ->> 'name')
    into failed
    from jsonb_array_elements(res) as x
   where jsonb_array_length(x -> 'bad') > 0;
  if failed is not null then
    raise exception 'assert-0109: (5) %', failed;
  end if;
  -- every case the file gives the SQL side ran, once; pinned (H1)
  select count(*) into n_ran from jsonb_array_elements(res) as x where left(x ->> 'name', 1) <> '(';
  select count(*) into n_file from jsonb_array_elements(d -> 'cases') as x where x -> 'sides' ? 'sql';
  if n_ran <> n_file or n_ran <> 25 then
    raise exception 'assert-0109: (5) % cases ran on the SQL side; the file gives % (pinned: 25, parity-cases.mjs BOTH_SIDED.individual)',
      n_ran, n_file;
  end if;
  -- nothing left behind
  if (select count(*) from public.v_individual_enrollment_status) <> n_before then
    raise exception 'assert-0109: (5) the parity rows were not all undone';
  end if;
  raise notice 'assert-0109: (5) parity, the SQL side: % Individual cases agree', n_ran;
end
$$;
-- ---------------------------------------------------------------------------
-- (6) the path report matviews count by the path's own rule (step 21)
-- ---------------------------------------------------------------------------
-- Courses S1 (a pass required) and S2 (none), one SCORM 1.2 version each;
-- in Org A the paths PX and PY (S1 step 1, S2 step 2) and PW (no step);
-- learners Q1 to Q11 on PX, R1 on PY and W1 on PW, each enrolled by a user
-- row. Every attempt names its context; a completed row lasts one minute.
--   Q1  two Individual rows, S1 and S2 passed; nothing in the path
--   Q2  S1 passed; S2 completed with no verdict and no score
--   Q3  S1 and S2 passed; a stored path completion
--   Q4  S1 passed; S2 open
--   Q5  S1 failed
--   Q6  S1 failed, then the retake a grant names, open
--   Q7  only reset rows: one open, one completed and passed
--   Q8  no row
--   Q9  S1 passed, then a granted retake that failed; S2 passed
--   Q10 S1 completed with no verdict, done by its stored step fact; S2 passed
--   Q11 S1 and S2 passed, then the S1 retake a grant names, open; a stored
--       path completion
--   R1  (PY) S1 passed; a stored path completion; nothing on S2
--   W1  (PW) no row
-- After a plain refresh of the two matviews, as postgres and inside this
-- transaction, the rows of PX, PY, PW and the seed's P1 and P2 are asserted,
-- and four controls must differ from the matviews: the path status (status
-- is never read as done), the stored completion
-- (v_path_progress.completed), the Individual rule of the earlier bodies,
-- and a failed standing result read without the view's failed. Then, over
-- every path: the two matviews agree with v_path_progress and with each
-- other, and hold no null count.
create function pg_temp.q_0109(n int) returns uuid language sql immutable as $$
  select pg_temp.id_0109('0001091100' || lpad(n::text, 2, '0'))
$$;

-- one attempt row, in the form of assert-0107-views.sql's att_0107v: p_kind
-- is passed, failed, completed (no verdict), in_progress (open), abandoned
-- (reset while open) or abandoned_passed (reset after it completed and
-- passed); a row with a path names it and reads 'path', one without reads
-- 'individual'
create function pg_temp.att_0109p(p_n int, p_course int, p_user uuid, p_path uuid, p_kind text, p_minutes int,
                                  p_score numeric) returns uuid
language plpgsql as $$
declare
  v_id   uuid := pg_temp.id_0109('0001091500' || lpad(p_n::text, 2, '0'));
  v_st   timestamptz := now() - make_interval(mins => p_minutes);
  v_done boolean := p_kind in ('passed', 'failed', 'completed', 'abandoned_passed');
begin
  insert into public.course_attempts (id, course_version_id, user_id, organization_id, status, completion_status,
                                      success_status, score, started_at, completed_at, context_kind, is_preview,
                                      learning_path_id, launch_mode)
  values (v_id, pg_temp.id_0109('0001091220' || lpad(p_course::text, 2, '0')), p_user,
          '00000000-0000-0000-0000-00000000000a',
          case when p_kind in ('passed', 'failed', 'completed', 'in_progress') then p_kind else 'abandoned' end,
          case when v_done then 'completed' else 'in_progress' end,
          case when p_kind in ('passed', 'abandoned_passed') then 'passed' when p_kind = 'failed' then 'failed'
               else 'unknown' end,
          p_score, v_st, case when v_done then v_st + interval '1 minute' end,
          case when p_path is null then 'individual' else 'path' end, false, p_path, 'Normal');
  return v_id;
end
$$;

-- an approved grant, used by p_used (the retake), in the form of its
-- grant_0107v
create function pg_temp.grant_0109p(p_n int, p_course int, p_user uuid, p_used uuid) returns void
language sql as $$
  insert into public.attempt_requests (id, organization_id, course_id, user_id, status, decided_at, used_at,
                                       used_attempt_id)
  values (pg_temp.id_0109('0001091600' || lpad(p_n::text, 2, '0')), '00000000-0000-0000-0000-00000000000a',
          pg_temp.id_0109('0001091200' || lpad(p_course::text, 2, '0')), p_user, 'approved',
          now() - interval '6 hours', now() - interval '5 hours', p_used)
$$;

do $$
declare
  org constant uuid := '00000000-0000-0000-0000-00000000000a';
  s1  constant uuid := pg_temp.id_0109('000109120001');
  s2  constant uuid := pg_temp.id_0109('000109120002');
  px  constant uuid := pg_temp.id_0109('000109130001');
  py  constant uuid := pg_temp.id_0109('000109130002');
  pw  constant uuid := pg_temp.id_0109('000109130003');
  i   int;
  a   uuid;
begin
  for i in 1..13 loop
    -- a synthetic login name, not an address (profiles.email is not null)
    insert into auth.users (id, email) values (pg_temp.q_0109(i), format('learner-q%s-0109', i));
    insert into public.organization_members (organization_id, user_id, role) values (org, pg_temp.q_0109(i), 'user');
  end loop;
  insert into public.courses (id, organization_id, title, slug, pass_required) values
    (s1, org, 'S1 (0109)', 's1-0109', true),
    (s2, org, 'S2 (0109)', 's2-0109', false);
  insert into public.course_packages (id, course_id, language, is_active) values
    (pg_temp.id_0109('000109121001'), s1, null, true),
    (pg_temp.id_0109('000109121002'), s2, null, true);
  insert into public.course_versions (id, course_id, package_id, version_number, manifest_type, launch_url,
                                      storage_prefix, manifest_data) values
    (pg_temp.id_0109('000109122001'), s1, pg_temp.id_0109('000109121001'), 1, 'scorm12',
     'index.html', 'courses/s1-0109/v1/', '{"title":"S1 (0109)"}'),
    (pg_temp.id_0109('000109122002'), s2, pg_temp.id_0109('000109121002'), 1, 'scorm12',
     'index.html', 'courses/s2-0109/v1/', '{"title":"S2 (0109)"}');
  insert into public.learning_paths (id, organization_id, name, slug, is_active, visibility) values
    (px, org, 'PX (0109)', 'px-0109', true, 'private'),
    (py, org, 'PY (0109)', 'py-0109', true, 'private'),
    (pw, org, 'PW (0109)', 'pw-0109', true, 'private');
  insert into public.learning_path_courses (path_id, course_id, step_number) values
    (px, s1, 1), (px, s2, 2), (py, s1, 1), (py, s2, 2);
  insert into public.learning_path_assignments (id, path_id, organization_id, assignee_type, user_id, assigned_by)
  select pg_temp.id_0109('0001091400' || lpad(g.k::text, 2, '0')),
         case when g.k <= 11 then px when g.k = 12 then py else pw end,
         org, 'user', pg_temp.q_0109(g.k), '00000000-0000-0000-0000-0000000000a2'
    from generate_series(1, 13) as g(k);

  -- Q1: two Individual rows; nothing in the path
  perform pg_temp.att_0109p(1, 1, pg_temp.q_0109(1), null, 'passed', 300, 0.9);
  perform pg_temp.att_0109p(2, 2, pg_temp.q_0109(1), null, 'passed', 200, 0.9);
  -- Q2: S1 passed; S2 completed with no verdict and no score
  perform pg_temp.att_0109p(3, 1, pg_temp.q_0109(2), px, 'passed', 300, 0.8);
  perform pg_temp.att_0109p(4, 2, pg_temp.q_0109(2), px, 'completed', 200, null);
  -- Q3: both passed (and a stored path completion, below)
  perform pg_temp.att_0109p(5, 1, pg_temp.q_0109(3), px, 'passed', 300, 0.9);
  perform pg_temp.att_0109p(6, 2, pg_temp.q_0109(3), px, 'passed', 200, 0.7);
  -- Q4: S1 passed; S2 open
  perform pg_temp.att_0109p(7, 1, pg_temp.q_0109(4), px, 'passed', 300, 0.6);
  perform pg_temp.att_0109p(8, 2, pg_temp.q_0109(4), px, 'in_progress', 60, null);
  -- Q5: S1 failed
  perform pg_temp.att_0109p(9, 1, pg_temp.q_0109(5), px, 'failed', 300, 0.2);
  -- Q6: S1 failed, then the retake a grant names, open
  perform pg_temp.att_0109p(10, 1, pg_temp.q_0109(6), px, 'failed', 300, 0.2);
  a := pg_temp.att_0109p(11, 1, pg_temp.q_0109(6), px, 'in_progress', 60, null);
  perform pg_temp.grant_0109p(1, 1, pg_temp.q_0109(6), a);
  -- Q7: only reset rows, one open and one completed and passed
  perform pg_temp.att_0109p(12, 1, pg_temp.q_0109(7), px, 'abandoned', 300, null);
  perform pg_temp.att_0109p(13, 1, pg_temp.q_0109(7), px, 'abandoned_passed', 200, 1.0);
  -- Q8: no row
  -- Q9: S1 passed, then a granted retake that failed; S2 passed
  perform pg_temp.att_0109p(14, 1, pg_temp.q_0109(9), px, 'passed', 300, 0.9);
  a := pg_temp.att_0109p(15, 1, pg_temp.q_0109(9), px, 'failed', 200, 0.3);
  perform pg_temp.grant_0109p(2, 1, pg_temp.q_0109(9), a);
  perform pg_temp.att_0109p(16, 2, pg_temp.q_0109(9), px, 'passed', 100, 0.7);
  -- Q10: S1 completed with no verdict, done by its stored step fact; S2 passed
  a := pg_temp.att_0109p(17, 1, pg_temp.q_0109(10), px, 'completed', 300, null);
  insert into public.learning_path_step_completions (id, organization_id, path_id, course_id, user_id, attempt_id,
                                                     rule_pass_required)
  values (pg_temp.id_0109('000109180001'), org, px, s1, pg_temp.q_0109(10), a, false);
  perform pg_temp.att_0109p(18, 2, pg_temp.q_0109(10), px, 'passed', 200, 1.0);
  -- Q11: both passed, then the S1 retake a grant names, open (and a stored
  -- path completion, below)
  perform pg_temp.att_0109p(19, 1, pg_temp.q_0109(11), px, 'passed', 300, 0.9);
  perform pg_temp.att_0109p(20, 2, pg_temp.q_0109(11), px, 'passed', 200, 0.7);
  a := pg_temp.att_0109p(21, 1, pg_temp.q_0109(11), px, 'in_progress', 60, null);
  perform pg_temp.grant_0109p(3, 1, pg_temp.q_0109(11), a);
  -- R1 on PY: S1 passed (and a stored path completion, below); nothing on S2
  perform pg_temp.att_0109p(22, 1, pg_temp.q_0109(12), py, 'passed', 300, 0.9);

  insert into public.learning_path_completions (id, organization_id, path_id, user_id, completed_at) values
    (pg_temp.id_0109('000109170001'), org, px, pg_temp.q_0109(3), now() - interval '150 minutes'),
    (pg_temp.id_0109('000109170002'), org, px, pg_temp.q_0109(11), now() - interval '150 minutes'),
    (pg_temp.id_0109('000109170003'), org, py, pg_temp.q_0109(12), now() - interval '250 minutes');
end
$$;

refresh materialized view public.mv_path_enrollment_status;
refresh materialized view public.mv_path_performance;

-- One path's rows, rendered: enrolled/completed/in_progress/not_started,
-- and enrolled/completed/passed/failed with the rate (4 places), the score,
-- the minutes and the rating; 'none' when the matview has no row.
create function pg_temp.pst_0109(p uuid) returns text language sql stable as $$
  select coalesce((select format('%s/%s/%s/%s', m.total_enrolled, m.completed, m.in_progress, m.not_started)
                     from public.mv_path_enrollment_status m where m.path_id = p), 'none')
$$;
create function pg_temp.ppf_0109(p uuid) returns text language sql stable as $$
  select coalesce((select format('%s/%s/%s/%s rate=%s score=%s time=%s rating=%s/%s', m.total_enrolled,
                                 m.total_completed, m.total_passed, m.total_failed, round(m.completion_rate, 4),
                                 coalesce(m.average_score::text, '-'), coalesce(m.average_time_minutes::text, '-'),
                                 coalesce(m.overall_rating::text, '-'), m.rating_count)
                     from public.mv_path_performance m where m.path_id = p), 'none')
$$;

do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  n   bigint;
  px  constant uuid := pg_temp.id_0109('000109130001');
  py  constant uuid := pg_temp.id_0109('000109130002');
  pw  constant uuid := pg_temp.id_0109('000109130003');
  p1  constant uuid := '00000000-0000-0000-0000-000107050001';
  p2  constant uuid := '00000000-0000-0000-0000-000107050002';
  old_px_completed  bigint;
  old_p2_not_started bigint;
  old_p1_score      numeric;
begin
  for r in
    select * from (values
      ('PX', px, '11/5/3/3', '11/5/2/1 rate=0.4545 score=0.6125 time=1.67 rating=-/0'),
      ('PY', py, '1/0/1/0', '1/0/0/0 rate=0.0000 score=0.9000 time=1.00 rating=-/0'),
      ('PW (no step)', pw, 'none', 'none'),
      ('P1 (the 0107 seed)', p1, '2/0/2/0', '2/0/0/0 rate=0.0000 score=0.9000 time=- rating=-/0'),
      ('P2 (the 0107 seed)', p2, '1/0/1/0', '1/0/0/0 rate=0.0000 score=- time=- rating=-/0')
    ) as t(what, path_id, want_status, want_perf)
  loop
    got := pg_temp.pst_0109(r.path_id);
    if got is distinct from r.want_status then
      bad := bad || format('%s, mv_path_enrollment_status: %s (expected %s)', r.what, got, r.want_status);
    end if;
    got := pg_temp.ppf_0109(r.path_id);
    if got is distinct from r.want_perf then
      bad := bad || format('%s, mv_path_performance: %s (expected %s)', r.what, got, r.want_perf);
    end if;
  end loop;

  -- the path status control: done is never read from the status. On PX
  -- one learner's path status reads completed (Q3; Q11's live retake reads
  -- in_progress); the matview counts five.
  select count(*) into n from public.v_path_progress where path_id = px and status = 'completed';
  if n <> 1 or n = (select completed from public.mv_path_enrollment_status where path_id = px) then
    bad := bad || format('the path status control: %s PX learner(s) read status completed (expected 1, and not the matview''s count)', n);
  end if;

  -- the stored completion control: completed is every current step done,
  -- not the stored completion (v_path_progress.completed): two on PX, one
  -- on PY, where the matview counts five and none
  select count(*) into n from public.v_path_progress where path_id = px and completed;
  if n <> 2 or n = (select completed from public.mv_path_enrollment_status where path_id = px) then
    bad := bad || format('the stored completion control: %s PX learner(s) hold a stored completion (expected 2, and not the matview''s count)', n);
  end if;
  select count(*) into n from public.v_path_progress where path_id = py and completed;
  if n <> 1 or n = (select completed from public.mv_path_enrollment_status where path_id = py) then
    bad := bad || format('the stored completion control: %s PY learner(s) hold a stored completion (expected 1, and not the matview''s count)', n);
  end if;

  -- the earlier rule control: the counts are by context. The Individual
  -- rule of the earlier bodies (0099's mv_path_enrollment_status and 0090's
  -- mv_path_performance over v_course_attempt_summary, written here inline)
  -- counts Q1 completed on PX, O not started on P2 and a P1 score of 0.95
  with upp as (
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
    join (select path_id, count(*) as total_courses from public.learning_path_courses group by path_id) pcc
      on pcc.path_id = pe.path_id
    join public.courses c on c.id = lpc.course_id
    left join public.v_course_attempt_summary s
      on s.course_id = lpc.course_id and s.user_id = pe.user_id
    where pe.path_id in (px, p2)
    group by pe.path_id, pe.user_id, pcc.total_courses
  )
  select count(*) filter (where path_id = px and completed_courses >= total_courses),
         count(*) filter (where path_id = p2 and not any_attempt)
    into old_px_completed, old_p2_not_started
    from upp;
  select avg(u.user_avg_score)::numeric(5,4) into old_p1_score
    from (select pe.user_id, avg(s.official_score) as user_avg_score
            from public.v_path_enrollments_expanded pe
            join public.learning_path_courses lpc on lpc.path_id = pe.path_id
            left join public.v_course_attempt_summary s
              on s.course_id = lpc.course_id and s.user_id = pe.user_id
           where pe.path_id = p1
           group by pe.user_id) u;
  if old_px_completed <> 1 or old_px_completed = (select completed from public.mv_path_enrollment_status where path_id = px) then
    bad := bad || format('the earlier rule control: the earlier rule counts %s completed on PX (expected 1, and not the matview''s count)', old_px_completed);
  end if;
  if old_p2_not_started <> 1
     or old_p2_not_started = (select not_started from public.mv_path_enrollment_status where path_id = p2)
     or (select in_progress from public.mv_path_enrollment_status where path_id = p2) <> 1 then
    bad := bad || format('the earlier rule control: the earlier rule counts %s not started on P2 (expected 1, where the matview reads 0 not started and 1 in progress)',
                         old_p2_not_started);
  end if;
  if old_p1_score is distinct from 0.9500
     or old_p1_score = (select average_score from public.mv_path_performance where path_id = p1) then
    bad := bad || format('the earlier rule control: the earlier rule gives P1 the score %s (expected 0.9500, and not the matview''s)',
                         coalesce(old_p1_score::text, 'null'));
  end if;

  -- the failed control: total_failed reads the view's failed. On PX two
  -- learners have a step whose standing result is failed and not every step
  -- done (Q5, and Q6 with a live retake); the matview counts one
  select count(*) into n
    from (select st.user_id
            from public.v_path_step_status st
           where st.path_id = px
           group by st.user_id
          having bool_or(coalesce(st.latest_result = 'failed', false))
             and count(*) filter (where st.done) < count(*)) x;
  if n <> 2 or n = (select total_failed from public.mv_path_performance where path_id = px) then
    bad := bad || format('the failed control: %s PX learner(s) have a failed standing result and a step not done (expected 2, and not the matview''s count)', n);
  end if;

  -- every path: mv_path_enrollment_status holds exactly the paths of
  -- v_path_progress with a step, each with their learners and those with
  -- every step done
  select count(*) into n
    from public.mv_path_enrollment_status m
    full join (select path_id, count(*) as enrolled,
                      count(*) filter (where steps_done >= steps_total) as all_done
                 from public.v_path_progress where steps_total > 0 group by path_id) v using (path_id)
   where m.total_enrolled is distinct from v.enrolled or m.completed is distinct from v.all_done;
  if n <> 0 then
    bad := bad || format('%s path(s) where mv_path_enrollment_status and v_path_progress disagree', n);
  end if;
  -- the two matviews: the same paths, the same learners, and completed =
  -- total_completed
  select count(*) into n
    from public.mv_path_enrollment_status e
    full join public.mv_path_performance p using (path_id)
   where e.total_enrolled is distinct from p.total_enrolled or e.completed is distinct from p.total_completed;
  if n <> 0 then
    bad := bad || format('%s path(s) where the two matviews disagree', n);
  end if;
  if exists (select 1 from public.mv_path_enrollment_status
              where total_enrolled is null or completed is null or in_progress is null or not_started is null)
     or exists (select 1 from public.mv_path_performance
                 where total_enrolled is null or total_completed is null or total_passed is null
                    or total_failed is null or completion_rate is null or rating_count is null) then
    bad := bad || 'a matview row holds a null count'::text;
  end if;
  if (select count(*) from public.mv_path_enrollment_status) < 4 then
    bad := bad || 'mv_path_enrollment_status holds fewer than four paths (the checks over every path read nothing)'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (6) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (7) the question matviews count by product kind and by the official rule
-- (steps 21 and 49)
-- ---------------------------------------------------------------------------
-- Answered statements on the 0107 seed's attempts (learners I, P, B, J and S;
-- courses C1 and C2): on C1, question q1 once on each kind of attempt and
-- question q2 eleven times on one Individual and one path attempt each; on
-- C2, question q3 once on each kind; and two statements that are no answer.
-- After a plain refresh of both matviews, as postgres and inside this
-- transaction, every row is asserted, five controls must differ from the
-- matviews, and over every row the roll-up agrees with the kinds, a recount
-- from the base tables agrees by kind, and the ranks run from 1.

-- the seed is as this section expects, and nothing has answered yet
do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
begin
  if exists (select 1 from public.xapi_statements
              where verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered')) then
    bad := bad || 'an answered statement exists already'::text;
  end if;
  if exists (select 1 from public.mv_course_interaction_breakdown)
     or exists (select 1 from public.mv_course_interaction_top_wrong) then
    bad := bad || 'a question matview holds a row already'::text;
  end if;
  select string_agg(right(v.id::text, 2) || '>' || right(v.course_id::text, 2), ',' order by v.id) into got
    from public.course_versions v
   where v.id in (pg_temp.id_0109('0000000000e1'), pg_temp.id_0109('0000000000e2'), pg_temp.id_0109('0000000000e3'));
  if got is distinct from 'e1>c1,e2>c1,e3>c2' then
    bad := bad || format('the versions read %s (expected e1>c1,e2>c1,e3>c2)', coalesce(got, 'none'));
  end if;
  -- (attempt, learner, course, context_kind, is_revision, status); a null is
  -- not checked
  for r in
    select t.*, ca.user_id, cv.course_id, ca.context_kind, ca.is_revision, ca.status
      from (values
        ('000107070001', '000107010001', 'c1', 'individual', false, 'passed'),
        ('000107070003', '000107010001', 'c1', 'individual', true, null),
        ('000107070007', '000107010003', 'c1', 'individual', false, 'passed'),
        ('000107070010', '000107010003', 'c1', 'individual', false, 'in_progress'),
        ('000107070004', '000107010002', 'c1', 'path', false, 'passed'),
        ('000107070008', '000107010003', 'c1', 'path', false, 'passed'),
        ('000107070011', '000107010004', 'c1', 'journey', false, 'passed'),
        ('000107070014', '000107010006', 'c1', 'preview', null, null),
        ('000107070016', '000107010006', 'c1', 'preview', null, null),
        ('000107070002', '000107010001', 'c2', 'individual', false, 'in_progress'),
        ('000107070005', '000107010002', 'c2', 'path', false, 'in_progress'),
        ('000107070009', '000107010003', 'c2', 'path', false, 'abandoned'),
        ('000107070012', '000107010004', 'c2', 'journey', false, 'in_progress'),
        ('000107070015', '000107010006', 'c2', 'preview', null, null)
      ) as t(att, usr, course, kind, rev, st)
      left join public.course_attempts ca on ca.id = pg_temp.id_0109(t.att)
      left join public.course_versions cv on cv.id = ca.course_version_id
  loop
    if r.user_id is distinct from pg_temp.id_0109(r.usr)
       or right(r.course_id::text, 2) is distinct from r.course
       or r.context_kind is distinct from r.kind
       or (r.rev is not null and r.is_revision is distinct from r.rev)
       or (r.st is not null and r.status is distinct from r.st) then
      bad := bad || format('attempt %s reads %s %s %s %s %s', r.att, coalesce(right(r.user_id::text, 12), 'none'),
                           coalesce(right(r.course_id::text, 2), '-'), coalesce(r.context_kind, '-'),
                           coalesce(r.is_revision::text, '-'), coalesce(r.status, '-'));
    end if;
  end loop;
  if not exists (select 1 from public.attempt_requests ar
                  where ar.id = pg_temp.id_0109('000107080001') and ar.status = 'approved'
                    and ar.used_attempt_id = pg_temp.id_0109('000107070010')) then
    bad := bad || 'the approved grant 080001 does not name attempt 070010'::text;
  end if;
  if not exists (select 1 from public.course_attempts ca
                  where ca.id = pg_temp.id_0109('000107070014') and ca.preview_kind = 'legacy_role'
                    and ca.learning_path_id is not null)
     or not exists (select 1 from public.course_attempts ca
                     where ca.id = pg_temp.id_0109('000107070016') and ca.preview_kind = 'legacy_role'
                       and ca.journey_enrollment_id is not null) then
    bad := bad || 'the previews 070014 (with a path tag) and 070016 (with a journey tag) are not legacy_role rows'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (7) the seed is not as this section expects: %', array_to_string(bad, '; ');
  end if;
end
$$;

-- one answered (or other) statement on a seed attempt, p_times times;
-- p_question null leaves the object out, p_name null its name, and a null
-- success or response is left out of the result
create function pg_temp.ans_0109(p_attempt text, p_verb text, p_question text, p_success boolean, p_response text,
                                 p_name jsonb, p_times int default 1) returns void language sql as $$
  insert into public.xapi_statements (attempt_id, statement_id, verb, raw)
  select ('00000000-0000-0000-0000-' || p_attempt)::uuid, gen_random_uuid(), p_verb,
         jsonb_strip_nulls(jsonb_build_object(
           'verb', jsonb_build_object('id', p_verb),
           'object', case when p_question is null then null
                          else jsonb_strip_nulls(jsonb_build_object('id', p_question, 'objectType', 'Activity',
                                 'definition', case when p_name is null then null else jsonb_build_object('name', p_name) end)) end,
           'result', jsonb_strip_nulls(jsonb_build_object('success', p_success, 'response', p_response))))
    from generate_series(1, p_times)
$$;

do $$
declare
  iri constant text  := 'http://adlnet.gov/expapi/verbs/answered';
  nm  constant jsonb := '{"en-US":"Question one"}';
  hi  constant jsonb := '{"hi-Latn":"Sawaal teen"}';
  q1  constant text  := 'urn:0109:q1';
  q2  constant text  := 'urn:0109:q2';
  q3  constant text  := 'urn:0109:q3';
  n0  bigint;
begin
  select count(*) into n0 from public.xapi_statements;
  -- C1, q1
  perform pg_temp.ans_0109('000107070001', iri, q1, true, 'a', nm);          -- I, Individual, the official pass
  perform pg_temp.ans_0109('000107070007', iri, q1, false, 'b', null);       -- B, Individual, the standing pass (no name)
  perform pg_temp.ans_0109('000107070010', 'answered', q1, false, 'c', nm);  -- B, Individual, the live granted retake, open
  perform pg_temp.ans_0109('000107070003', iri, q1, false, 'z', nm);         -- I's revision row: out
  perform pg_temp.ans_0109('000107070004', iri, q1, false, 'c', nm);         -- P, path
  perform pg_temp.ans_0109('000107070008', iri, q1, false, 'c', nm);         -- B, path
  perform pg_temp.ans_0109('000107070011', iri, q1, false, 'b', nm);         -- J, journey
  perform pg_temp.ans_0109('000107070014', iri, q1, false, 'z', nm);         -- S, a preview with a path tag: out
  perform pg_temp.ans_0109('000107070016', iri, q1, false, 'z', nm);         -- S, a preview with a journey tag: out
  -- C1, q2 (no name)
  perform pg_temp.ans_0109('000107070001', iri, q2, false, 'w1', null, 3);
  perform pg_temp.ans_0109('000107070001', iri, q2, false, 'w2', null, 3);
  perform pg_temp.ans_0109('000107070001', iri, q2, false, 'w3', null, 3);
  perform pg_temp.ans_0109('000107070001', iri, q2, false, 'x', null, 2);
  perform pg_temp.ans_0109('000107070004', iri, q2, false, 'v1', null, 3);
  perform pg_temp.ans_0109('000107070004', iri, q2, false, 'v2', null, 3);
  perform pg_temp.ans_0109('000107070004', iri, q2, false, 'v3', null, 3);
  perform pg_temp.ans_0109('000107070004', iri, q2, false, 'x', null, 2);
  -- C2, q3
  perform pg_temp.ans_0109('000107070002', iri, q3, true, 'a', hi);                -- I, Individual, an open first attempt
  perform pg_temp.ans_0109('000107070005', 'answered', q3, null, 'free text', hi); -- P, path, open; no success
  perform pg_temp.ans_0109('000107070009', iri, q3, false, 'z', hi);               -- B, path, reset: out
  perform pg_temp.ans_0109('000107070012', iri, q3, false, '', hi);                -- J, journey, open; an empty response
  perform pg_temp.ans_0109('000107070015', iri, q3, false, 'z', hi);               -- S, a preview: out
  -- not answers
  perform pg_temp.ans_0109('000107070002', 'http://adlnet.gov/expapi/verbs/responded', 'urn:0109:f1', null,
                           'likert_3', null);                                       -- feedback: out
  perform pg_temp.ans_0109('000107070002', iri, null, false, 'n', null);            -- no object id: out
  if (select count(*) from public.xapi_statements) - n0 <> 38 then
    raise exception 'assert-0109: (7) % statements were written (expected 38)',
      (select count(*) from public.xapi_statements) - n0;
  end if;
end
$$;

refresh materialized view public.mv_course_interaction_breakdown;
refresh materialized view public.mv_course_interaction_top_wrong;

-- One course's rows, rendered: per question (its id's last two characters)
-- and kind, answers/learners/correct/incorrect, the rate (4 places) and the
-- label; and the top wrong responses as rank:response=frequency; 'none'
-- when the matview has no row for the course
create function pg_temp.qbd_0109(p_course uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s %s %s/%s/%s/%s rate=%s label=%s', right(m.interaction_id, 2), m.context_kind,
                                    m.total_responses, m.distinct_learners, m.correct_count, m.incorrect_count,
                                    round(m.correct_rate, 4), coalesce(m.interaction_label, '-')),
                             '; ' order by m.interaction_id collate "C", m.context_kind collate "C"), 'none')
    from public.mv_course_interaction_breakdown m
   where m.course_id = p_course
$$;
create function pg_temp.qtw_0109(p_course uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s %s %s:%s=%s', right(m.interaction_id, 2), m.context_kind, m.rank, m.response,
                                    m.freq),
                             '; ' order by m.interaction_id collate "C", m.context_kind collate "C", m.rank), 'none')
    from public.mv_course_interaction_top_wrong m
   where m.course_id = p_course
$$;

do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  n   bigint;
  n2  bigint;
  c1  constant uuid := '00000000-0000-0000-0000-0000000000c1';
  c2  constant uuid := '00000000-0000-0000-0000-0000000000c2';
begin
  -- every row
  for r in
    select * from (values
      ('C1 breakdown', pg_temp.qbd_0109(c1),
       'q1 all 6/4/1/5 rate=0.1667 label=Question one; q1 individual 3/2/1/2 rate=0.3333 label=Question one; '
       || 'q1 journey 1/1/0/1 rate=0.0000 label=Question one; q1 path 2/2/0/2 rate=0.0000 label=Question one; '
       || 'q2 all 22/2/0/22 rate=0.0000 label=-; q2 individual 11/1/0/11 rate=0.0000 label=-; '
       || 'q2 path 11/1/0/11 rate=0.0000 label=-'),
      ('C2 breakdown', pg_temp.qbd_0109(c2),
       'q3 all 3/3/1/1 rate=0.3333 label=-; q3 individual 1/1/1/0 rate=1.0000 label=-; '
       || 'q3 journey 1/1/0/1 rate=0.0000 label=-; q3 path 1/1/0/0 rate=0.0000 label=-'),
      ('C1 top wrong', pg_temp.qtw_0109(c1),
       'q1 all 1:c=3; q1 all 2:b=2; q1 individual 1:b=1; q1 individual 2:c=1; q1 journey 1:b=1; q1 path 1:c=2; '
       || 'q2 all 1:x=4; q2 all 2:v1=3; q2 all 3:v2=3; q2 individual 1:w1=3; q2 individual 2:w2=3; '
       || 'q2 individual 3:w3=3; q2 path 1:v1=3; q2 path 2:v2=3; q2 path 3:v3=3'),
      ('C2 top wrong', pg_temp.qtw_0109(c2), 'none')
    ) as t(what, got, want)
  loop
    if r.got is distinct from r.want then
      bad := bad || format('%s: %s (expected %s)', r.what, coalesce(r.got, 'null'), r.want);
    end if;
  end loop;

  -- the whole matviews: 11 and 15 rows; no feedback question, no null
  -- question, and no response of a row left out
  select count(*) into n from public.mv_course_interaction_breakdown;
  select count(*) into n2 from public.mv_course_interaction_top_wrong;
  if n <> 11 or n2 <> 15 then
    bad := bad || format('the matviews hold %s and %s rows (expected 11 and 15)', n, n2);
  end if;
  if exists (select 1 from public.mv_course_interaction_breakdown where interaction_id = 'urn:0109:f1' or interaction_id is null)
     or exists (select 1 from public.mv_course_interaction_top_wrong where interaction_id = 'urn:0109:f1' or interaction_id is null) then
    bad := bad || 'a row names the feedback question or no question'::text;
  end if;
  if exists (select 1 from public.mv_course_interaction_top_wrong where response in ('z', 'n')) then
    bad := bad || 'a response of a statement left out (z or n) is in mv_course_interaction_top_wrong'::text;
  end if;

  -- control (a), the earlier breakdown body: 0031's count, inline and with no
  -- rule, gives C1's q1 nine answers by five learners; the roll-up row reads
  -- six by four
  select count(*), count(distinct ca.user_id) into n, n2
    from public.xapi_statements s
    join public.course_attempts ca on ca.id = s.attempt_id
    join public.course_versions cv on cv.id = ca.course_version_id
   where s.verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered')
     and s.raw->'object'->>'id' = 'urn:0109:q1' and cv.course_id = c1;
  if n <> 9 or n2 <> 5
     or (n, n2) = (select total_responses, distinct_learners from public.mv_course_interaction_breakdown
                    where course_id = c1 and interaction_id = 'urn:0109:q1' and context_kind = 'all') then
    bad := bad || format('control (a): the earlier body counts %s answers by %s learners on C1 q1 (expected 9 by 5, and not the roll-up''s)', n, n2);
  end if;

  -- control (b), nothing reads the official attempt or a result: the q1
  -- answers of C1 on the official attempt of an Individual row of
  -- v_context_attempt_summary number two (I's pass and B's standing pass);
  -- the Individual row reads three (B's live granted retake counts)
  select count(*) into n
    from public.xapi_statements s
   where s.raw->'object'->>'id' = 'urn:0109:q1'
     and s.attempt_id in (select x.official_attempt_id from public.v_context_attempt_summary x
                           where x.course_id = c1 and x.context_kind = 'individual');
  if n <> 2
     or n = (select total_responses from public.mv_course_interaction_breakdown
              where course_id = c1 and interaction_id = 'urn:0109:q1' and context_kind = 'individual') then
    bad := bad || format('control (b): %s q1 answers of C1 on official Individual attempts (expected 2, and not the Individual row''s count)', n);
  end if;

  -- control (c), never summed: on C1's q1 the kinds' learners sum to five,
  -- the roll-up reads four
  select sum(distinct_learners) into n from public.mv_course_interaction_breakdown
   where course_id = c1 and interaction_id = 'urn:0109:q1' and context_kind <> 'all';
  if n is distinct from 5
     or n = (select distinct_learners from public.mv_course_interaction_breakdown
              where course_id = c1 and interaction_id = 'urn:0109:q1' and context_kind = 'all') then
    bad := bad || format('control (c): the kinds'' learners on C1 q1 sum to %s (expected 5, and not the roll-up''s)', coalesce(n::text, 'null'));
  end if;

  -- control (d), not merged: x is rank 1 of C1's q2 roll-up with frequency
  -- four, and in no per-kind row of q2
  if not exists (select 1 from public.mv_course_interaction_top_wrong
                  where course_id = c1 and interaction_id = 'urn:0109:q2' and context_kind = 'all'
                    and rank = 1 and response = 'x' and freq = 4)
     or exists (select 1 from public.mv_course_interaction_top_wrong
                 where course_id = c1 and interaction_id = 'urn:0109:q2' and context_kind <> 'all' and response = 'x') then
    bad := bad || 'control (d): x is not rank 1 of C1 q2''s roll-up with frequency 4 alone'::text;
  end if;

  -- control (e), the earlier top-wrong body: 0035's ranking, inline and with
  -- no rule, puts z at rank 2 of C1's q1 (c 3, z 3, b 2); no row of the
  -- matview holds z
  select string_agg(format('%s:%s=%s', w.rank, w.response, w.freq), '; ' order by w.rank) into got
    from (select response, freq,
                 row_number() over (order by freq desc, response asc) as rank
            from (select s.raw->'result'->>'response' as response, count(*) as freq
                    from public.xapi_statements s
                    join public.course_attempts ca on ca.id = s.attempt_id
                    join public.course_versions cv on cv.id = ca.course_version_id
                   where s.verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered')
                     and s.raw->'object'->>'id' = 'urn:0109:q1' and cv.course_id = c1
                     and (s.raw->'result'->>'success')::boolean is false
                     and s.raw->'result'->>'response' is not null
                     and length(s.raw->'result'->>'response') > 0
                   group by 1) c) w
   where w.rank <= 3;
  if got is distinct from '1:c=3; 2:z=3; 3:b=2'
     or exists (select 1 from public.mv_course_interaction_top_wrong where response = 'z') then
    bad := bad || format('control (e): the earlier top-wrong body ranks C1 q1 as %s (expected 1:c=3; 2:z=3; 3:b=2, and no z in the matview)',
                         coalesce(got, 'none'));
  end if;

  -- over every row: the kinds are the three products and the roll-up, never
  -- preview, and no count is null
  if exists (select 1 from public.mv_course_interaction_breakdown
              where context_kind is null or context_kind not in ('individual', 'path', 'journey', 'all')
                 or total_responses is null or distinct_learners is null or correct_count is null
                 or incorrect_count is null or correct_rate is null)
     or exists (select 1 from public.mv_course_interaction_top_wrong
                 where context_kind is null or context_kind not in ('individual', 'path', 'journey', 'all')
                    or rank is null or freq is null or response is null) then
    bad := bad || 'a row has another kind than individual, path, journey or all, or a null count'::text;
  end if;

  -- per (course, question): the roll-up's answers, correct and incorrect are
  -- the kinds' sums, its learners at most their sum and at least their
  -- largest; exactly one roll-up row where a kind row exists, none without
  select count(*) into n
    from (select course_id, interaction_id,
                 sum(total_responses)   filter (where context_kind <> 'all') as kinds_total,
                 sum(correct_count)     filter (where context_kind <> 'all') as kinds_correct,
                 sum(incorrect_count)   filter (where context_kind <> 'all') as kinds_incorrect,
                 sum(distinct_learners) filter (where context_kind <> 'all') as kinds_learners,
                 max(distinct_learners) filter (where context_kind <> 'all') as top_kind_learners,
                 count(*)               filter (where context_kind <> 'all') as kind_rows,
                 count(*)               filter (where context_kind = 'all')  as all_rows,
                 max(total_responses)   filter (where context_kind = 'all')  as all_total,
                 max(correct_count)     filter (where context_kind = 'all')  as all_correct,
                 max(incorrect_count)   filter (where context_kind = 'all')  as all_incorrect,
                 max(distinct_learners) filter (where context_kind = 'all')  as all_learners
            from public.mv_course_interaction_breakdown
           group by 1, 2) x
   where x.all_rows <> 1 or x.kind_rows = 0
      or x.all_total is distinct from x.kinds_total
      or x.all_correct is distinct from x.kinds_correct
      or x.all_incorrect is distinct from x.kinds_incorrect
      or x.all_learners > x.kinds_learners or x.all_learners < x.top_kind_learners;
  if n <> 0 then
    bad := bad || format('%s (course, question) pair(s) where the roll-up row disagrees with the kinds', n);
  end if;

  -- a recount from the base tables under the rule, by course and kind,
  -- equals the kinds' answers (31 in all)
  select count(*) into n
    from (select cv.course_id, ca.context_kind, count(*) as n
            from public.xapi_statements s
            join public.course_attempts ca on ca.id = s.attempt_id
            join public.course_versions cv on cv.id = ca.course_version_id
           where s.verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered')
             and s.raw->'object'->>'id' is not null
             and not ca.is_revision and ca.context_kind <> 'preview' and ca.status <> 'abandoned'
           group by 1, 2) rc
    full join (select course_id, context_kind, sum(total_responses) as n
                 from public.mv_course_interaction_breakdown
                where context_kind <> 'all'
                group by 1, 2) mv using (course_id, context_kind)
   where rc.n is distinct from mv.n;
  select sum(total_responses) into n2 from public.mv_course_interaction_breakdown where context_kind <> 'all';
  if n <> 0 or n2 is distinct from 31 then
    bad := bad || format('the recount from the base tables under the rule differs from the matview in %s (course, kind) pair(s), and the kinds hold %s answers (expected 0 and 31)',
                         n, coalesce(n2::text, 'null'));
  end if;

  -- top wrong: per (course, kind, question) the ranks run 1 to n, n at most
  -- three, and the breakdown row of the same group counts at least as many
  -- incorrect answers as the group's frequencies sum to
  select count(*) into n
    from (select t.course_id, t.context_kind, t.interaction_id, count(*) as k, min(t.rank) as lo, max(t.rank) as hi,
                 sum(t.freq) as freq_sum
            from public.mv_course_interaction_top_wrong t
           group by 1, 2, 3) g
    left join public.mv_course_interaction_breakdown b
      on b.course_id = g.course_id and b.context_kind = g.context_kind and b.interaction_id = g.interaction_id
   where g.lo <> 1 or g.hi <> g.k or g.k > 3
      or b.incorrect_count is null or b.incorrect_count < g.freq_sum;
  if n <> 0 then
    bad := bad || format('%s top-wrong group(s) whose ranks do not run from 1 or that outnumber the breakdown''s incorrect answers', n);
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (7) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (8) the leaderboard matviews read each product's own results (steps 21 and
-- 35)
-- ---------------------------------------------------------------------------
-- On the 0107 seed and the fixtures of sections (1), (2) and (6), with two
-- assignments (S on C2, J on C1) and nine points rows (I, P, B, J, Q1, Q9,
-- F10 and F7, and F3 opted out) written here: after a plain and then a
-- concurrent refresh of mv_leaderboard, mv_learner_metrics and
-- mv_product_leaderboard, as postgres and inside this transaction, their
-- rows are asserted. What they pin: a path score is averaged (P, Q2); two
-- contexts of one course give two scores and one course (B); a result in
-- another product completes nothing (Q1: two Individual passes, enrolled by
-- the path only); a reset result completes nothing (F7, Q7); a journey
-- result and a staff preview complete nothing (J on C1, S on C2); a fail on
-- a course that requires a pass still counts (F10, Q5); a completion with no
-- score counts and adds no score (F4, S, Q10); a live granted retake keeps
-- the standing result (F1, F11, Q6, Q11); a granted retake that failed is
-- the result (Q9); an opted-out learner has no rank (F3). The 0073 bodies,
-- written inline into two temporary tables before the refresh, give the
-- same courses_assigned on every row and the same points, streak and rank
-- columns, and differ where this section says. mv_product_leaderboard
-- equals a recount of the summary, and its roll-up rows equal their
-- instances. Org A = ...0a; C1, C2 and K the seed's courses; CN and CR the
-- courses of section (2); S1 and S2, PX, PY and PW the courses and paths of
-- section (6); P1 and P2 the seed's paths.

create function pg_temp.f_0109(n int) returns uuid language sql immutable as $$
  select pg_temp.id_0109('0001090100' || lpad(n::text, 2, '0'))
$$;

-- the seed is as this section expects
do $$
declare
  bad text[] := '{}';
  got text;
  org constant uuid := '00000000-0000-0000-0000-00000000000a';
begin
  -- the seven courses are active
  select string_agg(right(x::text, 12), ',' order by x) into got
    from unnest(array['00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2',
                      '00000000-0000-0000-0000-000107040001']::uuid[]
                || array[pg_temp.id_0109('000109030001'), pg_temp.id_0109('000109030002'),
                         pg_temp.id_0109('000109120001'), pg_temp.id_0109('000109120002')]) as x
   where not coalesce((select c.is_active from public.courses c where c.id = x), false);
  if got is not null then
    bad := bad || format('courses not active: %s', got);
  end if;
  -- Org A allows opting out (no settings row counts as allowing it)
  if coalesce((select g.allow_opt_out from public.gamification_settings g where g.organization_id = org), true)
     is not true then
    bad := bad || 'Org A does not allow opting out'::text;
  end if;

  -- the enrolling rows of the named learners, read with the ent of the new
  -- mv_learner_metrics written inline: (learner, course, context_key)
  with ent as (
    select c.organization_id, e.course_id, e.user_id, 'individual'::text as context_key
    from public.v_course_enrollments_expanded e
    join public.courses c on c.id = e.course_id and c.is_active
    union
    select c.organization_id, lpc.course_id, pe.user_id, 'path:' || pe.path_id::text
    from public.v_path_enrollments_expanded pe
    join public.learning_path_courses lpc on lpc.path_id = pe.path_id
    join public.courses c on c.id = lpc.course_id and c.is_active
  ),
  want as (
    select pg_temp.id_0109(t.u) as u, pg_temp.id_0109(t.course) as course,
           case when t.path is null then 'individual' else 'path:' || pg_temp.id_0109(t.path)::text end as ctx
      from (values
        ('000107010001', '0000000000c1', null), ('000107010001', '0000000000c2', null),                    -- I
        ('000107010002', '0000000000c1', '000107050001'), ('000107010002', '0000000000c2', '000107050001'), -- P
        ('000107010003', '0000000000c1', null), ('000107010003', '0000000000c1', '000107050001'),
        ('000107010003', '0000000000c2', '000107050001'),                                                  -- B
        ('000107010005', '000107040001', '000107050002'),                                                  -- O
        ('000107010006', '000107040001', null)                                                             -- S
      ) as t(u, course, path)
    union all
    select pg_temp.f_0109(g.f),
           pg_temp.id_0109(case when g.f in (3, 4, 10, 11, 12) then '000109030002' else '000109030001' end),
           'individual'
      from generate_series(1, 12) as g(f)
    union all
    select pg_temp.q_0109(g.k), pg_temp.id_0109(c.course),
           'path:' || pg_temp.id_0109(case when g.k = 12 then '000109130002' else '000109130001' end)::text
      from generate_series(1, 12) as g(k)
      cross join (values ('000109120001'), ('000109120002')) as c(course)
  ),
  named as (
    select distinct w.u from want w
    union select pg_temp.id_0109('000107010004')   -- J
    union select pg_temp.q_0109(13)                -- W1
  ),
  have as (
    select ent.user_id as u, ent.course_id as course, ent.context_key as ctx
      from ent
     where ent.organization_id = org and ent.user_id in (select n.u from named n)
  )
  select string_agg(format('%s %s %s %s', d.side, right(d.u::text, 12), right(d.course::text, 12), d.ctx), '; '
                    order by d.side, d.u, d.course, d.ctx)
    into got
    from ((select 'extra' as side, h.u, h.course, h.ctx from have h
           except select 'extra', w.u, w.course, w.ctx from want w)
          union all
          (select 'missing' as side, w.u, w.course, w.ctx from want w
           except select 'missing', h.u, h.course, h.ctx from have h)) d;
  if got is not null then
    bad := bad || format('the enrolling rows differ: %s', got);
  end if;

  -- mv_product_leaderboard was filled at the paste, before these fixtures
  if exists (select 1 from public.mv_product_leaderboard m
              where m.instance_id in (pg_temp.id_0109('000109030001'), pg_temp.id_0109('000109030002'),
                                      pg_temp.id_0109('000109120001'), pg_temp.id_0109('000109120002'),
                                      pg_temp.id_0109('000109130001'), pg_temp.id_0109('000109130002'))) then
    bad := bad || 'mv_product_leaderboard already names a fixture course or path'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) the seed is not as this section expects: %', array_to_string(bad, '; ');
  end if;
end
$$;

-- two assignments (user rows, no due date): S on C2, J on C1
insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, assigned_by, due_at)
values (pg_temp.id_0109('000109200001'), '00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-00000000000a',
        'user', '00000000-0000-0000-0000-000107010006', '00000000-0000-0000-0000-0000000000a2', null),
       (pg_temp.id_0109('000109200002'), '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000000a',
        'user', '00000000-0000-0000-0000-000107010004', '00000000-0000-0000-0000-0000000000a2', null);

-- nine points rows of Org A: (learner, total_xp, courses_completed, opted_out)
insert into public.user_gamification (organization_id, user_id, total_xp, courses_completed, opted_out)
select '00000000-0000-0000-0000-00000000000a', t.u, t.xp, t.done, t.opted
  from (values
    ('00000000-0000-0000-0000-000107010001'::uuid, 55, 1, false),   -- I
    ('00000000-0000-0000-0000-000107010002'::uuid, 40, 0, false),   -- P
    ('00000000-0000-0000-0000-000107010003'::uuid, 30, 0, false),   -- B
    ('00000000-0000-0000-0000-000107010004'::uuid, 20, 0, false),   -- J
    (pg_temp.q_0109(1), 10, 0, false),                              -- Q1
    (pg_temp.q_0109(9), 9, 0, false),                               -- Q9
    (pg_temp.f_0109(10), 8, 0, false),                              -- F10
    (pg_temp.f_0109(7), 7, 0, false),                               -- F7
    (pg_temp.f_0109(3), 6, 0, true)                                 -- F3, opted out
  ) as t(u, xp, done, opted)
on conflict (organization_id, user_id) do update
  set total_xp = excluded.total_xp, courses_completed = excluded.courses_completed, opted_out = excluded.opted_out;

-- the Org A points rows whose learner has an official score in an
-- Individual or path context are exactly these seven: I, P, B, Q1, Q9, F10
-- and F3
do $$
declare
  got  text;
  want text;
  org  constant uuid := '00000000-0000-0000-0000-00000000000a';
begin
  select string_agg(right(ug.user_id::text, 12), ',' order by ug.user_id) into got
    from public.user_gamification ug
   where ug.organization_id = org
     and exists (select 1 from public.v_context_attempt_summary s
                   join public.courses c on c.id = s.course_id
                  where s.user_id = ug.user_id and c.organization_id = org
                    and s.context_kind in ('individual', 'path') and s.official_score is not null);
  select string_agg(right(x::text, 12), ',' order by x) into want
    from unnest(array['00000000-0000-0000-0000-000107010001', '00000000-0000-0000-0000-000107010002',
                      '00000000-0000-0000-0000-000107010003']::uuid[]
                || array[pg_temp.q_0109(1), pg_temp.q_0109(9), pg_temp.f_0109(10), pg_temp.f_0109(3)]) as x;
  if got is distinct from want then
    raise exception 'assert-0109: (8) the seed is not as this section expects: the Org A points rows with an official score are % (expected %)',
      coalesce(got, 'none'), want;
  end if;
end
$$;

-- the 0073 bodies, written inline and copied without a change, before any
-- refresh (both read the transaction's now(), as the matviews do)
create temporary table old_0109_lb as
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

create temporary table old_0109_lm as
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

-- a plain refresh, then a concurrent one on the unique indexes
refresh materialized view public.mv_leaderboard;
refresh materialized view public.mv_learner_metrics;
refresh materialized view public.mv_product_leaderboard;
refresh materialized view concurrently public.mv_leaderboard;
refresh materialized view concurrently public.mv_learner_metrics;
refresh materialized view concurrently public.mv_product_leaderboard;

-- One learner's mv_learner_metrics row in Org A, rendered
-- assigned/completed/avg_score; 'none' when the matview has no row.
create function pg_temp.lm_0109(p_user uuid) returns text language sql stable as $$
  select coalesce((select format('%s/%s/%s', m.courses_assigned, m.courses_completed, coalesce(m.avg_score::text, '-'))
                     from public.mv_learner_metrics m
                    where m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.user_id = p_user), 'none')
$$;
-- One learner's mv_leaderboard row in Org A, rendered; 'none' when the
-- matview has no row.
create function pg_temp.lb_0109(p_user uuid) returns text language sql stable as $$
  select coalesce((select format('avg=%s hidden=%s rank=%s', coalesce(round(m.avg_score, 4)::text, '-'), m.hidden::text,
                                 coalesce(m.rank_highest_scorer::text, '-'))
                     from public.mv_leaderboard m
                    where m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.user_id = p_user), 'none')
$$;
-- One instance of mv_product_leaderboard, rendered: each learner's
-- completions and mean score, ordered by learner; 'none' when it has no row.
create function pg_temp.plb_0109(p_kind text, p_instance uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s:%s/%s', right(m.user_id::text, 8), m.completions, coalesce(m.avg_score::text, '-')),
                             ' ' order by m.user_id), 'none')
    from public.mv_product_leaderboard m
   where m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.context_kind = p_kind and m.instance_id = p_instance
$$;
-- One learner's row of one instance (or of the roll-up, the zero uuid).
create function pg_temp.plb1_0109(p_kind text, p_instance uuid, p_user uuid) returns text language sql stable as $$
  select coalesce((select format('%s/%s', m.completions, coalesce(m.avg_score::text, '-'))
                     from public.mv_product_leaderboard m
                    where m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.context_kind = p_kind
                      and m.instance_id = p_instance and m.user_id = p_user), 'none')
$$;

-- mv_learner_metrics, row by row
do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
begin
  for r in
    select * from (values
      ('I', '00000000-0000-0000-0000-000107010001'::uuid, '2/1/0.9000'),
      ('P', '00000000-0000-0000-0000-000107010002'::uuid, '2/1/0.8000'),
      ('B', '00000000-0000-0000-0000-000107010003'::uuid, '2/1/0.9750'),
      ('O', '00000000-0000-0000-0000-000107010005'::uuid, '1/0/-'),
      ('S', '00000000-0000-0000-0000-000107010006'::uuid, '2/1/-'),
      ('J', '00000000-0000-0000-0000-000107010004'::uuid, '1/0/-'),
      ('F1', pg_temp.f_0109(1), '1/1/0.9000'),
      ('F2', pg_temp.f_0109(2), '1/1/0.2000'),
      ('F3', pg_temp.f_0109(3), '1/1/0.8000'),
      ('F4', pg_temp.f_0109(4), '1/1/-'),
      ('F5', pg_temp.f_0109(5), '1/1/-'),
      ('F6', pg_temp.f_0109(6), '1/0/-'),
      ('F7', pg_temp.f_0109(7), '1/0/-'),
      ('F8', pg_temp.f_0109(8), '1/0/-'),
      ('F9', pg_temp.f_0109(9), '1/1/0.9000'),
      ('F10', pg_temp.f_0109(10), '1/1/0.2000'),
      ('F11', pg_temp.f_0109(11), '1/1/0.2000'),
      ('F12', pg_temp.f_0109(12), '1/1/0.9000'),
      ('Q1', pg_temp.q_0109(1), '2/0/-'),
      ('Q2', pg_temp.q_0109(2), '2/2/0.8000'),
      ('Q3', pg_temp.q_0109(3), '2/2/0.8000'),
      ('Q4', pg_temp.q_0109(4), '2/1/0.6000'),
      ('Q5', pg_temp.q_0109(5), '2/1/0.2000'),
      ('Q6', pg_temp.q_0109(6), '2/1/0.2000'),
      ('Q7', pg_temp.q_0109(7), '2/0/-'),
      ('Q8', pg_temp.q_0109(8), '2/0/-'),
      ('Q9', pg_temp.q_0109(9), '2/2/0.5000'),
      ('Q10', pg_temp.q_0109(10), '2/2/1.0000'),
      ('Q11', pg_temp.q_0109(11), '2/2/0.8000'),
      ('R1', pg_temp.q_0109(12), '2/1/0.9000'),
      ('W1', pg_temp.q_0109(13), '0/0/-')
    ) as t(who, usr, want)
  loop
    got := pg_temp.lm_0109(r.usr);
    if got is distinct from r.want then
      bad := bad || format('mv_learner_metrics, %s: %s (expected %s)', r.who, got, r.want);
    end if;
  end loop;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- mv_learner_metrics against the 0073 body
do $$
declare
  bad text[] := '{}';
  r   record;
  n   bigint;
begin
  -- the same (organization_id, user_id) set, and courses_assigned equal on
  -- every row (the control: at least 30 rows are assigned a course)
  select count(*) into n
    from public.mv_learner_metrics m
    full join pg_temp.old_0109_lm o on o.organization_id = m.organization_id and o.user_id = m.user_id
   where m.user_id is null or o.user_id is null or m.courses_assigned is distinct from o.courses_assigned;
  if n <> 0 then
    bad := bad || format('%s row(s) where the learner set or courses_assigned differs from the 0073 body', n);
  end if;
  if (select count(*) from public.mv_learner_metrics where courses_assigned > 0) < 30 then
    bad := bad || 'fewer than 30 rows are assigned a course (the control of the comparison above)'::text;
  end if;

  -- courses_completed, earlier and now; where no number is given, the two
  -- must be equal
  for r in
    select t.who, t.old_n, t.new_n, o.courses_completed as got_old, m.courses_completed as got_new
      from (values
        ('F7', pg_temp.f_0109(7), 1, 0), ('Q1', pg_temp.q_0109(1), 2, 0), ('Q7', pg_temp.q_0109(7), 1, 0),
        ('S', '00000000-0000-0000-0000-000107010006'::uuid, 2, 1), ('J', '00000000-0000-0000-0000-000107010004'::uuid, 1, 0),
        ('I', '00000000-0000-0000-0000-000107010001'::uuid, null, null),
        ('P', '00000000-0000-0000-0000-000107010002'::uuid, null, null),
        ('B', '00000000-0000-0000-0000-000107010003'::uuid, null, null),
        ('F1', pg_temp.f_0109(1), null, null), ('F10', pg_temp.f_0109(10), null, null),
        ('Q2', pg_temp.q_0109(2), null, null), ('Q5', pg_temp.q_0109(5), null, null),
        ('Q9', pg_temp.q_0109(9), null, null), ('R1', pg_temp.q_0109(12), null, null)
      ) as t(who, usr, old_n, new_n)
      left join pg_temp.old_0109_lm o
        on o.organization_id = '00000000-0000-0000-0000-00000000000a' and o.user_id = t.usr
      left join public.mv_learner_metrics m
        on m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.user_id = t.usr
  loop
    if r.old_n is null then
      if r.got_old is null or r.got_old is distinct from r.got_new then
        bad := bad || format('courses_completed of %s: %s earlier, %s now (expected equal)', r.who,
                             coalesce(r.got_old::text, 'none'), coalesce(r.got_new::text, 'none'));
      end if;
    elsif r.got_old is distinct from r.old_n or r.got_new is distinct from r.new_n then
      bad := bad || format('courses_completed of %s: %s earlier, %s now (expected %s and %s)', r.who,
                           coalesce(r.got_old::text, 'none'), coalesce(r.got_new::text, 'none'), r.old_n, r.new_n);
    end if;
  end loop;

  -- avg_score, earlier and now
  for r in
    select t.who, t.want, coalesce(o.avg_score::text, '-') || ' ' || coalesce(m.avg_score::text, '-') as got
      from (values
        ('P', '00000000-0000-0000-0000-000107010002'::uuid, '- 0.8000'),
        ('B', '00000000-0000-0000-0000-000107010003'::uuid, '0.9500 0.9750'),
        ('Q1', pg_temp.q_0109(1), '0.9000 -'),
        ('Q9', pg_temp.q_0109(9), '- 0.5000')
      ) as t(who, usr, want)
      left join pg_temp.old_0109_lm o
        on o.organization_id = '00000000-0000-0000-0000-00000000000a' and o.user_id = t.usr
      left join public.mv_learner_metrics m
        on m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.user_id = t.usr
  loop
    if r.got is distinct from r.want then
      bad := bad || format('avg_score of %s, earlier and now: %s (expected %s)', r.who, r.got, r.want);
    end if;
  end loop;

  -- over every row: completed is at most assigned, and no count is null
  if exists (select 1 from public.mv_learner_metrics
              where courses_assigned is null or courses_completed is null or courses_completed > courses_assigned) then
    bad := bad || 'a row of mv_learner_metrics has a null count or more completed than assigned'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- mv_leaderboard, row by row and against the 0073 body
do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  n   bigint;
begin
  for r in
    select * from (values
      ('B', '00000000-0000-0000-0000-000107010003'::uuid, 'avg=0.9750 hidden=false rank=1'),
      ('I', '00000000-0000-0000-0000-000107010001'::uuid, 'avg=0.9000 hidden=false rank=2'),
      ('Q1', pg_temp.q_0109(1), 'avg=0.9000 hidden=false rank=3'),
      ('P', '00000000-0000-0000-0000-000107010002'::uuid, 'avg=0.8000 hidden=false rank=4'),
      ('Q9', pg_temp.q_0109(9), 'avg=0.5000 hidden=false rank=5'),
      ('F10', pg_temp.f_0109(10), 'avg=0.2000 hidden=false rank=6'),
      ('J', '00000000-0000-0000-0000-000107010004'::uuid, 'avg=- hidden=false rank=-'),
      ('F7', pg_temp.f_0109(7), 'avg=- hidden=false rank=-'),
      ('F3', pg_temp.f_0109(3), 'avg=0.8000 hidden=true rank=-')
    ) as t(who, usr, want)
  loop
    got := pg_temp.lb_0109(r.usr);
    if got is distinct from r.want then
      bad := bad || format('mv_leaderboard, %s: %s (expected %s)', r.who, got, r.want);
    end if;
  end loop;

  -- the same (organization_id, user_id) set, and on every row every column
  -- but avg_score and rank_highest_scorer equal (refreshed_at included: both
  -- read the transaction's now())
  select count(*) into n
    from public.mv_leaderboard m
    full join pg_temp.old_0109_lb o on o.organization_id = m.organization_id and o.user_id = m.user_id
   where m.user_id is null or o.user_id is null
      or (m.first_name, m.last_name, m.email, m.avatar_url, m.total_xp, m.current_level, m.current_streak_days,
          m.longest_streak_days, m.courses_completed, m.badges_count, m.xp_30d, m.xp_prev_30d, m.active_days_30d,
          m.last_event_at, m.hidden, m.rank_overall, m.rank_most_active, m.rank_most_improved, m.rank_longest_streak,
          m.refreshed_at)
         is distinct from
         (o.first_name, o.last_name, o.email, o.avatar_url, o.total_xp, o.current_level, o.current_streak_days,
          o.longest_streak_days, o.courses_completed, o.badges_count, o.xp_30d, o.xp_prev_30d, o.active_days_30d,
          o.last_event_at, o.hidden, o.rank_overall, o.rank_most_active, o.rank_most_improved, o.rank_longest_streak,
          o.refreshed_at);
  if n <> 0 then
    bad := bad || format('%s row(s) where mv_leaderboard differs from the 0073 body outside avg_score and rank_highest_scorer', n);
  end if;
  if (select count(*) from public.mv_leaderboard where organization_id = '00000000-0000-0000-0000-00000000000a') < 9 then
    bad := bad || 'mv_leaderboard holds fewer than nine Org A rows (the control of the comparison above)'::text;
  end if;

  -- avg_score and rank_highest_scorer, earlier and now; where no avg_score
  -- is given, the two must be equal
  for r in
    select t.who, t.want_avg, t.want_rank,
           coalesce(round(o.avg_score, 4)::text, '-') || ' ' || coalesce(round(m.avg_score, 4)::text, '-') as got_avg,
           coalesce(o.rank_highest_scorer::text, '-') || ' ' || coalesce(m.rank_highest_scorer::text, '-') as got_rank,
           o.avg_score as old_avg, m.avg_score as new_avg, o.user_id as old_u, m.user_id as new_u
      from (values
        ('B', '00000000-0000-0000-0000-000107010003'::uuid, '0.9500 0.9750', null),
        ('P', '00000000-0000-0000-0000-000107010002'::uuid, '- 0.8000', '- 4'),
        ('Q9', pg_temp.q_0109(9), '- 0.5000', '- 5'),
        ('F10', pg_temp.f_0109(10), null, '4 6'),
        ('I', '00000000-0000-0000-0000-000107010001'::uuid, null, null),
        ('Q1', pg_temp.q_0109(1), null, null),
        ('F3', pg_temp.f_0109(3), null, null),
        ('J', '00000000-0000-0000-0000-000107010004'::uuid, null, null),
        ('F7', pg_temp.f_0109(7), null, null)
      ) as t(who, usr, want_avg, want_rank)
      left join pg_temp.old_0109_lb o
        on o.organization_id = '00000000-0000-0000-0000-00000000000a' and o.user_id = t.usr
      left join public.mv_leaderboard m
        on m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.user_id = t.usr
  loop
    if r.old_u is null or r.new_u is null then
      bad := bad || format('%s has no row in the 0073 body or in mv_leaderboard', r.who);
    elsif r.want_avg is null and r.old_avg is distinct from r.new_avg then
      bad := bad || format('avg_score of %s, earlier and now: %s (expected equal)', r.who, r.got_avg);
    elsif r.want_avg is not null and r.got_avg is distinct from r.want_avg then
      bad := bad || format('avg_score of %s, earlier and now: %s (expected %s)', r.who, r.got_avg, r.want_avg);
    end if;
    if r.want_rank is not null and r.got_rank is distinct from r.want_rank then
      bad := bad || format('rank_highest_scorer of %s, earlier and now: %s (expected %s)', r.who, r.got_rank, r.want_rank);
    end if;
  end loop;

  -- the control, journeys excluded: J has a journey row with an official
  -- score of 0.7, and J's avg_score is null
  if not exists (select 1 from public.v_context_attempt_summary s
                  where s.user_id = '00000000-0000-0000-0000-000107010004' and s.context_kind = 'journey'
                    and s.official_score = 0.7)
     or (select m.avg_score from public.mv_leaderboard m
          where m.organization_id = '00000000-0000-0000-0000-00000000000a'
            and m.user_id = '00000000-0000-0000-0000-000107010004') is not null then
    bad := bad || 'the journey control: J has no journey row with an official score of 0.7, or J has an avg_score'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- mv_product_leaderboard, row by row
do $$
declare
  bad  text[] := '{}';
  r    record;
  got  text;
  zero constant uuid := '00000000-0000-0000-0000-000000000000';
  c1   constant uuid := '00000000-0000-0000-0000-0000000000c1';
  k    constant uuid := '00000000-0000-0000-0000-000107040001';
  p1   constant uuid := '00000000-0000-0000-0000-000107050001';
  p2   constant uuid := '00000000-0000-0000-0000-000107050002';
  li   constant uuid := '00000000-0000-0000-0000-000107010001';
  lp   constant uuid := '00000000-0000-0000-0000-000107010002';
  lb   constant uuid := '00000000-0000-0000-0000-000107010003';
  lj   constant uuid := '00000000-0000-0000-0000-000107010004';
  lo   constant uuid := '00000000-0000-0000-0000-000107010005';
  ls   constant uuid := '00000000-0000-0000-0000-000107010006';
begin
  -- every learner's row on the six fixture instances
  for r in
    select * from (values
      ('individual, CN', 'individual', pg_temp.id_0109('000109030001'),
       '09010001:1/0.9000 09010002:1/0.2000 09010005:1/- 09010009:1/0.9000'),
      ('individual, CR', 'individual', pg_temp.id_0109('000109030002'),
       '09010003:1/0.8000 09010004:1/- 09010010:1/0.2000 09010011:1/0.2000 09010012:1/0.9000'),
      ('individual, S1', 'individual', pg_temp.id_0109('000109120001'), '09110001:1/0.9000'),
      ('individual, S2', 'individual', pg_temp.id_0109('000109120002'), '09110001:1/0.9000'),
      ('path, PX', 'path', pg_temp.id_0109('000109130001'),
       '09110002:2/0.8000 09110003:2/0.8000 09110004:1/0.6000 09110005:1/0.2000 09110006:1/0.2000 '
       || '09110009:2/0.5000 09110010:2/1.0000 09110011:2/0.8000'),
      ('path, PY', 'path', pg_temp.id_0109('000109130002'), '09110012:1/0.9000'),
      ('path, PW', 'path', pg_temp.id_0109('000109130003'), 'none'),
      ('path, P2', 'path', p2, 'none')
    ) as t(what, kind, inst, want)
  loop
    got := pg_temp.plb_0109(r.kind, r.inst);
    if got is distinct from r.want then
      bad := bad || format('mv_product_leaderboard, %s: %s (expected %s)', r.what, got, r.want);
    end if;
  end loop;

  -- named rows on the seed's instances, and the roll-up rows (the zero uuid)
  for r in
    select * from (values
      ('individual C1, I', 'individual', c1, li, '1/0.9000'),
      ('individual C1, P', 'individual', c1, lp, '1/-'),
      ('individual C1, B', 'individual', c1, lb, '1/0.9500'),
      ('individual K, S', 'individual', k, ls, '1/-'),
      ('path P1, P', 'path', p1, lp, '1/0.8000'),
      ('path P1, B', 'path', p1, lb, '1/1.0000'),
      ('individual roll-up, I', 'individual', zero, li, '1/0.9000'),
      ('individual roll-up, P', 'individual', zero, lp, '1/-'),
      ('individual roll-up, B', 'individual', zero, lb, '1/0.9500'),
      ('individual roll-up, S', 'individual', zero, ls, '1/-'),
      ('individual roll-up, F1', 'individual', zero, pg_temp.f_0109(1), '1/0.9000'),
      ('individual roll-up, F10', 'individual', zero, pg_temp.f_0109(10), '1/0.2000'),
      ('individual roll-up, Q1', 'individual', zero, pg_temp.q_0109(1), '2/0.9000'),
      ('path roll-up, P', 'path', zero, lp, '1/0.8000'),
      ('path roll-up, B', 'path', zero, lb, '1/1.0000'),
      ('path roll-up, Q2', 'path', zero, pg_temp.q_0109(2), '2/0.8000'),
      ('path roll-up, Q9', 'path', zero, pg_temp.q_0109(9), '2/0.5000'),
      ('path roll-up, R1', 'path', zero, pg_temp.q_0109(12), '1/0.9000')
    ) as t(what, kind, inst, usr, want)
  loop
    got := pg_temp.plb1_0109(r.kind, r.inst, r.usr);
    if got is distinct from r.want then
      bad := bad || format('mv_product_leaderboard, %s: %s (expected %s)', r.what, got, r.want);
    end if;
  end loop;

  -- no row of any kind for J, O, F6, F7, F8, Q7, Q8 or W1; no path row for
  -- Q1 or S; no Individual row for Q2
  select string_agg(distinct right(m.user_id::text, 12) || ' ' || m.context_kind, ', ') into got
    from public.mv_product_leaderboard m
   where m.user_id in (lj, lo, pg_temp.f_0109(6), pg_temp.f_0109(7), pg_temp.f_0109(8), pg_temp.q_0109(7),
                       pg_temp.q_0109(8), pg_temp.q_0109(13))
      or (m.context_kind = 'path' and m.user_id in (pg_temp.q_0109(1), ls))
      or (m.context_kind = 'individual' and m.user_id = pg_temp.q_0109(2));
  if got is not null then
    bad := bad || format('rows that must not exist: %s', got);
  end if;

  -- per kind on the six fixture instances: individual 11 rows and 11
  -- completions (CN 4, CR 5, S1 1, S2 1); path 9 rows and 14 completions
  -- (PX 8 rows and 13, PY 1 and 1)
  select string_agg(format('%s %s/%s', x.what, x.n, x.c), '; ' order by x.what) into got
    from (select case m.instance_id
                   when pg_temp.id_0109('000109030001') then 'CN' when pg_temp.id_0109('000109030002') then 'CR'
                   when pg_temp.id_0109('000109120001') then 'S1' when pg_temp.id_0109('000109120002') then 'S2'
                   when pg_temp.id_0109('000109130001') then 'PX' else 'PY' end as what,
                 count(*) as n, sum(m.completions) as c
            from public.mv_product_leaderboard m
           where (m.context_kind = 'individual'
                  and m.instance_id in (pg_temp.id_0109('000109030001'), pg_temp.id_0109('000109030002'),
                                        pg_temp.id_0109('000109120001'), pg_temp.id_0109('000109120002')))
              or (m.context_kind = 'path'
                  and m.instance_id in (pg_temp.id_0109('000109130001'), pg_temp.id_0109('000109130002')))
           group by 1) x;
  if got is distinct from 'CN 4/4; CR 5/5; PX 8/13; PY 1/1; S1 1/1; S2 1/1' then
    bad := bad || format('the fixture instances read %s (expected CN 4/4; CR 5/5; PX 8/13; PY 1/1; S1 1/1; S2 1/1)',
                         coalesce(got, 'none'));
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- mv_product_leaderboard over every row: a recount of the summary
do $$
declare
  bad  text[] := '{}';
  n    bigint;
  ni   bigint;
  np   bigint;
  ri   bigint;
  rp   bigint;
  zero constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if exists (select 1 from public.mv_product_leaderboard
              where context_kind is null or context_kind not in ('individual', 'path')
                 or organization_id is null or instance_id is null or user_id is null
                 or completions is null or refreshed_at is null or completions < 1) then
    bad := bad || 'a row has another kind than individual or path, a null column other than avg_score, or no completion'::text;
  end if;

  create temporary table rc_0109 as
  select c.organization_id, s.context_kind as kind,
         case when s.context_kind = 'path' then s.learning_path_id else s.course_id end as instance,
         s.user_id, s.official_score
    from public.v_context_attempt_summary s
    join public.courses c on c.id = s.course_id
    join public.organization_members om on om.organization_id = c.organization_id and om.user_id = s.user_id
   where s.context_kind in ('individual', 'path') and s.official_attempt_id is not null;

  -- the instance rows equal the recount by (organisation, kind, instance,
  -- learner): completions and the mean score at four places
  select count(*) into n
    from (select * from public.mv_product_leaderboard where instance_id <> zero) m
    full join (select organization_id, kind, instance, user_id, count(*) as n, round(avg(official_score), 4) as a
                 from pg_temp.rc_0109 group by 1, 2, 3, 4) r
      on r.organization_id = m.organization_id and r.kind = m.context_kind and r.instance = m.instance_id
     and r.user_id = m.user_id
   where m.user_id is null or r.user_id is null or m.completions <> r.n or m.avg_score is distinct from r.a;
  if n <> 0 then
    bad := bad || format('%s instance row(s) differ from the recount of the summary', n);
  end if;

  -- one roll-up row per (organisation, kind, learner) with an instance row,
  -- none alone; its completions are the sum of the instance rows, its mean
  -- the recount's over all the learner's rows of the kind
  select count(*) into n
    from (select organization_id, context_kind, user_id, sum(completions) as n
            from public.mv_product_leaderboard where instance_id <> zero group by 1, 2, 3) i
    full join (select organization_id, context_kind, user_id, count(*) as k, max(completions) as n, max(avg_score) as a
                 from public.mv_product_leaderboard where instance_id = zero group by 1, 2, 3) u
      on u.organization_id = i.organization_id and u.context_kind = i.context_kind and u.user_id = i.user_id
    left join (select organization_id, kind, user_id, round(avg(official_score), 4) as a
                 from pg_temp.rc_0109 group by 1, 2, 3) ra
      on ra.organization_id = coalesce(i.organization_id, u.organization_id)
     and ra.kind = coalesce(i.context_kind, u.context_kind) and ra.user_id = coalesce(i.user_id, u.user_id)
   where i.user_id is null or u.user_id is null or u.k <> 1 or u.n <> i.n or u.a is distinct from ra.a;
  if n <> 0 then
    bad := bad || format('%s (organisation, kind, learner) group(s) whose roll-up row differs from its instance rows', n);
  end if;

  -- by kind, the instance rows' completions sum to the recount's rows (the
  -- control: both kinds hold rows, and the summary holds a journey row with
  -- an official attempt, which no row of the matview counts)
  select coalesce(sum(completions) filter (where context_kind = 'individual'), 0),
         coalesce(sum(completions) filter (where context_kind = 'path'), 0)
    into ni, np
    from public.mv_product_leaderboard where instance_id <> zero;
  select count(*) filter (where kind = 'individual'), count(*) filter (where kind = 'path')
    into ri, rp
    from pg_temp.rc_0109;
  if ni <> ri or np <> rp or ni = 0 or np = 0 then
    bad := bad || format('by kind, the completions read individual %s and path %s, the recount %s and %s (expected equal and above 0)',
                         ni, np, ri, rp);
  end if;
  if not exists (select 1 from public.v_context_attempt_summary s
                  where s.context_kind = 'journey' and s.official_attempt_id is not null) then
    bad := bad || 'the control: the summary holds no journey row with an official attempt'::text;
  end if;

  drop table pg_temp.rc_0109;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) %', array_to_string(bad, '; ');
  end if;
end
$$;

drop table pg_temp.old_0109_lb;
drop table pg_temp.old_0109_lm;

rollback;
