-- scripts/migration-rehearsal/assert-0118-seeded.sql
-- Scenario 0118-repaste, after 0118's second paste (and again after
-- assert-0118.sql): the eight rows seed-0118.sql committed are all still
-- there, unchanged in every column, as the digest it kept reads them; and
-- the summary, called as the service role, counts them. Read-only; one
-- transaction ending in ROLLBACK.
begin;

do $$
declare
  v_was record;
  v_now record;
begin
  select n, digest into v_was from seed_0118_digest;
  select count(*) as n, md5(string_agg(to_jsonb(o)::text, '|' order by o.id)) as digest
    into v_now from public.mail_outbox o;
  if v_now.n <> 8 or v_was.n <> 8 or v_now.digest is distinct from v_was.digest then
    raise exception 'assert-0118-seeded: the seeded rows changed (% rows, digest % then %)', v_now.n, v_was.digest, v_now.digest;
  end if;
end
$$;

grant usage on schema public to service_role;
set local role service_role;
do $$
declare
  got text;
begin
  select format('%s %s %s %s %s %s %s %s', s.pending, s.on_hold, s.sending, s.sent, s.failed, s.unconfirmed, s.expired, s.cancelled)
    into got from public.mail_outbox_summary('00000000-0000-0000-0000-0118d000000a', null) s;
  if got is distinct from '1 1 1 1 1 1 1 1' then
    raise exception 'assert-0118-seeded: the summary of the seeded organisation reads % (expected one of each)', got;
  end if;
end
$$;
reset role;

rollback;
