-- scripts/migration-rehearsal/assert-0122.sql
-- Scenarios "0107-0112-then-0122" and "0121-then-0105-0107-0112-0122-0108",
-- after each paste of 0122_scoring_one_pass.sql (ADR 0024 step 9). That the
-- rows are 0107's is proven beside this file, by the steps `rows` and
-- `oracle` of run.mjs and by the 0107 assertion files, which run again
-- unchanged. One transaction that ends in ROLLBACK; every check raises
-- 'assert-0122: (n) ...' on failure.
--   (1) the objects: both views hold the one-pass body, are security_invoker
--       and keep 0107's comment and privileges; their readers are 0107's
--   (2) the precondition of the rewrite: 0107 joined the official row on the
--       learner and the context with =, which never matches a null, so
--       neither may ever be null: user_id is not null, and no context kind
--       can be stored without the ids its key is made of (23514)
--   (3) one row of each class on the committed rows: official_attempt_in_context
--       equals the view on every context, and at most one attempt is official
begin;

-- (1)
do $$
declare
  bad text[] := '{}';
  r   record;
begin
  for r in select * from (values ('public.v_context_attempt_scoring'), ('public.v_course_attempt_scoring')) as t(v) loop
    if position('is_official' in pg_get_viewdef(r.v::regclass)) = 0 or position('is_candidate' in pg_get_viewdef(r.v::regclass)) = 0 then
      bad := bad || format('%s does not hold the one-pass body', r.v);
    end if;
    if pg_get_viewdef(r.v::regclass) ~* 'distinct on' then
      bad := bad || format('%s still picks the official row with distinct on', r.v);
    end if;
    if not exists (select 1 from pg_class c where c.oid = r.v::regclass and c.reloptions @> array['security_invoker=on']) then
      bad := bad || format('%s is not security_invoker', r.v);
    end if;
    if not has_table_privilege('authenticated', r.v, 'SELECT') or not has_table_privilege('service_role', r.v, 'SELECT') then
      bad := bad || format('%s: a role lost its select', r.v);
    end if;
  end loop;
  if has_table_privilege('anon', 'public.v_context_attempt_scoring', 'SELECT') then
    bad := bad || 'anon reads the context view'::text;
  end if;
  if obj_description('public.v_context_attempt_scoring'::regclass, 'pg_class') not like 'The official attempt per (course, learner, context_key)%' then
    bad := bad || 'the context view lost its comment'::text;
  end if;
  if position('v_context_attempt_scoring' in pg_get_viewdef('public.v_context_attempt_summary'::regclass)) = 0
     or position('v_course_attempt_scoring' in pg_get_viewdef('public.v_course_attempt_summary'::regclass)) = 0 then
    bad := bad || 'a summary no longer reads its scoring view'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0122: (1) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (2)
do $$
declare
  st text;
  r  record;
begin
  if (select count(*) from pg_attribute a where a.attrelid = 'public.course_attempts'::regclass
         and a.attname in ('user_id', 'context_kind') and a.attnotnull) <> 2 then
    raise exception 'assert-0122: (2) course_attempts.user_id or context_kind can be null';
  end if;
  if exists (select 1 from public.course_attempts where context_key is null) then
    raise exception 'assert-0122: (2) an attempt has no context_key';
  end if;
  for r in select * from (values ('path'), ('journey')) as t(kind) loop
    st := null;
    begin
      insert into public.course_attempts (course_version_id, user_id, organization_id, context_kind)
      select ca.course_version_id, ca.user_id, ca.organization_id, r.kind from public.course_attempts ca order by ca.id limit 1;
    exception when others then
      st := sqlstate;
    end;
    if st is distinct from '23514' then
      raise exception 'assert-0122: (2) a % attempt without its ids answered %, not 23514', r.kind, coalesce(st, 'a stored row');
    end if;
  end loop;
end
$$;

-- (3)
do $$
declare
  n   bigint;
  bad bigint;
begin
  select count(*), count(*) filter (where public.official_attempt_in_context(s.user_id, s.course_id, s.context_key)
                                          is distinct from s.official_attempt_id)
    into n, bad from public.v_context_attempt_scoring s;
  if n = 0 or bad > 0 then
    raise exception 'assert-0122: (3) official_attempt_in_context differs from the view on % of % contexts', bad, n;
  end if;
  select count(*) into bad from public.v_context_attempt_scoring s
   where s.official_attempt_id is not null
     and not exists (select 1 from public.course_attempts ca join public.course_versions cv on cv.id = ca.course_version_id
                      where ca.id = s.official_attempt_id and ca.user_id = s.user_id and cv.course_id = s.course_id
                        and ca.context_key = s.context_key and ca.score is not distinct from s.official_score);
  if bad > 0 then
    raise exception 'assert-0122: (3) % official attempt(s) are not an attempt of their own context with that score', bad;
  end if;
end
$$;

rollback;
