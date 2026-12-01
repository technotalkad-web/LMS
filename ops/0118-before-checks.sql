-- ops/0118-before-checks.sql — the read-only check that runs before (and
-- again after) migration 0118_mail_outbox.sql, the tenant mail waiting
-- list. It only reads: one select over the system catalogue and the
-- privilege functions, no table row. Run it on its own in the SQL editor
-- with the role selector on postgres; never through the Supabase CLI (it
-- points at production).
--
-- WHY. A database built by hand may already hold a table, index or function
-- under a name 0118 wants, but with a different layout. The "if not exists"
-- forms would then skip it and say nothing. This select lists what 0118
-- relies on, and 0118's section 0 tests the same facts in the same way
-- before it creates anything: it stops on every row this select reads as
-- REFUSES (Q1 to Q11).
--
-- WHEN. Each sitting (docs/MIGRATIONS.md) opens with this select on its own,
-- ahead of 0118. After 0118 and ops/0118-after-checks.sql it runs once
-- more; then every row should be ok or info, and Q13 should read pasted.
--
-- READING THE RESULT. Always 13 rows: check_id, item, observed, verdict.
-- Save them all as a file (not a picture). The verdicts:
--   ok       the fact is as 0118 needs it;
--   info     a value written down for the record; it never blocks;
--   REFUSES  0118 will stop on this fact. One REFUSES, or any row that
--            surprises, and nothing gets pasted: the whole export goes to
--            the architect.
-- Output is names, types, privileges and the verdicts; no address, no name
-- of a person and no message text.
--
-- THE ROWS.
--   Q1   public.organizations is a plain table with a uuid id (the waiting
--        list's rows point at it); otherwise REFUSES.
--   Q2   auth.users has a uuid id (each row names its recipient); otherwise
--        REFUSES.
--   Q3   public.notification_log has the ten columns the finishing call and
--        the claim write, each with its type; otherwise REFUSES.
--   Q4   every check on public.notification_log that names status lets
--        'sent' and 'failed' through; otherwise REFUSES.
--   Q5   public.reminder_state has the seven columns a reminder's finish
--        writes, each with its type; otherwise REFUSES.
--   Q6   service_role may select organizations and courses, insert into
--        notification_log, and select, insert and update reminder_state (the
--        functions run with their caller's rights); otherwise REFUSES.
--   Q7   public.completion_notices (0107): not present is info, and a finish
--        stamps nothing until it is; present, it needs sent_at as timestamp
--        with time zone and service_role's select and update, otherwise
--        REFUSES.
--   Q8   public.mail_outbox is missing, or a plain table with 0118's fifteen
--        columns in name, type, not-null and order; otherwise REFUSES.
--   Q9   the functions mail_outbox_claim, mail_outbox_finish and
--        mail_outbox_summary: none, or one of each name with 0118's
--        arguments; a second one of a name, or other arguments: REFUSES.
--   Q10  the index names 0118 creates (mail_outbox_dedupe_idx,
--        mail_outbox_due_idx, mail_outbox_batch_idx): free, or each an index
--        on public.mail_outbox; otherwise REFUSES. The shape of an index of
--        those names on mail_outbox is read by 0118's own after-checks.
--   Q11  the roles anon, authenticated and service_role exist; otherwise
--        REFUSES.
--   Q12  info: whether tenant_mail_status (0114) is there. The code needs it;
--        0118 does not.
--   Q13  info: 0118 pasted (the table and its three functions), not pasted,
--        or partly.
--
-- The rehearsal (scripts/migration-rehearsal, every 0118 scenario) runs
-- exactly the text between the two marker lines below.

-- before-check select: begin
with
  r as (
    select to_regclass('public.organizations')     as org,
           to_regclass('auth.users')                as usr,
           to_regclass('public.notification_log')   as nlog,
           to_regclass('public.reminder_state')     as rstate,
           to_regclass('public.completion_notices') as notices,
           to_regclass('public.mail_outbox')        as outbox),
  cols as (
    select a.attrelid as rel, a.attnum, a.attname::text as name,
           format_type(a.atttypid, a.atttypmod) as typ, a.attnotnull as nn
    from pg_attribute a, r
    where a.attrelid in (r.org, r.usr, r.nlog, r.rstate, r.notices, r.outbox)
      and a.attnum > 0 and not a.attisdropped),
  priv as (
    select x.rel, x.p,
           case when to_regclass(x.rel) is null then null
                else has_table_privilege('service_role', x.rel, x.p) end as ok
    from (values ('public.organizations', 'select'), ('public.courses', 'select'),
                 ('public.notification_log', 'insert'),
                 ('public.reminder_state', 'select'), ('public.reminder_state', 'insert'),
                 ('public.reminder_state', 'update'),
                 ('public.completion_notices', 'select'),
                 ('public.completion_notices', 'update')) as x(rel, p)),
  fns as (
    select p.proname::text as name, pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('mail_outbox_claim', 'mail_outbox_finish', 'mail_outbox_summary')),
  idx as (
    select x.n, to_regclass('public.' || x.n) as i
    from (values ('mail_outbox_dedupe_idx'), ('mail_outbox_due_idx'),
                 ('mail_outbox_batch_idx')) as x(n))
select check_id, item, observed, verdict from (
  select 1 as o, 'Q1' as check_id, 'public.organizations: a plain table, id uuid' as item,
         coalesce((select c.relkind::text from pg_class c, r where c.oid = r.org), 'missing')
           || '; id ' || coalesce((select typ from cols, r where rel = r.org and name = 'id'), 'missing') as observed,
         case when (select c.relkind from pg_class c, r where c.oid = r.org) = 'r'
               and (select typ from cols, r where rel = r.org and name = 'id') = 'uuid'
              then 'ok' else 'REFUSES' end as verdict
  union all
  select 2, 'Q2', 'auth.users: id uuid',
         coalesce((select typ from cols, r where rel = r.usr and name = 'id'), 'missing'),
         case when (select typ from cols, r where rel = r.usr and name = 'id') = 'uuid'
              then 'ok' else 'REFUSES' end
  union all
  select 3, 'Q3', 'public.notification_log: the ten columns a finish writes',
         coalesce((select string_agg(name || ' ' || typ, ', ' order by attnum) from cols, r
                   where rel = r.nlog and name in ('organization_id', 'event_type', 'channel',
                         'to_user_id', 'to_address', 'subject', 'status', 'error', 'context',
                         'sent_at')), 'missing'),
         case when (select count(*) from cols, r where rel = r.nlog and (name, typ) in (
                      ('organization_id', 'uuid'), ('event_type', 'text'), ('channel', 'text'),
                      ('to_user_id', 'uuid'), ('to_address', 'text'), ('subject', 'text'),
                      ('status', 'text'), ('error', 'text'), ('context', 'jsonb'),
                      ('sent_at', 'timestamp with time zone'))) = 10
              then 'ok' else 'REFUSES' end
  union all
  select 4, 'Q4', 'public.notification_log: each check that names status lets sent and failed through',
         coalesce((select string_agg(pg_get_constraintdef(k.oid), ' | ') from pg_constraint k, r
                   where k.conrelid = r.nlog and k.contype = 'c'), 'none'),
         case when exists (select 1 from pg_constraint k, r
                           where k.conrelid = r.nlog and k.contype = 'c'
                             and pg_get_constraintdef(k.oid) like '%status%'
                             and not (pg_get_constraintdef(k.oid) like '%''sent''%'
                                      and pg_get_constraintdef(k.oid) like '%''failed''%'))
              then 'REFUSES' else 'ok' end
  union all
  select 5, 'Q5', 'public.reminder_state: the seven columns a finish writes',
         coalesce((select string_agg(name || ' ' || typ, ', ' order by attnum) from cols, r
                   where rel = r.rstate), 'missing'),
         case when (select count(*) from cols, r where rel = r.rstate and (name, typ) in (
                      ('user_id', 'uuid'), ('course_id', 'uuid'), ('organization_id', 'uuid'),
                      ('first_assigned_at', 'timestamp with time zone'),
                      ('last_nudge_at', 'timestamp with time zone'),
                      ('nudge_count', 'integer'), ('stopped', 'boolean'))) = 7
              then 'ok' else 'REFUSES' end
  union all
  select 6, 'Q6', 'service_role: select organizations and courses, insert notification_log, select, insert and update reminder_state',
         (select string_agg(rel || ' ' || p || ' ' || coalesce(ok::text, 'missing'), ', ')
            from priv where rel <> 'public.completion_notices'),
         case when (select bool_and(coalesce(ok, false)) from priv
                     where rel <> 'public.completion_notices')
              then 'ok' else 'REFUSES' end
  union all
  select 7, 'Q7', 'public.completion_notices (0107): sent_at, and service_role select and update',
         case when (select notices from r) is null then 'not present: a finish stamps nothing until it is'
              else coalesce((select typ from cols, r where rel = r.notices and name = 'sent_at'), 'no sent_at')
                   || '; ' || (select string_agg(p || ' ' || coalesce(ok::text, 'missing'), ', ')
                                 from priv where rel = 'public.completion_notices') end,
         case when (select notices from r) is null then 'info'
              when (select typ from cols, r where rel = r.notices and name = 'sent_at')
                     = 'timestamp with time zone'
               and (select bool_and(coalesce(ok, false)) from priv
                     where rel = 'public.completion_notices')
              then 'ok' else 'REFUSES' end
  union all
  select 8, 'Q8', 'public.mail_outbox: missing, or a plain table with 0118''s fifteen columns in order',
         coalesce((select string_agg(name || ' ' || typ || case when nn then ' not null' else '' end,
                                     ', ' order by attnum)
                     from cols, r where rel = r.outbox), 'missing'),
         case when (select outbox from r) is null then 'ok'
              when (select c.relkind from pg_class c, r where c.oid = r.outbox) = 'r'
               and (select string_agg(name || ' ' || typ || case when nn then ' not null' else '' end,
                                      ', ' order by attnum)
                      from cols, r where rel = r.outbox)
                   = 'id uuid not null, organization_id uuid not null, event_type text not null, '
                     || 'to_user_id uuid not null, to_address text, payload jsonb, dedupe_key text, '
                     || 'batch_id uuid, status text not null, error_code text, '
                     || 'created_at timestamp with time zone not null, '
                     || 'expires_at timestamp with time zone not null, '
                     || 'locked_until timestamp with time zone, not_before timestamp with time zone, '
                     || 'finished_at timestamp with time zone'
              then 'ok' else 'REFUSES' end
  union all
  select 9, 'Q9', 'functions mail_outbox_claim, _finish and _summary: none, or one each with 0118''s arguments',
         coalesce((select string_agg(name || '(' || args || ')', ' | ' order by name) from fns), 'none'),
         case when not exists (select 1 from fns where (name, args) not in (
                                 ('mail_outbox_claim', 'p_limit integer, p_org uuid'),
                                 ('mail_outbox_finish', 'p_results jsonb, p_hold_org uuid, p_hold_minutes integer'),
                                 ('mail_outbox_summary', 'p_org uuid, p_batch uuid')))
               and (select count(*) from fns) = (select count(distinct name) from fns)
              then 'ok' else 'REFUSES' end
  union all
  select 10, 'Q10', 'index names 0118 creates: none, or each on public.mail_outbox',
         coalesce((select string_agg(idx.n || ' on ' || x.indrelid::regclass::text, ', ')
                     from idx join pg_index x on x.indexrelid = idx.i), 'none'),
         case when not exists (select 1 from idx, r
                               where idx.i is not null
                                 and not exists (select 1 from pg_index x
                                                 where x.indexrelid = idx.i and x.indrelid = r.outbox))
              then 'ok' else 'REFUSES' end
  union all
  select 11, 'Q11', 'roles anon, authenticated and service_role exist',
         (select string_agg(rolname::text, ', ' order by rolname) from pg_roles
           where rolname in ('anon', 'authenticated', 'service_role')),
         case when (select count(*) from pg_roles
                     where rolname in ('anon', 'authenticated', 'service_role')) = 3
              then 'ok' else 'REFUSES' end
  union all
  select 12, 'Q12', '0114 (tenant_mail_status): the code needs it; 0118 does not',
         case when to_regprocedure('public.tenant_mail_status(uuid)') is null
              then 'not present' else 'present' end,
         'info'
  union all
  select 13, 'Q13', '0118: pasted, not pasted, or partly',
         case (case when (select outbox from r) is null then 0 else 1 end)
              + (select count(distinct name) from fns)
              when 0 then 'not pasted' when 4 then 'pasted' else 'partly' end,
         'info'
) q order by o;
-- before-check select: end
