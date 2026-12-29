-- scripts/migration-rehearsal/grants-0121-schema.sql
-- Every 0121 scenario, before its seed (ADR 0039). shim.sql gives the Data
-- API roles no usage on schema public, so without this file every session
-- of assert-0121.sql would stop at the schema with 42501, and each
-- "refused" case would pass for the wrong reason. Usage only: no privilege
-- on any table.
grant usage on schema public to anon, authenticated, service_role;
