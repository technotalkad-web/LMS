-- scripts/migration-rehearsal/plant-0118-index.sql
-- Scenario 0118-drift: an index of one of 0118's names on another table
-- (Q10). create index if not exists would pass over it in silence and leave
-- the waiting list without it.
create index mail_outbox_due_idx on public.notification_log (status, sent_at);
