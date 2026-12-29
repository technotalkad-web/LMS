-- ops/0121-before-checks.sql — the read-only check that runs before (and
-- may run again after) migration 0121_invitation_writes.sql (ADR 0039). It
-- only reads: one select over the system catalogue plus row counts of
-- public.invitations. Run it on its own in the SQL editor with the role
-- selector on postgres; never through the Supabase CLI (it points at
-- production).
--
-- WHY. A database built by hand may hold a policy, a trigger or a
-- privilege on public.invitations that the repository does not know. This
-- select lists what 0121 relies on, and 0121's section 0 tests the same
-- facts (Q1 to Q6) before it changes anything. It also lists, by id, the
-- open invitations the owner reads before the paste.
--
-- READING THE RESULT. Always 32 rows: check_id, item, observed, verdict.
-- Save them all as a file (not a picture). The verdicts:
--   ok       the fact is as 0121 needs it;
--   info     a value written down for the record; it never blocks;
--   LIST     rows the owner reads before the paste; on production a LIST
--            row means no paste until the architect has read it;
--   REFUSES  0121 will stop on this fact. One REFUSES and nothing gets
--            pasted: the whole export goes to the architect.
-- Output is ids, names and numbers; no address, token or message text.
--
-- THE ROWS. An invitation is open while it is not accepted and not expired.
--   Q1   public.invitations is an ordinary table, and row level security
--        is on; otherwise REFUSES.
--   Q2   one row per column the rule reads: organization_id, email, role,
--        invited_by, accepted_at, accepted_by, with its type. An absent
--        column: REFUSES.
--   Q3   public.is_org_admin(uuid) is there (otherwise REFUSES), and info:
--        whether its body holds the membership status test.
--   Q4   one row per role (anon, authenticated, service_role) and one per
--        label of public.org_role (user, data_analyst, admin). An absent
--        one: REFUSES.
--   Q5   one row per known policy name, present or absent, with its
--        command, permissive or restrictive, roles, using and with check:
--        "admins read invitations" must be a permissive select policy;
--        each of the other three may be absent, or present with its own
--        command (write: every command; create own: insert; delete:
--        delete) and permissive; otherwise REFUSES. One more row, "other
--        policies on public.invitations": none is ok, any is REFUSES with
--        the names.
--   Q6   user triggers on the table: none is ok; any is REFUSES.
--   Q7   info, one row per grantee (PUBLIC, anon, authenticated,
--        service_role): the table privileges and the column privileges it
--        holds now. This is the record of the state before the paste.
--   Q8   functions outside the system schemas whose source names
--        invitations: none is ok; any is LIST with their names.
--   Q9   info: the rows of the table, and how many are open.
--   Q10  open invitations whose role is super_owner or owner, by id, each
--        with "made by a platform owner: yes" or "no": ok when there are
--        none or every one says yes; LIST otherwise.
--   Q11  open invitations with no invited_by, by id: ok when there are
--        none; LIST otherwise.
--   Q12  info: 0121 pasted (its two policies there and 0005's write policy
--        gone), not pasted, or partly.
--
-- HOW THE COUNTS ARE TAKEN. Q9 to Q11 read rows only after the catalogue
-- shows that the table and its columns are there, and the reads go through
-- query_to_xml. That keeps a missing table or column out of the planned
-- statement, so the select still answers its 32 rows on an odd database
-- instead of failing.
--
-- The rehearsal (scripts/migration-rehearsal, the 0121 scenarios) runs
-- exactly the text between the two marker lines below.

-- before-check select: begin
with
base as (
  select to_regclass('public.invitations')         as inv,
         to_regclass('public.platform_owners')     as po,
         to_regprocedure('public.is_org_admin(uuid)') as fn
),
tbl as (
  select (select c.relkind::text from base b join pg_class c on c.oid = b.inv) as kind,
         (select c.relrowsecurity from base b join pg_class c on c.oid = b.inv) as rls
),
col(name, typ) as (
  select a.attname::text, format_type(a.atttypid, a.atttypmod)
    from base b
    join pg_attribute a on a.attrelid = b.inv and a.attnum > 0 and not a.attisdropped
),
want_col(n, name) as (
  values (1, 'organization_id'), (2, 'email'), (3, 'role'), (4, 'invited_by'), (5, 'accepted_at'), (6, 'accepted_by')
),
pol as (
  select p.polname::text as name, p.polcmd::text as cmd, p.polpermissive as permissive,
         (select string_agg(case when x = 0 then 'public' else pg_get_userbyid(x)::text end, ',' order by 1)
            from unnest(p.polroles) x) as roles,
         coalesce(pg_get_expr(p.polqual, p.polrelid), 'none') as using_expr,
         coalesce(pg_get_expr(p.polwithcheck, p.polrelid), 'none') as check_expr
    from base b
    join pg_policy p on p.polrelid = b.inv
),
known(n, name, cmd, required) as (
  values (1, 'admins read invitations', 'r', true),
         (2, 'admins write invitations', '*', false),
         (3, 'admins create own invitations', 'a', false),
         (4, 'admins delete invitations', 'd', false)
),
grantee(n, name, oid) as (
  values (1, 'PUBLIC', 0::oid),
         (2, 'anon', to_regrole('anon')::oid),
         (3, 'authenticated', to_regrole('authenticated')::oid),
         (4, 'service_role', to_regrole('service_role')::oid)
),
-- the row reads, each made only where the catalogue rows say it can be
ready as (
  select b.inv is not null
         and (select count(*) from col
               where name in ('role', 'invited_by', 'accepted_at', 'expires_at')) = 4 as rows_ok,
         b.po is not null as po_ok
    from base b
),
counts as (
  select
    (select query_to_xml(
              'select count(*) as total, count(*) filter (where accepted_at is null and expires_at > now()) as open '
              'from public.invitations', false, true, '')
       from ready where rows_ok) as q9,
    (select query_to_xml(
              'select count(*) as n, count(*) filter (where po.user_id is null) as other, '
              'string_agg(i.id::text || '' (made by a platform owner: '' '
              '|| case when po.user_id is null then ''no'' else ''yes'' end || '')'', '', '' order by i.id) as ids '
              'from public.invitations i left join public.platform_owners po on po.user_id = i.invited_by '
              'where i.accepted_at is null and i.expires_at > now() and i.role::text in (''super_owner'', ''owner'')',
              false, true, '')
       from ready where rows_ok and po_ok) as q10,
    (select query_to_xml(
              'select count(*) as n, string_agg(id::text, '', '' order by id) as ids from public.invitations '
              'where accepted_at is null and expires_at > now() and invited_by is null',
              false, true, '')
       from ready where rows_ok) as q11
),
xml_value as (
  select (xpath('/row/total/text()', q9))[1]::text  as total,
         (xpath('/row/open/text()', q9))[1]::text   as open,
         (xpath('/row/n/text()', q10))[1]::text     as q10_n,
         (xpath('/row/other/text()', q10))[1]::text as q10_other,
         (xpath('/row/ids/text()', q10))[1]::text   as q10_ids,
         (xpath('/row/n/text()', q11))[1]::text     as q11_n,
         (xpath('/row/ids/text()', q11))[1]::text   as q11_ids
    from counts
),
grid(check_id, item, observed, verdict) as (
  -- Q1: the table and row level security
  select 'Q1', 'public.invitations',
         case when t.kind = 'r' then 'ordinary table' when t.kind is null then 'absent' else 'relation of kind ' || t.kind end,
         case when t.kind = 'r' then 'ok' else 'REFUSES' end
    from tbl t
  union all
  select 'Q1', 'public.invitations: row level security',
         case when t.kind is null then 'table absent' when t.rls then 'on' else 'off' end,
         case when t.rls then 'ok' else 'REFUSES' end
    from tbl t
  union all
  -- Q2: the six columns
  select 'Q2', 'public.invitations.' || w.name,
         coalesce('present: ' || c.typ, 'absent'),
         case when c.typ is null then 'REFUSES' else 'ok' end
    from want_col w
    left join col c on c.name = w.name
  union all
  -- Q3: the helper, and whether it holds the status test
  select 'Q3', 'public.is_org_admin(uuid)',
         case when b.fn is null then 'absent' else 'present' end,
         case when b.fn is null then 'REFUSES' else 'ok' end
    from base b
  union all
  select 'Q3', 'public.is_org_admin(uuid): the membership status test',
         case when b.fn is null then 'function absent'
              when (select p.prosrc from pg_proc p where p.oid = b.fn) ~* '\mstatus\M' then 'holds it'
              else 'does not hold it' end,
         'info'
    from base b
  union all
  -- Q4: the three roles and the three labels
  select 'Q4', 'role ' || x.rol,
         case when to_regrole(x.rol) is null then 'absent' else 'exists' end,
         case when to_regrole(x.rol) is null then 'REFUSES' else 'ok' end
    from (values ('anon'), ('authenticated'), ('service_role')) as x(rol)
  union all
  select 'Q4', 'public.org_role: ' || x.label,
         case when e.enumlabel is null then 'absent' else 'present' end,
         case when e.enumlabel is null then 'REFUSES' else 'ok' end
    from (values ('user'), ('data_analyst'), ('admin')) as x(label)
    left join pg_enum e on e.enumtypid = to_regtype('public.org_role') and e.enumlabel = x.label
  union all
  -- Q5: the four known policy names, then every other policy
  select 'Q5', '"' || k.name || '"',
         case when p.name is null then 'absent'
              else format('present: command %s, %s, roles %s, using %s, with check %s', p.cmd,
                          case when p.permissive then 'permissive' else 'restrictive' end,
                          p.roles, p.using_expr, p.check_expr) end,
         case when p.name is null then case when k.required then 'REFUSES' else 'ok' end
              when p.cmd = k.cmd and p.permissive then 'ok'
              else 'REFUSES' end
    from known k
    left join pol p on p.name = k.name
  union all
  select 'Q5', 'other policies on public.invitations',
         coalesce((select string_agg(format('"%s" (command %s)', p.name, p.cmd), ', ' order by p.name)
                     from pol p where p.name not in (select k.name from known k)), 'none'),
         case when exists (select 1 from pol p where p.name not in (select k.name from known k)) then 'REFUSES' else 'ok' end
  union all
  -- Q6: user triggers
  select 'Q6', 'user triggers on public.invitations',
         coalesce((select string_agg(t.tgname::text, ', ' order by t.tgname)
                     from base b join pg_trigger t on t.tgrelid = b.inv and not t.tgisinternal), 'none'),
         case when exists (select 1 from base b join pg_trigger t on t.tgrelid = b.inv and not t.tgisinternal)
              then 'REFUSES' else 'ok' end
  union all
  -- Q7: the privileges held now, per grantee
  select 'Q7', 'privileges of ' || g.name,
         case when g.oid is null then 'role absent'
              else 'table: ' || coalesce((select string_agg(e.privilege_type, ', ' order by e.privilege_type)
                                            from base b
                                            join pg_class c on c.oid = b.inv,
                                                 aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) e
                                           where e.grantee = g.oid), 'none')
                   || '; columns: ' || coalesce((select string_agg(e.privilege_type || ' ' || a.attname, ', '
                                                                   order by e.privilege_type, a.attname)
                                                   from base b
                                                   join pg_attribute a on a.attrelid = b.inv and a.attnum > 0
                                                                      and not a.attisdropped and a.attacl is not null,
                                                        aclexplode(a.attacl) e
                                                  where e.grantee = g.oid), 'none') end,
         'info'
    from grantee g
  union all
  -- Q8: functions that name the table
  select 'Q8', 'functions whose source names invitations',
         coalesce((select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text)
                     from pg_proc p
                     join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname not in ('pg_catalog', 'information_schema')
                      and p.prosrc ~* '\minvitations\M'), 'none'),
         case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                            where n.nspname not in ('pg_catalog', 'information_schema')
                              and p.prosrc ~* '\minvitations\M') then 'LIST' else 'ok' end
  union all
  -- Q9: the rows
  select 'Q9', 'public.invitations: rows', coalesce(v.total, 'not read (Q1, Q2)'), 'info'
    from xml_value v
  union all
  select 'Q9', 'public.invitations: open', coalesce(v.open, 'not read (Q1, Q2)'), 'info'
    from xml_value v
  union all
  -- Q10: open invitations naming a role above admin
  select 'Q10', 'open invitations naming super_owner or owner',
         case when v.q10_n is null then 'not read (Q1, Q2, public.platform_owners)'
              when v.q10_n = '0' then 'none'
              else v.q10_n || ': ' || v.q10_ids end,
         case when v.q10_n = '0' or v.q10_other = '0' then 'ok' else 'LIST' end
    from xml_value v
  union all
  -- Q11: open invitations with no inviter
  select 'Q11', 'open invitations with no invited_by',
         case when v.q11_n is null then 'not read (Q1, Q2)'
              when v.q11_n = '0' then 'none'
              else v.q11_n || ': ' || v.q11_ids end,
         case when v.q11_n = '0' then 'ok' else 'LIST' end
    from xml_value v
  union all
  -- Q12: whether 0121 is pasted
  select 'Q12', '0121',
         case when s.own and s.del and not s.wr then 'pasted'
              when s.wr and not s.own and not s.del then 'not pasted'
              else 'partly' end,
         'info'
    from (select exists (select 1 from pol where name = 'admins create own invitations') as own,
                 exists (select 1 from pol where name = 'admins delete invitations') as del,
                 exists (select 1 from pol where name = 'admins write invitations') as wr) s
)
select check_id, item, observed, verdict
from grid
order by substr(check_id, 2)::int, item;
-- before-check select: end
