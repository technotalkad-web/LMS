-- scripts/migration-rehearsal/set-0109-draft.sql
-- The 0109 scenarios, before each paste of 0109 that must apply: sets the
-- session setting that opens the draft lock of 0109's section 0 (ADR 0024
-- phase 7; the file is built in slices and refuses every other paste until
-- its last slice removes the lock). A plain set, so it lasts for the
-- scenario's session (PGlite is one session) and survives a refused paste's
-- rollback. Nothing else.
set adr0024.rehearsal_0109 = 'on';
