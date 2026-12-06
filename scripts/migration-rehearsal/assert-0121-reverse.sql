-- scripts/migration-rehearsal/assert-0121-reverse.sql
-- Scenarios 0121-defaults and 0121-no-defaults, after ops/0121-reverse.sql
-- (ADR 0039): the table holds exactly 0005's two policies, "admins read
-- invitations" (select) and "admins write invitations" (every command, on
-- is_org_admin(organization_id), roles public); authenticated holds select,
-- insert and delete on the table and no column privilege; anon and PUBLIC
-- hold nothing; service_role holds the seven table privileges; and an
-- administrator's session inserts and deletes again as the routes do.
-- One transaction that ends in ROLLBACK. A failure raises "assert-0121:".
begin;

do $assert$
declare
  bad   text[] := '{}';
  v_rel oid := 'public.invitations'::regclass;
  v_got text;
begin
  select string_agg(format('%s:%s:%s:%s', p.polname, p.polcmd, p.polpermissive,
                           (select string_agg(case when x = 0 then 'public' else pg_get_userbyid(x)::text end, ',')
                              from unnest(p.polroles) x)), ' | ' order by p.polname)
    into v_got
    from pg_policy p where p.polrelid = v_rel;
  if v_got is distinct from 'admins read invitations:r:t:public | admins write invitations:*:t:public' then
    bad := bad || format('(reverse) policies %s', coalesce(v_got, 'none'));
  end if;
  if (select pg_get_expr(polqual, polrelid) !~ 'is_org_admin\(organization_id\)'
             or pg_get_expr(polwithcheck, polrelid) !~ 'is_org_admin\(organization_id\)'
        from pg_policy where polrelid = v_rel and polname = 'admins write invitations') then
    bad := bad || '(reverse) the write policy is not is_org_admin(organization_id) for using and with check'::text;
  end if;
  select string_agg(format('%s %s', case when e.grantee = 0 then 'PUBLIC' else pg_get_userbyid(e.grantee)::text end,
                           e.privilege_type), ', ' order by e.privilege_type)
    into v_got
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) e
   where c.oid = v_rel and e.grantee in (0::oid, 'anon'::regrole::oid, 'authenticated'::regrole::oid);
  if v_got is distinct from 'authenticated DELETE, authenticated INSERT, authenticated SELECT' then
    bad := bad || format('(reverse) table privileges of PUBLIC, anon and authenticated: %s', coalesce(v_got, 'none'));
  end if;
  if exists (select 1 from pg_attribute a where a.attrelid = v_rel and a.attnum > 0 and a.attacl is not null) then
    bad := bad || '(reverse) a column privilege is left'::text;
  end if;
  select string_agg(x.priv, ', ' order by x.priv) into v_got
    from (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as x(priv)
   where not has_table_privilege('service_role', v_rel, x.priv);
  if v_got is not null then
    bad := bad || format('(reverse) service_role lacks %s', v_got);
  end if;

  -- an administrator's session inserts in its own name and deletes, as the routes do
  begin
    perform set_config('request.jwt.claims',
                       json_build_object('sub', '00000000-0121-4000-8000-000000000002', 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    begin
      insert into public.invitations (organization_id, email, role, invited_by)
      values ('00000000-0121-4000-8000-0000000000a1', 'x-reverse@example.test', 'user', '00000000-0121-4000-8000-000000000002');
      delete from public.invitations where email = 'x-reverse@example.test';
      if found then
        raise exception 'assert-0121 undo';
      end if;
      bad := bad || '(reverse) the session deleted nothing'::text;
    exception when raise_exception then
      if sqlerrm <> 'assert-0121 undo' then
        raise;
      end if;
    end;
    raise exception 'assert-0121 undo';
  exception
    when raise_exception then
      if sqlerrm <> 'assert-0121 undo' then
        bad := bad || format('(reverse) %s', sqlerrm);
      end if;
    when others then
      bad := bad || format('(reverse) the session insert or delete failed: %s %s', sqlstate, sqlerrm);
  end;

  if cardinality(bad) > 0 then
    raise exception 'assert-0121: %', array_to_string(bad, '; ');
  end if;
end
$assert$;

rollback;
