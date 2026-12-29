-- scripts/migration-rehearsal/plant-0118-log-grant.sql
-- Scenario 0118-drift: service_role loses insert on notification_log (Q6).
-- The functions run with their caller's rights, so no row could be logged.
revoke insert on public.notification_log from service_role;
