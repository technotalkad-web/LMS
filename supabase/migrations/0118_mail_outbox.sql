-- 0118_mail_outbox.sql — the tenant mail waiting list: mail to many people is
-- put on a list and sent a few at a time, only through the organisation's own
-- SMTP. Paste by hand in the SQL editor, role selector on postgres, staging
-- before production; never `supabase db push` and never the Supabase CLI
-- (the CLI points at production). Production only in a sitting that is
-- explained first and approved (docs/MIGRATIONS.md).
--
-- WHAT IT DOES (one transaction; nothing in it decides who may read what,
-- so no membership is read):
--   public.mail_outbox, one row for each mail waiting to be sent, written by
--     the server alone through the service role. A row holds the
--     organisation, the event, the recipient's user id and address, the
--     values the text is made from (payload), a key that stops the same mail
--     being put on the list twice, and the batch it was queued with. Only
--     events that carry no credential may be listed: never a password reset,
--     a sign-in link, an account creation or an invitation. The address and
--     the payload are emptied when the row ends; its notification_log row
--     then holds the address, as for any mail.
--   public.mail_outbox_claim(p_limit, p_org): in one call, first ends what
--     can no longer be sent, for every organisation, at most 200 rows of
--     each kind: a claim never finished whose lock has passed becomes
--     unconfirmed (it may have been sent, so it is never sent again), and a
--     row still waiting past its 24 hours becomes expired; each gets one
--     failed notification_log row with the fixed error queue_unconfirmed or
--     queue_expired. Then it claims up to p_limit (1 to 8) waiting rows of
--     one organisation, oldest first, and marks them sending for 5 minutes.
--     With no organisation named it takes the one whose oldest waiting mail
--     is oldest and skips rows on hold; a named organisation is claimed even
--     while on hold.
--   public.mail_outbox_finish(p_results, p_hold_org, p_hold_minutes): ends
--     claimed rows with their outcomes in one call, writes the log rows it
--     is given, the reminder state of a reminder, and the sent stamp of a
--     completion notice (only where public.completion_notices exists), and
--     can put one organisation's waiting rows on hold for at most 60
--     minutes. A row handed back with retry waits again and writes no log
--     row. Only rows still sending change.
--   public.mail_outbox_summary(p_org, p_batch): the waiting, held, sending
--     and finished counts, read-only, for one organisation or for each that
--     has rows; with a batch, that organisation's rows of that batch only.
--   All three are security invoker with search_path set empty, and only the
--   service role may execute them.
-- Nothing more: no trigger, no view, no extra policy, no row inserted, and
-- no existing table is changed.
--
-- KEYS. The unique index on (organization_id, dedupe_key) is not partial, so
-- an insert through the Data API can skip a duplicate with on conflict on
-- those two columns. An ended row whose mail may be queued again has its key
-- set to null, and nulls never conflict.
--
-- ORDER: paste this file BEFORE the code that uses it on each environment
-- (ops/0118-before-checks.sql first, then this file, then
-- ops/0118-after-checks.sql and the before-check a second time). Code
-- deployed ahead of the file still works: with no list to write to, it sends
-- as it did before the list. The file needs public.organizations,
-- auth.users, public.courses, public.notification_log and
-- public.reminder_state (0001 to 0014); public.completion_notices (0107) is
-- read only when a row names a notice, so the file pastes without it.
-- 0114 is not needed.
--
-- REQUIRES (section 0 stops the paste, before anything is created, on each
-- fact the before-check reads as REFUSES: Q1 to Q11): public.organizations a
-- plain table with a uuid id; auth.users with a uuid id; the ten columns of
-- public.notification_log the log rows fill, each check on its status
-- letting 'sent' and 'failed' through; the seven columns of
-- public.reminder_state; service_role's select on organizations and courses,
-- insert on notification_log, and select, insert and update on
-- reminder_state (the functions run with their caller's rights); where
-- public.completion_notices exists, its sent_at and service_role's select
-- and update on it; the roles anon, authenticated and service_role. Each
-- name the file creates must be free or already hold this file's shape: the
-- "if not exists" forms would otherwise skip a look-alike object without a
-- word.
--
-- RE-PASTE. Idempotent: `create table if not exists`, `create index if not
-- exists`, `drop policy if exists` before `create policy`, `create or
-- replace function` with the same signatures, the comments, and the revoke
-- and grant repeat cleanly. A second paste changes nothing and keeps every
-- row. The after-checks of section 5 run inside this file and raise on
-- failure, which rolls the whole file back; they read the catalogue and call
-- mail_outbox_summary only (never the claim or the finish, which would end
-- live rows), so they pass again on a table that holds rows.
--
-- Row writes: none. Locks, until commit: the two foreign keys take a SHARE
-- ROW EXCLUSIVE lock on public.organizations and on auth.users, so an
-- organisation edit or a sign-in that writes auth.users waits a moment.
-- lock_timeout 5 s: if a lock is not granted the whole file rolls back and
-- can simply be pasted again. Staging: paste when no spec, CI e2e run or
-- harness is in progress.
--
-- Grants (literal; none relies on default privileges; docs/MIGRATIONS.md and
-- scripts/check-migration-grants.mjs): row level security on the table with
-- one deny-all policy; every privilege revoked from public, anon,
-- authenticated and service_role, then select, insert and update granted to
-- service_role. No delete and no other privilege for any Data API role. Each
-- function: every privilege revoked from public, anon and authenticated,
-- then execute granted to service_role.
--
-- RETENTION: rows finished more than 30 days ago are deleted by the owner,
-- by hand, with the role on postgres (ops/RUNBOOK.md gives it too):
--   delete from public.mail_outbox where status in ('sent', 'failed', 'unconfirmed', 'expired', 'cancelled') and finished_at < now() - interval '30 days';
-- A finished row holds no address and no text by then.
--
-- REVERSE: ops/0118-reverse.sql drops the three functions and the table; run
-- it once the code that uses them has been rolled back, or with the owner
-- told that mail still waiting will not be sent. Running it with that code
-- still deployed does no harm: the code sends as before the list. Nothing
-- here is learner history, and the notification_log rows stay.
--
-- BEFORE the apply: ops/0118-before-checks.sql, one read-only select, run
-- alone; its thirteen rows exported whole. Any REFUSES means no paste.
--
-- AFTER the apply: ops/0118-after-checks.sql, read-only (A1 to A8: row level
-- security, the privilege matrix, the policy, the three functions, the
-- indexes, the checks, no row after a first paste, and the summary answering
-- on an empty table). Everything but A7 and A8 is also checked inside this
-- file (section 5). Then the before-check again: every row ok or info, and
-- Q13 reads pasted.

begin;

-- A lock wait must never queue the app's reads and writes behind this file:
-- if a lock is not granted within 5 s the whole transaction rolls back
-- cleanly and can simply be applied again.
set local lock_timeout = '5s';
-- The after-checks compare a default that holds an interval as printed, and
-- that text follows the session's IntervalStyle: set it to the default here.
set local intervalstyle = 'postgres';

-- ---------------------------------------------------------------------------
-- 0. Refusals: the before-check facts this file relies on (Q1 to Q11). A
--    single block with no temporary table; each test uses the before-check's
--    own expression. A refusal leaves the database as it was.
-- ---------------------------------------------------------------------------
do $$
declare
  v_refused text[] := '{}';
  v_org     oid := to_regclass('public.organizations');
  v_usr     oid := to_regclass('auth.users');
  v_nlog    oid := to_regclass('public.notification_log');
  v_rstate  oid := to_regclass('public.reminder_state');
  v_notices oid := to_regclass('public.completion_notices');
  v_outbox  oid := to_regclass('public.mail_outbox');
  v_kind    text;
  v_typ     text;
  v_cols    text;
  v_bad     text;
begin
  -- Q11: the three Data API roles
  select string_agg(x.rol, ', ' order by x.rol) into v_bad
    from (values ('anon'), ('authenticated'), ('service_role')) as x(rol)
   where not exists (select 1 from pg_roles where rolname = x.rol);
  if v_bad is not null then
    v_refused := v_refused || format('Q11 the roles are missing: %s', v_bad);
  end if;

  -- Q1: public.organizations is a plain table with a uuid id
  select c.relkind::text into v_kind from pg_class c where c.oid = v_org;
  select format_type(a.atttypid, a.atttypmod) into v_typ
    from pg_attribute a where a.attrelid = v_org and a.attname = 'id' and a.attnum > 0 and not a.attisdropped;
  if v_kind is distinct from 'r' or v_typ is distinct from 'uuid' then
    v_refused := v_refused || format('Q1 public.organizations is not a plain table with a uuid id (%s; id %s)',
                                     coalesce(v_kind, 'missing'), coalesce(v_typ, 'missing'));
  end if;

  -- Q2: auth.users.id is uuid
  v_typ := null;
  select format_type(a.atttypid, a.atttypmod) into v_typ
    from pg_attribute a where a.attrelid = v_usr and a.attname = 'id' and a.attnum > 0 and not a.attisdropped;
  if v_typ is distinct from 'uuid' then
    v_refused := v_refused || format('Q2 auth.users.id is not uuid (%s)', coalesce(v_typ, 'missing'));
  end if;

  -- Q3: the ten columns of notification_log a log row fills
  if (select count(*) from pg_attribute a
       where a.attrelid = v_nlog and a.attnum > 0 and not a.attisdropped
         and (a.attname::text, format_type(a.atttypid, a.atttypmod)) in (
               ('organization_id', 'uuid'), ('event_type', 'text'), ('channel', 'text'),
               ('to_user_id', 'uuid'), ('to_address', 'text'), ('subject', 'text'),
               ('status', 'text'), ('error', 'text'), ('context', 'jsonb'),
               ('sent_at', 'timestamp with time zone'))) <> 10 then
    v_refused := v_refused || 'Q3 public.notification_log does not have the ten columns a log row fills'::text;
  end if;

  -- Q4: each check on notification_log that names status lets 'sent' and
  -- 'failed' through
  select string_agg(k.conname::text, ', ' order by k.conname) into v_bad
    from pg_constraint k
   where k.conrelid = v_nlog and k.contype = 'c'
     and pg_get_constraintdef(k.oid) like '%status%'
     and not (pg_get_constraintdef(k.oid) like '%''sent''%'
              and pg_get_constraintdef(k.oid) like '%''failed''%');
  if v_bad is not null then
    v_refused := v_refused || format('Q4 a check on public.notification_log.status does not let sent and failed through: %s', v_bad);
  end if;

  -- Q5: the seven columns of reminder_state a reminder's finish writes
  if (select count(*) from pg_attribute a
       where a.attrelid = v_rstate and a.attnum > 0 and not a.attisdropped
         and (a.attname::text, format_type(a.atttypid, a.atttypmod)) in (
               ('user_id', 'uuid'), ('course_id', 'uuid'), ('organization_id', 'uuid'),
               ('first_assigned_at', 'timestamp with time zone'),
               ('last_nudge_at', 'timestamp with time zone'),
               ('nudge_count', 'integer'), ('stopped', 'boolean'))) <> 7 then
    v_refused := v_refused || 'Q5 public.reminder_state does not have the seven columns a finish writes'::text;
  end if;

  -- Q6: service_role's rights on the four tables the functions use
  select string_agg(x.rel || ' ' || x.p, ', ') into v_bad
    from (values ('public.organizations', 'select'), ('public.courses', 'select'),
                 ('public.notification_log', 'insert'),
                 ('public.reminder_state', 'select'), ('public.reminder_state', 'insert'),
                 ('public.reminder_state', 'update')) as x(rel, p)
   where not coalesce(case when to_regclass(x.rel) is null then null
                           else has_table_privilege('service_role', x.rel, x.p) end, false);
  if v_bad is not null then
    v_refused := v_refused || format('Q6 service_role lacks: %s', v_bad);
  end if;

  -- Q7: where completion_notices exists, its sent_at and service_role's
  -- select and update on it
  if v_notices is not null then
    v_typ := null;
    select format_type(a.atttypid, a.atttypmod) into v_typ
      from pg_attribute a where a.attrelid = v_notices and a.attname = 'sent_at' and a.attnum > 0 and not a.attisdropped;
    if v_typ is distinct from 'timestamp with time zone'
       or not coalesce(has_table_privilege('service_role', v_notices, 'select'), false)
       or not coalesce(has_table_privilege('service_role', v_notices, 'update'), false) then
      v_refused := v_refused || format('Q7 public.completion_notices lacks sent_at as timestamp with time zone (%s) or service_role''s select and update',
                                       coalesce(v_typ, 'no sent_at'));
    end if;
  end if;

  -- Q8: public.mail_outbox is missing, or a plain table with this file's
  -- fifteen columns in order
  if v_outbox is not null then
    v_kind := null;
    select c.relkind::text into v_kind from pg_class c where c.oid = v_outbox;
    select string_agg(a.attname::text || ' ' || format_type(a.atttypid, a.atttypmod)
                        || case when a.attnotnull then ' not null' else '' end, ', ' order by a.attnum)
      into v_cols
      from pg_attribute a where a.attrelid = v_outbox and a.attnum > 0 and not a.attisdropped;
    if v_kind is distinct from 'r'
       or v_cols is distinct from
          'id uuid not null, organization_id uuid not null, event_type text not null, '
          || 'to_user_id uuid not null, to_address text, payload jsonb, dedupe_key text, '
          || 'batch_id uuid, status text not null, error_code text, '
          || 'created_at timestamp with time zone not null, '
          || 'expires_at timestamp with time zone not null, '
          || 'locked_until timestamp with time zone, not_before timestamp with time zone, '
          || 'finished_at timestamp with time zone' then
      v_refused := v_refused || format('Q8 public.mail_outbox is there with another shape (kind %s: %s)',
                                       coalesce(v_kind, 'missing'), coalesce(v_cols, 'no columns'));
    end if;
  end if;

  -- Q9: none, or one function of each name with this file's arguments
  select string_agg(p.proname::text || '(' || pg_get_function_identity_arguments(p.oid) || ')', ' | ' order by p.proname)
    into v_bad
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('mail_outbox_claim', 'mail_outbox_finish', 'mail_outbox_summary');
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public'
                and p.proname in ('mail_outbox_claim', 'mail_outbox_finish', 'mail_outbox_summary')
                and (p.proname::text, pg_get_function_identity_arguments(p.oid)) not in (
                      ('mail_outbox_claim', 'p_limit integer, p_org uuid'),
                      ('mail_outbox_finish', 'p_results jsonb, p_hold_org uuid, p_hold_minutes integer'),
                      ('mail_outbox_summary', 'p_org uuid, p_batch uuid')))
     or (select count(*) - count(distinct p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'
            and p.proname in ('mail_outbox_claim', 'mail_outbox_finish', 'mail_outbox_summary')) <> 0 then
    v_refused := v_refused || format('Q9 a function of this file''s names is there with other arguments: %s', v_bad);
  end if;

  -- Q10: each index name this file creates is free, or an index on
  -- public.mail_outbox
  select string_agg(x.n, ', ' order by x.n) into v_bad
    from (values ('mail_outbox_dedupe_idx'), ('mail_outbox_due_idx'), ('mail_outbox_batch_idx')) as x(n)
   where to_regclass('public.' || x.n) is not null
     and not exists (select 1 from pg_index i
                      where i.indexrelid = to_regclass('public.' || x.n) and i.indrelid = v_outbox);
  if v_bad is not null then
    v_refused := v_refused || format('Q10 an index name of this file is taken by another relation: %s', v_bad);
  end if;

  if cardinality(v_refused) > 0 then
    raise exception '0118 refused: %. Nothing changed.', array_to_string(v_refused, '; ')
      using hint = 'Run ops/0118-before-checks.sql on its own and send its rows to the architect.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 1. public.mail_outbox
-- ---------------------------------------------------------------------------
create table if not exists public.mail_outbox (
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
  -- no credential in the values the text is made from
  constraint mail_outbox_no_credential check (
    payload is null or not coalesce((payload -> 'context') ?| array['password', 'otp_code'], false)),
  -- a row that can still be sent has its address and its payload
  constraint mail_outbox_live_has_address check (
    status not in ('pending', 'sending') or (to_address is not null and payload is not null))
);

-- Not partial: an insert through the Data API names the two columns and no
-- predicate, so only a plain unique index can serve its on conflict. A
-- freed key is null, and nulls never conflict.
create unique index if not exists mail_outbox_dedupe_idx
  on public.mail_outbox (organization_id, dedupe_key);
create index if not exists mail_outbox_due_idx
  on public.mail_outbox (status, created_at);
create index if not exists mail_outbox_batch_idx
  on public.mail_outbox (organization_id, batch_id);

comment on table public.mail_outbox is
  'Tenant mail waiting to be sent through the organisation''s own SMTP, a few at a time. Never a credential. The address and the payload are emptied when a row ends. Server-side writes only, through the service role: select, insert, update.';
comment on column public.mail_outbox.payload is
  'The values the text is made from, a broadcast''s own text, what a row logs if it ends unsent, and a reminder''s state. Emptied when the row ends.';
comment on column public.mail_outbox.dedupe_key is
  'Stops the same mail being queued twice in one organisation; null once the mail may be queued again.';
comment on column public.mail_outbox.not_before is
  'A hold on a not-ready organisation''s waiting rows; a scheduled claim skips them until then.';

-- Deny-all for every Data API role: the service role (which bypasses row
-- level security) is the only reader and writer.
alter table public.mail_outbox enable row level security;
drop policy if exists "no direct access to mail_outbox" on public.mail_outbox;
create policy "no direct access to mail_outbox" on public.mail_outbox
  for all
  using (false)
  with check (false);

-- service_role is named in the revoke so a project's default privileges
-- cannot leave it delete, truncate, references or trigger.
revoke all on public.mail_outbox from public, anon, authenticated, service_role;
grant select, insert, update on public.mail_outbox to service_role;

-- ---------------------------------------------------------------------------
-- 2. public.mail_outbox_claim: the sweep, then one claim of one organisation.
--    Each kind of sweep is one statement: it selects the rows for update
--    skip locked, updates only those still in the status it read, and
--    writes the log rows (and a reminder's state) from the values as read,
--    joined to the rows the update returned. Two claims at once therefore
--    never end one row twice or log it twice. Nothing in the sweep raises on
--    a row's data: a reminder whose course is gone, or whose values cannot
--    be read, writes no state and frees its key.
-- ---------------------------------------------------------------------------
create or replace function public.mail_outbox_claim(p_limit integer, p_org uuid default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_unconfirmed integer := 0;
  v_expired     integer := 0;
  v_org         uuid := p_org;
  v_rows        jsonb := '[]'::jsonb;
  v_workable    integer := 0;
  v_on_hold     integer := 0;
begin
  if p_limit is null or p_limit < 1 or p_limit > 8 then
    raise exception 'mail_outbox_claim: p_limit must be 1 to 8' using errcode = '22023';
  end if;

  -- Sweep 1: a claim never finished whose lock has passed becomes
  -- unconfirmed. It may have been sent, so it is never sent again.
  with picked as (
    select o.id, o.organization_id, o.event_type, o.to_user_id, o.to_address, o.payload
      from public.mail_outbox o
     where o.status = 'sending' and o.locked_until < now()
     order by o.locked_until, o.id
     limit 200
     for update skip locked
  ),
  facts as (
    select p.*,
           coalesce((p.event_type = 'asset_reminder'
            and p.payload -> 'reminder' ->> 'on' = 'tried'
            and (p.payload -> 'reminder' ->> 'course_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            and (p.payload -> 'reminder' ->> 'nudge_count') ~ '^[0-9]{1,9}$'
            and (p.payload -> 'reminder' ->> 'first_assigned_at')
                  ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])[T ]([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{1,6})?(Z|[+-][0-9]{2}(:?[0-9]{2})?)$'
            and exists (select 1 from public.courses c
                         where c.id = case when (p.payload -> 'reminder' ->> 'course_id')
                                                  ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                           then (p.payload -> 'reminder' ->> 'course_id')::uuid end)), false) as writes_state
      from picked p
  ),
  ended as (
    update public.mail_outbox m
       set status = 'unconfirmed',
           error_code = 'queue_unconfirmed',
           finished_at = now(),
           locked_until = null,
           to_address = null,
           payload = null,
           dedupe_key = case when f.event_type = 'asset_reminder' and not f.writes_state then null
                             else m.dedupe_key end
      from facts f
     where m.id = f.id and m.status = 'sending'
    returning m.id
  ),
  logged as (
    insert into public.notification_log
      (organization_id, event_type, channel, to_user_id, to_address, subject, status, error, context)
    select f.organization_id, f.event_type, 'email', f.to_user_id, f.to_address,
           f.payload -> 'log' ->> 'subject', 'failed', 'queue_unconfirmed',
           nullif(f.payload -> 'log' -> 'context', 'null'::jsonb)
      from facts f join ended e on e.id = f.id
    returning 1
  ),
  stated as (
    insert into public.reminder_state
      (user_id, course_id, organization_id, first_assigned_at, last_nudge_at, nudge_count, stopped)
    select distinct on (f.to_user_id, (f.payload -> 'reminder' ->> 'course_id')::uuid)
           f.to_user_id, (f.payload -> 'reminder' ->> 'course_id')::uuid, f.organization_id,
           (f.payload -> 'reminder' ->> 'first_assigned_at')::timestamptz, now(),
           (f.payload -> 'reminder' ->> 'nudge_count')::integer, false
      from facts f join ended e on e.id = f.id
     where f.writes_state
     order by f.to_user_id, (f.payload -> 'reminder' ->> 'course_id')::uuid, f.id
    on conflict (user_id, course_id) do update
      set organization_id = excluded.organization_id,
          first_assigned_at = excluded.first_assigned_at,
          last_nudge_at = excluded.last_nudge_at,
          nudge_count = excluded.nudge_count,
          stopped = excluded.stopped
    returning 1
  )
  select count(*)::integer into v_unconfirmed from ended;

  -- Sweep 2: a row still waiting past its life becomes expired, unsent, and
  -- its key is freed.
  with picked as (
    select o.id, o.organization_id, o.event_type, o.to_user_id, o.to_address, o.payload
      from public.mail_outbox o
     where o.status = 'pending' and o.expires_at < now()
     order by o.expires_at, o.id
     limit 200
     for update skip locked
  ),
  ended as (
    update public.mail_outbox m
       set status = 'expired',
           error_code = 'queue_expired',
           finished_at = now(),
           locked_until = null,
           to_address = null,
           payload = null,
           dedupe_key = null
      from picked p
     where m.id = p.id and m.status = 'pending'
    returning m.id
  ),
  logged as (
    insert into public.notification_log
      (organization_id, event_type, channel, to_user_id, to_address, subject, status, error, context)
    select p.organization_id, p.event_type, 'email', p.to_user_id, p.to_address,
           p.payload -> 'log' ->> 'subject', 'failed', 'queue_expired',
           nullif(p.payload -> 'log' -> 'context', 'null'::jsonb)
      from picked p join ended e on e.id = p.id
    returning 1
  )
  select count(*)::integer into v_expired from ended;

  -- The organisation: the one named, or the one whose oldest waiting mail
  -- (not on hold) is oldest.
  if v_org is null then
    select o.organization_id into v_org
      from public.mail_outbox o
     where o.status = 'pending' and o.expires_at >= now()
       and (o.not_before is null or o.not_before <= now())
     order by o.created_at, o.id
     limit 1;
  end if;

  -- The claim: up to p_limit of its waiting rows, oldest first; a scheduled
  -- claim (no organisation named) skips rows on hold.
  if v_org is not null then
    with picked as (
      select o.id
        from public.mail_outbox o
       where o.organization_id = v_org and o.status = 'pending' and o.expires_at >= now()
         and (p_org is not null or o.not_before is null or o.not_before <= now())
       order by o.created_at, o.id
       limit p_limit
       for update skip locked
    ),
    claimed as (
      update public.mail_outbox m
         set status = 'sending',
             locked_until = now() + interval '5 minutes'
        from picked p
       where m.id = p.id and m.status = 'pending'
      returning m.id, m.event_type, m.to_user_id, m.to_address, m.payload, m.dedupe_key, m.batch_id, m.created_at
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', c.id, 'event_type', c.event_type, 'to_user_id', c.to_user_id,
             'to_address', c.to_address, 'payload', c.payload, 'dedupe_key', c.dedupe_key,
             'batch_id', c.batch_id, 'created_at', c.created_at) order by c.created_at, c.id), '[]'::jsonb)
      into v_rows
      from claimed c;
  end if;

  -- What any scheduled claim could take now, and what is on hold, across
  -- every organisation.
  select count(*) filter (where o.not_before is null or o.not_before <= now())::integer,
         count(*) filter (where o.not_before > now())::integer
    into v_workable, v_on_hold
    from public.mail_outbox o
   where o.status = 'pending' and o.expires_at >= now();

  return jsonb_build_object(
    'org', v_org,
    'rows', v_rows,
    'workable', v_workable,
    'on_hold', v_on_hold,
    'swept', jsonb_build_object('unconfirmed', v_unconfirmed, 'expired', v_expired));
end
$$;

comment on function public.mail_outbox_claim(integer, uuid) is
  'Ends claims whose lock passed (unconfirmed) and rows past their life (expired), each with one failed log row, then claims up to p_limit (1 to 8) waiting rows of one organisation, oldest first, for 5 minutes. Service role only.';

revoke all on function public.mail_outbox_claim(integer, uuid) from public, anon, authenticated;
grant execute on function public.mail_outbox_claim(integer, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. public.mail_outbox_finish: the outcomes of claimed rows in one call.
--    p_results is an array of { id, outcome, error_code?, log? }; outcome is
--    sent, failed, unconfirmed, cancelled or retry; log is { status (sent or
--    failed), error, subject, context }. Every entry is checked before any
--    row changes. Only rows still sending change; any other is skipped.
-- ---------------------------------------------------------------------------
create or replace function public.mail_outbox_finish(p_results jsonb, p_hold_org uuid default null,
                                                     p_hold_minutes integer default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_finished integer := 0;
  v_retried  integer := 0;
  v_skipped  integer := 0;
  v_item     jsonb;
  v_n        bigint;
  v_id       uuid;
  v_outcome  text;
  v_row      record;
  v_state    boolean;
begin
  if p_results is null or jsonb_typeof(p_results) <> 'array' then
    raise exception 'mail_outbox_finish: p_results must be an array' using errcode = '22023';
  end if;
  for v_item, v_n in select e.value, e.n from jsonb_array_elements(p_results) with ordinality as e(value, n) loop
    if jsonb_typeof(v_item) is distinct from 'object'
       or coalesce(v_item ->> 'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or coalesce(v_item ->> 'outcome', '') not in ('sent', 'failed', 'unconfirmed', 'cancelled', 'retry')
       or coalesce(jsonb_typeof(v_item -> 'log'), 'null') not in ('null', 'object')
       or (jsonb_typeof(v_item -> 'log') = 'object'
           and coalesce(v_item -> 'log' ->> 'status', '') not in ('sent', 'failed')) then
      raise exception 'mail_outbox_finish: entry % is not { id, outcome, error_code?, log? }', v_n
        using errcode = '22023';
    end if;
  end loop;

  for v_item in select e.value from jsonb_array_elements(p_results) with ordinality as e(value, n) order by e.n loop
    v_id := (v_item ->> 'id')::uuid;
    v_outcome := v_item ->> 'outcome';

    -- the row as it was, read before it changes
    select o.organization_id, o.event_type, o.to_user_id, o.to_address, o.payload, o.dedupe_key
      into v_row
      from public.mail_outbox o
     where o.id = v_id and o.status = 'sending'
       for update;
    if not found then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    if v_outcome = 'retry' then
      update public.mail_outbox set status = 'pending', locked_until = null where id = v_id;
      v_retried := v_retried + 1;
      continue;
    end if;

    -- A reminder writes its state on sent, and on failed or unconfirmed when
    -- its sender counts a tried reminder (on = tried), where the course still
    -- exists. A reminder whose end writes no state frees its key.
    v_state := v_row.event_type = 'asset_reminder'
      and (v_outcome = 'sent'
           or (v_outcome in ('failed', 'unconfirmed') and v_row.payload -> 'reminder' ->> 'on' = 'tried'))
      and coalesce((v_row.payload -> 'reminder' ->> 'course_id')
                     ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
      and coalesce((v_row.payload -> 'reminder' ->> 'nudge_count') ~ '^[0-9]{1,9}$', false)
      and coalesce((v_row.payload -> 'reminder' ->> 'first_assigned_at')
                     ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])[T ]([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]{1,6})?(Z|[+-][0-9]{2}(:?[0-9]{2})?)$', false);
    v_state := coalesce(v_state, false);
    if v_state then
      v_state := exists (select 1 from public.courses c
                          where c.id = (v_row.payload -> 'reminder' ->> 'course_id')::uuid);
    end if;

    update public.mail_outbox
       set status = v_outcome,
           finished_at = now(),
           error_code = v_item ->> 'error_code',
           locked_until = null,
           to_address = null,
           payload = null,
           dedupe_key = case when v_outcome = 'cancelled'
                               or (v_row.event_type = 'asset_reminder' and not v_state) then null
                             else dedupe_key end
     where id = v_id;

    if jsonb_typeof(v_item -> 'log') = 'object' then
      insert into public.notification_log
        (organization_id, event_type, channel, to_user_id, to_address, subject, status, error, context)
      values (v_row.organization_id, v_row.event_type, 'email', v_row.to_user_id, v_row.to_address,
              v_item -> 'log' ->> 'subject', v_item -> 'log' ->> 'status', v_item -> 'log' ->> 'error',
              nullif(v_item -> 'log' -> 'context', 'null'::jsonb));
    end if;

    if v_state then
      insert into public.reminder_state
        (user_id, course_id, organization_id, first_assigned_at, last_nudge_at, nudge_count, stopped)
      values (v_row.to_user_id, (v_row.payload -> 'reminder' ->> 'course_id')::uuid, v_row.organization_id,
              (v_row.payload -> 'reminder' ->> 'first_assigned_at')::timestamptz, now(),
              (v_row.payload -> 'reminder' ->> 'nudge_count')::integer, false)
      on conflict (user_id, course_id) do update
        set organization_id = excluded.organization_id,
            first_assigned_at = excluded.first_assigned_at,
            last_nudge_at = excluded.last_nudge_at,
            nudge_count = excluded.nudge_count,
            stopped = excluded.stopped;
    end if;

    -- A completion notice is stamped sent once, by the call that ends its
    -- mail sent. completion_notices is read only where it exists.
    if v_outcome = 'sent'
       and coalesce(v_row.dedupe_key ~* '^notice:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
       and to_regclass('public.completion_notices') is not null then
      update public.completion_notices
         set sent_at = now()
       where id = substr(v_row.dedupe_key, 8)::uuid and sent_at is null;
    end if;

    v_finished := v_finished + 1;
  end loop;

  -- The hold comes after the outcomes, so a row this call handed back with
  -- retry is held too. At most 60 minutes.
  if p_hold_org is not null then
    update public.mail_outbox
       set not_before = now() + make_interval(mins => least(greatest(p_hold_minutes, 1), 60))
     where organization_id = p_hold_org and status = 'pending';
  end if;

  return jsonb_build_object('finished', v_finished, 'retried', v_retried, 'skipped', v_skipped);
end
$$;

comment on function public.mail_outbox_finish(jsonb, uuid, integer) is
  'Ends claimed rows with their outcomes in one call: the log rows given, a reminder''s state, a completion notice''s sent stamp; retry puts a row back to waiting; an optional hold of at most 60 minutes. Service role only.';

revoke all on function public.mail_outbox_finish(jsonb, uuid, integer) from public, anon, authenticated;
grant execute on function public.mail_outbox_finish(jsonb, uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 4. public.mail_outbox_summary: read-only counts. One row for p_org (zeros
--    when it has no row), or with no organisation one row for each
--    organisation that has a waiting or sending row or a row finished in the
--    last 24 hours. The finished counts cover the last 24 hours; with
--    p_batch every count covers p_org's rows of that batch, whenever they
--    finished. A batch with no organisation returns no row, so no caller
--    reads another organisation's batch by its id.
-- ---------------------------------------------------------------------------
create or replace function public.mail_outbox_summary(p_org uuid default null, p_batch uuid default null)
returns table (
  organization_id   uuid,
  pending           integer,
  on_hold           integer,
  sending           integer,
  oldest_pending_at timestamptz,
  hold_ends_at      timestamptz,
  sent              integer,
  failed            integer,
  unconfirmed       integer,
  expired           integer,
  cancelled         integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select p_org,
         (count(*) filter (where o.status = 'pending' and (o.not_before is null or o.not_before <= now())))::integer,
         (count(*) filter (where o.status = 'pending' and o.not_before > now()))::integer,
         (count(*) filter (where o.status = 'sending'))::integer,
         min(o.created_at) filter (where o.status = 'pending'),
         max(o.not_before) filter (where o.status = 'pending' and o.not_before > now()),
         (count(*) filter (where o.status = 'sent'
                             and (p_batch is not null or o.finished_at >= now() - interval '24 hours')))::integer,
         (count(*) filter (where o.status = 'failed'
                             and (p_batch is not null or o.finished_at >= now() - interval '24 hours')))::integer,
         (count(*) filter (where o.status = 'unconfirmed'
                             and (p_batch is not null or o.finished_at >= now() - interval '24 hours')))::integer,
         (count(*) filter (where o.status = 'expired'
                             and (p_batch is not null or o.finished_at >= now() - interval '24 hours')))::integer,
         (count(*) filter (where o.status = 'cancelled'
                             and (p_batch is not null or o.finished_at >= now() - interval '24 hours')))::integer
    from public.mail_outbox o
   where p_org is not null and o.organization_id = p_org
     and (p_batch is null or o.batch_id = p_batch)
  having p_org is not null
  union all
  select o.organization_id,
         (count(*) filter (where o.status = 'pending' and (o.not_before is null or o.not_before <= now())))::integer,
         (count(*) filter (where o.status = 'pending' and o.not_before > now()))::integer,
         (count(*) filter (where o.status = 'sending'))::integer,
         min(o.created_at) filter (where o.status = 'pending'),
         max(o.not_before) filter (where o.status = 'pending' and o.not_before > now()),
         (count(*) filter (where o.status = 'sent' and o.finished_at >= now() - interval '24 hours'))::integer,
         (count(*) filter (where o.status = 'failed' and o.finished_at >= now() - interval '24 hours'))::integer,
         (count(*) filter (where o.status = 'unconfirmed' and o.finished_at >= now() - interval '24 hours'))::integer,
         (count(*) filter (where o.status = 'expired' and o.finished_at >= now() - interval '24 hours'))::integer,
         (count(*) filter (where o.status = 'cancelled' and o.finished_at >= now() - interval '24 hours'))::integer
    from public.mail_outbox o
   where p_org is null and p_batch is null
   group by o.organization_id
  having count(*) filter (where o.status in ('pending', 'sending')
                             or o.finished_at >= now() - interval '24 hours') > 0
   order by 1;
$$;

comment on function public.mail_outbox_summary(uuid, uuid) is
  'Waiting, held, sending and finished counts of the mail waiting list for one organisation, for each organisation with rows, or for one organisation''s batch. Read-only. Ids, times and numbers. Service role only.';

revoke all on function public.mail_outbox_summary(uuid, uuid) from public, anon, authenticated;
grant execute on function public.mail_outbox_summary(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 5. After-checks (catalogue reads plus one call of mail_outbox_summary; a
--    failure undoes the whole file). They hold on a table that has rows.
-- ---------------------------------------------------------------------------
do $$
declare
  v_rel   oid := to_regclass('public.mail_outbox');
  v_bad   text;
  v_def   text;
  v_count integer;
  r       record;
begin
  -- the columns, their types, nullability and order
  select string_agg(format('%s %s%s', a.attname, format_type(a.atttypid, a.atttypmod),
                           case when a.attnotnull then ' not null' else '' end), ', ' order by a.attnum)
    into v_bad
    from pg_attribute a
   where a.attrelid = v_rel and a.attnum > 0 and not a.attisdropped;
  if v_bad is distinct from
     'id uuid not null, organization_id uuid not null, event_type text not null, '
     || 'to_user_id uuid not null, to_address text, payload jsonb, dedupe_key text, '
     || 'batch_id uuid, status text not null, error_code text, '
     || 'created_at timestamp with time zone not null, '
     || 'expires_at timestamp with time zone not null, '
     || 'locked_until timestamp with time zone, not_before timestamp with time zone, '
     || 'finished_at timestamp with time zone' then
    raise exception '0118 after-check: public.mail_outbox has unexpected columns: %', v_bad;
  end if;

  -- the column defaults, as printed (a table of this name that was already
  -- there with the right columns keeps its own defaults through `if not
  -- exists`, so they are read here, not assumed)
  select string_agg(format('%s=%s', a.attname, pg_get_expr(d.adbin, d.adrelid)), ', ' order by a.attnum)
    into v_bad
    from pg_attrdef d
    join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
   where d.adrelid = v_rel;
  if v_bad is distinct from
     'id=gen_random_uuid(), status=''pending''::text, created_at=now(), '
     || 'expires_at=(now() + ''24:00:00''::interval)' then
    raise exception '0118 after-check: public.mail_outbox has unexpected column defaults: %', coalesce(v_bad, 'none');
  end if;

  -- the primary key and the two cascading foreign keys
  if (select string_agg(a.attname, ', ')
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
       where c.conrelid = v_rel and c.contype = 'p') is distinct from 'id' then
    raise exception '0118 after-check: the primary key of public.mail_outbox is not (id)';
  end if;
  select string_agg(format('%s->%s %s', a.attname, c.confrelid::regclass::text, c.confdeltype), ', ' order by a.attname)
    into v_bad
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
   where c.conrelid = v_rel and c.contype = 'f';
  if v_bad is distinct from 'organization_id->organizations c, to_user_id->auth.users c'
     and v_bad is distinct from 'organization_id->public.organizations c, to_user_id->auth.users c' then
    raise exception '0118 after-check: the foreign keys of public.mail_outbox read %', coalesce(v_bad, 'none');
  end if;
  if (select count(*) from pg_constraint c where c.conrelid = v_rel and c.contype in ('u', 'x', 't')) <> 0 then
    raise exception '0118 after-check: public.mail_outbox has an unexpected unique, exclusion or trigger constraint';
  end if;

  -- the four checks, each by name and by what it reads. Compared as facts
  -- of the catalogue and the literals it holds, not as one printed text, so
  -- that another server version's way of printing them does not roll a
  -- sound paste back.
  select string_agg(c.conname::text, ', ' order by c.conname) into v_bad
    from pg_constraint c where c.conrelid = v_rel and c.contype = 'c';
  if v_bad is distinct from
     'mail_outbox_event_type_check, mail_outbox_live_has_address, mail_outbox_no_credential, mail_outbox_status_check' then
    raise exception '0118 after-check: the checks of public.mail_outbox are %', coalesce(v_bad, 'none');
  end if;
  for r in
    select c.conname::text as name, pg_get_constraintdef(c.oid) as def,
           (select string_agg(a.attname::text, ', ' order by a.attname)
              from pg_attribute a where a.attrelid = c.conrelid and a.attnum = any (c.conkey)) as cols,
           (select count(*) from regexp_matches(pg_get_constraintdef(c.oid), '''[a-z_]+''', 'g')) as literals
      from pg_constraint c where c.conrelid = v_rel and c.contype = 'c'
  loop
    if r.name = 'mail_outbox_event_type_check' then
      if r.cols is distinct from 'event_type' or r.literals <> 12
         or exists (select 1 from unnest(array['asset_assignment', 'asset_unassignment', 'asset_update',
                                               'path_assignment', 'path_unassignment', 'asset_completion',
                                               'path_completion', 'journey_completion', 'asset_reminder',
                                               'journey_nudge', 'journey_escalation', 'custom_broadcast']) e(w)
                     where position('''' || e.w || '''' in r.def) = 0)
         or r.def ~* '(password_reset|magic_link|account_creation|account_invite)'
         or r.def !~* '\mevent_type\M' or r.def !~* '\many\M' then
        raise exception '0118 after-check: mail_outbox_event_type_check reads %', r.def;
      end if;
    elsif r.name = 'mail_outbox_status_check' then
      if r.cols is distinct from 'status' or r.literals <> 7
         or exists (select 1 from unnest(array['pending', 'sending', 'sent', 'failed', 'unconfirmed',
                                               'expired', 'cancelled']) e(w)
                     where position('''' || e.w || '''' in r.def) = 0)
         or r.def !~* '\many\M' then
        raise exception '0118 after-check: mail_outbox_status_check reads %', r.def;
      end if;
    elsif r.name = 'mail_outbox_no_credential' then
      if r.cols is distinct from 'payload' or r.literals <> 3
         or position('''context''' in r.def) = 0 or position('''password''' in r.def) = 0
         or position('''otp_code''' in r.def) = 0 or position('?|' in r.def) = 0
         or r.def !~* '\mnot\M' or r.def !~* 'is null' then
        raise exception '0118 after-check: mail_outbox_no_credential reads %', r.def;
      end if;
    elsif r.name = 'mail_outbox_live_has_address' then
      if r.cols is distinct from 'payload, status, to_address' or r.literals <> 2
         or position('''pending''' in r.def) = 0 or position('''sending''' in r.def) = 0
         or r.def !~* 'to_address is not null' or r.def !~* 'payload is not null' then
        raise exception '0118 after-check: mail_outbox_live_has_address reads %', r.def;
      end if;
    end if;
  end loop;

  -- the indexes: the primary key and the three of this file, each a plain
  -- btree on its columns; the key's index unique and not partial
  select count(*) into v_count from pg_index i where i.indrelid = v_rel;
  if v_count <> 4 then
    raise exception '0118 after-check: % indexes on public.mail_outbox, expected 4', v_count;
  end if;
  for r in
    select x.name, x.uniq, x.keys
      from (values ('mail_outbox_pkey', true, 'id'),
                   ('mail_outbox_dedupe_idx', true, 'organization_id, dedupe_key'),
                   ('mail_outbox_due_idx', false, 'status, created_at'),
                   ('mail_outbox_batch_idx', false, 'organization_id, batch_id')) as x(name, uniq, keys)
  loop
    if not exists (
         select 1
           from pg_index i
           join pg_class ic on ic.oid = i.indexrelid
           join pg_am am on am.oid = ic.relam
          where i.indexrelid = to_regclass('public.' || r.name)
            and i.indrelid = v_rel and am.amname = 'btree' and i.indisunique = r.uniq
            and i.indpred is null and i.indexprs is null
            and (select string_agg(a.attname || case when (i.indoption[k.n - 1] & 1) = 1 then ' desc' else '' end, ', ' order by k.n)
                   from unnest(i.indkey::int2[]) with ordinality as k(attnum, n)
                   join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum) = r.keys) then
      raise exception '0118 after-check: % is not a % btree index on public.mail_outbox (%) with no predicate (%)',
        r.name, case when r.uniq then 'unique' else 'plain' end, r.keys,
        coalesce(pg_get_indexdef(to_regclass('public.' || r.name)), 'missing');
    end if;
  end loop;

  -- row level security on, one deny-all policy for all commands
  if not (select relrowsecurity from pg_class where oid = v_rel) then
    raise exception '0118 after-check: row level security is off on public.mail_outbox';
  end if;
  select count(*) into v_count from pg_policy where polrelid = v_rel;
  if v_count <> 1 then
    raise exception '0118 after-check: % policies on public.mail_outbox, expected 1', v_count;
  end if;
  if not exists (
    select 1 from pg_policy
     where polrelid = v_rel
       and polcmd = '*' and polpermissive
       and pg_get_expr(polqual, polrelid) = 'false'
       and pg_get_expr(polwithcheck, polrelid) = 'false') then
    raise exception '0118 after-check: the policy on public.mail_outbox is not a deny-all for all commands';
  end if;

  -- the privilege matrix (A2): no row expected
  select string_agg(x.rol || ' ' || p.priv, ', ')
    into v_bad
    from (values ('anon'), ('authenticated'), ('service_role')) as x(rol)
   cross join (values ('select'), ('insert'), ('update'), ('delete'),
                      ('truncate'), ('references'), ('trigger')) as p(priv)
   where has_table_privilege(x.rol, v_rel, p.priv)
         is distinct from (x.rol = 'service_role' and p.priv in ('select', 'insert', 'update'));
  if v_bad is not null then
    raise exception '0118 after-check: privileges on public.mail_outbox differ from the expectation: %', v_bad;
  end if;
  -- nothing granted to PUBLIC, and no column privilege for anyone
  if exists (
    select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
     where c.oid = v_rel and x.grantee = 0)
  or exists (
    select 1 from pg_attribute a
     where a.attrelid = v_rel and a.attnum > 0 and a.attacl is not null) then
    raise exception '0118 after-check: a privilege on public.mail_outbox is granted to PUBLIC or on a column';
  end if;

  -- the functions (A4): each once, its signature and result, run with the
  -- caller's rights, an empty search_path; execute for service_role only
  for r in
    select x.name, x.args, x.result,
           (select count(*) from pg_proc p
             where p.pronamespace = 'public'::regnamespace and p.proname = x.name) as n,
           p.oid, p.prokind, p.prosecdef, p.proconfig,
           pg_get_function_identity_arguments(p.oid) as got_args,
           pg_get_function_result(p.oid) as got_result
      from (values
        ('mail_outbox_claim', 'p_limit integer, p_org uuid', 'jsonb'),
        ('mail_outbox_finish', 'p_results jsonb, p_hold_org uuid, p_hold_minutes integer', 'jsonb'),
        ('mail_outbox_summary', 'p_org uuid, p_batch uuid',
         'TABLE(organization_id uuid, pending integer, on_hold integer, sending integer, '
         'oldest_pending_at timestamp with time zone, hold_ends_at timestamp with time zone, '
         'sent integer, failed integer, unconfirmed integer, expired integer, cancelled integer)')
      ) as x(name, args, result)
      left join pg_proc p on p.pronamespace = 'public'::regnamespace and p.proname = x.name
  loop
    if r.n <> 1 or r.got_args is distinct from r.args or r.got_result is distinct from r.result
       or r.prokind is distinct from 'f' then
      raise exception '0118 after-check: public.% is not once with (%) returns % (found %: (%) returns %)',
        r.name, r.args, r.result, r.n, r.got_args, r.got_result;
    end if;
    if r.prosecdef or r.proconfig is distinct from array['search_path=""'] then
      raise exception '0118 after-check: public.% does not run with the caller''s rights and an empty search_path (%)', r.name, r.proconfig;
    end if;
    if has_function_privilege('anon', r.oid, 'execute')
       or has_function_privilege('authenticated', r.oid, 'execute')
       or not has_function_privilege('service_role', r.oid, 'execute')
       or exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                   where p.oid = r.oid and x.grantee = 0) then
      raise exception '0118 after-check: execute on public.% is not service_role''s alone', r.name;
    end if;
  end loop;

  -- the summary answers (on any table, empty or not)
  perform count(*) from public.mail_outbox_summary(null, null);
end
$$;

notify pgrst, 'reload schema';

commit;
