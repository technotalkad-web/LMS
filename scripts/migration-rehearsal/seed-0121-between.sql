-- scripts/migration-rehearsal/seed-0121-between.sql
-- Scenario 0121-repaste, between the two pastes of 0121: one more open
-- invitation made by M (a data analyst's), COMMITTED, written as postgres.
-- The second paste keeps it, and changes nothing else.
insert into public.invitations (id, organization_id, email, role, invited_by) values
  ('00000000-0121-4000-8000-0000000000c6', '00000000-0121-4000-8000-0000000000a1', 'w26-between@example.test', 'data_analyst',
   '00000000-0121-4000-8000-000000000002');
