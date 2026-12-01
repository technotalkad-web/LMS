-- scripts/migration-rehearsal/refresh-gamification.sql
-- Scenario "0107-0112-0108-then-0109", after the 0109 reverse and the
-- refresh that follows it (ADR 0024 step 21): the restored 0073 matviews
-- mv_leaderboard and mv_learner_metrics refresh concurrently on their
-- unique indexes. refresh_gamification_views() (0112's body) runs the
-- completion sweep, then "refresh materialized view concurrently" on each
-- of the two in its own exception block, and names the sweep's entry last.
-- This file calls it and raises 'refresh-gamification: ...' unless the
-- answer's views read mv_leaderboard, mv_learner_metrics and
-- completion_sweep in that order, every entry's error is null, and the two
-- matview entries carry a numeric row count. After 0109 itself the same
-- proof is assert-0112.sql, whose section (6) calls both refresh functions
-- and requires every view entry's error null. One transaction that ends in
-- rollback.
begin;

do $$
declare
  r     jsonb;
  views text;
  bad   text[] := '{}';
  e     jsonb;
begin
  r := public.refresh_gamification_views();
  if jsonb_typeof(r) is distinct from 'array' then
    raise exception 'refresh-gamification: the answer is not an array: %', coalesce(r::text, 'null');
  end if;
  select string_agg(x.e ->> 'view', ',' order by x.o) into views
    from jsonb_array_elements(r) with ordinality as x(e, o);
  if views is distinct from 'mv_leaderboard,mv_learner_metrics,completion_sweep' then
    bad := bad || format('the views read %s (expected mv_leaderboard,mv_learner_metrics,completion_sweep)',
                         coalesce(views, 'none'));
  end if;
  for e in select x from jsonb_array_elements(r) as x loop
    if jsonb_typeof(e -> 'error') is distinct from 'null' then
      bad := bad || format('%s: error %s', coalesce(e ->> 'view', '?'), coalesce(e ->> 'error', 'absent'));
    end if;
    if e ->> 'view' in ('mv_leaderboard', 'mv_learner_metrics') and jsonb_typeof(e -> 'rows') is distinct from 'number' then
      bad := bad || format('%s: rows %s, not a number', e ->> 'view', coalesce((e -> 'rows')::text, 'absent'));
    end if;
  end loop;
  if cardinality(bad) > 0 then
    raise exception 'refresh-gamification: %', array_to_string(bad, '; ');
  end if;
end
$$;

rollback;
