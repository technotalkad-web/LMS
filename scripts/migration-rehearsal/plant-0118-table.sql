-- scripts/migration-rehearsal/plant-0118-table.sql
-- Scenario 0118-drift: a table public.mail_outbox already there with other
-- columns (Q8), as a database set up by hand could hold one. create table if
-- not exists would pass over it in silence.
create table public.mail_outbox (
  id              uuid primary key,
  organization_id uuid
);
