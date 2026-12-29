-- scripts/migration-rehearsal/plant-0118-lookalike.sql
-- Scenario 0118-drift: 0118's own table, defaults, keys and checks, but its
-- key index in the partial form (where dedupe_key is not null). The
-- before-check flags nothing (Q8 reads the file's columns, Q10 an index on
-- public.mail_outbox) and section 0 lets the paste through; create unique
-- index if not exists then skips the name in silence, and only 0118's own
-- after-checks can tell. An insert through the Data API that skips a
-- duplicate names the two columns and no predicate, which a partial index
-- cannot serve.
create table public.mail_outbox (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  event_type      text not null
                    constraint mail_outbox_event_type_check
                    check (event_type in (
                      'asset_assignment', 'asset_unassignment', 'asset_update',
                      'path_assignment', 'path_unassignment',
                      'asset_completion', 'path_completion', 'journey_completion',
                      'asset_reminder', 'journey_nudge', 'journey_escalation',
                      'custom_broadcast')),
  to_user_id      uuid not null references auth.users(id) on delete cascade,
  to_address      text,
  payload         jsonb,
  dedupe_key      text,
  batch_id        uuid,
  status          text not null default 'pending'
                    constraint mail_outbox_status_check
                    check (status in (
                      'pending', 'sending', 'sent', 'failed', 'unconfirmed', 'expired', 'cancelled')),
  error_code      text,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default (now() + interval '24 hours'),
  locked_until    timestamptz,
  not_before      timestamptz,
  finished_at     timestamptz,
  constraint mail_outbox_no_credential check (
    payload is null or not coalesce((payload -> 'context') ?| array['password', 'otp_code'], false)),
  constraint mail_outbox_live_has_address check (
    status not in ('pending', 'sending') or (to_address is not null and payload is not null))
);
create unique index mail_outbox_dedupe_idx
  on public.mail_outbox (organization_id, dedupe_key) where dedupe_key is not null;
