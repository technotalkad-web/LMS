-- scripts/migration-rehearsal/plant-0121-trigger.sql
-- Scenario 0121-refused: a user trigger on public.invitations (with its
-- trigger function). The before-check's Q6 row reads REFUSES, and 0121's
-- section 0 stops the paste. repair-0121.sql removes both.
create function public.plant_0121_touch() returns trigger
language plpgsql as $$
begin
  return new;
end
$$;
create trigger plant_0121_touch before insert on public.invitations
  for each row execute function public.plant_0121_touch();
