-- scripts/migration-rehearsal/seed-0118.sql
-- Scenario 0118-repaste, after 0118's first paste and before its second:
-- COMMITTED rows of public.mail_outbox in every status (waiting, waiting on
-- hold, sending, sent, failed, unconfirmed, expired, cancelled) for one
-- organisation and two accounts of its own, so that the second paste, its
-- after-checks and the summary they call meet a table that holds rows. It
-- keeps a digest of every row in a temporary table of the session, which
-- assert-0118-seeded.sql compares after the second paste. Synthetic
-- addresses only.
insert into public.organizations (id, name, slug)
values ('00000000-0000-0000-0000-0118d000000a', 'Org 0118 seed', 'org-0118-seed');
insert into auth.users (id, email)
values ('00000000-0000-0000-0000-0118d0000101', 's1-0118@example.test'),
       ('00000000-0000-0000-0000-0118d0000102', 's2-0118@example.test');
insert into public.mail_outbox (id, organization_id, event_type, to_user_id, to_address, payload, dedupe_key, batch_id,
                                status, error_code, created_at, expires_at, locked_until, not_before, finished_at)
values
  ('00000000-0000-0000-0000-0118d0006001', '00000000-0000-0000-0000-0118d000000a', 'custom_broadcast', '00000000-0000-0000-0000-0118d0000101',
   's1-0118@example.test', '{"context": {"learner_name": "S1"}, "log": {"subject": "Seed"}}', 'batch:seed:s1', '00000000-0000-0000-0000-0118d000b001',
   'pending', null, now() - interval '10 minutes', now() + interval '23 hours', null, null, null),
  ('00000000-0000-0000-0000-0118d0006002', '00000000-0000-0000-0000-0118d000000a', 'custom_broadcast', '00000000-0000-0000-0000-0118d0000102',
   's2-0118@example.test', '{"context": {"learner_name": "S2"}, "log": {"subject": "Seed"}}', 'batch:seed:s2', '00000000-0000-0000-0000-0118d000b001',
   'pending', null, now() - interval '9 minutes', now() + interval '23 hours', null, now() + interval '30 minutes', null),
  ('00000000-0000-0000-0000-0118d0006003', '00000000-0000-0000-0000-0118d000000a', 'asset_assignment', '00000000-0000-0000-0000-0118d0000101',
   's1-0118@example.test', '{"context": {"learner_name": "S1"}}', 'batch:seed2:s1', '00000000-0000-0000-0000-0118d000b002',
   'sending', null, now() - interval '8 minutes', now() + interval '23 hours', now() + interval '4 minutes', null, null),
  ('00000000-0000-0000-0000-0118d0006004', '00000000-0000-0000-0000-0118d000000a', 'asset_assignment', '00000000-0000-0000-0000-0118d0000102',
   null, null, 'batch:seed2:s2', '00000000-0000-0000-0000-0118d000b002',
   'sent', null, now() - interval '7 minutes', now() + interval '23 hours', null, null, now() - interval '6 minutes'),
  ('00000000-0000-0000-0000-0118d0006005', '00000000-0000-0000-0000-0118d000000a', 'asset_update', '00000000-0000-0000-0000-0118d0000101',
   null, null, 'batch:seed3:s1', null,
   'failed', 'rejected', now() - interval '6 minutes', now() + interval '23 hours', null, null, now() - interval '5 minutes'),
  ('00000000-0000-0000-0000-0118d0006006', '00000000-0000-0000-0000-0118d000000a', 'asset_update', '00000000-0000-0000-0000-0118d0000102',
   null, null, 'batch:seed3:s2', null,
   'unconfirmed', 'queue_unconfirmed', now() - interval '5 minutes', now() + interval '23 hours', null, null, now() - interval '4 minutes'),
  ('00000000-0000-0000-0000-0118d0006007', '00000000-0000-0000-0000-0118d000000a', 'path_assignment', '00000000-0000-0000-0000-0118d0000101',
   null, null, null, null,
   'expired', 'queue_expired', now() - interval '26 hours', now() - interval '2 hours', null, null, now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0118d0006008', '00000000-0000-0000-0000-0118d000000a', 'path_assignment', '00000000-0000-0000-0000-0118d0000102',
   null, null, null, null,
   'cancelled', 'not_member', now() - interval '3 minutes', now() + interval '23 hours', null, null, now() - interval '2 minutes');

create temp table seed_0118_digest as
select count(*) as n, md5(string_agg(to_jsonb(o)::text, '|' order by o.id)) as digest
  from public.mail_outbox o;
