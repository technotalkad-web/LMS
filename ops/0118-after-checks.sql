-- ops/0118-after-checks.sql — read-only selects to run once, after
-- migration 0118_mail_outbox.sql has been pasted (docs/MIGRATIONS.md). Each
-- is a plain select over the catalogue, or one read of the table or of the
-- summary function; nothing here writes. Run it in the SQL editor with the
-- role selector on postgres; never through the Supabase CLI. Save every
-- result as a file. Each query says what it should show; anything else goes
-- to the architect. A1 to A6 are also checked inside 0118 itself, so a paste
-- that reported success already passed them; they are read here so that the
-- sitting's record holds them.

-- A1 row security is on: one row, true
select relname, relrowsecurity from pg_class where oid = 'public.mail_outbox'::regclass;

-- A2 privileges that differ from the grants: no row
select r.rol, p.priv
from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'),
                   ('references'), ('trigger')) as p(priv)
where has_table_privilege(r.rol, 'public.mail_outbox', p.priv)
      is distinct from (r.rol = 'service_role' and p.priv in ('select', 'insert', 'update'));

-- A3 one policy, for all commands, false both ways: one row: *, false, false
select polname, polcmd, pg_get_expr(polqual, polrelid) as using_expr,
       pg_get_expr(polwithcheck, polrelid) as check_expr
from pg_policy where polrelid = 'public.mail_outbox'::regclass;

-- A4 the three functions: three rows, each prosecdef false, proconfig {search_path=""},
--    anon false, authenticated false, service_role true
select p.oid::regprocedure, p.prosecdef, p.proconfig,
       has_function_privilege('anon', p.oid, 'execute') as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
       has_function_privilege('service_role', p.oid, 'execute') as service_role
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('mail_outbox_claim', 'mail_outbox_finish', 'mail_outbox_summary');

-- A5 the indexes: four rows: the primary key; UNIQUE (organization_id, dedupe_key)
--    with no WHERE; (status, created_at); (organization_id, batch_id)
select indexrelid::regclass, pg_get_indexdef(indexrelid)
from pg_index where indrelid = 'public.mail_outbox'::regclass;

-- A6 the checks: the event list without password_reset, magic_link, account_creation
--    and account_invite; the status list; mail_outbox_live_has_address;
--    mail_outbox_no_credential
select conname, pg_get_constraintdef(oid)
from pg_constraint where conrelid = 'public.mail_outbox'::regclass and contype = 'c'
order by conname;

-- A7 rows: 0 after a first paste
select count(*) as rows from public.mail_outbox;

-- A8 the summary answers without an error: no row on an empty table
select * from public.mail_outbox_summary(null, null);
