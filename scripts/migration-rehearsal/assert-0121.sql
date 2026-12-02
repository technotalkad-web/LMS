-- scripts/migration-rehearsal/assert-0121.sql
-- Every 0121 scenario, after each paste of 0121 (ADR 0039): what
-- 0121_invitation_writes.sql must leave behind, on the rows of
-- seed-0121.sql.
--   (1) the catalogue: row security on; exactly three policies, each with
--       its command, roles and tests; no user trigger; the privileges: anon
--       and PUBLIC nothing on the table or a column, authenticated select
--       and delete on the table and insert on exactly organization_id,
--       email, role and invited_by, no column update, service_role the
--       seven table privileges;
--   (2) M's session (an administrator of A) creates an invitation in its
--       own name, naming the four columns, for user, data_analyst and
--       admin, with the route's returning list; the database fills the
--       token and expires_at (14 days on) and leaves both accepted columns
--       empty;
--   (3) M's session is refused (42501, and the layer that refuses is
--       named): another inviter (S, P, none, left out), a role above Admin
--       or left out (super_owner, owner, member, the default), organisation
--       B (row security), and a column the database fills (id, token,
--       invited_at, expires_at, accepted_at, accepted_by: the column
--       privilege);
--   (4) M's session updates nothing: role, invited_by, email, token,
--       accepted_at or expires_at, on its own invitation and on the
--       console's (the privilege);
--   (5) M's session cancels its own invitation, N's and the console's (one
--       row each), and none of B's;
--   (6) M reads every row of A and none of B;
--   (7) S's session (a super owner) creates an admin invitation in its own
--       name and is refused super_owner;
--   (8) D's and L's sessions (a data analyst, a learner): every insert
--       refused by row security, no row deleted, no row read;
--   (9) a signed-out caller (anon): every read and write refused by the
--       privilege;
--   (10) the service role: the console's insert (super_owner, made by P,
--        returning the token), the accept update, an insert naming
--        expires_at, and a delete;
--   (11) only where is_org_admin holds the membership status test (0115
--        present): I, an inactive administrator, is refused the insert and
--        deletes nothing;
--   (12) a second open invitation for one organisation and address, from a
--        session: 23505.
-- Ids are passed as literals: a session statement never names a function of
-- schema auth itself. One transaction that ends in ROLLBACK; each session
-- case runs in a block that is rolled back, so nothing it does stays. A
-- failure raises "assert-0121:" and names each case.
begin;

create temporary table assert_0121_case (n text, who text, kind text, body text, want text) on commit drop;
insert into assert_0121_case (n, who, kind, body, want) values
  -- (2) M creates in its own name, four columns, for each role up to Admin
  ('2', 'M', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x2-user@example.test', 'user', '{M}')$q$, 'inserted'),
  ('2', 'M', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x2-analyst@example.test', 'data_analyst', '{M}')$q$, 'inserted'),
  ('2', 'M', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x2-admin@example.test', 'admin', '{M}')$q$, 'inserted'),
  -- (3) M refused by row security: another inviter, a role above Admin, organisation B
  ('3', 'M', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x3-a@example.test', 'user', '{S}')$q$, 'error 42501 rls'),
  ('3', 'M', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x3-b@example.test', 'user', '{P}')$q$, 'error 42501 rls'),
  ('3', 'M', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x3-c@example.test', 'user', null)$q$, 'error 42501 rls'),
  ('3', 'M', 'insert', $q$(organization_id, email, role) values ('{A}', 'x3-d@example.test', 'user')$q$, 'error 42501 rls'),
  ('3', 'M', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x3-e@example.test', 'super_owner', '{M}')$q$, 'error 42501 rls'),
  ('3', 'M', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x3-f@example.test', 'owner', '{M}')$q$, 'error 42501 rls'),
  ('3', 'M', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x3-g@example.test', 'member', '{M}')$q$, 'error 42501 rls'),
  ('3', 'M', 'insert', $q$(organization_id, email, invited_by) values ('{A}', 'x3-h@example.test', '{M}')$q$, 'error 42501 rls'),
  ('3', 'M', 'insert', $q$(organization_id, email, role, invited_by) values ('{B}', 'x3-i@example.test', 'user', '{M}')$q$, 'error 42501 rls'),
  -- (3) M refused by the column privilege: a column the database fills
  ('3', 'M', 'insert', $q$(id, organization_id, email, role, invited_by) values (gen_random_uuid(), '{A}', 'x3-j@example.test', 'user', '{M}')$q$, 'error 42501 privilege'),
  ('3', 'M', 'insert', $q$(token, organization_id, email, role, invited_by) values (gen_random_uuid(), '{A}', 'x3-k@example.test', 'user', '{M}')$q$, 'error 42501 privilege'),
  ('3', 'M', 'insert', $q$(invited_at, organization_id, email, role, invited_by) values (now(), '{A}', 'x3-l@example.test', 'user', '{M}')$q$, 'error 42501 privilege'),
  ('3', 'M', 'insert', $q$(expires_at, organization_id, email, role, invited_by) values (now() + interval '1 year', '{A}', 'x3-m@example.test', 'user', '{M}')$q$, 'error 42501 privilege'),
  ('3', 'M', 'insert', $q$(accepted_at, organization_id, email, role, invited_by) values (null, '{A}', 'x3-n@example.test', 'user', '{M}')$q$, 'error 42501 privilege'),
  ('3', 'M', 'insert', $q$(accepted_by, organization_id, email, role, invited_by) values (null, '{A}', 'x3-o@example.test', 'user', '{M}')$q$, 'error 42501 privilege'),
  -- (4) M updates nothing, on its own invitation and on the console's
  ('4', 'M', 'update', $q$set role = 'admin' where id = '{MUSER}'$q$, 'error 42501 privilege'),
  ('4', 'M', 'update', $q$set invited_by = '{N}' where id = '{MUSER}'$q$, 'error 42501 privilege'),
  ('4', 'M', 'update', $q$set email = 'x4-changed@example.test' where id = '{MUSER}'$q$, 'error 42501 privilege'),
  ('4', 'M', 'update', $q$set token = gen_random_uuid() where id = '{MUSER}'$q$, 'error 42501 privilege'),
  ('4', 'M', 'update', $q$set accepted_at = now() where id = '{MUSER}'$q$, 'error 42501 privilege'),
  ('4', 'M', 'update', $q$set expires_at = now() + interval '1 year' where id = '{MUSER}'$q$, 'error 42501 privilege'),
  ('4', 'M', 'update', $q$set role = 'admin' where id = '{CONSOLE}'$q$, 'error 42501 privilege'),
  ('4', 'M', 'update', $q$set invited_by = '{M}' where id = '{CONSOLE}'$q$, 'error 42501 privilege'),
  ('4', 'M', 'update', $q$set email = 'x4-console@example.test' where id = '{CONSOLE}'$q$, 'error 42501 privilege'),
  ('4', 'M', 'update', $q$set token = gen_random_uuid() where id = '{CONSOLE}'$q$, 'error 42501 privilege'),
  ('4', 'M', 'update', $q$set accepted_at = null where id = '{CONSOLE}'$q$, 'error 42501 privilege'),
  ('4', 'M', 'update', $q$set expires_at = now() + interval '1 year' where id = '{CONSOLE}'$q$, 'error 42501 privilege'),
  -- (5) M cancels A's invitations, one row each, and none of B's
  ('5', 'M', 'delete', $q$where id = '{MUSER}'$q$, '1'),
  ('5', 'M', 'delete', $q$where id = '{NADMIN}'$q$, '1'),
  ('5', 'M', 'delete', $q$where id = '{CONSOLE}'$q$, '1'),
  ('5', 'M', 'delete', $q$where id = '{BROW}'$q$, '0'),
  -- (6) M reads every row of A and none of B
  ('6', 'M', 'select', $q$where organization_id = '{A}'$q$, 'all'),
  ('6', 'M', 'select', $q$where organization_id = '{B}'$q$, 'none'),
  -- (7) S, a super owner: admin in its own name; super_owner refused
  ('7', 'S', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x7-admin@example.test', 'admin', '{S}')$q$, 'inserted'),
  ('7', 'S', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x7-owner@example.test', 'super_owner', '{S}')$q$, 'error 42501 rls'),
  -- (8) D and L: no insert, no delete, no read
  ('8', 'D', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x8-d@example.test', 'user', '{D}')$q$, 'error 42501 rls'),
  ('8', 'D', 'delete', $q$where id = '{MUSER}'$q$, '0'),
  ('8', 'D', 'select', $q$where organization_id = '{A}'$q$, 'none'),
  ('8', 'L', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x8-l@example.test', 'user', '{L}')$q$, 'error 42501 rls'),
  ('8', 'L', 'delete', $q$where id = '{MUSER}'$q$, '0'),
  ('8', 'L', 'select', $q$where organization_id = '{A}'$q$, 'none'),
  -- (9) anon: every read and write refused by the privilege
  ('9', 'anon', 'select', $q$where organization_id = '{A}'$q$, 'error 42501 privilege'),
  ('9', 'anon', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x9@example.test', 'user', null)$q$, 'error 42501 privilege'),
  ('9', 'anon', 'update', $q$set role = 'admin' where id = '{MUSER}'$q$, 'error 42501 privilege'),
  ('9', 'anon', 'delete', $q$where id = '{MUSER}'$q$, 'error 42501 privilege'),
  -- (10) the service role: the console's insert, the accept update, an insert naming expires_at, a delete
  ('10', 'service', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x10-owner@example.test', 'super_owner', '{P}')$q$, 'inserted'),
  ('10', 'service', 'update', $q$set accepted_at = now(), accepted_by = '{L}' where id = '{MUSER}'$q$, '1'),
  ('10', 'service', 'insert', $q$(organization_id, email, role, invited_by, expires_at) values ('{A}', 'x10-seed@example.test', 'user', '{M}', now() + interval '7 days')$q$, 'inserted, other values'),
  ('10', 'service', 'delete', $q$where id = '{NADMIN}'$q$, '1'),
  -- (11) I, an inactive administrator, where is_org_admin holds the status test
  ('11', 'I', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'x11@example.test', 'user', '{I}')$q$, 'error 42501 rls'),
  ('11', 'I', 'delete', $q$where id = '{MUSER}'$q$, '0'),
  -- (12) a second open invitation for one organisation and address
  ('12', 'M', 'insert', $q$(organization_id, email, role, invited_by) values ('{A}', 'w22-user@example.test', 'user', '{M}')$q$, 'error 23505');

do $assert$
declare
  ids jsonb := '{
    "S": "00000000-0121-4000-8000-000000000001", "M": "00000000-0121-4000-8000-000000000002",
    "N": "00000000-0121-4000-8000-000000000003", "D": "00000000-0121-4000-8000-000000000004",
    "L": "00000000-0121-4000-8000-000000000005", "I": "00000000-0121-4000-8000-000000000006",
    "BA": "00000000-0121-4000-8000-000000000007", "P": "00000000-0121-4000-8000-000000000008",
    "A": "00000000-0121-4000-8000-0000000000a1", "B": "00000000-0121-4000-8000-0000000000b1",
    "CONSOLE": "00000000-0121-4000-8000-0000000000c1", "MUSER": "00000000-0121-4000-8000-0000000000c2",
    "NADMIN": "00000000-0121-4000-8000-0000000000c3", "BROW": "00000000-0121-4000-8000-0000000000c5"}';
  bad      text[] := '{}';
  r        record;
  k        text;
  v_me     text := current_user;
  v_rel    oid := 'public.invitations'::regclass;
  v_status boolean;
  v_body   text;
  v_sql    text;
  v_all    text;
  v_rows   bigint;
  v_got    text;
  got      text;
  v_n      integer := 0;
  skipped  integer := 0;
begin
  -- (1) the catalogue
  if not (select relrowsecurity from pg_class where oid = v_rel) then
    bad := bad || '(1) row level security is off'::text;
  end if;
  select string_agg(format('%s:%s:%s:%s', p.polname, p.polcmd, p.polpermissive,
                           (select string_agg(case when x = 0 then 'public' else pg_get_userbyid(x)::text end, ',')
                              from unnest(p.polroles) x)), ' | ' order by p.polname)
    into v_got
    from pg_policy p where p.polrelid = v_rel;
  if v_got is distinct from 'admins create own invitations:a:t:authenticated | admins delete invitations:d:t:authenticated'
                            ' | admins read invitations:r:t:public' then
    bad := bad || format('(1) policies %s', coalesce(v_got, 'none'));
  end if;
  select pg_get_expr(polwithcheck, polrelid) into v_got
    from pg_policy where polrelid = v_rel and polname = 'admins create own invitations';
  if v_got is null
     or position('is_org_admin(organization_id)' in v_got) = 0
     or position('invited_by = auth.uid()' in v_got) = 0
     or position('''user''' in v_got) = 0 or position('''data_analyst''' in v_got) = 0
     or position('''admin''' in v_got) = 0
     or v_got !~* 'accepted_at is null' or v_got !~* 'accepted_by is null'
     or v_got ~* '\mor\M' or position('super_owner' in v_got) > 0 or position('''owner''' in v_got) > 0
     or (select polqual from pg_policy where polrelid = v_rel and polname = 'admins create own invitations') is not null then
    bad := bad || format('(1) the create policy reads %s', coalesce(v_got, 'nothing'));
  end if;
  if (select pg_get_expr(polqual, polrelid) !~ 'is_org_admin\(organization_id\)' or polwithcheck is not null
        from pg_policy where polrelid = v_rel and polname = 'admins delete invitations') then
    bad := bad || '(1) the delete policy is not is_org_admin(organization_id) alone'::text;
  end if;
  if (select pg_get_expr(polqual, polrelid) !~ 'is_org_admin\(organization_id\)'
        from pg_policy where polrelid = v_rel and polname = 'admins read invitations') then
    bad := bad || '(1) the read policy does not call is_org_admin(organization_id)'::text;
  end if;
  if exists (select 1 from pg_trigger where tgrelid = v_rel and not tgisinternal) then
    bad := bad || '(1) a user trigger on the table'::text;
  end if;
  select string_agg(format('%s %s', case when e.grantee = 0 then 'PUBLIC' else pg_get_userbyid(e.grantee)::text end,
                           e.privilege_type), ', ' order by 1)
    into v_got
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) e
   where c.oid = v_rel and e.grantee in (0::oid, 'anon'::regrole::oid);
  if v_got is not null then
    bad := bad || format('(1) table privileges of PUBLIC or anon: %s', v_got);
  end if;
  select string_agg(e.privilege_type, ', ' order by e.privilege_type) into v_got
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) e
   where c.oid = v_rel and e.grantee = 'authenticated'::regrole::oid;
  if v_got is distinct from 'DELETE, SELECT' then
    bad := bad || format('(1) table privileges of authenticated: %s', coalesce(v_got, 'none'));
  end if;
  select string_agg(format('%s %s %s', case when e.grantee = 0 then 'PUBLIC' else pg_get_userbyid(e.grantee)::text end,
                           e.privilege_type, a.attname), ', '
                    order by pg_get_userbyid(e.grantee)::text, e.privilege_type, a.attname)
    into v_got
    from pg_attribute a, aclexplode(a.attacl) e
   where a.attrelid = v_rel and a.attnum > 0 and not a.attisdropped and a.attacl is not null;
  if v_got is distinct from 'authenticated INSERT email, authenticated INSERT invited_by, '
                            'authenticated INSERT organization_id, authenticated INSERT role' then
    bad := bad || format('(1) column privileges: %s', coalesce(v_got, 'none'));
  end if;
  select string_agg(x.priv, ', ' order by x.priv) into v_got
    from (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as x(priv)
   where not has_table_privilege('service_role', v_rel, x.priv);
  if v_got is not null then
    bad := bad || format('(1) service_role lacks %s', v_got);
  end if;
  if has_any_column_privilege('authenticated', v_rel, 'update') or has_table_privilege('authenticated', v_rel, 'insert')
     or has_any_column_privilege('anon', v_rel, 'select') then
    bad := bad || '(1) has_*_privilege reads a wider grant than the catalogue'::text;
  end if;

  -- (2) to (12): each person's session; every case in a block that is rolled back
  v_status := (select p.prosrc from pg_proc p where p.oid = 'public.is_org_admin(uuid)'::regprocedure) ~* '\mstatus\M';
  for r in select * from assert_0121_case order by n::int, who, kind, body loop
    if r.n = '11' and not v_status then
      skipped := skipped + 1;
      continue;
    end if;
    v_body := r.body;
    for k in select jsonb_object_keys(ids) loop
      v_body := replace(v_body, '{' || k || '}', ids ->> k);
    end loop;
    v_sql := case r.kind
      when 'insert' then 'with i as (insert into public.invitations ' || v_body
                         || ' returning id, token, email, role, expires_at, accepted_at, accepted_by) '
                         || 'select case when count(*) <> 1 then count(*)::text || '' rows'' '
                         || 'when bool_and(token is not null and expires_at = now() + interval ''14 days'' '
                         || 'and accepted_at is null and accepted_by is null) then ''inserted'' '
                         || 'else ''inserted, other values'' end from i'
      when 'update' then 'with u as (update public.invitations ' || v_body || ' returning 1) select count(*)::text from u'
      when 'delete' then 'with d as (delete from public.invitations ' || v_body || ' returning 1) select count(*)::text from d'
      when 'select' then 'select count(*)::text from public.invitations ' || v_body
    end;
    if v_sql is null then
      bad := bad || format('(%s) unknown case %s', r.n, r.kind);
      continue;
    end if;
    -- a read's control: what postgres reads with the same filter
    v_all := null;
    if r.kind = 'select' then
      execute v_sql into v_all;
    end if;
    select count(*) into v_rows from public.invitations;
    got := null;
    begin
      if r.who = 'anon' then
        perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
        execute 'set local role anon';
      elsif r.who = 'service' then
        perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
        execute 'set local role service_role';
      else
        perform set_config('request.jwt.claims',
                           json_build_object('sub', ids ->> r.who, 'role', 'authenticated')::text, true);
        execute 'set local role authenticated';
      end if;
      begin
        execute v_sql into got;
      exception when others then
        got := 'error ' || sqlstate
               || case when sqlstate <> '42501' then ''
                       when sqlerrm ~ 'row-level security' then ' rls'
                       when sqlerrm ~ 'permission denied' then ' privilege'
                       else ' other: ' || sqlerrm end;
      end;
      raise exception 'assert-0121 undo';
    exception when raise_exception then
      if sqlerrm <> 'assert-0121 undo' then
        got := 'error ' || sqlstate;
      end if;
    end;
    if current_user <> v_me then
      bad := bad || format('(%s) the role was not restored after %s %s', r.n, r.who, r.kind);
      execute format('set local role %I', v_me);
    end if;
    if r.kind = 'select' and got is not null and got !~ '^error' then
      got := case when got = '0' then 'none' when got = v_all then 'all' else got || ' of ' || v_all end;
      if r.want = 'all' and v_all = '0' then
        bad := bad || format('(%s) the control reads no row for %s', r.n, v_body);
      end if;
    end if;
    if (select count(*) from public.invitations) <> v_rows then
      bad := bad || format('(%s) %s %s left the row count changed', r.n, r.who, r.kind);
    end if;
    v_n := v_n + 1;
    if got is distinct from r.want then
      bad := bad || format('(%s) %s %s %s answered %s, expected %s', r.n, r.who, r.kind, left(v_body, 90),
                           coalesce(got, 'null'), r.want);
    end if;
  end loop;
  if v_n < 50 then
    bad := bad || format('only %s session cases ran', v_n);
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0121: %', array_to_string(bad, '; ');
  end if;
  raise notice 'assert-0121: % session cases held (% skipped: case 11 needs the membership status test)', v_n, skipped;
end
$assert$;

rollback;
