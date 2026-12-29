-- scripts/migration-rehearsal/plant-0118-function.sql
-- Scenario 0118-drift: a function of the claim's name with other arguments
-- (Q9). create or replace would add 0118's beside it, and a Data API call
-- that names only some arguments could then reach the wrong one.
create function public.mail_outbox_claim(p_limit integer) returns jsonb
language sql stable as $$ select '{}'::jsonb $$;
