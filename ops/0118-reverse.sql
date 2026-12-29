-- ops/0118-reverse.sql — the reverse of 0118_mail_outbox.sql: the tenant mail
-- waiting list and its three functions are dropped. Hand-apply in the SQL
-- editor with the role selector on postgres; never `supabase db push` and
-- never the Supabase CLI (the CLI is linked to production).
--
-- WHEN: once the code that uses them has been rolled back (the previous tag
-- redeployed), or with the owner told in plain words that mail still
-- waiting will not be sent. Running it with the code still deployed does no
-- harm: the code finds no list and sends as it did before the list, and the
-- health check's waiting-list line reads unknown.
--
-- FIRST, read-only, on its own: what is still waiting, which this script
-- drops unsent (save the result with the sitting's record):
--   select status, count(*) from public.mail_outbox where status in ('pending', 'sending') group by status;
--
-- WHAT IT LOSES: every row of the list, waiting or finished. Mail still
-- waiting is never sent. None of it is learner history: every row that
-- ended already has its notification_log row, and those rows stay.
--
-- RE-PASTE. Idempotent: a second paste finds nothing to drop. Pasting 0118
-- again afterwards creates the list empty, as its first paste did.
--
-- Row writes: the table's rows go with it. Locks, held until commit: ACCESS
-- EXCLUSIVE on the table, and also on public.organizations and auth.users,
-- because its two foreign keys go with it. That lock stops reads as well as
-- writes: while the script runs, every read of organizations or auth.users
-- waits, so sign-ins and nearly every page pause. The 5 s lock_timeout
-- applies to each lock the script asks for, so at worst a reader waits a few
-- times 5 s; usually it is a moment. Paste it at a quiet moment. If any lock
-- is not granted within 5 s the whole script rolls back; paste it again.

begin;

set local lock_timeout = '5s';

drop function if exists public.mail_outbox_summary(uuid, uuid);
drop function if exists public.mail_outbox_finish(jsonb, uuid, integer);
drop function if exists public.mail_outbox_claim(integer, uuid);
drop table if exists public.mail_outbox;

do $$
begin
  if to_regclass('public.mail_outbox') is not null
     or exists (select 1 from pg_proc
                 where pronamespace = 'public'::regnamespace
                   and proname in ('mail_outbox_claim', 'mail_outbox_finish', 'mail_outbox_summary')) then
    raise exception '0118 reverse after-check: an object of 0118 is still present';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
