-- assert-0109-empty.sql — the production order on a database with no row
-- (ADR 0024 steps 21 and 71), after 0109: the first nightly runs. The
-- Overview's dashboard is empty there, so the aggregate stamps its rows with
-- the time of its refresh and the day it stores is a day of zeros.
--   (1) no organisation: a nightly run answers every entry with no error, the
--       aggregate and the daily table hold no row
--   (2) two organisations, no learner: one nightly run stores four rows for
--       each (individual, path, journey and all, the zero uuid), every count
--       0, dated by the aggregate's refreshed_at
--   (3) a second run the same day: the snapshot answers 0 and no row changes
--   (4) the 15-minute run answers its two entries with no error
-- The file is one transaction that ends in ROLLBACK. Every check raises
-- 'assert-0109-empty: (n) ...' on failure.
begin;

create function pg_temp.nightly() returns text language plpgsql as $$
declare
  res jsonb := public.refresh_report_views();
begin
  return (select format('%s entries, %s with an error, snapshot %s', count(*),
                        count(*) filter (where x ->> 'error' is not null),
                        coalesce(max(x ->> 'rows') filter (where x ->> 'view' = 'product_metrics_snapshot'), 'none'))
            from jsonb_array_elements(res) x);
end
$$;
create function pg_temp.daily() returns text language sql stable as $$
  select format('%s rows, %s organisations, kinds %s, sum %s, %s of another day, %s of another instance', count(*),
                count(distinct p.organization_id), coalesce(string_agg(distinct p.product_kind, ',' order by p.product_kind), '-'),
                coalesce(sum(p.enrolled + p.not_started + p.in_progress + p.completed + p.failed + p.overdue + p.behind
                             + p.unique_learners + p.not_active), 0),
                count(*) filter (where p.snapshot_date is distinct from
                                   (select max((a.refreshed_at at time zone 'UTC')::date) from public.mv_product_dashboard_agg a)),
                count(*) filter (where p.instance_id <> '00000000-0000-0000-0000-000000000000'))
    from public.product_metrics_daily p
$$;

do $$
declare
  bad text[] := '{}';
  got text;
begin
  -- (1)
  if exists (select 1 from public.organizations) or exists (select 1 from public.product_metrics_daily) then
    raise exception 'assert-0109-empty: the database is not empty';
  end if;
  -- the run first, in a statement of its own: a statement that also reads the
  -- aggregate holds it open, so its refresh is refused, and it does not see the
  -- rows the run stores
  got := pg_temp.nightly();
  got := got || '; ' || pg_temp.daily() || '; aggregate ' || (select count(*) from public.mv_product_dashboard_agg);
  if got is distinct from '13 entries, 0 with an error, snapshot 0; 0 rows, 0 organisations, kinds -, sum 0, 0 of another day, '
                          || '0 of another instance; aggregate 0' then
    bad := bad || format('(1) %s', got);
  end if;

  -- (2)
  insert into public.organizations (id, name, slug) values
    ('00000000-0000-0000-0000-000109b00001', 'EA (0109)', 'ea-0109'),
    ('00000000-0000-0000-0000-000109b00002', 'EB (0109)', 'eb-0109');
  got := pg_temp.nightly();
  got := got || '; ' || pg_temp.daily();
  if got is distinct from '13 entries, 0 with an error, snapshot 8; 8 rows, 2 organisations, kinds all,individual,journey,path, '
                          || 'sum 0, 0 of another day, 0 of another instance' then
    bad := bad || format('(2) %s', got);
  end if;
  if exists (select 1 from public.mv_product_dashboard) then
    bad := bad || '(2) the dashboard holds a row'::text;
  end if;

  -- (3)
  got := pg_temp.nightly();
  got := got || '; ' || pg_temp.daily();
  if got is distinct from '13 entries, 0 with an error, snapshot 0; 8 rows, 2 organisations, kinds all,individual,journey,path, '
                          || 'sum 0, 0 of another day, 0 of another instance' then
    bad := bad || format('(3) %s', got);
  end if;

  -- (4)
  select format('%s entries, %s with an error', count(*), count(*) filter (where x ->> 'error' is not null)) into got
    from jsonb_array_elements(public.refresh_gamification_views()) x;
  if got is distinct from '3 entries, 0 with an error' then
    bad := bad || format('(4) %s', got);
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109-empty: %', array_to_string(bad, '; ');
  end if;
end
$$;

rollback;
