-- scripts/migration-rehearsal/plant-0121-rls-off.sql
-- Scenario 0121-refused: row level security turned off on
-- public.invitations. The before-check's Q1 row reads REFUSES, and 0121's
-- section 0 stops the paste. repair-0121.sql turns it on again.
alter table public.invitations disable row level security;
