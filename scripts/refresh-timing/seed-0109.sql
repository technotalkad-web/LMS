-- scripts/refresh-timing/seed-0109.sql — with --with-0109 only, after
-- seed.sql (ADR 0024 steps 21 and 71). The daily snapshot inserts into
-- product_metrics_daily, so its table holds a year of days first: for each
-- of the 365 days before today, one row per row of the aggregate as seed.sql
-- left it. The aggregate is refreshed here once, plainly, because the paste
-- filled it before the seed. No row is written for today (UTC), so the first
-- nightly run of the timer stores a whole day.
refresh materialized view public.mv_journey_progress;
refresh materialized view public.mv_product_dashboard;
refresh materialized view public.mv_product_dashboard_agg;

insert into public.product_metrics_daily (
  organization_id, snapshot_date, product_kind, instance_id,
  enrolled, not_started, in_progress, completed, failed, overdue, behind, unique_learners, not_active, refreshed_at)
select a.organization_id, d.day::date, a.product_kind, a.instance_id,
       a.enrolled, a.not_started, a.in_progress, a.completed, a.failed, a.overdue, a.behind, a.unique_learners, a.not_active,
       d.day at time zone 'UTC'
  from public.mv_product_dashboard_agg a
  cross join generate_series((now() at time zone 'UTC')::date - 365, (now() at time zone 'UTC')::date - 1, interval '1 day') as d(day);
