-- scripts/migration-rehearsal/assert-0118.sql
-- Run after 0118's pastes in every 0118 scenario (and again after its
-- reverse and a later paste, where the scenario has them). It checks what
-- 0118_mail_outbox.sql, the tenant mail waiting list, should leave behind
-- and how its three functions behave:
--   (1) shape: the columns, defaults, keys, checks and indexes as printed
--       here (the paste's own after-checks read them as catalogue facts);
--       comments on the table, three columns and three functions, none with
--       an '@'
--   (2) rights: on the table service_role may select, insert and update and
--       nothing more; anon, authenticated and PUBLIC get nothing; only
--       service_role executes the functions
--   (3) the rights at work (42501 expected): anon and authenticated can't
--       read, write or call anything here; service_role can't delete or
--       truncate, while it queues, claims, finishes and reads the summary;
--       with select and insert lent to authenticated, the false policy still
--       shows no row and blocks an insert
--   (4) checks: a credential event (password reset, sign-in link, account
--       creation, invitation) and a context holding password or otp_code
--       are refused (23514); a waiting or sending row needs its address and
--       payload; unknown status, organisation or user are refused
--   (5) keys: the same key twice in one organisation is refused (23505),
--       in another organisation it is not, and null keys never conflict
--   (6) the claim: p_limit outside 1 to 8 refused (22023); the organisation
--       whose oldest waiting mail is oldest; at most p_limit rows, oldest
--       first, marked sending for 5 minutes; its answer's keys and counts
--   (7) the sweep: a claim never finished past its lock ends unconfirmed and
--       a waiting row past its life ends expired, each with one failed log
--       row carrying its fixed error, its event, recipient, address and the
--       payload's log subject and context; address and payload emptied; an
--       expired row's key is free again; a second claim sweeps nothing again
--   (8) the finish: sent, failed, unconfirmed and cancelled end a row and
--       write the log row given (with the row's address); retry waits again
--       with no log row; a row not sending is skipped; cancelled frees the
--       key; a bad entry is refused (22023) and changes nothing
--   (9) the hold: capped at 60 minutes and at least 1; a scheduled claim
--       skips held rows, a named claim does not; a retry and a hold in one
--       finish leave that row held
--   (10) reminders: a cron reminder (on tried) writes its state on sent,
--       failed and unconfirmed and keeps its key; a manager's (on sent)
--       writes it on sent only, and ended failed frees its key so the same
--       key can be queued again; a reminder for a deleted course writes
--       nothing, frees its key and does not fail; the sweep writes the state
--       of an on-tried row it ends unconfirmed and frees the key of an
--       on-sent one; two rows of one learner and course, a deleted course or
--       a payload that cannot be read in one sweep never make it raise; a
--       reminder missing a value (no on, or on tried and no count), its
--       course still there, writes no state and frees its key, whether the
--       finish ends it failed or the sweep ends it unconfirmed
--   (11) completion notices: where public.completion_notices exists, a
--       notice row finished sent stamps sent_at once, a second finish leaves
--       the stamp, and failed or expired stamps nothing; without the table a
--       notice row finishes like any other and nothing is stamped
--   (12) the summary: with a batch and no organisation, no row; with both,
--       only that organisation's rows of that batch; its numbers, the
--       24-hour window, one row of zeros for an organisation with no row
--   (13) removing the recipient or the organisation removes its rows
-- Rows already in the table (a seeded scenario) are set aside at the start
-- (deleted inside this transaction) so that every count below is the
-- assertion's own. "Now" is the transaction's now(), which every function
-- reads too, so times are compared exactly. Fixture ids end in 0118a….
-- One transaction ending in ROLLBACK; a failure raises 'assert-0118: (n)
-- ...'. PGlite runs as postgres (the owner).
begin;

-- ---------------------------------------------------------------------------
-- (1) columns, defaults, keys, checks, indexes, comments
-- ---------------------------------------------------------------------------
do $$
declare
  v text;
begin
  select string_agg(format('%s %s%s', a.attname, format_type(a.atttypid, a.atttypmod),
                           case when a.attnotnull then ' not null' else '' end), ', ' order by a.attnum)
    into v from pg_attribute a
   where a.attrelid = 'public.mail_outbox'::regclass and a.attnum > 0 and not a.attisdropped;
  if v is distinct from
     'id uuid not null, organization_id uuid not null, event_type text not null, to_user_id uuid not null, '
     'to_address text, payload jsonb, dedupe_key text, batch_id uuid, status text not null, error_code text, '
     'created_at timestamp with time zone not null, expires_at timestamp with time zone not null, '
     'locked_until timestamp with time zone, not_before timestamp with time zone, finished_at timestamp with time zone' then
    raise exception 'assert-0118: (1) columns: %', v;
  end if;

  set local intervalstyle = 'postgres';
  select string_agg(format('%s=%s', a.attname, pg_get_expr(d.adbin, d.adrelid)), ', ' order by a.attnum)
    into v
    from pg_attrdef d
    join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
   where d.adrelid = 'public.mail_outbox'::regclass;
  if v is distinct from 'id=gen_random_uuid(), status=''pending''::text, created_at=now(), expires_at=(now() + ''24:00:00''::interval)' then
    raise exception 'assert-0118: (1) defaults: %', v;
  end if;

  select string_agg(c.conname || ': ' || pg_get_constraintdef(c.oid), ' | ' order by c.conname)
    into v from pg_constraint c
   where c.conrelid = 'public.mail_outbox'::regclass and c.contype in ('c', 'p', 'f', 'u', 'x', 't');
  if v is distinct from
     'mail_outbox_event_type_check: CHECK ((event_type = ANY (ARRAY[''asset_assignment''::text, ''asset_unassignment''::text, '
     '''asset_update''::text, ''path_assignment''::text, ''path_unassignment''::text, ''asset_completion''::text, '
     '''path_completion''::text, ''journey_completion''::text, ''asset_reminder''::text, ''journey_nudge''::text, '
     '''journey_escalation''::text, ''custom_broadcast''::text]))) | '
     'mail_outbox_live_has_address: CHECK (((status <> ALL (ARRAY[''pending''::text, ''sending''::text])) OR '
     '((to_address IS NOT NULL) AND (payload IS NOT NULL)))) | '
     'mail_outbox_no_credential: CHECK (((payload IS NULL) OR (NOT COALESCE(((payload -> ''context''::text) ?| '
     'ARRAY[''password''::text, ''otp_code''::text]), false)))) | '
     'mail_outbox_organization_id_fkey: FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE | '
     'mail_outbox_pkey: PRIMARY KEY (id) | '
     'mail_outbox_status_check: CHECK ((status = ANY (ARRAY[''pending''::text, ''sending''::text, ''sent''::text, '
     '''failed''::text, ''unconfirmed''::text, ''expired''::text, ''cancelled''::text]))) | '
     'mail_outbox_to_user_id_fkey: FOREIGN KEY (to_user_id) REFERENCES auth.users(id) ON DELETE CASCADE' then
    raise exception 'assert-0118: (1) constraints: %', v;
  end if;

  select string_agg(pg_get_indexdef(i.indexrelid), ' | ' order by i.indexrelid::regclass::text)
    into v from pg_index i where i.indrelid = 'public.mail_outbox'::regclass;
  if v is distinct from
     'CREATE INDEX mail_outbox_batch_idx ON public.mail_outbox USING btree (organization_id, batch_id) | '
     'CREATE UNIQUE INDEX mail_outbox_dedupe_idx ON public.mail_outbox USING btree (organization_id, dedupe_key) | '
     'CREATE INDEX mail_outbox_due_idx ON public.mail_outbox USING btree (status, created_at) | '
     'CREATE UNIQUE INDEX mail_outbox_pkey ON public.mail_outbox USING btree (id)' then
    raise exception 'assert-0118: (1) indexes: %', v;
  end if;

  select string_agg(x.what, ', ')
    into v
    from (values
      ('mail_outbox', obj_description('public.mail_outbox'::regclass, 'pg_class')),
      ('payload', col_description('public.mail_outbox'::regclass,
         (select attnum from pg_attribute where attrelid = 'public.mail_outbox'::regclass and attname = 'payload'))),
      ('dedupe_key', col_description('public.mail_outbox'::regclass,
         (select attnum from pg_attribute where attrelid = 'public.mail_outbox'::regclass and attname = 'dedupe_key'))),
      ('not_before', col_description('public.mail_outbox'::regclass,
         (select attnum from pg_attribute where attrelid = 'public.mail_outbox'::regclass and attname = 'not_before'))),
      ('mail_outbox_claim', obj_description('public.mail_outbox_claim(integer, uuid)'::regprocedure, 'pg_proc')),
      ('mail_outbox_finish', obj_description('public.mail_outbox_finish(jsonb, uuid, integer)'::regprocedure, 'pg_proc')),
      ('mail_outbox_summary', obj_description('public.mail_outbox_summary(uuid, uuid)'::regprocedure, 'pg_proc'))
    ) as x(what, txt)
   where x.txt is null or x.txt ~ '@';
  if v is not null then
    raise exception 'assert-0118: (1) a comment is missing or holds an address: %', v;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (2) the privilege matrix
-- ---------------------------------------------------------------------------
do $$
declare
  bad text[] := '{}';
  m record;
begin
  for m in
    select r.rol, p.priv
    from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(priv)
    where has_table_privilege(r.rol, 'public.mail_outbox', p.priv)
          is distinct from (r.rol = 'service_role' and p.priv in ('select', 'insert', 'update'))
  loop
    bad := bad || format('mail_outbox: %s %s differs from the expectation', m.rol, m.priv);
  end loop;
  for m in
    select f.fn, r.rol
    from (values ('public.mail_outbox_claim(integer, uuid)'), ('public.mail_outbox_finish(jsonb, uuid, integer)'),
                 ('public.mail_outbox_summary(uuid, uuid)')) as f(fn)
    cross join (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
    where has_function_privilege(r.rol, f.fn, 'execute') is distinct from (r.rol = 'service_role')
  loop
    bad := bad || format('%s: execute for %s differs from the expectation', m.fn, m.rol);
  end loop;
  if exists (
    select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
     where c.oid = 'public.mail_outbox'::regclass and x.grantee = 0)
  or exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
     where p.oid in ('public.mail_outbox_claim(integer, uuid)'::regprocedure,
                     'public.mail_outbox_finish(jsonb, uuid, integer)'::regprocedure,
                     'public.mail_outbox_summary(uuid, uuid)'::regprocedure)
       and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege'::text;
  end if;
  if exists (select 1 from pg_proc
              where oid in ('public.mail_outbox_claim(integer, uuid)'::regprocedure,
                            'public.mail_outbox_finish(jsonb, uuid, integer)'::regprocedure,
                            'public.mail_outbox_summary(uuid, uuid)'::regprocedure)
                and (prosecdef or proconfig is distinct from array['search_path=""'])) then
    bad := bad || 'a function runs with its owner''s rights or another search_path'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0118: (2) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- The fixture, as postgres. Rows already in the table are set aside for this
-- transaction (the rollback brings them back), so every count below is ours.
delete from public.mail_outbox;
insert into auth.users (id, email)
values ('00000000-0000-0000-0000-0118a0000101', 'u1-0118@example.test'),
       ('00000000-0000-0000-0000-0118a0000102', 'u2-0118@example.test'),
       ('00000000-0000-0000-0000-0118a0000103', 'u3-0118@example.test'),
       ('00000000-0000-0000-0000-0118a0000104', 'u4-0118@example.test'),
       ('00000000-0000-0000-0000-0118a0000105', 'u5-0118@example.test'),
       ('00000000-0000-0000-0000-0118a0000106', 'u6-0118@example.test');
insert into public.organizations (id, name, slug)
values ('00000000-0000-0000-0000-0118a000000a', 'Org 0118 A', 'org-0118-a'),
       ('00000000-0000-0000-0000-0118a000000b', 'Org 0118 B', 'org-0118-b'),
       ('00000000-0000-0000-0000-0118a000000c', 'Org 0118 C', 'org-0118-c');
insert into public.courses (id, organization_id, title, slug)
values ('00000000-0000-0000-0000-0118a0000c01', '00000000-0000-0000-0000-0118a000000a', 'Course 0118 one', 'course-0118-one'),
       ('00000000-0000-0000-0000-0118a0000c02', '00000000-0000-0000-0000-0118a000000a', 'Course 0118 two', 'course-0118-two');
grant usage on schema public to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- (3) the roles, in a savepoint
-- ---------------------------------------------------------------------------
savepoint s3;
insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, dedupe_key)
values ('00000000-0000-0000-0000-0118a000000a', 'custom_broadcast', '00000000-0000-0000-0000-0118a0000101',
        'u1-0118@example.test', '{"context": {}}', 'batch:s3:u1');

set local role service_role;
do $$
declare
  got  text;
  stmt text;
  v    jsonb;
begin
  if current_user <> 'service_role' then
    raise exception 'assert-0118: (3) running as % (expected service_role)', current_user;
  end if;
  insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, dedupe_key)
  values ('00000000-0000-0000-0000-0118a000000a', 'asset_assignment', '00000000-0000-0000-0000-0118a0000102',
          'u2-0118@example.test', '{"context": {}}', 'batch:s3:u2');
  update public.mail_outbox set error_code = null where dedupe_key = 'batch:s3:u2';
  if (select count(*) from public.mail_outbox) <> 2 then
    raise exception 'assert-0118: (3) service_role does not read the rows';
  end if;
  v := public.mail_outbox_claim(4, '00000000-0000-0000-0000-0118a000000a');
  if jsonb_array_length(v -> 'rows') <> 2 then
    raise exception 'assert-0118: (3) service_role''s claim took % rows (expected 2)', jsonb_array_length(v -> 'rows');
  end if;
  v := public.mail_outbox_finish(jsonb_build_array(
         jsonb_build_object('id', v -> 'rows' -> 0 ->> 'id', 'outcome', 'retry'),
         jsonb_build_object('id', v -> 'rows' -> 1 ->> 'id', 'outcome', 'retry')));
  if v ->> 'retried' <> '2' then
    raise exception 'assert-0118: (3) service_role''s finish answered %', v;
  end if;
  perform count(*) from public.mail_outbox_summary('00000000-0000-0000-0000-0118a000000a', null);
  foreach stmt in array array['delete from public.mail_outbox', 'truncate public.mail_outbox'] loop
    got := 'no error';
    begin
      execute stmt;
    exception when others then
      got := sqlstate;
    end;
    if got <> '42501' then
      raise exception 'assert-0118: (3) service_role: % → % (expected 42501)', stmt, got;
    end if;
  end loop;
end
$$;
reset role;

do $$
declare
  got  text;
  stmt text;
  rol  text;
begin
  foreach rol in array array['authenticated', 'anon'] loop
    execute format('set local role %I', rol);
    foreach stmt in array array[
      'select count(*) from public.mail_outbox',
      'insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload) values '
        || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000103'', '
        || '''u3-0118@example.test'', ''{}'')',
      'update public.mail_outbox set error_code = ''x''',
      'delete from public.mail_outbox',
      'select public.mail_outbox_claim(4)',
      'select public.mail_outbox_claim(4, ''00000000-0000-0000-0000-0118a000000a'')',
      'select public.mail_outbox_finish(''[]''::jsonb)',
      'select count(*) from public.mail_outbox_summary(null, null)',
      'select count(*) from public.mail_outbox_summary(''00000000-0000-0000-0000-0118a000000a'', null)'
    ] loop
      got := 'no error';
      begin
        execute stmt;
      exception when others then
        got := sqlstate;
      end;
      if got <> '42501' then
        raise exception 'assert-0118: (3) %: % → % (expected 42501)', rol, left(stmt, 80), got;
      end if;
    end loop;
    reset role;
  end loop;
end
$$;

-- the policy alone: a role that holds the table privileges still reads no
-- row and cannot insert one
grant select, insert on public.mail_outbox to authenticated;
set local role authenticated;
do $$
declare
  got text;
begin
  if (select count(*) from public.mail_outbox) <> 0 then
    raise exception 'assert-0118: (3) authenticated with select granted reads rows (expected none: the policy is false)';
  end if;
  got := 'no error';
  begin
    insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload)
    values ('00000000-0000-0000-0000-0118a000000a', 'asset_update', '00000000-0000-0000-0000-0118a0000103',
            'u3-0118@example.test', '{}');
  exception when others then
    got := sqlstate;
  end;
  if got <> '42501' then
    raise exception 'assert-0118: (3) authenticated with insert granted: an insert → % (expected 42501 from the policy)', got;
  end if;
end
$$;
reset role;
rollback to savepoint s3;

-- ---------------------------------------------------------------------------
-- (4) the checks and (5) the keys, as postgres
-- ---------------------------------------------------------------------------
do $$
declare
  got  text;
  pair text[];
  ins  text := 'insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, dedupe_key, status) values ';
begin
  foreach pair slice 1 in array array[
    -- the four credential events
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''password_reset'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', null, ''pending'')', '23514'],
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''magic_link'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', null, ''pending'')', '23514'],
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''account_creation'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', null, ''pending'')', '23514'],
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''account_invite'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', null, ''pending'')', '23514'],
    -- a credential in the render's values
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{"context": {"password": "x"}}'', null, ''pending'')', '23514'],
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{"context": {"otp_code": "1"}}'', null, ''pending'')', '23514'],
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{"context": {"learner_name": "x"}}'', null, ''pending'')', 'ok'],
    -- a live row has its address and its payload; an ended one need not
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', null, ''{}'', null, ''pending'')', '23514'],
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', null, null, ''sending'')', '23514'],
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', null, null, null, ''sent'')', 'ok'],
    -- unknown status, organisation and user
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', null, ''queued'')', '23514'],
    array[ins || '(''00000000-0000-0000-0000-0118a00000ff'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', null, ''pending'')', '23503'],
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a00001ff'', ''a@example.test'', ''{}'', null, ''pending'')', '23503'],
    -- every queue event is admitted
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''journey_completion'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', null, ''pending'')', 'ok'],
    array[ins || '(''00000000-0000-0000-0000-0118a000000a'', ''journey_escalation'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', null, ''pending'')', 'ok']
  ] loop
    got := 'ok';
    begin
      execute pair[1];
      raise exception using errcode = 'R0118', message = 'assert-0118: undo';
    exception when others then
      got := case when sqlstate = 'R0118' then 'ok' else sqlstate end;
    end;
    if got <> pair[2] then
      raise exception 'assert-0118: (4) % → % (expected %)', right(pair[1], 160), got, pair[2];
    end if;
  end loop;

  -- (5) one key per organisation; another organisation may hold it; null
  -- keys never conflict
  execute ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', ''k5'', ''pending'')';
  got := 'ok';
  begin
    execute ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000102'', ''b@example.test'', ''{}'', ''k5'', ''pending'')';
  exception when others then
    got := sqlstate;
  end;
  if got <> '23505' then
    raise exception 'assert-0118: (5) the same key twice in one organisation → % (expected 23505)', got;
  end if;
  execute ins || '(''00000000-0000-0000-0000-0118a000000b'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', ''k5'', ''pending'')';
  execute ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', null, ''pending'')';
  execute ins || '(''00000000-0000-0000-0000-0118a000000a'', ''asset_update'', ''00000000-0000-0000-0000-0118a0000101'', ''a@example.test'', ''{}'', null, ''pending'')';
  -- an insert that skips a duplicate, as the Data API asks for it
  insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, dedupe_key)
  values ('00000000-0000-0000-0000-0118a000000a', 'asset_update', '00000000-0000-0000-0000-0118a0000103', 'c@example.test', '{}', 'k5'),
         ('00000000-0000-0000-0000-0118a000000a', 'asset_update', '00000000-0000-0000-0000-0118a0000103', 'c@example.test', '{}', 'k5b')
  on conflict (organization_id, dedupe_key) do nothing;
  if (select count(*) from public.mail_outbox) <> 5 then
    raise exception 'assert-0118: (5) % rows after the key cases (expected 5)', (select count(*) from public.mail_outbox);
  end if;
  delete from public.mail_outbox;
end
$$;

-- ---------------------------------------------------------------------------
-- (6) to (9): the claim, the sweep, the finish and the hold, as service_role
-- ---------------------------------------------------------------------------
savepoint s6;
-- rows of the fixture, made as postgres with times the functions read:
-- org B's oldest waiting mail is older than org A's
insert into public.mail_outbox (id, organization_id, event_type, to_user_id, to_address, payload, dedupe_key, batch_id, created_at)
values
  ('00000000-0000-0000-0000-0118a0006a01', '00000000-0000-0000-0000-0118a000000a', 'custom_broadcast', '00000000-0000-0000-0000-0118a0000101', 'u1-0118@example.test',
   '{"context": {"learner_name": "U1"}, "log": {"subject": "S A1", "context": {"learner_name": "U1"}}}', 'batch:0118a:u1', '00000000-0000-0000-0000-0118a000b001', now() - interval '50 minutes'),
  ('00000000-0000-0000-0000-0118a0006a02', '00000000-0000-0000-0000-0118a000000a', 'custom_broadcast', '00000000-0000-0000-0000-0118a0000102', 'u2-0118@example.test',
   '{"context": {"learner_name": "U2"}, "log": {"subject": "S A2", "context": {"learner_name": "U2"}}}', 'batch:0118a:u2', '00000000-0000-0000-0000-0118a000b001', now() - interval '40 minutes'),
  ('00000000-0000-0000-0000-0118a0006a03', '00000000-0000-0000-0000-0118a000000a', 'custom_broadcast', '00000000-0000-0000-0000-0118a0000103', 'u3-0118@example.test',
   '{"context": {"learner_name": "U3"}, "log": {"subject": "S A3", "context": {"learner_name": "U3"}}}', 'batch:0118a:u3', '00000000-0000-0000-0000-0118a000b001', now() - interval '30 minutes'),
  ('00000000-0000-0000-0000-0118a0006a04', '00000000-0000-0000-0000-0118a000000a', 'custom_broadcast', '00000000-0000-0000-0000-0118a0000104', 'u4-0118@example.test',
   '{"context": {"learner_name": "U4"}, "log": {"subject": "S A4", "context": {"learner_name": "U4"}}}', 'batch:0118a:u4', '00000000-0000-0000-0000-0118a000b001', now() - interval '20 minutes'),
  ('00000000-0000-0000-0000-0118a0006b01', '00000000-0000-0000-0000-0118a000000b', 'asset_assignment', '00000000-0000-0000-0000-0118a0000105', 'u5-0118@example.test',
   '{"context": {"learner_name": "U5"}, "log": {"subject": "S B1", "context": {"learner_name": "U5"}}}', 'batch:0118b:u5', null, now() - interval '90 minutes'),
  ('00000000-0000-0000-0000-0118a0006b02', '00000000-0000-0000-0000-0118a000000b', 'asset_assignment', '00000000-0000-0000-0000-0118a0000106', 'u6-0118@example.test',
   '{"context": {"learner_name": "U6"}, "log": {"subject": "S B2", "context": {"learner_name": "U6"}}}', 'batch:0118b:u6', null, now() - interval '80 minutes');
-- one claim never finished whose lock has passed, and one waiting row past
-- its life, both in org C
insert into public.mail_outbox (id, organization_id, event_type, to_user_id, to_address, payload, dedupe_key, status, locked_until, created_at, expires_at)
values
  ('00000000-0000-0000-0000-0118a0006c01', '00000000-0000-0000-0000-0118a000000c', 'asset_update', '00000000-0000-0000-0000-0118a0000101', 'u1-0118@example.test',
   '{"context": {"learner_name": "U1"}, "log": {"subject": "S C1", "context": {"learner_name": "U1", "course_name": "C"}}}', 'batch:0118c:u1', 'sending', now() - interval '1 minute',
   now() - interval '2 hours', now() + interval '22 hours'),
  ('00000000-0000-0000-0000-0118a0006c02', '00000000-0000-0000-0000-0118a000000c', 'path_assignment', '00000000-0000-0000-0000-0118a0000102', 'u2-0118@example.test',
   '{"context": {"learner_name": "U2"}, "log": {"subject": "S C2", "context": {"learner_name": "U2"}}}', 'batch:0118c:u2', 'pending', null,
   now() - interval '25 hours', now() - interval '1 hour');

set local role service_role;
do $$
declare
  v   jsonb;
  w   jsonb;
  r   record;
  got text;
  n   integer;
begin
  -- (6) p_limit outside 1 to 8
  foreach got in array array['0', '9', 'null'] loop
    begin
      execute format('select public.mail_outbox_claim(%s)', got);
      raise exception 'assert-0118: (6) mail_outbox_claim(%) answered (expected 22023)', got;
    exception when sqlstate '22023' then
      null;
    end;
  end loop;

  -- (6) and (7): the first scheduled claim sweeps org C's two rows, then
  -- claims org B (its oldest waiting mail is oldest): both its rows
  v := public.mail_outbox_claim(4);
  if v ->> 'org' is distinct from '00000000-0000-0000-0000-0118a000000b'
     or jsonb_array_length(v -> 'rows') <> 2
     or v -> 'rows' -> 0 ->> 'id' <> '00000000-0000-0000-0000-0118a0006b01'
     or v -> 'rows' -> 1 ->> 'id' <> '00000000-0000-0000-0000-0118a0006b02'
     or (v ->> 'workable')::int <> 4 or (v ->> 'on_hold')::int <> 0
     or v -> 'swept' <> '{"unconfirmed": 1, "expired": 1}'::jsonb then
    raise exception 'assert-0118: (6) the first claim answered %', v;
  end if;
  if (select array_agg(k order by k) from jsonb_object_keys(v) k) <> array['on_hold', 'org', 'rows', 'swept', 'workable']
     or (select array_agg(k order by k) from jsonb_object_keys(v -> 'rows' -> 0) k)
        <> array['batch_id', 'created_at', 'dedupe_key', 'event_type', 'id', 'payload', 'to_address', 'to_user_id']
     or v -> 'rows' -> 0 ->> 'to_address' <> 'u5-0118@example.test'
     or v -> 'rows' -> 0 ->> 'dedupe_key' <> 'batch:0118b:u5'
     or v -> 'rows' -> 0 -> 'payload' -> 'log' ->> 'subject' <> 'S B1' then
    raise exception 'assert-0118: (6) the claim''s answer is not in its shape: %', v;
  end if;
  select count(*) filter (where status = 'sending' and locked_until = now() + interval '5 minutes')::int as n into r
    from public.mail_outbox where organization_id = '00000000-0000-0000-0000-0118a000000b';
  if r.n <> 2 then
    raise exception 'assert-0118: (6) org B''s rows are not both sending until now() + 5 minutes';
  end if;

  -- (7) the swept rows: unconfirmed (key kept) and expired (key freed),
  -- each with one failed log row from its values as read
  select * into r from public.mail_outbox where id = '00000000-0000-0000-0000-0118a0006c01';
  if r.status <> 'unconfirmed' or r.error_code <> 'queue_unconfirmed' or r.finished_at <> now()
     or r.to_address is not null or r.payload is not null or r.locked_until is not null
     or r.dedupe_key is distinct from 'batch:0118c:u1' then
    raise exception 'assert-0118: (7) the claim past its lock reads % % % (expected unconfirmed, emptied, key kept)', r.status, r.error_code, r.dedupe_key;
  end if;
  select * into r from public.mail_outbox where id = '00000000-0000-0000-0000-0118a0006c02';
  if r.status <> 'expired' or r.error_code <> 'queue_expired' or r.finished_at <> now()
     or r.to_address is not null or r.payload is not null or r.dedupe_key is not null then
    raise exception 'assert-0118: (7) the row past its life reads % % % (expected expired, emptied, key freed)', r.status, r.error_code, r.dedupe_key;
  end if;
end
$$;
reset role;

-- the log rows the sweep wrote (notification_log is read as postgres)
do $$
declare
  r record;
begin
  if (select count(*) from public.notification_log where organization_id = '00000000-0000-0000-0000-0118a000000c') <> 2 then
    raise exception 'assert-0118: (7) % log rows for org C (expected 2)',
      (select count(*) from public.notification_log where organization_id = '00000000-0000-0000-0000-0118a000000c');
  end if;
  select * into r from public.notification_log
   where organization_id = '00000000-0000-0000-0000-0118a000000c' and error = 'queue_unconfirmed';
  if not found or r.status <> 'failed' or r.event_type <> 'asset_update' or r.channel <> 'email'
     or r.to_user_id <> '00000000-0000-0000-0000-0118a0000101' or r.to_address <> 'u1-0118@example.test'
     or r.subject is distinct from 'S C1'
     or r.context is distinct from '{"learner_name": "U1", "course_name": "C"}'::jsonb then
    raise exception 'assert-0118: (7) the unconfirmed row''s log row: %', r;
  end if;
  select * into r from public.notification_log
   where organization_id = '00000000-0000-0000-0000-0118a000000c' and error = 'queue_expired';
  if not found or r.status <> 'failed' or r.event_type <> 'path_assignment'
     or r.to_user_id <> '00000000-0000-0000-0000-0118a0000102' or r.to_address <> 'u2-0118@example.test'
     or r.subject is distinct from 'S C2' then
    raise exception 'assert-0118: (7) the expired row''s log row: %', r;
  end if;
  -- the expired row's key is free again
  insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, dedupe_key, created_at)
  values ('00000000-0000-0000-0000-0118a000000c', 'path_assignment', '00000000-0000-0000-0000-0118a0000102',
          'u2-0118@example.test', '{"context": {}}', 'batch:0118c:u2', now() - interval '10 minutes');
end
$$;

set local role service_role;
do $$
declare
  v   jsonb;
  r   record;
  got text;
begin
  -- (8) a bad entry is refused before any row changes
  foreach got in array array[
    '[{"id": "00000000-0000-0000-0000-0118a0006b01", "outcome": "sent"}, {"id": "00000000-0000-0000-0000-0118a0006b02", "outcome": "delivered"}]',
    '[{"id": "not-a-uuid", "outcome": "sent"}]',
    '[{"id": "00000000-0000-0000-0000-0118a0006b01", "outcome": "sent", "log": {"status": "queued"}}]',
    '[{"id": "00000000-0000-0000-0000-0118a0006b01", "outcome": "sent", "log": "sent"}]',
    '["00000000-0000-0000-0000-0118a0006b01"]',
    '{"id": "00000000-0000-0000-0000-0118a0006b01", "outcome": "sent"}'
  ] loop
    begin
      perform public.mail_outbox_finish(got::jsonb);
      raise exception 'assert-0118: (8) mail_outbox_finish(%) answered (expected 22023)', got;
    exception when sqlstate '22023' then
      null;
    end;
  end loop;
  if (select count(*) from public.mail_outbox where organization_id = '00000000-0000-0000-0000-0118a000000b' and status = 'sending') <> 2 then
    raise exception 'assert-0118: (8) a refused finish changed a row';
  end if;

  -- (8) org B: b01 sent with its log row, b02 handed back with retry and no
  -- log row; an unknown id and a row not sending are skipped. With a hold
  -- on org B of 500 minutes, capped at 60: the retried row is held too.
  v := public.mail_outbox_finish(jsonb_build_array(
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a0006b01', 'outcome', 'sent',
                            'log', jsonb_build_object('status', 'sent', 'error', null, 'subject', 'Hello B1',
                                                      'context', jsonb_build_object('learner_name', 'U5'))),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a0006b02', 'outcome', 'retry'),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a0006fff', 'outcome', 'sent'),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a0006c01', 'outcome', 'sent')),
       '00000000-0000-0000-0000-0118a000000b', 500);
  if v <> '{"finished": 1, "retried": 1, "skipped": 2}'::jsonb then
    raise exception 'assert-0118: (8) the finish answered % (expected finished 1, retried 1, skipped 2)', v;
  end if;
  select * into r from public.mail_outbox where id = '00000000-0000-0000-0000-0118a0006b01';
  if r.status <> 'sent' or r.finished_at <> now() or r.to_address is not null or r.payload is not null
     or r.locked_until is not null or r.dedupe_key is distinct from 'batch:0118b:u5' or r.error_code is not null then
    raise exception 'assert-0118: (8) the sent row: %', r;
  end if;
  select * into r from public.mail_outbox where id = '00000000-0000-0000-0000-0118a0006b02';
  if r.status <> 'pending' or r.locked_until is not null or r.to_address is null or r.payload is null
     or r.not_before <> now() + interval '60 minutes' then
    raise exception 'assert-0118: (9) the retried row: % % % (expected waiting, held until now() + 60 minutes)', r.status, r.locked_until, r.not_before;
  end if;
  if (select status from public.mail_outbox where id = '00000000-0000-0000-0000-0118a0006c01') <> 'unconfirmed' then
    raise exception 'assert-0118: (8) a finish changed a row that was not sending';
  end if;

  -- (9) a scheduled claim skips org B, which is held, and takes org A, whose
  -- oldest waiting mail (50 minutes) is older than org C's (10 minutes)
  v := public.mail_outbox_claim(2);
  if v ->> 'org' <> '00000000-0000-0000-0000-0118a000000a' or jsonb_array_length(v -> 'rows') <> 2
     or v -> 'rows' -> 0 ->> 'id' <> '00000000-0000-0000-0000-0118a0006a01'
     or v -> 'rows' -> 1 ->> 'id' <> '00000000-0000-0000-0000-0118a0006a02'
     or (v ->> 'workable')::int <> 3 or (v ->> 'on_hold')::int <> 1
     or v -> 'swept' <> '{"unconfirmed": 0, "expired": 0}'::jsonb then
    raise exception 'assert-0118: (9) the scheduled claim with org B held answered %', v;
  end if;
  -- a named claim takes a held organisation's rows
  v := public.mail_outbox_claim(4, '00000000-0000-0000-0000-0118a000000b');
  if v ->> 'org' <> '00000000-0000-0000-0000-0118a000000b' or jsonb_array_length(v -> 'rows') <> 1
     or v -> 'rows' -> 0 ->> 'id' <> '00000000-0000-0000-0000-0118a0006b02' then
    raise exception 'assert-0118: (9) the named claim of held org B answered %', v;
  end if;

  -- (8) failed, unconfirmed and cancelled; cancelled frees its key
  v := public.mail_outbox_finish(jsonb_build_array(
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a0006a01', 'outcome', 'failed', 'error_code', 'rejected',
                            'log', jsonb_build_object('status', 'failed', 'error', 'rejected: mailbox unknown', 'subject', 'Hello A1')),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a0006a02', 'outcome', 'unconfirmed', 'error_code', 'timeout',
                            'log', jsonb_build_object('status', 'failed', 'error', 'timeout', 'subject', 'Hello A2')),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a0006b02', 'outcome', 'cancelled', 'error_code', 'not_member')));
  if v <> '{"finished": 3, "retried": 0, "skipped": 0}'::jsonb then
    raise exception 'assert-0118: (8) the second finish answered %', v;
  end if;
  select string_agg(format('%s %s %s %s', right(id::text, 4), status, error_code, coalesce(dedupe_key, '-')), ', ' order by id)
    into got from public.mail_outbox
   where id in ('00000000-0000-0000-0000-0118a0006a01', '00000000-0000-0000-0000-0118a0006a02', '00000000-0000-0000-0000-0118a0006b02');
  if got <> '6a01 failed rejected batch:0118a:u1, 6a02 unconfirmed timeout batch:0118a:u2, 6b02 cancelled not_member -' then
    raise exception 'assert-0118: (8) after failed, unconfirmed and cancelled: %', got;
  end if;
  if exists (select 1 from public.mail_outbox
              where id in ('00000000-0000-0000-0000-0118a0006a01', '00000000-0000-0000-0000-0118a0006a02', '00000000-0000-0000-0000-0118a0006b02')
                and (to_address is not null or payload is not null or finished_at <> now())) then
    raise exception 'assert-0118: (8) an ended row kept its address or payload';
  end if;
  -- the cancelled row's key is free; the failed row's is not
  insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, dedupe_key)
  values ('00000000-0000-0000-0000-0118a000000b', 'asset_assignment', '00000000-0000-0000-0000-0118a0000106',
          'u6-0118@example.test', '{"context": {}}', 'batch:0118b:u6');
  got := 'ok';
  begin
    insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, dedupe_key)
    values ('00000000-0000-0000-0000-0118a000000a', 'custom_broadcast', '00000000-0000-0000-0000-0118a0000101',
            'u1-0118@example.test', '{"context": {}}', 'batch:0118a:u1');
  exception when others then
    got := sqlstate;
  end;
  if got <> '23505' then
    raise exception 'assert-0118: (8) the failed row''s key → % (expected 23505: kept)', got;
  end if;

  -- (9) the hold's floor: a hold of 0 minutes is 1 minute
  perform public.mail_outbox_finish('[]'::jsonb, '00000000-0000-0000-0000-0118a000000b', 0);
  if (select not_before from public.mail_outbox where dedupe_key = 'batch:0118b:u6' and status = 'pending')
     <> now() + interval '1 minute' then
    raise exception 'assert-0118: (9) a hold of 0 minutes is not 1 minute';
  end if;
end
$$;
reset role;

-- the log rows the finishes wrote, as postgres: sent, failed and unconfirmed
-- with the address the row held; none for retry or cancelled
do $$
declare
  got text;
begin
  select string_agg(format('%s %s %s %s %s', l.to_address, l.status, coalesce(l.error, '-'), l.subject, coalesce(l.context::text, '-')), ' | '
                    order by l.to_address)
    into got
    from public.notification_log l
   where l.organization_id in ('00000000-0000-0000-0000-0118a000000a', '00000000-0000-0000-0000-0118a000000b');
  if got is distinct from
     'u1-0118@example.test failed rejected: mailbox unknown Hello A1 - | '
     'u2-0118@example.test failed timeout Hello A2 - | '
     'u5-0118@example.test sent - Hello B1 {"learner_name": "U5"}' then
    raise exception 'assert-0118: (8) the finishes'' log rows: %', got;
  end if;
end
$$;
rollback to savepoint s6;

-- ---------------------------------------------------------------------------
-- (10) reminders and (11) completion notices, as service_role
-- ---------------------------------------------------------------------------
savepoint s10;
-- the cron's reminders (on tried), a manager's (on sent) and one with no on
-- (a007, its course there); course c02 is removed after its row is queued
insert into public.mail_outbox (id, organization_id, event_type, to_user_id, to_address, payload, dedupe_key, created_at)
select x.id::uuid, '00000000-0000-0000-0000-0118a000000a', 'asset_reminder', x.uid::uuid, x.addr,
       jsonb_build_object('context', jsonb_build_object('course_name', 'C'),
                          'log', jsonb_build_object('subject', 'Reminder', 'context', jsonb_build_object('course_name', 'C')),
                          'reminder', jsonb_strip_nulls(jsonb_build_object('course_id', x.course, 'first_assigned_at', '2026-11-01T09:00:00.000Z',
                                                                           'nudge_count', x.nudges, 'on', x.on_word))),
       x.k, now() - x.age
  from (values
    ('00000000-0000-0000-0000-0118a000a001', '00000000-0000-0000-0000-0118a0000101', 'u1-0118@example.test', '00000000-0000-0000-0000-0118a0000c01', 3, 'tried', 'reminder:u1:c01:never', interval '60 minutes'),
    ('00000000-0000-0000-0000-0118a000a002', '00000000-0000-0000-0000-0118a0000102', 'u2-0118@example.test', '00000000-0000-0000-0000-0118a0000c01', 1, 'tried', 'reminder:u2:c01:never', interval '59 minutes'),
    ('00000000-0000-0000-0000-0118a000a003', '00000000-0000-0000-0000-0118a0000103', 'u3-0118@example.test', '00000000-0000-0000-0000-0118a0000c01', 1, 'sent',  'reminder:u3:c01:never', interval '58 minutes'),
    ('00000000-0000-0000-0000-0118a000a004', '00000000-0000-0000-0000-0118a0000104', 'u4-0118@example.test', '00000000-0000-0000-0000-0118a0000c01', 2, 'sent',  'reminder:u4:c01:never', interval '57 minutes'),
    ('00000000-0000-0000-0000-0118a000a005', '00000000-0000-0000-0000-0118a0000105', 'u5-0118@example.test', '00000000-0000-0000-0000-0118a0000c02', 1, 'tried', 'reminder:u5:c02:never', interval '56 minutes'),
    ('00000000-0000-0000-0000-0118a000a006', '00000000-0000-0000-0000-0118a0000106', 'u6-0118@example.test', '00000000-0000-0000-0000-0118a0000c01', 1, 'tried', 'reminder:u6:c01:never', interval '55 minutes'),
    ('00000000-0000-0000-0000-0118a000a007', '00000000-0000-0000-0000-0118a0000105', 'u5-0118@example.test', '00000000-0000-0000-0000-0118a0000c01', 1, null,    'reminder:u5:c01:never', interval '54 minutes')
  ) as x(id, uid, addr, course, nudges, on_word, k, age);
-- u2 already has a state row, which the finish overwrites
insert into public.reminder_state (user_id, course_id, organization_id, first_assigned_at, last_nudge_at, nudge_count)
values ('00000000-0000-0000-0000-0118a0000102', '00000000-0000-0000-0000-0118a0000c01', '00000000-0000-0000-0000-0118a000000a',
        '2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z', 0);
delete from public.courses where id = '00000000-0000-0000-0000-0118a0000c02';

set local role service_role;
do $$
declare
  v   jsonb;
  got text;
begin
  v := public.mail_outbox_claim(8, '00000000-0000-0000-0000-0118a000000a');
  if jsonb_array_length(v -> 'rows') <> 7 then
    raise exception 'assert-0118: (10) the claim took % reminders (expected 7)', jsonb_array_length(v -> 'rows');
  end if;
  if (select count(*) from public.mail_outbox
       where id = '00000000-0000-0000-0000-0118a000a007' and status = 'sending'
         and (payload -> 'reminder') ? 'nudge_count' and not ((payload -> 'reminder') ? 'on')) <> 1 then
    raise exception 'assert-0118: (10) a007 is not a claimed reminder with a count and no on';
  end if;
  -- a001 cron sent; a002 cron failed; a006 cron unconfirmed; a003 manager
  -- failed; a004 manager sent; a005 cron sent for a removed course; a007
  -- (no on, its course there) failed
  v := public.mail_outbox_finish(jsonb_build_array(
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a000a001', 'outcome', 'sent', 'log', jsonb_build_object('status', 'sent', 'subject', 'R')),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a000a002', 'outcome', 'failed', 'error_code', 'rejected', 'log', jsonb_build_object('status', 'failed', 'error', 'rejected', 'subject', 'R')),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a000a006', 'outcome', 'unconfirmed', 'error_code', 'timeout', 'log', jsonb_build_object('status', 'failed', 'error', 'timeout', 'subject', 'R')),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a000a003', 'outcome', 'failed', 'error_code', 'rejected', 'log', jsonb_build_object('status', 'failed', 'error', 'rejected', 'subject', 'R')),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a000a004', 'outcome', 'sent', 'log', jsonb_build_object('status', 'sent', 'subject', 'R')),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a000a005', 'outcome', 'sent', 'log', jsonb_build_object('status', 'sent', 'subject', 'R')),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a000a007', 'outcome', 'failed', 'error_code', 'rejected', 'log', jsonb_build_object('status', 'failed', 'error', 'rejected', 'subject', 'R'))));
  if v <> '{"finished": 7, "retried": 0, "skipped": 0}'::jsonb then
    raise exception 'assert-0118: (10) the reminders'' finish answered %', v;
  end if;

  -- the state: written for a001, a002, a006 (cron) and a004 (manager, sent),
  -- each with the payload's first_assigned_at and count, now and not stopped;
  -- none for a007 (u5 on c01: no on)
  select string_agg(format('%s %s %s %s %s', right(s.user_id::text, 3), s.first_assigned_at = '2026-11-01T09:00:00Z',
                           s.last_nudge_at = now(), s.nudge_count, s.stopped), ', ' order by s.user_id)
    into got from public.reminder_state s
   where s.organization_id = '00000000-0000-0000-0000-0118a000000a';
  if got is distinct from '101 t t 3 f, 102 t t 1 f, 104 t t 2 f, 106 t t 1 f' then
    raise exception 'assert-0118: (10) reminder_state after the finish: %', got;
  end if;
  -- the keys: kept where the state was written, freed where it was not
  select string_agg(format('%s %s %s', right(id::text, 4), status, coalesce(dedupe_key, '-')), ', ' order by id)
    into got from public.mail_outbox where event_type = 'asset_reminder';
  if got is distinct from
     'a001 sent reminder:u1:c01:never, a002 failed reminder:u2:c01:never, a003 failed -, '
     'a004 sent reminder:u4:c01:never, a005 sent -, a006 unconfirmed reminder:u6:c01:never, '
     'a007 failed -' then
    raise exception 'assert-0118: (10) the reminders'' keys: %', got;
  end if;
  -- the manager's failed reminder and the one with no on may be queued again
  -- with the same key; the cron's failed one may not
  insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, dedupe_key)
  values ('00000000-0000-0000-0000-0118a000000a', 'asset_reminder', '00000000-0000-0000-0000-0118a0000103',
          'u3-0118@example.test', '{"context": {}}', 'reminder:u3:c01:never');
  insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, dedupe_key)
  values ('00000000-0000-0000-0000-0118a000000a', 'asset_reminder', '00000000-0000-0000-0000-0118a0000105',
          'u5-0118@example.test', '{"context": {}}', 'reminder:u5:c01:never');
  got := 'ok';
  begin
    insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, dedupe_key)
    values ('00000000-0000-0000-0000-0118a000000a', 'asset_reminder', '00000000-0000-0000-0000-0118a0000102',
            'u2-0118@example.test', '{"context": {}}', 'reminder:u2:c01:never');
  exception when others then
    got := sqlstate;
  end;
  if got <> '23505' then
    raise exception 'assert-0118: (10) the cron''s failed reminder''s key → % (expected 23505: kept)', got;
  end if;
end
$$;
reset role;

-- the sweep's reminders, as postgres: claims past their lock, on tried and
-- on sent, a removed course, two rows of one learner and course, a payload
-- that cannot be read, and two with a value missing while their course is
-- there (b107 no on, b108 on tried and no count)
delete from public.mail_outbox;
delete from public.reminder_state where organization_id = '00000000-0000-0000-0000-0118a000000a';
insert into public.mail_outbox (id, organization_id, event_type, to_user_id, to_address, payload, dedupe_key, status, locked_until)
select x.id::uuid, '00000000-0000-0000-0000-0118a000000a', 'asset_reminder', x.uid::uuid, x.addr,
       jsonb_build_object('context', jsonb_build_object('course_name', 'C'),
                          'log', jsonb_build_object('subject', 'Reminder'),
                          'reminder', x.reminder),
       x.k, 'sending', now() - x.age
  from (values
    ('00000000-0000-0000-0000-0118a000b101', '00000000-0000-0000-0000-0118a0000101', 'u1-0118@example.test',
     '{"course_id": "00000000-0000-0000-0000-0118a0000c01", "first_assigned_at": "2026-11-01T09:00:00Z", "nudge_count": 4, "on": "tried"}'::jsonb,
     'reminder:u1:c01:a', interval '3 minutes'),
    ('00000000-0000-0000-0000-0118a000b102', '00000000-0000-0000-0000-0118a0000102', 'u2-0118@example.test',
     '{"course_id": "00000000-0000-0000-0000-0118a0000c01", "first_assigned_at": "2026-11-01T09:00:00Z", "nudge_count": 2, "on": "sent"}'::jsonb,
     'reminder:u2:c01:a', interval '3 minutes'),
    ('00000000-0000-0000-0000-0118a000b103', '00000000-0000-0000-0000-0118a0000103', 'u3-0118@example.test',
     '{"course_id": "00000000-0000-0000-0000-0118a0000c02", "first_assigned_at": "2026-11-01T09:00:00Z", "nudge_count": 2, "on": "tried"}'::jsonb,
     'reminder:u3:c02:a', interval '3 minutes'),
    ('00000000-0000-0000-0000-0118a000b104', '00000000-0000-0000-0000-0118a0000104', 'u4-0118@example.test',
     '{"course_id": "00000000-0000-0000-0000-0118a0000c01", "first_assigned_at": "2026-11-01T09:00:00Z", "nudge_count": 5, "on": "tried"}'::jsonb,
     'reminder:u4:c01:a', interval '3 minutes'),
    ('00000000-0000-0000-0000-0118a000b105', '00000000-0000-0000-0000-0118a0000104', 'u4-0118@example.test',
     '{"course_id": "00000000-0000-0000-0000-0118a0000c01", "first_assigned_at": "2026-11-01T09:00:00Z", "nudge_count": 6, "on": "tried"}'::jsonb,
     'reminder:u4:c01:b', interval '2 minutes'),
    ('00000000-0000-0000-0000-0118a000b106', '00000000-0000-0000-0000-0118a0000105', 'u5-0118@example.test',
     '{"course_id": "not a course", "first_assigned_at": "yesterday", "nudge_count": "many", "on": "tried"}'::jsonb,
     'reminder:u5:x:a', interval '3 minutes'),
    ('00000000-0000-0000-0000-0118a000b107', '00000000-0000-0000-0000-0118a0000106', 'u6-0118@example.test',
     '{"course_id": "00000000-0000-0000-0000-0118a0000c01", "first_assigned_at": "2026-11-01T09:00:00Z", "nudge_count": 3}'::jsonb,
     'reminder:u6:c01:a', interval '3 minutes'),
    ('00000000-0000-0000-0000-0118a000b108', '00000000-0000-0000-0000-0118a0000103', 'u3-0118@example.test',
     '{"course_id": "00000000-0000-0000-0000-0118a0000c01", "first_assigned_at": "2026-11-01T09:00:00Z", "on": "tried"}'::jsonb,
     'reminder:u3:c01:a', interval '3 minutes')
  ) as x(id, uid, addr, reminder, k, age);

set local role service_role;
do $$
declare
  v   jsonb;
  got text;
begin
  v := public.mail_outbox_claim(1);
  if v -> 'swept' <> '{"unconfirmed": 8, "expired": 0}'::jsonb or jsonb_array_length(v -> 'rows') <> 0 then
    raise exception 'assert-0118: (10) the sweep of the reminders answered %', v;
  end if;
  select string_agg(format('%s %s %s', right(id::text, 4), status, coalesce(dedupe_key, '-')), ', ' order by id)
    into got from public.mail_outbox;
  if got is distinct from
     'b101 unconfirmed reminder:u1:c01:a, b102 unconfirmed -, b103 unconfirmed -, '
     'b104 unconfirmed reminder:u4:c01:a, b105 unconfirmed reminder:u4:c01:b, b106 unconfirmed -, '
     'b107 unconfirmed -, b108 unconfirmed -' then
    raise exception 'assert-0118: (10) the swept reminders'' keys: %', got;
  end if;
  -- the state: u1 (on tried) and u4 once (the oldest of its two rows); not
  -- u2 (on sent), u3 (course removed; on c01 no count), u5 (its values
  -- cannot be read) or u6 (no on)
  select string_agg(format('%s %s %s', right(s.user_id::text, 3), s.nudge_count, s.last_nudge_at = now()), ', ' order by s.user_id)
    into got from public.reminder_state s
   where s.organization_id = '00000000-0000-0000-0000-0118a000000a';
  if got is distinct from '101 4 t, 104 5 t' then
    raise exception 'assert-0118: (10) reminder_state after the sweep: %', got;
  end if;
  -- the keys of the on-sent row and of the two with a value missing are
  -- free again
  insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, dedupe_key)
  values ('00000000-0000-0000-0000-0118a000000a', 'asset_reminder', '00000000-0000-0000-0000-0118a0000102',
          'u2-0118@example.test', '{"context": {}}', 'reminder:u2:c01:a'),
         ('00000000-0000-0000-0000-0118a000000a', 'asset_reminder', '00000000-0000-0000-0000-0118a0000106',
          'u6-0118@example.test', '{"context": {}}', 'reminder:u6:c01:a'),
         ('00000000-0000-0000-0000-0118a000000a', 'asset_reminder', '00000000-0000-0000-0000-0118a0000103',
          'u3-0118@example.test', '{"context": {}}', 'reminder:u3:c01:a');
end
$$;
reset role;
do $$
begin
  if (select count(*) from public.notification_log
       where organization_id = '00000000-0000-0000-0000-0118a000000a' and error = 'queue_unconfirmed'
         and event_type = 'asset_reminder' and status = 'failed' and subject = 'Reminder') <> 8 then
    raise exception 'assert-0118: (10) the swept reminders have % log rows (expected 8)',
      (select count(*) from public.notification_log
        where organization_id = '00000000-0000-0000-0000-0118a000000a' and error = 'queue_unconfirmed');
  end if;
end
$$;

-- (11) completion notices
delete from public.mail_outbox;
do $$
begin
  if to_regclass('public.completion_notices') is not null then
    execute $q$
      insert into public.completion_notices (id, organization_id, user_id, product_kind, instance_id, event_type)
      values ('00000000-0000-0000-0000-0118a000e001', '00000000-0000-0000-0000-0118a000000a', '00000000-0000-0000-0000-0118a0000101',
              'individual', '00000000-0000-0000-0000-0118a0000c01', 'asset_completion'),
             ('00000000-0000-0000-0000-0118a000e002', '00000000-0000-0000-0000-0118a000000a', '00000000-0000-0000-0000-0118a0000102',
              'individual', '00000000-0000-0000-0000-0118a0000c01', 'asset_completion'),
             ('00000000-0000-0000-0000-0118a000e003', '00000000-0000-0000-0000-0118a000000a', '00000000-0000-0000-0000-0118a0000103',
              'individual', '00000000-0000-0000-0000-0118a0000c01', 'asset_completion')
    $q$;
  end if;
end
$$;
insert into public.mail_outbox (id, organization_id, event_type, to_user_id, to_address, payload, dedupe_key, created_at, expires_at)
values
  ('00000000-0000-0000-0000-0118a000e101', '00000000-0000-0000-0000-0118a000000a', 'asset_completion', '00000000-0000-0000-0000-0118a0000101',
   'u1-0118@example.test', '{"context": {}}', 'notice:00000000-0000-0000-0000-0118a000e001', now() - interval '3 minutes', now() + interval '23 hours'),
  ('00000000-0000-0000-0000-0118a000e102', '00000000-0000-0000-0000-0118a000000a', 'asset_completion', '00000000-0000-0000-0000-0118a0000102',
   'u2-0118@example.test', '{"context": {}}', 'notice:00000000-0000-0000-0000-0118a000e002', now() - interval '2 minutes', now() + interval '23 hours'),
  ('00000000-0000-0000-0000-0118a000e103', '00000000-0000-0000-0000-0118a000000a', 'asset_completion', '00000000-0000-0000-0000-0118a0000103',
   'u3-0118@example.test', '{"context": {}}', 'notice:00000000-0000-0000-0000-0118a000e003', now() - interval '25 hours', now() - interval '1 hour'),
  ('00000000-0000-0000-0000-0118a000e104', '00000000-0000-0000-0000-0118a000000a', 'asset_completion', '00000000-0000-0000-0000-0118a0000104',
   'u4-0118@example.test', '{"context": {}}', 'attempt:00000000-0000-0000-0000-0118a000e0aa:asset_completion:00000000-0000-0000-0000-0118a0000c01',
   now() - interval '1 minute', now() + interval '23 hours');

set local role service_role;
do $$
declare
  v       jsonb;
  stamped timestamptz;
  present boolean := to_regclass('public.completion_notices') is not null;
begin
  -- the claim expires e103 (its notice stays unstamped), then takes the
  -- other three
  v := public.mail_outbox_claim(4, '00000000-0000-0000-0000-0118a000000a');
  if v -> 'swept' ->> 'expired' <> '1' or jsonb_array_length(v -> 'rows') <> 3 then
    raise exception 'assert-0118: (11) the claim of the completion mail answered %', v;
  end if;
  v := public.mail_outbox_finish(jsonb_build_array(
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a000e101', 'outcome', 'sent', 'log', jsonb_build_object('status', 'sent', 'subject', 'Done')),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a000e102', 'outcome', 'failed', 'error_code', 'rejected',
                            'log', jsonb_build_object('status', 'failed', 'error', 'rejected', 'subject', 'Done')),
         jsonb_build_object('id', '00000000-0000-0000-0000-0118a000e104', 'outcome', 'sent', 'log', jsonb_build_object('status', 'sent', 'subject', 'Done'))));
  if v <> '{"finished": 3, "retried": 0, "skipped": 0}'::jsonb then
    raise exception 'assert-0118: (11) the completion mail''s finish answered % (completion_notices present: %)', v, present;
  end if;
  -- a second finish of the sent row is skipped and leaves the stamp
  v := public.mail_outbox_finish('[{"id": "00000000-0000-0000-0000-0118a000e101", "outcome": "sent"}]'::jsonb);
  if v <> '{"finished": 0, "retried": 0, "skipped": 1}'::jsonb then
    raise exception 'assert-0118: (11) a second finish of the sent notice answered %', v;
  end if;
  if present then
    execute 'select sent_at from public.completion_notices where id = $1' into stamped
      using '00000000-0000-0000-0000-0118a000e001'::uuid;
    if stamped is distinct from now() then
      raise exception 'assert-0118: (11) the sent notice''s sent_at reads % (expected now())', stamped;
    end if;
    if (select count(*) from public.completion_notices
         where id in ('00000000-0000-0000-0000-0118a000e002', '00000000-0000-0000-0000-0118a000e003')
           and sent_at is not null) <> 0 then
      raise exception 'assert-0118: (11) a failed or expired notice was stamped';
    end if;
  end if;
end
$$;
reset role;
do $$
declare
  moved boolean;
begin
  if to_regclass('public.completion_notices') is not null then
    -- a stamp already made is never moved: notice e003, whose first row
    -- expired (freeing its key), is stamped a day ago and queued again
    execute 'update public.completion_notices set sent_at = now() - interval ''1 day'' where id = ''00000000-0000-0000-0000-0118a000e003''';
    insert into public.mail_outbox (id, organization_id, event_type, to_user_id, to_address, payload, dedupe_key, status, locked_until)
    values ('00000000-0000-0000-0000-0118a000e105', '00000000-0000-0000-0000-0118a000000a', 'asset_completion',
            '00000000-0000-0000-0000-0118a0000103', 'u3-0118@example.test', '{"context": {}}',
            'notice:00000000-0000-0000-0000-0118a000e003', 'sending', now() + interval '5 minutes');
    if public.mail_outbox_finish('[{"id": "00000000-0000-0000-0000-0118a000e105", "outcome": "sent"}]'::jsonb)
       <> '{"finished": 1, "retried": 0, "skipped": 0}'::jsonb then
      raise exception 'assert-0118: (11) the finish of a second row of notice e003 did not end it';
    end if;
    execute 'select sent_at <> now() - interval ''1 day'' from public.completion_notices where id = ''00000000-0000-0000-0000-0118a000e003'''
      into moved;
    if moved then
      raise exception 'assert-0118: (11) a stamp already made was moved';
    end if;
  end if;
end
$$;
rollback to savepoint s10;

-- ---------------------------------------------------------------------------
-- (12) the summary, as service_role
-- ---------------------------------------------------------------------------
savepoint s12;
-- org A: batch b001 holds 2 waiting (one held), 1 sending, 1 sent and 1 sent
-- 25 hours ago; outside the batch 1 failed, 1 unconfirmed, 1 expired and 1
-- cancelled now, and 1 failed 25 hours ago. Org B: 1 waiting in batch b001
-- (another organisation's rows of the same batch id). Org C: only a row
-- finished 25 hours ago.
insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload, batch_id, status, created_at, not_before, locked_until, finished_at)
select x.org::uuid, 'custom_broadcast', '00000000-0000-0000-0000-0118a0000101',
       case when x.status in ('pending', 'sending') then 'u1-0118@example.test' end,
       case when x.status in ('pending', 'sending') then '{"context": {}}'::jsonb end,
       x.batch::uuid, x.status, now() - x.age, now() + x.hold, case when x.status = 'sending' then now() + interval '4 minutes' end,
       case when x.status not in ('pending', 'sending') then now() - x.done end
  from (values
    ('00000000-0000-0000-0000-0118a000000a', '00000000-0000-0000-0000-0118a000b001', 'pending',     interval '70 minutes', null::interval,       null::interval),
    ('00000000-0000-0000-0000-0118a000000a', '00000000-0000-0000-0000-0118a000b001', 'pending',     interval '90 minutes', interval '20 minutes', null),
    ('00000000-0000-0000-0000-0118a000000a', '00000000-0000-0000-0000-0118a000b001', 'sending',     interval '95 minutes', null,                 null),
    ('00000000-0000-0000-0000-0118a000000a', '00000000-0000-0000-0000-0118a000b001', 'sent',        interval '2 hours',    null,                 interval '1 hour'),
    ('00000000-0000-0000-0000-0118a000000a', '00000000-0000-0000-0000-0118a000b001', 'sent',        interval '26 hours',   null,                 interval '25 hours'),
    ('00000000-0000-0000-0000-0118a000000a', null,                                   'failed',      interval '2 hours',    null,                 interval '1 hour'),
    ('00000000-0000-0000-0000-0118a000000a', null,                                   'unconfirmed', interval '2 hours',    null,                 interval '1 hour'),
    ('00000000-0000-0000-0000-0118a000000a', null,                                   'expired',     interval '25 hours',   null,                 interval '1 hour'),
    ('00000000-0000-0000-0000-0118a000000a', null,                                   'cancelled',   interval '2 hours',    null,                 interval '1 hour'),
    ('00000000-0000-0000-0000-0118a000000a', null,                                   'failed',      interval '30 hours',   null,                 interval '25 hours'),
    ('00000000-0000-0000-0000-0118a000000b', '00000000-0000-0000-0000-0118a000b001', 'pending',     interval '10 minutes', null,                 null),
    ('00000000-0000-0000-0000-0118a000000c', null,                                   'sent',        interval '30 hours',   null,                 interval '25 hours')
  ) as x(org, batch, status, age, hold, done);

set local role service_role;
do $$
declare
  got text;
begin
  -- a batch with no organisation: no row
  if (select count(*) from public.mail_outbox_summary(null, '00000000-0000-0000-0000-0118a000b001')) <> 0 then
    raise exception 'assert-0118: (12) the summary of a batch with no organisation returned a row';
  end if;
  -- org A without a batch: its live rows, and what finished in 24 hours
  select format('%s %s %s %s %s %s %s %s %s %s %s', right(s.organization_id::text, 1), s.pending, s.on_hold, s.sending,
                s.oldest_pending_at = now() - interval '90 minutes', s.hold_ends_at = now() + interval '20 minutes',
                s.sent, s.failed, s.unconfirmed, s.expired, s.cancelled)
    into got from public.mail_outbox_summary('00000000-0000-0000-0000-0118a000000a', null) s;
  if got is distinct from 'a 1 1 1 t t 1 1 1 1 1' then
    raise exception 'assert-0118: (12) org A''s summary: %', got;
  end if;
  -- org A's batch: only its rows of that batch, whenever they finished
  select string_agg(format('%s %s %s %s %s %s %s %s %s', right(s.organization_id::text, 1), s.pending, s.on_hold, s.sending,
                           s.sent, s.failed, s.unconfirmed, s.expired, s.cancelled), ', ')
    into got from public.mail_outbox_summary('00000000-0000-0000-0000-0118a000000a', '00000000-0000-0000-0000-0118a000b001') s;
  if got is distinct from 'a 1 1 1 2 0 0 0 0' then
    raise exception 'assert-0118: (12) org A''s batch summary: %', got;
  end if;
  -- org B's rows of the same batch id are B's alone
  select string_agg(format('%s %s %s', right(s.organization_id::text, 1), s.pending, s.sent), ', ')
    into got from public.mail_outbox_summary('00000000-0000-0000-0000-0118a000000b', '00000000-0000-0000-0000-0118a000b001') s;
  if got is distinct from 'b 1 0' then
    raise exception 'assert-0118: (12) org B''s batch summary: %', got;
  end if;
  -- an organisation with no row, or another batch: one row of zeros
  select string_agg(format('%s %s %s %s %s %s %s %s %s %s', right(s.organization_id::text, 1), s.pending, s.on_hold, s.sending,
                           coalesce(s.oldest_pending_at::text, '-'), s.sent, s.failed, s.unconfirmed, s.expired, s.cancelled), ', ')
    into got from public.mail_outbox_summary('00000000-0000-0000-0000-0118a00000ff', null) s;
  if got is distinct from 'f 0 0 0 - 0 0 0 0 0' then
    raise exception 'assert-0118: (12) an organisation with no row: %', got;
  end if;
  -- every organisation: A and B, not C (only a row finished 25 hours ago)
  select string_agg(format('%s %s %s', right(s.organization_id::text, 1), s.pending, s.sent), ', ' order by s.organization_id)
    into got from public.mail_outbox_summary(null, null) s;
  if got is distinct from 'a 1 1, b 1 0' then
    raise exception 'assert-0118: (12) the summary of every organisation: %', got;
  end if;
end
$$;
reset role;
rollback to savepoint s12;

-- ---------------------------------------------------------------------------
-- (13) removing the recipient or the organisation removes its rows
-- ---------------------------------------------------------------------------
do $$
begin
  insert into public.mail_outbox (organization_id, event_type, to_user_id, to_address, payload)
  values ('00000000-0000-0000-0000-0118a000000b', 'asset_update', '00000000-0000-0000-0000-0118a0000105', 'u5-0118@example.test', '{}'),
         ('00000000-0000-0000-0000-0118a000000c', 'asset_update', '00000000-0000-0000-0000-0118a0000106', 'u6-0118@example.test', '{}');
  delete from auth.users where id = '00000000-0000-0000-0000-0118a0000105';
  delete from public.organizations where id = '00000000-0000-0000-0000-0118a000000c';
  if (select count(*) from public.mail_outbox) <> 0 then
    raise exception 'assert-0118: (13) % rows outlived their recipient or organisation', (select count(*) from public.mail_outbox);
  end if;
end
$$;

rollback;
