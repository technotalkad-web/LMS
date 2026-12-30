-- scripts/migration-rehearsal/plant-0109-timezone.sql
-- Scenario "0109-refused-without-0108-or-0112" (ADR 0024 step 21): before
-- 0109, gamification_settings.timezone takes any text. Two organisations get
-- a name the database does not know as a full zone name: 'India', on which
-- every read of the organisation's day stops, and 'IST', a short form.
-- repair-0109-timezone.sql puts them back.
do $$
declare
  n bigint;
begin
  if exists (select 1 from public.gamification_settings gs where gs.timezone <> 'Asia/Kolkata') then
    raise exception 'plant-0109-timezone: a settings row does not hold the default before the plant';
  end if;
  update public.gamification_settings gs
     set timezone = case x.i when 1 then 'India' else 'IST' end
    from (select s.organization_id, row_number() over (order by s.organization_id) as i
            from public.gamification_settings s) x
   where x.organization_id = gs.organization_id and x.i <= 2;
  get diagnostics n = row_count;
  if n <> 2 then
    raise exception 'plant-0109-timezone: % row(s) planted (expected 2)', n;
  end if;
end
$$;
