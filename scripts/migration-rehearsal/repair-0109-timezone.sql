-- scripts/migration-rehearsal/repair-0109-timezone.sql
-- After the refusal plant-0109-timezone.sql provokes: the values as they were
-- (ADR 0024 step 21).
update public.gamification_settings set timezone = 'Asia/Kolkata' where timezone <> 'Asia/Kolkata';
