-- scripts/migration-rehearsal/repair-0118-drift.sql
-- Scenario 0118-drift, after each planted difference and its refused or
-- rolled-back paste: back to the base, as the fingerprint taken before the
-- first plant reads it. Each statement undoes one plant and does nothing
-- where that plant was not made; none of 0118's objects is left, because a
-- refused or rolled-back paste creates none.
drop table if exists public.mail_outbox;
drop function if exists public.mail_outbox_claim(integer);
drop index if exists public.mail_outbox_due_idx;
grant insert on public.notification_log to service_role;
do $$
begin
  if to_regclass('public.completion_notices') is not null then
    grant select, update on public.completion_notices to service_role;
  end if;
end
$$;
