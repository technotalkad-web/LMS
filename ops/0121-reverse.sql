-- ops/0121-reverse.sql — the reverse of 0121_invitation_writes.sql (ADR
-- 0039), for a paste that went wrong only. Hand-apply in the SQL editor
-- with the role selector on postgres; never `supabase db push` and never
-- the Supabase CLI (the CLI is linked to production). A code rollback needs
-- no reverse: 0121 changes no app code.
--
-- WHAT IT DOES: drops the two policies of 0121 and brings back 0005's
-- write policy, "admins write invitations" (every command on
-- is_org_admin(organization_id), its text as 0005 wrote it). The read
-- policy is not touched. The privileges are written out literally:
-- authenticated gets select, insert and delete on the table (what the
-- invitation routes use), the service role every privilege, and a
-- signed-out caller (anon) and PUBLIC nothing. After the reverse no
-- session holds update on the table, and no column privilege remains.
--
-- RE-PASTE. Idempotent: every policy is dropped if present before 0005's is
-- created again, and the revoke and the grants repeat cleanly. Pasting 0121
-- again afterwards gives the table its rule again.
--
-- Row writes: none. Locks: ACCESS EXCLUSIVE on public.invitations until
-- commit; lock_timeout 5 s, after which the whole script rolls back and can
-- simply be pasted again.
--
-- AFTER: the block below checks that the table holds exactly 0005's two
-- policies and the privileges above; a failure raises "0121 reverse
-- after-check:" and rolls the script back.

begin;

set local lock_timeout = '5s';

drop policy if exists "admins create own invitations" on public.invitations;
drop policy if exists "admins delete invitations" on public.invitations;
drop policy if exists "admins write invitations" on public.invitations;
create policy "admins write invitations"
  on public.invitations for all
  using (public.is_org_admin(organization_id))
  with check (public.is_org_admin(organization_id));

revoke all on public.invitations from public, anon, authenticated;
grant select, insert, delete on public.invitations to authenticated;
grant all on public.invitations to service_role;

do $$
declare
  bad   text[] := '{}';
  v_rel oid := 'public.invitations'::regclass;
  v_got text;
begin
  select string_agg(format('"%s" %s', p.polname, p.polcmd), ', ' order by p.polname) into v_got
    from pg_policy p where p.polrelid = v_rel;
  if v_got is distinct from '"admins read invitations" r, "admins write invitations" *' then
    bad := bad || format('policies %s, expected "admins read invitations" r, "admins write invitations" *', coalesce(v_got, 'none'));
  end if;
  select string_agg(format('%s %s', case when e.grantee = 0 then 'PUBLIC' else pg_get_userbyid(e.grantee)::text end,
                           e.privilege_type), ', ' order by 1)
    into v_got
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) e
   where c.oid = v_rel and (e.grantee = 0 or e.grantee = to_regrole('anon'));
  if v_got is not null then
    bad := bad || format('table privileges of PUBLIC or anon: %s', v_got);
  end if;
  select string_agg(e.privilege_type, ', ' order by e.privilege_type) into v_got
    from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) e
   where c.oid = v_rel and e.grantee = to_regrole('authenticated');
  if v_got is distinct from 'DELETE, INSERT, SELECT' then
    bad := bad || format('table privileges of authenticated: %s, expected DELETE, INSERT, SELECT', coalesce(v_got, 'none'));
  end if;
  select string_agg(format('%s %s', a.attname, e.privilege_type), ', ' order by 1) into v_got
    from pg_attribute a, aclexplode(a.attacl) e
   where a.attrelid = v_rel and a.attnum > 0 and not a.attisdropped and a.attacl is not null
     and e.grantee in (0, to_regrole('anon'), to_regrole('authenticated'));
  if v_got is not null then
    bad := bad || format('column privileges left: %s', v_got);
  end if;
  if cardinality(bad) > 0 then
    raise exception '0121 reverse after-check: %', array_to_string(bad, '; ');
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
