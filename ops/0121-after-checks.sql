-- ops/0121-after-checks.sql — the after-checks A1 to A4 of
-- 0121_invitation_writes.sql (ADR 0039), to run alone at any time.
-- READ-ONLY: catalogue reads only; one transaction that ends in rollback.
-- Paste it whole in the SQL editor with the role selector on postgres.
-- Never the Supabase CLI (the CLI is linked to production).
--
-- WHEN: right after the paste of 0121 (docs/MIGRATIONS.md, the 0121
-- sitting); again after any later paste of 0005 and of 0121 after it; and
-- whenever the owner wants to know that the rule still holds.
--
-- ANSWER: success ("Success. No rows returned" in the SQL editor; "DO" and
-- "ROLLBACK" in psql) means every check held. A failure raises
-- "0121 after-check:" and names each object that differs; nothing was
-- changed either way. A fourth policy on the table usually means 0005 was
-- pasted again: paste 0121 again, then this file.
--   A1  row level security is on.
--   A2  exactly three policies: "admins read invitations" (select, calls
--       is_org_admin(organization_id)); "admins create own invitations"
--       (insert, to authenticated, its with check holding is_org_admin,
--       invited_by = auth.uid(), the roles user, data_analyst and admin,
--       and both accepted columns empty, and no other role and no or);
--       "admins delete invitations" (delete, to authenticated,
--       is_org_admin). Expressions are tested by their words.
--   A3  the privileges, exactly: nothing for PUBLIC or anon on the table or
--       a column; for authenticated select and delete on the table and
--       insert on organization_id, email, role and invited_by, nothing
--       else; for service_role the seven table privileges.
--   A4  no user trigger on the table.
--
-- The block between the two marker lines is, character for character, the
-- block of section 3 of 0121 (tests/unit/invitation-writes-migration.test.ts
-- holds the two equal).

begin;

-- 0121 after-checks: begin
do $after$
declare
  bad   text[] := '{}';
  v_rel oid := to_regclass('public.invitations');
  v_got text;
  r     record;
begin
  if v_rel is null then
    raise exception '0121 after-check: public.invitations is absent';
  end if;

  -- A1: row level security on
  if not (select c.relrowsecurity from pg_class c where c.oid = v_rel) then
    bad := bad || 'A1 row level security is off'::text;
  end if;

  -- A2: exactly three policies, each with its command, roles and tests
  select string_agg(format('"%s"', p.polname), ', ' order by p.polname) into v_got
    from pg_policy p
   where p.polrelid = v_rel
     and p.polname not in ('admins read invitations', 'admins create own invitations', 'admins delete invitations');
  if v_got is not null then
    bad := bad || format('A2 policies outside the three: %s', v_got);
  end if;
  for r in
    select k.name, k.cmd, p.polcmd::text as got_cmd, p.polpermissive as permissive,
           (select string_agg(case when x = 0 then 'public' else pg_get_userbyid(x)::text end, ',' order by 1)
              from unnest(p.polroles) x) as roles,
           pg_get_expr(p.polqual, p.polrelid) as using_expr,
           pg_get_expr(p.polwithcheck, p.polrelid) as check_expr
      from (values ('admins read invitations', 'r'), ('admins create own invitations', 'a'),
                   ('admins delete invitations', 'd')) as k(name, cmd)
      left join pg_policy p on p.polrelid = v_rel and p.polname = k.name
  loop
    if r.got_cmd is null then
      bad := bad || format('A2 policy "%s" is absent', r.name);
    elsif r.got_cmd <> r.cmd or not r.permissive then
      bad := bad || format('A2 policy "%s": command %s, permissive %s', r.name, r.got_cmd, r.permissive);
    elsif r.cmd = 'r' then
      if coalesce(r.using_expr, '') !~ 'is_org_admin\(organization_id\)' then
        bad := bad || format('A2 policy "%s" does not call is_org_admin(organization_id)', r.name);
      end if;
    elsif r.cmd = 'a' then
      if r.roles is distinct from 'authenticated' or r.using_expr is not null or r.check_expr is null
         or position('is_org_admin(organization_id)' in r.check_expr) = 0
         or position('invited_by = auth.uid()' in r.check_expr) = 0
         or position('''user''' in r.check_expr) = 0
         or position('''data_analyst''' in r.check_expr) = 0
         or position('''admin''' in r.check_expr) = 0
         or r.check_expr !~* 'accepted_at is null'
         or r.check_expr !~* 'accepted_by is null'
         or r.check_expr ~* '\mor\M'
         or position('super_owner' in r.check_expr) > 0
         or position('''owner''' in r.check_expr) > 0 then
        bad := bad || format('A2 policy "%s": roles %s, using %s, with check %s', r.name, r.roles,
                             coalesce(r.using_expr, 'none'), coalesce(r.check_expr, 'none'));
      end if;
    elsif r.cmd = 'd' then
      if r.roles is distinct from 'authenticated' or r.check_expr is not null
         or coalesce(r.using_expr, '') !~ 'is_org_admin\(organization_id\)' then
        bad := bad || format('A2 policy "%s": roles %s, using %s, with check %s', r.name, r.roles,
                             coalesce(r.using_expr, 'none'), coalesce(r.check_expr, 'none'));
      end if;
    end if;
  end loop;

  -- A3: the privileges, exactly. anon and PUBLIC: nothing on the table or a
  -- column. authenticated: select and delete on the table, insert on the
  -- four columns, nothing else. service_role: the seven table privileges.
  select string_agg(format('%s %s', case when e.grantee = 0 then 'PUBLIC' else pg_get_userbyid(e.grantee)::text end,
                           e.privilege_type), ', ' order by 1)
    into v_got
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) e
   where c.oid = v_rel and (e.grantee = 0 or e.grantee = to_regrole('anon'));
  if v_got is not null then
    bad := bad || format('A3 table privileges of PUBLIC or anon: %s', v_got);
  end if;
  select string_agg(e.privilege_type, ', ' order by e.privilege_type) into v_got
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) e
   where c.oid = v_rel and e.grantee = to_regrole('authenticated');
  if v_got is distinct from 'DELETE, SELECT' then
    bad := bad || format('A3 table privileges of authenticated: %s, expected DELETE, SELECT', coalesce(v_got, 'none'));
  end if;
  select string_agg(format('%s %s %s', case when e.grantee = 0 then 'PUBLIC' else pg_get_userbyid(e.grantee)::text end,
                           e.privilege_type, a.attname), ', ' order by 1)
    into v_got
    from pg_attribute a, aclexplode(a.attacl) e
   where a.attrelid = v_rel and a.attnum > 0 and not a.attisdropped and a.attacl is not null
     and (e.grantee = 0 or e.grantee = to_regrole('anon')
          or (e.grantee = to_regrole('authenticated') and e.privilege_type <> 'INSERT'));
  if v_got is not null then
    bad := bad || format('A3 column privileges outside the rule: %s', v_got);
  end if;
  select string_agg(a.attname::text, ', ' order by a.attname) into v_got
    from pg_attribute a, aclexplode(a.attacl) e
   where a.attrelid = v_rel and a.attnum > 0 and not a.attisdropped and a.attacl is not null
     and e.grantee = to_regrole('authenticated') and e.privilege_type = 'INSERT';
  if v_got is distinct from 'email, invited_by, organization_id, role' then
    bad := bad || format('A3 column insert of authenticated: %s, expected email, invited_by, organization_id, role',
                         coalesce(v_got, 'none'));
  end if;
  select string_agg(x.priv, ', ' order by x.priv) into v_got
    from (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as x(priv)
   where not has_table_privilege('service_role', v_rel, x.priv);
  if v_got is not null then
    bad := bad || format('A3 service_role lacks: %s', v_got);
  end if;

  -- A4: no user trigger
  select string_agg(t.tgname::text, ', ' order by t.tgname) into v_got
    from pg_trigger t where t.tgrelid = v_rel and not t.tgisinternal;
  if v_got is not null then
    bad := bad || format('A4 user triggers: %s', v_got);
  end if;

  if cardinality(bad) > 0 then
    raise exception '0121 after-check: %', array_to_string(bad, '; ')
      using hint = 'Inside 0121 the whole file rolled back; run alone, nothing changed. Send the message to the architect.';
  end if;
end
$after$;
-- 0121 after-checks: end

rollback;
