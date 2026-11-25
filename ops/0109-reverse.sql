-- ops/0109-reverse.sql — the reverse of 0109_product_reporting.sql (ADR 0024
-- step 61, with the note of 2026-11-16, S8). STAGING ONLY: on production
-- 0109 is never reversed once it holds a learner (step 61). Hand-apply in the
-- SQL editor with the role selector on postgres; never `supabase db push`
-- and never the Supabase CLI (the CLI is linked to production).
-- STATUS: DRAFT, it follows 0109's slices (slice 1 of 12).
--
-- WHEN: 0109 is on staging and has to come out (a defect in its objects). A
-- code rollback never needs this script: the phase 7 readers work on the
-- objects of a database without 0109 (code first, then the paste).
--
-- SAVE FIRST (read-only; the rows of the run log go with the table):
--   select * from public.report_refresh_log order by refreshed_at, view_name;
--   (download the result as CSV before the paste)
--
-- WHAT IT DOES, one transaction (grows with each slice of 0109):
--   (1) Refusals: none yet in slice 1 (nothing a drop could fail on); the
--       block prints what of 0109 is present.
--   (2) Restores: none in slice 1. When 0109 is whole, this part restores
--       0112's bodies of refresh_report_views() and
--       refresh_gamification_views() (never 0107's, never older ones), and
--       the definitions each object 0109 recreates had on a database at
--       0107 + 0112 + 0108: the 0099, 0090, 0031, 0035, 0073, 0087 and 0106
--       bodies, with their grants.
--   (3) Drops every object 0109 creates, each `if exists`:
--       v_individual_enrollment_status and report_refresh_log.
--
-- RE-PASTE. Idempotent: a second paste finds nothing to drop.
--
-- Row writes: none but the rows of report_refresh_log, which go with the
-- table (save them first, above). Locks: ACCESS EXCLUSIVE on the two objects
-- until commit. lock_timeout 5 s: if a lock is not granted the whole script
-- rolls back; paste it again, clear of the staging crons and harness runs
-- listed in 0107's header.
--
-- Grants: the dropped objects take theirs with them.

begin;

set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. Refusals (none in slice 1): what of 0109 is present
-- ---------------------------------------------------------------------------
do $$
declare
  v_names text;
begin
  select string_agg(r, ', ' order by r) into v_names
    from unnest(array['public.report_refresh_log', 'public.v_individual_enrollment_status']) r
   where to_regclass(r) is not null;
  raise notice '0109 reverse: present before the drops: %.', coalesce(v_names, 'nothing of 0109');
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Restores (none in slice 1; see the header)
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 3. Drops
-- ---------------------------------------------------------------------------
drop view if exists public.v_individual_enrollment_status;
drop table if exists public.report_refresh_log;

-- ---------------------------------------------------------------------------
-- 4. After-check
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.v_individual_enrollment_status') is not null
     or to_regclass('public.report_refresh_log') is not null then
    raise exception '0109 reverse after-check failed: an object of 0109 is still present. Nothing changed.';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
