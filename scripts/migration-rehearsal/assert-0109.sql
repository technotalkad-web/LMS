-- scripts/migration-rehearsal/assert-0109.sql
-- Scenario "0107-0112-0108-then-0109" (after 0109's two pastes, and again
-- after its reverse and a third paste): what slice 1 of
-- 0109_product_reporting.sql (ADR 0024 phase 7, step 21; step 52) must have
-- done.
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
--       definition reads (pg_depend, an exact set each), and whether each is
--       the object before-0109.sql found (its oid, kept in
--       pg_temp.pre_0109_matviews). Then real refusals: as anon and as
--       authenticated a select on each path matview raises 42501; the
--       controls: service_role reads both, and so does anon once granted
--       (taken back right after)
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

-- (0) the four course and path report matviews (ADR 0024 step 21), from the
-- catalog: kept is whether the matview must be the object before-0109.sql
-- found (same oid) or a recreated one
do $$
declare
  bad text[] := '{}';
  v   text;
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
       '{courses,learning_path_courses,v_course_attempt_summary,v_path_enrollments_expanded}', true),
      ('mv_path_performance', 'path_id',
       'path_id uuid, total_enrolled bigint, total_completed bigint, total_passed bigint, total_failed bigint, '
       || 'completion_rate numeric, average_score numeric(5,4), average_time_minutes numeric(10,2), '
       || 'overall_rating numeric, rating_count bigint, refreshed_at timestamp with time zone',
       '{course_ratings,learning_path_courses,v_course_attempt_summary,v_path_enrollments_expanded}', true)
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
                      'mv_path_enrollment_status', 'mv_path_performance']) as o(name)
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
                              to_regclass('public.mv_path_enrollment_status'), to_regclass('public.mv_path_performance'))
                and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege on a report matview'::text;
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
  ('select the path performance matview', 'select 1 from public.mv_path_performance where false')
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
  ('select the path performance matview', 'select 1 from public.mv_path_performance where false')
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
  ('select the path performance matview (control)', 'select 1 from public.mv_path_performance where false')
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

do $$
declare
  bad text[] := '{}';
  r   record;
  exp text;
begin
  if (select count(*) from pg_temp.r0109_roles) <> 23 then
    bad := bad || format('%s of the 23 role cases ran', (select count(*) from pg_temp.r0109_roles));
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

rollback;
