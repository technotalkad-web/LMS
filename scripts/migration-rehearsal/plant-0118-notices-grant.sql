-- scripts/migration-rehearsal/plant-0118-notices-grant.sql
-- Scenario 0118-drift (a base with 0107): service_role loses update on
-- completion_notices (Q7). A finish could not stamp a notice it sent.
revoke update on public.completion_notices from service_role;
