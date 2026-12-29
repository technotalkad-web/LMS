-- scripts/migration-rehearsal/grants-0118.sql
-- Run before the before-check, before the first paste and before the
-- fingerprint in every 0118 scenario.
-- service_role, as shim.sql makes it, has no rights on the tables that
-- existed before, and grants-0107-defaults.sql only covers tables created
-- later. A real project lets service_role use the tables below; without that
-- the before-check would show Q6 as REFUSES on every base and 0118 would stop
-- itself. So this file grants exactly what Q6 reads (0118's functions run
-- with their caller's rights): select on organizations and courses, insert
-- on notification_log, and select, insert and update on reminder_state.
-- completion_notices needs nothing here: 0107 grants service_role its select
-- and update itself. Two 0118-drift variants revoke one of these again.
grant select on public.organizations to service_role;
grant select on public.courses to service_role;
grant insert on public.notification_log to service_role;
grant select, insert, update on public.reminder_state to service_role;
