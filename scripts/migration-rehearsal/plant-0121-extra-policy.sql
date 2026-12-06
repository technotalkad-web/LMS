-- scripts/migration-rehearsal/plant-0121-extra-policy.sql
-- Scenario 0121-refused: a hand-made policy on public.invitations under a
-- name 0121 does not know. The before-check's Q5 row "other policies on
-- public.invitations" reads REFUSES, and 0121's section 0 stops the paste.
-- repair-0121.sql removes it.
create policy "invitations planted read" on public.invitations
  for select to authenticated using (true);
