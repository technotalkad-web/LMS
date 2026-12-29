-- scripts/migration-rehearsal/repair-0121.sql
-- Scenario 0121-refused, after each refused paste: takes away whichever of
-- the three plant-0121-*.sql files was run, so the schema equals the
-- fingerprint taken before the plant.
drop policy if exists "invitations planted read" on public.invitations;
alter table public.invitations enable row level security;
drop trigger if exists plant_0121_touch on public.invitations;
drop function if exists public.plant_0121_touch();
