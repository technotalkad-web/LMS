-- scripts/migration-rehearsal/seed-0121.sql
-- Every 0121 scenario, before the first paste (ADR 0039): synthetic rows
-- only (example.test, ids under 00000000-0121-4000-8000-), COMMITTED, so
-- that assert-0121.sql reads each person's session over them.
--   A: a super owner S, administrators M and N, a data analyst D, a learner
--      L, an inactive administrator I, and Q, who accepted an invitation
--   B: an administrator
--   P: a platform owner with no membership
-- Invitations, written as postgres: the console's open super_owner
-- invitation in A made by P, an open user invitation made by M, an open
-- admin invitation made by N, an accepted invitation made by M, and one
-- open invitation in B made by B's administrator.
-- Every membership row is written with its status; nothing here relies on
-- a default.
insert into auth.users (id, email) values
  ('00000000-0121-4000-8000-000000000001', 'w01-super-owner@example.test'),
  ('00000000-0121-4000-8000-000000000002', 'w02-admin-m@example.test'),
  ('00000000-0121-4000-8000-000000000003', 'w03-admin-n@example.test'),
  ('00000000-0121-4000-8000-000000000004', 'w04-analyst@example.test'),
  ('00000000-0121-4000-8000-000000000005', 'w05-learner@example.test'),
  ('00000000-0121-4000-8000-000000000006', 'w06-inactive-admin@example.test'),
  ('00000000-0121-4000-8000-000000000007', 'w07-admin-b@example.test'),
  ('00000000-0121-4000-8000-000000000008', 'w08-platform-owner@example.test'),
  ('00000000-0121-4000-8000-000000000009', 'w09-accepted@example.test');

insert into public.organizations (id, name, slug) values
  ('00000000-0121-4000-8000-0000000000a1', 'Invitations A', 'inv-a'),
  ('00000000-0121-4000-8000-0000000000b1', 'Invitations B', 'inv-b');

insert into public.organization_members (organization_id, user_id, role, status) values
  ('00000000-0121-4000-8000-0000000000a1', '00000000-0121-4000-8000-000000000001', 'super_owner',  'active'),
  ('00000000-0121-4000-8000-0000000000a1', '00000000-0121-4000-8000-000000000002', 'admin',        'active'),
  ('00000000-0121-4000-8000-0000000000a1', '00000000-0121-4000-8000-000000000003', 'admin',        'active'),
  ('00000000-0121-4000-8000-0000000000a1', '00000000-0121-4000-8000-000000000004', 'data_analyst', 'active'),
  ('00000000-0121-4000-8000-0000000000a1', '00000000-0121-4000-8000-000000000005', 'user',         'active'),
  ('00000000-0121-4000-8000-0000000000a1', '00000000-0121-4000-8000-000000000006', 'admin',        'inactive'),
  ('00000000-0121-4000-8000-0000000000a1', '00000000-0121-4000-8000-000000000009', 'user',         'active'),
  ('00000000-0121-4000-8000-0000000000b1', '00000000-0121-4000-8000-000000000007', 'admin',        'active');

insert into public.platform_owners (user_id, note) values
  ('00000000-0121-4000-8000-000000000008', 'rehearsal platform owner');

insert into public.invitations (id, organization_id, email, role, invited_by, accepted_at, accepted_by) values
  ('00000000-0121-4000-8000-0000000000c1', '00000000-0121-4000-8000-0000000000a1', 'w21-console@example.test',  'super_owner',
   '00000000-0121-4000-8000-000000000008', null, null),
  ('00000000-0121-4000-8000-0000000000c2', '00000000-0121-4000-8000-0000000000a1', 'w22-user@example.test',     'user',
   '00000000-0121-4000-8000-000000000002', null, null),
  ('00000000-0121-4000-8000-0000000000c3', '00000000-0121-4000-8000-0000000000a1', 'w23-admin@example.test',    'admin',
   '00000000-0121-4000-8000-000000000003', null, null),
  ('00000000-0121-4000-8000-0000000000c4', '00000000-0121-4000-8000-0000000000a1', 'w09-accepted@example.test', 'user',
   '00000000-0121-4000-8000-000000000002', now() - interval '1 day', '00000000-0121-4000-8000-000000000009'),
  ('00000000-0121-4000-8000-0000000000c5', '00000000-0121-4000-8000-0000000000b1', 'w25-other@example.test',    'user',
   '00000000-0121-4000-8000-000000000007', null, null);
