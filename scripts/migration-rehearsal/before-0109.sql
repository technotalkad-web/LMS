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
--       file takes it back from the eight.
--   (2) A check that each of the eight now holds select for service_role
--       and nothing else (the owner's entries left out), and that
--       public.attention_overdue_count(uuid), last defined in 0087, holds
--       execute for service_role and nothing else; it raises
--       'before-0109: ...' otherwise. Nothing is revoked on the function:
--       0087 states that grant itself, so its own state is the start state.
--   (3) The oids and the column lists of the eight, kept in the session's
--       temporary table pre_0109_matviews (as parity_cases is kept), so
--       assert-0109.sql can tell a matview left alone from one recreated,
--       and a column kept from one changed; and the function's oid,
--       argument, result, language, volatility, security definer,
--       set-returning, settings, definition (carriage returns dropped) and
--       comment, kept in pre_0109_functions, so assert-0109.sql can tell
--       0087's definition from one replaced in place. Neither table is in
--       schema public, so no fingerprint sees them.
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
       obj_description(p.oid, 'pg_proc') as comment
  from pg_proc p
  join pg_language l on l.oid = p.prolang
 where p.oid = to_regprocedure('public.attention_overdue_count(uuid)');
