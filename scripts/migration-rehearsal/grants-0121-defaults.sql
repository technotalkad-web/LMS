-- scripts/migration-rehearsal/grants-0121-defaults.sql
-- Scenarios 0121-defaults and 0121-repaste, after grants-0121-schema.sql:
-- the privileges a Supabase project gave a table made before 2026-10-30
-- (every privilege for anon, authenticated and service_role), as a
-- stand-in for what staging and production hold on public.invitations.
-- Which privileges they hold today was not read; the before-check's Q7
-- rows record them. 0121 must be right under either, so 0121-no-defaults
-- and 0121-refused run without this file, where every privilege the
-- assertions need is held only if 0121 grants it.
grant all on public.invitations to anon, authenticated, service_role;
