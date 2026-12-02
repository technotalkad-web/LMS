-- scripts/migration-rehearsal/before-0109.sql
-- Scenario "0107-0112-0108-then-0109", once, after the last refresh before
-- 0109 and before the fingerprint "before-0109" (ADR 0024 step 21).
--   (1) The start state. grants-0107.sql stands in for a project's defaults
--       with "grant select on all tables in schema public to anon,
--       authenticated", which also reaches materialized views. 0049, 0073,
--       0090 and 0099 take that select from anon and authenticated on the
--       eight report and leaderboard matviews (the four course and path
--       matviews; the two question matviews of 0031 and 0035, whose
--       privileges 0049 states; and the two leaderboard matviews
--       mv_leaderboard and mv_learner_metrics, last defined in 0073, which
--       states select for service_role only), so no project holds it; this
--       file takes it back from the eight. The same select reaches the
--       Learner feedback view public.v_course_feedback_responses, last
--       defined in 0106 (ADR 0021), which states select for service_role
--       only; this file takes it back from the view too.
--   (2) A check that each of the eight now holds select for service_role
--       and nothing else (the owner's entries left out), and that
--       public.attention_overdue_count(uuid), last defined in 0087, holds
--       execute for service_role and nothing else; then that the feedback
--       view is a view holding select for service_role and nothing else,
--       and that exactly one function named course_feedback_summary
--       exists, course_feedback_summary(uuid) of 0106, holding execute for
--       service_role and nothing else; then that public.journey_day_funnel(uuid),
--       last defined in 0059 (the journey admin page reads it), holds
--       execute for authenticated and service_role and nothing else; it
--       raises 'before-0109: ...' otherwise. Nothing is revoked on any of the
--       three functions: 0087, 0106 and 0059 state those grants themselves,
--       so their own state is the start state.
--   (3) The oids and the column lists of the eight, kept in the session's
--       temporary table pre_0109_matviews (as parity_cases is kept), so
--       assert-0109.sql can tell a matview left alone from one recreated,
--       and a column kept from one changed; the feedback view's oid, column
--       list, definition (carriage returns dropped), comment and options,
--       kept in pre_0109_views; and each function's oid, argument, result,
--       language, volatility, security definer, set-returning, settings,
--       definition (carriage returns dropped), comment and number of
--       argument defaults, kept in pre_0109_functions (three rows: the
--       overdue count of 0087, the feedback summary of 0106 and the journey
--       day funnel of 0059), so
--       assert-0109.sql can tell an earlier definition from one replaced in
--       place. No such table is in schema public, so no fingerprint sees
--       them.
-- What the round trip then proves: from the privileges the migrations
-- themselves state, 0109 and its reverse bring schema public back exactly.
-- Privileges that a project's defaults, or this harness's stand-in grants,
-- had added on top are not given back by the reverse. Beyond select, none
-- of them reads the rows: insert, update, delete, truncate, references and
-- trigger do not apply to a materialized view, and maintain (Postgres 17 and
-- later) allows only its upkeep, such as a refresh.
revoke select on public.mv_course_enrollment_status, public.mv_path_enrollment_status,
                 public.mv_course_performance, public.mv_path_performance,
                 public.mv_course_interaction_breakdown, public.mv_course_interaction_top_wrong,
                 public.mv_leaderboard, public.mv_learner_metrics
  from anon, authenticated;
revoke select on public.v_course_feedback_responses from anon, authenticated;

do $$
declare
  bad text[] := '{}';
  r   record;
begin
  for r in
    select n.name,
           (select coalesce(string_agg(case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end
                                       || '=' || x.privilege_type, ',' order by 1), '')
              from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
             where c.oid = to_regclass('public.' || n.name) and x.grantee <> c.relowner) as acl
    from unnest(array['mv_course_enrollment_status', 'mv_path_enrollment_status',
                      'mv_course_performance', 'mv_path_performance',
                      'mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong',
                      'mv_leaderboard', 'mv_learner_metrics']) as n(name)
  loop
    if to_regclass('public.' || r.name) is null then
      bad := bad || format('public.%s is missing', r.name);
    elsif r.acl is distinct from 'service_role=SELECT' then
      bad := bad || format('public.%s holds %s (expected service_role=SELECT)', r.name, coalesce(nullif(r.acl, ''), 'nothing'));
    end if;
  end loop;
  if cardinality(bad) > 0 then
    raise exception 'before-0109: %', array_to_string(bad, '; ');
  end if;
end
$$;

-- 0087's function holds execute for service_role and nothing else (the
-- owner's entries left out)
do $$
declare
  acl text;
begin
  if to_regprocedure('public.attention_overdue_count(uuid)') is null then
    raise exception 'before-0109: public.attention_overdue_count(uuid) is missing';
  end if;
  select coalesce(string_agg(case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end
                             || '=' || x.privilege_type, ',' order by 1), '')
    into acl
    from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
   where p.oid = to_regprocedure('public.attention_overdue_count(uuid)') and x.grantee <> p.proowner;
  if acl is distinct from 'service_role=EXECUTE' then
    raise exception 'before-0109: public.attention_overdue_count(uuid) holds % (expected service_role=EXECUTE)',
      coalesce(nullif(acl, ''), 'nothing');
  end if;
end
$$;

-- 0106's feedback view holds select for service_role and nothing else, and
-- 0106's one summary function execute for service_role and nothing else
-- (the owner's entries left out)
do $$
declare
  acl text;
  n   bigint;
begin
  if to_regclass('public.v_course_feedback_responses') is null then
    raise exception 'before-0109: public.v_course_feedback_responses is missing';
  end if;
  if (select c.relkind from pg_class c where c.oid = to_regclass('public.v_course_feedback_responses')) <> 'v' then
    raise exception 'before-0109: public.v_course_feedback_responses is not a view';
  end if;
  select coalesce(string_agg(case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end
                             || '=' || x.privilege_type, ',' order by 1), '')
    into acl
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
   where c.oid = to_regclass('public.v_course_feedback_responses') and x.grantee <> c.relowner;
  if acl is distinct from 'service_role=SELECT' then
    raise exception 'before-0109: public.v_course_feedback_responses holds % (expected service_role=SELECT)',
      coalesce(nullif(acl, ''), 'nothing');
  end if;

  select count(*) into n from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'course_feedback_summary';
  if n <> 1 or to_regprocedure('public.course_feedback_summary(uuid)') is null then
    raise exception 'before-0109: % function(s) named public.course_feedback_summary (expected one, taking uuid)', n;
  end if;
  select coalesce(string_agg(case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end
                             || '=' || x.privilege_type, ',' order by 1), '')
    into acl
    from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
   where p.oid = to_regprocedure('public.course_feedback_summary(uuid)') and x.grantee <> p.proowner;
  if acl is distinct from 'service_role=EXECUTE' then
    raise exception 'before-0109: public.course_feedback_summary(uuid) holds % (expected service_role=EXECUTE)',
      coalesce(nullif(acl, ''), 'nothing');
  end if;
end
$$;

-- 0059's journey day funnel holds execute for authenticated and
-- service_role and nothing else (the owner's entries left out)
do $$
declare
  acl text;
begin
  if to_regprocedure('public.journey_day_funnel(uuid)') is null then
    raise exception 'before-0109: public.journey_day_funnel(uuid) is missing';
  end if;
  select coalesce(string_agg(case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end
                             || '=' || x.privilege_type, ',' order by 1), '')
    into acl
    from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
   where p.oid = to_regprocedure('public.journey_day_funnel(uuid)') and x.grantee <> p.proowner;
  if acl is distinct from 'authenticated=EXECUTE,service_role=EXECUTE' then
    raise exception 'before-0109: public.journey_day_funnel(uuid) holds % (expected authenticated=EXECUTE,service_role=EXECUTE)',
      coalesce(nullif(acl, ''), 'nothing');
  end if;
end
$$;

create temporary table pre_0109_matviews as
select c.relname::text as name, c.oid as rel_oid,
       (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum)
          from pg_attribute a
         where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as cols
  from pg_class c
 where c.relnamespace = 'public'::regnamespace
   and c.relkind = 'm'
   and c.relname in ('mv_course_enrollment_status', 'mv_path_enrollment_status',
                     'mv_course_performance', 'mv_path_performance',
                     'mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong',
                     'mv_leaderboard', 'mv_learner_metrics');

create temporary table pre_0109_views as
select c.relname::text as name, c.oid as rel_oid,
       (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum)
          from pg_attribute a
         where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as cols,
       replace(pg_get_viewdef(c.oid, true), chr(13), '') as def,
       obj_description(c.oid, 'pg_class') as comment,
       array_to_string(c.reloptions, ',') as options
  from pg_class c
 where c.relnamespace = 'public'::regnamespace
   and c.relkind = 'v'
   and c.relname = 'v_course_feedback_responses';

create temporary table pre_0109_functions as
select p.proname::text as name, p.oid as fn_oid,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid) as result,
       l.lanname::text as lang,
       p.provolatile::text as volatile,
       p.prosecdef as secdef,
       p.proretset as retset,
       array_to_string(p.proconfig, ',') as config,
       replace(pg_get_functiondef(p.oid), chr(13), '') as def,
       obj_description(p.oid, 'pg_proc') as comment,
       p.pronargdefaults as ndefaults
  from pg_proc p
  join pg_language l on l.oid = p.prolang
 where p.oid in (to_regprocedure('public.attention_overdue_count(uuid)'),
                 to_regprocedure('public.course_feedback_summary(uuid)'),
                 to_regprocedure('public.journey_day_funnel(uuid)'));
