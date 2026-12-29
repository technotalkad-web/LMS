-- 0121_invitation_writes.sql — ADR 0039: the write rule of
-- public.invitations, held by the table's own policies and privileges.
-- Paste by hand in the SQL editor, role selector on postgres, staging
-- before production; never `supabase db push` and never the Supabase CLI
-- (the CLI points at production). Production only in a sitting that is
-- explained first and approved (docs/MIGRATIONS.md, the 0121 sitting).
--
-- WHAT IT DOES (the rules of ADR 0039, section A; one transaction; no
-- relation, column, function or row is created or written):
--   1. An administrator of an organisation (a super owner or an admin, as
--      public.is_org_admin answers) creates an invitation for that
--      organisation in their own name: invited_by is the session's own
--      user, the role is user, data_analyst or admin, and the row starts
--      open (accepted_at and accepted_by empty). Policy "admins create own
--      invitations", for insert, to authenticated.
--   2. A session names four columns on insert: organization_id, email,
--      role and invited_by (a column grant). The database fills id, token,
--      invited_at and expires_at (14 days on) from the column defaults.
--   3. An administrator cancels an invitation of their organisation by
--      deleting it. Policy "admins delete invitations", for delete, to
--      authenticated.
--   4. An administrator reads their organisation's invitations: 0005's
--      policy "admins read invitations" is kept as it is.
--   5. No session updates an invitation: authenticated holds no update
--      privilege. Accepting one, and every other change to an existing
--      row, is the server's, with the service role.
--   6. An invitation that names super_owner is made by the server only (the
--      platform console's invitation of a new organisation's first super
--      owner, with the service role).
--   7. A signed-out caller (anon) holds nothing on the table.
--   0005's write policy, "admins write invitations" (every command on
--   is_org_admin), is dropped; the two policies above take its place.
--
-- ORDER: safe in both orders with the code. Every route already writes
-- rows that meet the rule: four columns on insert, the caller's own name, a
-- role up to Admin, cancel by delete, and the service role for the console
-- and for accept. The file needs only 0005 (the table), the role labels of
-- 0009 and public.is_org_admin, so it is pasted before or after any file
-- from 0105 on. Staging first.
--
-- REQUIRES (section 0 stops the paste, before anything changes, on the
-- facts of ops/0121-before-checks.sql rows Q1 to Q6): public.invitations as
-- an ordinary table with the columns organization_id, email, role,
-- invited_by, accepted_at and accepted_by, row level security on;
-- public.is_org_admin(uuid); the roles anon, authenticated and
-- service_role; the labels user, data_analyst and admin of public.org_role;
-- "admins read invitations" present as a permissive select policy; no
-- policy on the table outside the four known names ("admins read
-- invitations", "admins write invitations", "admins create own
-- invitations", "admins delete invitations"), none of them restrictive,
-- each with its own command; no user trigger on the table.
--
-- RE-PASTE. Idempotent: every policy is dropped if present before it is
-- created, and the revoke and the grants repeat cleanly. A second paste
-- changes nothing. The after-checks of section 3 run inside this file and
-- raise on failure, which rolls the whole file back; they read the
-- catalogue only.
-- After 0121, 0005 is not pasted again on that database. If it is, 0121 is
-- pasted again directly after it, in the same sitting, and
-- ops/0121-after-checks.sql is read.
--
-- Row writes: none. Locks: ACCESS EXCLUSIVE on public.invitations until
-- commit (the policy statements), which holds the invitation routes and the
-- Users page for a moment. lock_timeout 5 s: if the lock is not granted the
-- whole file rolls back and can simply be pasted again. Staging: paste when
-- no spec, CI e2e run or harness is in progress.
--
-- Grants (literal; none relies on a project default; docs/MIGRATIONS.md):
--   revoke all on public.invitations from public, anon, authenticated;
--   grant select, delete on public.invitations to authenticated;
--   grant insert (organization_id, email, role, invited_by)
--     on public.invitations to authenticated;
--   grant all on public.invitations to service_role;
-- The file creates no relation, so scripts/check-migration-grants.mjs has
-- nothing to find in it.
--
-- BEFORE the paste: ops/0121-before-checks.sql, one read-only select, run
-- alone; its rows saved whole. Any REFUSES means no paste. Each LIST row is
-- read first; on production a LIST row means no paste until the architect
-- has read it.
--
-- AFTER the paste: ops/0121-after-checks.sql, run alone (the same block as
-- section 3 below, in a transaction that ends in rollback). A pass reads
-- "Success. No rows returned".
--
-- REVERSE: ops/0121-reverse.sql, for a paste that went wrong only. It
-- brings back 0005's write policy, gives authenticated select, insert and
-- delete and the service role every privilege, and gives a signed-out
-- caller nothing. A code rollback needs no reverse.

begin;

-- A lock wait must never queue the app's reads and writes behind this file:
-- if a lock is not granted within 5 s the whole transaction rolls back
-- cleanly and can simply be applied again.
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 0. Refusals: the before-check's own tests (Q1 to Q6). A refusal leaves the
--    database as it was.
-- ---------------------------------------------------------------------------
do $$
declare
  v_refused text[] := '{}';
  v_rel     oid := to_regclass('public.invitations');
  v_kind    text;
  v_rls     boolean;
  v_bad     text;
begin
  -- Q1: an ordinary table, row level security on
  select c.relkind::text, c.relrowsecurity into v_kind, v_rls from pg_class c where c.oid = v_rel;
  if v_kind is distinct from 'r' then
    v_refused := v_refused || format('Q1 public.invitations is %s', coalesce('a relation of kind ' || v_kind, 'absent'));
  elsif not v_rls then
    v_refused := v_refused || 'Q1 row level security is off on public.invitations'::text;
  end if;

  -- Q2: the six columns the rule reads
  select string_agg(x.col, ', ' order by x.n) into v_bad
    from (values (1, 'organization_id'), (2, 'email'), (3, 'role'), (4, 'invited_by'),
                 (5, 'accepted_at'), (6, 'accepted_by')) as x(n, col)
   where not exists (select 1 from pg_attribute a
                      where a.attrelid = v_rel and a.attname = x.col and a.attnum > 0 and not a.attisdropped);
  if v_rel is not null and v_bad is not null then
    v_refused := v_refused || format('Q2 columns absent from public.invitations: %s', v_bad);
  end if;

  -- Q3: the helper the policies call
  if to_regprocedure('public.is_org_admin(uuid)') is null then
    v_refused := v_refused || 'Q3 public.is_org_admin(uuid) is absent'::text;
  end if;

  -- Q4: the three Data API roles and the three role labels
  select string_agg(x.rol, ', ' order by x.rol) into v_bad
    from (values ('anon'), ('authenticated'), ('service_role')) as x(rol)
   where to_regrole(x.rol) is null;
  if v_bad is not null then
    v_refused := v_refused || format('Q4 roles absent: %s', v_bad);
  end if;
  select string_agg(x.label, ', ' order by x.label) into v_bad
    from (values ('user'), ('data_analyst'), ('admin')) as x(label)
   where not exists (select 1 from pg_enum e
                      where e.enumtypid = to_regtype('public.org_role') and e.enumlabel = x.label);
  if v_bad is not null then
    v_refused := v_refused || format('Q4 labels absent from public.org_role: %s', v_bad);
  end if;

  -- Q5: the read policy present as a permissive select policy; no policy
  -- outside the four known names, none restrictive, each with its command
  if v_rel is not null then
    if not exists (select 1 from pg_policy p
                    where p.polrelid = v_rel and p.polname = 'admins read invitations'
                      and p.polcmd = 'r' and p.polpermissive) then
      v_refused := v_refused || 'Q5 "admins read invitations" is absent or not a permissive select policy'::text;
    end if;
    select string_agg(format('"%s"', p.polname), ', ' order by p.polname) into v_bad
      from pg_policy p
     where p.polrelid = v_rel
       and p.polname not in ('admins read invitations', 'admins write invitations',
                             'admins create own invitations', 'admins delete invitations');
    if v_bad is not null then
      v_refused := v_refused || format('Q5 other policies on public.invitations: %s', v_bad);
    end if;
    select string_agg(format('"%s" (command %s%s)', p.polname, p.polcmd,
                             case when p.polpermissive then '' else ', restrictive' end), ', ' order by p.polname)
      into v_bad
      from pg_policy p
      join (values ('admins read invitations', 'r'), ('admins write invitations', '*'),
                   ('admins create own invitations', 'a'), ('admins delete invitations', 'd')) as k(name, cmd)
        on k.name = p.polname
     where p.polrelid = v_rel
       and (p.polcmd::text <> k.cmd or not p.polpermissive);
    if v_bad is not null then
      v_refused := v_refused || format('Q5 known policies of another shape: %s', v_bad);
    end if;

    -- Q6: no user trigger on the table
    select string_agg(t.tgname::text, ', ' order by t.tgname) into v_bad
      from pg_trigger t where t.tgrelid = v_rel and not t.tgisinternal;
    if v_bad is not null then
      v_refused := v_refused || format('Q6 user triggers on public.invitations: %s', v_bad);
    end if;
  end if;

  if cardinality(v_refused) > 0 then
    raise exception '0121 refused: %. Nothing changed.', array_to_string(v_refused, '; ')
      using hint = 'Run ops/0121-before-checks.sql on its own and send its rows to the architect.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 1. The policies. "admins read invitations" (0005, select) is kept.
-- ---------------------------------------------------------------------------
drop policy if exists "admins write invitations" on public.invitations;

drop policy if exists "admins create own invitations" on public.invitations;
create policy "admins create own invitations"
  on public.invitations for insert to authenticated
  with check (
    public.is_org_admin(organization_id)
    and invited_by = auth.uid()
    and role in ('user', 'data_analyst', 'admin')
    and accepted_at is null
    and accepted_by is null
  );

drop policy if exists "admins delete invitations" on public.invitations;
create policy "admins delete invitations"
  on public.invitations for delete to authenticated
  using (public.is_org_admin(organization_id));

-- ---------------------------------------------------------------------------
-- 2. The privileges (literal; none relies on a project default). The insert
--    of a session is a column grant: a session never writes id, token,
--    invited_at, expires_at, accepted_at or accepted_by.
-- ---------------------------------------------------------------------------
revoke all on public.invitations from public, anon, authenticated;
grant select, delete on public.invitations to authenticated;
grant insert (organization_id, email, role, invited_by) on public.invitations to authenticated;
grant all on public.invitations to service_role;

-- ---------------------------------------------------------------------------
-- 3. After-checks (catalogue reads only; any failure rolls the file back).
--    Expressions are tested by their words, not by their printed text, so
--    the checks read the same on every Postgres version.
-- ---------------------------------------------------------------------------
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

notify pgrst, 'reload schema';

commit;
