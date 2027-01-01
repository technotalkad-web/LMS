# Database migrations — conventions

Migrations live in `supabase/migrations/NNNN_name.sql` and are applied **by
hand** (paste into the Supabase SQL editor), staging first, then production.
Never `supabase db push` — the CLI is linked to production.

## Every migration

- Idempotent: `create table if not exists`, `add column if not exists`,
  `drop policy if exists` before `create policy`, guarded constraints.
- Ends with `notify pgrst, 'reload schema';` so the Data API sees the change.
- Deploy-safe in both orders: code that reads a new column must tolerate it
  being absent (select `*`, treat `undefined` as the default) and code that
  writes it must only do so when a value is supplied.
- Staging has one deployment, the Workers staging (ADR 0037, 2026-11-27).
  Where a file header, an ADR or this page says "code first on both staging
  deployments" or "on every deployment that shares the database", on
  staging that is the green Workers staging deploy of the code from `main`
  (`deploy-staging.yml`). Cloud Run staging is stopped and is never waited
  for. Production is unchanged.

## Data API grants (mandatory from 2026-10-30)

Supabase no longer grants Data API access to **new** relations in `public`
automatically. Every table, view or materialized view a migration creates
must be granted in the **same file**, or supabase-js gets `permission denied`
for it — on production that is a broken feature after a hand-applied
migration. Row-level security still decides which rows a role sees; the grant
is only the table-level prerequisite.

Tables:

```sql
grant select on public.<table> to anon;                                   -- omit if never read before login
grant select, insert, update, delete on public.<table> to authenticated;
grant select, insert, update, delete on public.<table> to service_role;
```

Views and materialized views (read-only):

```sql
grant select on public.<view> to authenticated, service_role;             -- service_role only for admin-only report views
```

Identity / serial columns also need the sequence:

```sql
grant usage, select on all sequences in schema public to authenticated, service_role;
```

Functions called through `rpc()`:

```sql
grant execute on function public.<fn>(<args>) to authenticated, service_role;
```

`scripts/check-migration-grants.mjs` enforces the relation rule for every
migration from 0073 onward and runs in CI (`pr-checks` → lint job). Run it
locally with `node scripts/check-migration-grants.mjs` (`--all` lists the
pre-rule history as well, for information only).

Which role needs what: browser and server components use the signed-in
user's session (`authenticated`); pre-login pages use `anon`; API routes,
cron jobs and matview readers use `service_role`. When in doubt, grant
`authenticated` and `service_role` and let RLS do the restricting.

## Paste order across files (ADR 0024)

Each file's header is the full rule; this is the cross-file summary.

- Production sitting (ADR 0024 step 74, with the note of 2026-11-16, D-S2;
  the order is the owner's yes of 2026-12-30, each paste its own yes on the
  day): 0105, 0106,
  `0107_learning_contexts.sql`, `0112_sweep_time_box.sql`,
  `0122_scoring_one_pass.sql` (its place: the owner's yes, 2026-12-29),
  the release tag, `0108_drop_context_derive.sql`,
  `0109_product_reporting.sql`. 0106 is on production already (note
  2026-12-22), so the sitting starts at 0105 and goes on with 0107. 0112 goes directly after 0107, so
  no deployed route meets 0107's refresh bodies (the sweep with no time box)
  with learners; 0122 goes directly after 0112, so none meets 0107's scoring
  views, where one official result scores every attempt.
  Note 2026-12-21: the owner plans an interim tag, v1.4.4, before this
  sitting, with 0113, 0114, 0117 and 0118 and then 0106 in two small
  sittings (ADR 0024, note of 2026-12-21). A read-only check of that date
  found none of the five on production. 0106 has no reverse file in
  `ops/`; one was drafted and rehearsed for its sitting and is owed to
  the repository.
  Note 2026-12-22: both sittings have run on production, owner-run in the SQL editor (role postgres), each after a green on-demand run of the database backup workflow of the same day. The first, later on 2026-12-21 (about 17:43 to 17:52 UTC): 0113, 0114, 0117 and then 0118; their paragraphs below hold the checks. The workflow "Scheduled crons (prod)" stayed green afterwards (11 runs before the second sitting); the health watchdog kept the failing reading it had before the first sitting. The second, on 2026-12-22 (about 10:40 to 10:44 UTC; its backup run started 10:25 UTC): 0106 alone, the entire file in one transaction, which answered success. Before it, the header's Q0 to Q3b read: not pasted, `xapi_statements` 0 rows, every count 0. After it, A1 and A3 to A5 read: the view answers with 0 rows, no differing privilege, `security_invoker` kept, the index as the file defines it and valid (read through one-result versions of the same checks, written for the sitting and first tried read-only on staging on 2026-12-21); `ops/0115-after-checks.sql` passed. Production now holds every migration up to 0104 (0099, 0100, 0103 and 0104 among them) and 0106, 0113, 0114, 0115, 0117, 0118 and 0121, and not 0105, 0107, 0108 or 0112; in the sitting above 0106 reads "already pasted". No tag was cut and nothing was deployed: production runs v1.4.3 and only the database objects are there. Still owed: the reverse file for 0106 in `ops/` (written, rehearsed and independently reviewed for the sitting; it comes to the repository after the tag); the rehearsal scenarios of both sittings at production's level (written; they come after the tag); the tag v1.4.4; the platform sender's settings on production.
- **0112** (the completion sweep's time box and its own calls; five
  functions, no relation, no row write): written and rehearsed
  (`scripts/migration-rehearsal`, scenarios `0107-then-0112` and
  `0107-0112-then-0107-then-0112`). **On staging** by 2026-11-17: spec 78
  ran green by hand on staging that day with 0112 pasted
  (`scripts/lifecycle-nightly.sh`, pull request 273); the paste date was not
  recorded here. **Not yet pasted on production** (2026-11-16). The
  production paste: in the owner's sitting of step 74, directly
  after 0107 (the note's D-S2; ADR 0033 section 4; the owner's yes of
  2026-12-30 to the place, the paste itself its own yes on the day), with the read-only reads before and after that 0112's header
  lists; record the date here.
  Reverse: `ops/0112-reverse.sql`, staging only (`ops/0107-reverse.sql`
  drops 0112's two functions too); if the staging job of the note's D-S3 was
  scheduled, `select cron.unschedule('completion-sweep');` comes first,
  before `ops/0112-reverse.sql` or `ops/0107-reverse.sql`, in the same
  sitting.
- **0122** (`v_context_attempt_scoring` and `v_course_attempt_scoring` read
  the scored rows once, so a read of one learner and context no longer scores
  every attempt; the same rows, columns, option, comment and grants; no
  relation, no row write): written and rehearsed
  (`scripts/migration-rehearsal`, scenarios `0107-0112-then-0122` and
  `0121-then-0105-0107-0112-0122-0108`; the times, `scripts/scoring-timing`).
  **On staging** since 2026-12-29, between 17:24 and 17:28 UTC: the owner
  pasted it in the SQL editor on Postgres 17.6 with 1,487 attempts; its own
  guard passed. Read-only reads before and after: the keyed read of one
  official result shows the learner on 0 of 1 scans of `course_attempts`
  before and 1 of 1 after, a learner's path steps on 1 of 3 and 2 of 3; the
  official call took about 67 ms before and 2.2 ms after, the path view's
  read about 73 ms and 8 ms. The nightly lifecycle run of 2026-12-30 on
  `main` was green (243 passed, 0 failed).
  Spec 78 was changed for the faster sweep. **Not pasted on production.**
  The file compares both views' rows before and after itself and changes
  nothing if one differs; an attempt written meanwhile can cause that, so
  paste it again once. Staging
  first, after 0112 and before 0109. Before the production paste, on staging
  (Postgres 17): the file's own guard passed, the plans of the two keyed
  reads show the key on the scan of `course_attempts`, the times of the
  official call and of the path view's read recorded, and one nightly run
  green. Record the paste dates here. Reverse: `ops/0122-reverse.sql`
  (0107's two bodies); `ops/0107-reverse.sql` needs no change.
- **0108** (the end of 0107's paste window: the derive trigger, its function
  and `context_derive_log` are dropped, and so is the paste-window trigger
  that fills `journey_versions.day_ids`; `day_ids` becomes not null).
  **On staging** since 2026-11-26, about 14:30 UTC: the owner pasted it in
  the SQL editor after its preconditions were read that day (the derive
  trigger last fired 2026-11-17; no journey version without `day_ids`; both
  staging deployments on `main` 3094e35; the nightly and the pull-request
  e2e green on 3094e35; no open pull request). The file ran its own before-
  and after-checks, and the read-only after-reads (the log and both triggers
  gone, `day_ids` and `context_kind` not null) were all true. **Not yet
  pasted on production**: in the owner's sitting of step 74, after 0107 and
  the release tag, before 0109.
- After 0112, every later paste of 0107 (staging, until 0109) is followed by
  0112, and by 0108 if 0108 was pasted: 0107's refresh bodies run the sweep
  without the time box. On production 0107 is never pasted again after
  0112. After 0122, every later paste of 0107 is followed by 0112 and then by
  0122: 0107 puts its own two scoring bodies back (the answers stay right,
  the cost returns).
- **0109** (`0109_product_reporting.sql`, reports per product: the run log,
  the Individual status view, the path, question and leaderboard matviews on
  each product's own results, the overdue count, learner feedback per
  product, the journey SQL, the Overview's counts with one stored day per
  night, the refresh functions, and the function that completes a path after
  an admin removed its last open step; it also replaces `v_path_step_status`
  of 0107 in place, same rows, for the time of its readers, and refuses when a
  row differs): written and rehearsed
  (`scripts/migration-rehearsal`, scenarios `0107-0112-0108-then-0109`,
  `0109-refused-without-0108-or-0112`, `0109-production-order-empty` and
  the end of `0121-then-0105-0107-0112-0122-0108`). **On staging** since
  2027-01-01, between 16:28 and 16:29 UTC: the owner pasted it in the SQL editor
  on Postgres 17.6 with 3,140 attempts, in the one clock minute between the
  two reads around it. The read-only table before it was all as expected, the
  one after it too: 17 tables and views and 13 functions there, no wrong
  privilege, no path, question, learner or journey whose report differs from
  the rows it is made from, no learner waiting for a path completion. The
  scheduler's jobs, both as `postgres` and active: `sweep_completion_side_effects`
  at `*/15 * * * *` and `refresh_report_views` at `30 3 * * *`. Statement
  limits: `anon` 3 s, `authenticated` and `authenticator` 8 s; the editor's
  window 2 min; the compiler cannot run there (`pg_jit_available()` false).
  The route called once by hand at 16:31 UTC: `ok=true`, `entries=12`,
  `entry_errors=0`, `parts` among the keys, 3.6 s in all, with one stored day
  of counts after it. **Not pasted on production.**
  The timed run it waited for passed on 2026-12-30: the fourth run, Postgres
  17.12, every step (`.github/workflows/report-timing.yml`, started by hand;
  the limits are in `scripts/refresh-timing/README.md`). At 20,000 and 60,000
  attempts: the slowest of the four nightly parts 0.74 s and 2.2 s (limits
  1.25 s and 3.75 s), the four together 2.4 s and 6.8 s, the 15-minute refresh
  0.58 s and 1.7 s, the overdue count at most 58 ms and 151 ms. The file's
  header holds the figures.
  The nightly refresh in four calls: `refresh_report_views_part(1)` to `(4)`
  hold the eleven nightly matviews and the day's snapshot, because the Data
  API cancels a statement at 8 s and the whole takes longer at 60,000
  attempts. The nightly route (`/api/cron/refresh-report-views`) calls them
  in order, each a statement of its own; on a database without this file it
  calls `refresh_report_views()` once, as before. That function stays for the
  database's own scheduler and for a run by hand: the sweep, then the four
  parts in one statement. So the code that calls the parts is live before the
  paste, on each database.
  Read before the staging paste (read-only, in the SQL editor), and record:
  what the scheduler's refresh job calls and as which role,
  `select jobname, schedule, command, username, active from cron.job order by jobname;`,
  and the statement limit of that role and of the Data API's roles,
  `select coalesce(r.rolname, '(every role)') as role, coalesce(d.datname, '(every database)') as database, c as setting from pg_db_role_setting s left join pg_roles r on r.oid = s.setrole left join pg_database d on d.oid = s.setdatabase cross join lateral unnest(s.setconfig) as c where c like 'statement_timeout=%' or c like 'jit%' order by 1, 2;`,
  with `select current_setting('statement_timeout');` beside it: a role with no
  row has no limit of its own and takes the server's.
  After the staging paste and the deploy: the staging database refreshes from
  its own scheduler, so its nights never make the four calls. Call the route
  once by hand (`node scripts/staging-cron-post.mjs refresh-report-views --once`)
  and check that all four parts answered: `ok=true`, `entries=12`,
  `entry_errors=0`, and `parts` among the keys (without it the route used the
  single call). An entry with an error makes the call answer 500; `slow` among
  the keys is a warning about time, not a fault (`ops/RUNBOOK.md` 6.6).
  By hand: never refresh `mv_product_dashboard` or
  `mv_journey_enrollment_status` alone, because both read
  `mv_journey_progress` and would put a new time on its old rows; run
  `select public.refresh_report_views_part(4);` instead. A part called by hand
  runs no completion sweep. Part 4 also stores the Overview's daily counts for
  the current UTC day, once: called before the 03:30 UTC run, that night's run
  cannot replace them.
  Read before the production paste (read-only; the owner runs them, each
  explained first): `select pg_jit_available() as jit_can_run, current_setting('jit') as jit;`
  and the same statement limits as above, for `authenticator` and
  `service_role`. If the compiler can run there, or the limit is not 8 s, stop
  and decide before the paste: the times were judged under these two.
  Paste it on production only with no learner active: path launches and
  arriving results wait until it ends (its header, Locks).
  The reader code goes first, then this file (its header, ORDER). It needs
  0106, 0107, 0112, 0122 and 0108 and refuses without any of them, and while
  `gamification_settings` holds a time zone name the database or the app does
  not know (its header's BEFORE read lists the rows; `Factory`, `localtime`,
  `posixrules` and names under `posix/` or `right/` count as unknown), tested
  at its start and again after its trigger is made; from then on a write of
  such a name is refused. It is the last file of the sitting. The numbers move at the paste: the header says
  which, and lists the reads to record before and after.
  After it 0031, 0035, 0049, 0053, 0056, 0059, 0073, 0087, 0090, 0099, 0106,
  0107 and 0112 are never pasted again: 0107 and 0112 refuse, 0106 fails, the
  others would put earlier objects back. `ops/0122-reverse.sql` refuses
  while 0109 is there: `ops/0109-reverse.sql` goes first.
  Reverse: `ops/0109-reverse.sql`, staging only (it restores 0112's refresh
  bodies and every earlier view; it refuses while 0122 is missing); only
  then do `ops/0112-reverse.sql` and `ops/0107-reverse.sql` run. Record the
  paste dates here.

## Paste order: the platform sender (ADR 0029)

- **0113** (`platform_email_log`, the platform sender's log; one table,
  deny-all, service role select and insert only): written and rehearsed
  (`scripts/migration-rehearsal`, scenarios `0113-defaults` and
  `0113-no-defaults`). **On staging**: present (a read-only check on
  2026-11-21 found the table; the paste date was not recorded here).
  **Pasted on production** on 2026-12-21, at the owner's sitting, first of its four files (the header's before-questions read first; the paste reported success; A1 to A5 each as the header expects, with 0 rows in the table, read through one-result versions of the same checks, written for the sitting and first tried read-only on staging that day; the sitting is recorded under "The 0114 and 0117 sitting" below). Independent of 0107 to 0112: it needs only
  `public.organizations` and `auth.users`. Pasted **before** the code of
  ADR 0029 pull request A on each environment (decision 7); code that
  arrives first sends no platform mail and its health check reads `fail`
  until the paste. Rows are kept 90 days (the delete statement is in the
  file's header and `ops/RUNBOOK.md` §6.3). Reverse: `ops/0113-reverse.sql`,
  after the code is rolled back.
- **0114** (`0114_tenant_smtp_state.sql`, ADR 0029 pull request B): adds
  `tenant_smtp_state` (each tenant's mail health, owed alert and daily cap),
  `mail_job_counts` (a daily count of reset-code and sign-in-link jobs,
  written only through `mail_job_mark`), `tenant_mail_status` (one call that
  returns a tenant's state with its sent count of the past 24 hours) and one
  index on `notification_log`. Written and rehearsed
  (`scripts/migration-rehearsal`: `0114-defaults`, `0114-no-defaults`,
  `0114-at-0104`, `0114-with-0115`, `0114-then-0115`, `0114-drift`).
  **Pasted on staging 2026-11-19** in the sitting below (the pre-check read
  27 rows of ok or info before and after; `ops/0115-after-checks.sql`
  passed). **Pasted on production** on 2026-12-21, at the owner's sitting, after 0113 (the pre-check read 27 rows with no `REFUSES` before; the paste reported success; `ops/0115-after-checks.sql` passed after 0117; the pre-check, read again at about 18:00 UTC, after the sitting's last paste and not between 0117 and 0118 as planned, gave 27 rows with no `REFUSES` and P19 "pasted" for both files). The two tables are
  deny-all and service-role only (select, insert, update; never delete); the
  two functions are security invoker and only the service role executes
  them. It needs nothing past 0021, and 0115 may be pasted before or after
  it. Paste it **ahead of** pull request B's code (preferred; code that comes
  first treats a tenant with complete settings as able to send, applies no
  cap and writes no job marks). Reverse with `ops/0114-reverse.sql` once the
  code is rolled back; it loses any daily caps a platform owner set, and its
  header shows the select that saves them first. Until it commits it holds
  `organizations` and `notification_log` against reads as well as writes
  (sign-ins and most pages wait; the 5 s lock timeout applies to each lock
  it asks for, so at worst a few times 5 s), so run it at a quiet moment.
- **0117** (`0117_account_setup_links.sql`, ADR 0029 pull request B): one
  deny-all table for the LMS's own "set your password" links (rule N9).
  `service_role` may select the table, insert five named columns and update
  two, and has no delete, so only the database decides when a link expires.
  Written and rehearsed (`0117-defaults`, `0117-no-defaults`). **Pasted on
  staging 2026-11-19**, right after 0114 in the same sitting. **Pasted on production** on 2026-12-21, right after 0114 in the owner's sitting (the checks are in 0114's line above). It needs only
  `public.organizations` and `auth.users`. It **must** be pasted ahead of
  pull request B's code (code that comes first turns away an add with no
  password before creating any account). Rows older than 90 days are
  cleared by hand with the statement in the file's header (given word for
  word in `ops/RUNBOOK.md` §6.3a, and held equal by a unit case), which always
  keeps the newest row of each account in each organisation, because the
  "Send setup link" action (rule N12) is offered only where such a row
  exists; never use a plain delete of every old row. Reverse with
  `ops/0117-reverse.sql` once the code is rolled back; links already mailed
  then stop working, and a later paste starts the table empty, so the
  "Send setup link" action is not offered again for those accounts and a
  person who never set a password gets in by "Forgot password" (the
  reverse's header says so). Until it commits the reverse holds
  `organizations` and `auth.users` against reads as well as writes
  (sign-ins and most pages wait; the 5 s lock timeout applies to each lock
  it asks for, so at worst a few times 5 s), so run it at a quiet moment.
- **The 0114 and 0117 sitting** (ADR 0029, checklist D7). The pull request's
  first push carries only these files (the two migrations, their reverses,
  the pre-check, the rehearsal and this page), no app code, and its single
  independent review reads the two migrations then. On staging, with the
  owner at the SQL editor (role selector on postgres, never the Supabase
  CLI) and while no spec, CI e2e run or harness is running:
  1. Run `ops/0114-0117-before-checks.sql` by itself. It only reads and
     always gives 27 rows; save them all as a file. If any row says
     `REFUSES`, or anything looks unexpected, stop: paste nothing and send
     the rows to the architect.
  2. Paste 0114 in full. A success message means its built-in after-checks
     passed.
  3. Paste 0117 in full.
  4. Run `ops/0115-after-checks.sql` by itself, once, as after any sitting
     (a pass reads "Success. No rows returned" in the SQL editor, or "DO"
     then "ROLLBACK" in psql).
  5. Run the pre-check again: all rows `ok` or `info`, with P19 showing
     both files pasted. Note the date on this page.

  Only after that is the app code pushed. Each file's section 0 tests the
  same facts the pre-check reports and stops before creating anything, and
  each file is a single transaction, so a stopped or failed paste leaves no
  trace. Production gets its own sitting, before the tag that carries the
  code, run by the owner after it has been explained: 0113 first if
  production lacks it (with its own checks), then steps 1 to 5, doing step
  4 only if 0115 is on production by then. The rehearsal covers staging's
  sitting as `0114-0117-sitting` and production's as `0114-0117-at-0104`
  and `0114-0117-at-0104-with-0115`.

  Production's sitting, 2026-12-21, owner-run (SQL editor, role postgres). The gate: an on-demand run of the database backup workflow on `main`, started 17:32 UTC, green (dump, GPG encryption, upload), no artifact. It opened with the read-only before-checks: this pre-check (27 rows), `ops/0118-before-checks.sql` (13 rows) and the before-questions of 0113's header; no `REFUSES`, and the same answers as a read earlier that day. Then 0113, 0114, 0117 and 0118 in that order, between about 17:43 and 17:52 UTC, each reporting success, with the after-checks each file's paragraph records. Three departures from the plan, no harm seen: the run of `ops/0118-before-checks.sql` between 0117 and 0118 was not saved; the second read of this pre-check was made after the last paste (about 18:00 UTC), not between 0117 and 0118; and three of the pastes appear to have run outside the sitting's quiet minutes (each succeeded, and no scheduled production job started between 17:32 and 17:57 UTC). No tag or deploy followed.

## Paste order: invitation writes (ADR 0039)

- **0121** (`0121_invitation_writes.sql`): the write rule of
  `public.invitations`. An administrator's session creates an invitation in
  its own name, for a role up to Admin, naming four columns
  (`organization_id`, `email`, `role`, `invited_by`), and cancels one by
  delete. No session updates one. Accepting, and the platform console's
  invitation, stay with the service role. No relation, no row write, no app
  code. Written and rehearsed (`scripts/migration-rehearsal`:
  `0121-defaults`, `0121-no-defaults`, `0121-repaste`, `0121-refused`).
  **Pasted on staging** on 2026-12-06, at the owner's sitting (the
  before-check read 32 rows with no `REFUSES` or `LIST`; both after-checks
  returned no rows); lifecycle spec 81 passed by hand there the same day
  on an in-runner build (9 passed, 0 failed). **Pasted on
  production** on 2026-12-17, at the owner's sitting, straight after 0115
  (the before-check read 32 rows with no `REFUSES` or `LIST`; both
  after-checks returned no rows).
- It needs only 0005, the role labels of 0009 and `is_org_admin`, so it is
  pasted before or after any file from 0105 on. Safe in both orders with
  the code: every route already writes rows that meet the rule.
- **The 0121 sitting.** On staging, with the owner at the SQL editor (role
  selector on postgres, never the Supabase CLI) and while no spec, CI e2e
  run or harness is running:
  1. Run `ops/0121-before-checks.sql` by itself. It only reads; save every
     row. If any row says `REFUSES`, stop: paste nothing and send the rows
     to the architect. The owner reads each `LIST` row first; on production
     a `LIST` row means no paste until the architect has read it.
  2. Paste 0121 in full. A success message means its built-in after-checks
     passed.
  3. Run `ops/0121-after-checks.sql` by itself (a pass reads "Success. No
     rows returned").
  4. Run `ops/0115-after-checks.sql` by itself, once, where 0115 is on the
     database.
  5. Staging only: lifecycle spec 81 by hand on an in-runner build
     (`tests/bot/lifecycle/81-invitation-writes.spec.ts`; on a database
     without 0121 it stops with a clear message and never skips). Record
     the date here.

  Production gets its own small sitting (steps 1 to 4), run by the owner
  after it has been explained, once spec 81 is green on staging and before
  the first administrator who is not a platform owner is added there.
- The re-paste rule: After 0121, 0005 is not pasted again on that database. If it is, 0121 is pasted again directly after it, in the same sitting, and `ops/0121-after-checks.sql` is read.
- Reverse: `ops/0121-reverse.sql`, for a paste that went wrong only. It
  brings back 0005's write policy, gives `authenticated` select, insert and
  delete on the table and the service role every privilege, and gives a
  signed-out caller nothing. A code rollback needs no reverse.

## Paste order: membership status (ADR 0030)

- **0115** (`0115_membership_status_enforced.sql`: the four membership
  helpers and the seven policies that read `organization_members`
  themselves count a membership only while its status is `active` and its
  organisation's `deleted_at` is null; no relation, no row write, nothing
  removed but one legacy policy, where the database has it): written and
  rehearsed (`scripts/migration-rehearsal`, scenarios
  `0115-at-0104`, `0107-0112-then-0115`, `0115-then-sitting`,
  `0115-then-0107-again`, `0115-undone-then-0115`, `0115-extra-policy`,
  `0115-missing-policy`, `0115-no-analyst-helper`,
  `0115-with-0110-stand-in`, `0115-hand-made`, `0115-hand-made-at-0104` and
  `0115-hand-made-off-list`). **On staging** by 2026-11-18: a first staging
  paste that day was refused by its section 0c and changed nothing; spec 80's
  database group then ran green by hand on staging with 0115 pasted, the
  same day (`scripts/lifecycle-nightly.sh`, pull request 280), and
  `ops/0115-after-checks.sql` passed there in the 0114 and 0117 sitting of
  2026-11-19 (above); the paste date was not recorded here. **Pasted on
  production** on 2026-12-17, at the owner's sitting; its after-checks
  returned no rows. Before each paste the owner runs its before-check (section
  0b of the file, one read-only select) and answers every row whose verdict
  is not `ok` or `info`, and keeps the `B11` rows whole with the record of
  the sitting (the stored definitions, the reverse's source for an object
  marked `DIFFERS` and for the alias "members_view_their_orgs" marked
  `RENAMES`, and, in parts and not as statements, the whole text of the
  alias "View own membership" marked `RENAMES` and of a policy marked
  `DROPS`); record the date here after each paste.
- Hand-made databases (ADR 0030, note "Hand-made databases, 2026-11-18").
  The before-check marks two closed lists. `RENAMES`: "members_view_their_orgs"
  on `organizations` and "View own membership" on `organization_members`,
  older names of "members can read their orgs" and "members can read own
  memberships"; the paste gives them the repository's names (and the
  second the spelling `(user_id = auth.uid())`), and nobody's access changes
  by that. Where the B3 row of "members can read their orgs" says its text
  differs, section 3 writes 0115's text over it: the owner reads that
  alias's `B11` row whole before the paste (B3 prints it cut short), and
  where the row says the roles are not the repository's, the policy keeps
  them under the repository name. `DROPS`: "admins_view_org_enrollments" on
  `public.enrollments`, a table no migration creates and the app never
  reads; the paste removes that one policy, so a signed-in session no longer
  reads that table through it (the service role is not affected, and no
  row, grant or setting of the table changes); its row says whether row
  security is on and how many permissive policies for select or all stay,
  `B11` prints the policy whole in parts, and `B12` prints the table's row
  security, the select, insert, update and delete grants of `anon` and of
  `authenticated`, and the names of the other permissive policies on the
  table, any command (`LIST` where row security is off: a finding of its own
  for the owner, which the paste neither changes nor waits for). The removal
  runs only after the table is locked and the policy read again under the
  lock with the before-check's own tests (that name on that table,
  permissive, for select, its text naming `organization_members`). Both
  lists are closed: anything else on such a database still reads `REFUSES`
  or `UNEXPECTED`, and the paste is refused or rolled back and changes
  nothing. Expected on staging: no `REFUSES`, no `UNEXPECTED`, three
  `RENAMES`, one `DROPS`, `B12` as it reads (`info` with row security on),
  and B7 to B9 as before; any other row that is not `ok` or `info`, but for
  a `B12` `LIST`, means no paste. The reverse does not rename back and does
  not restore the removed policy.
- A standing `DIFFERS` after the paste (a production question only:
  staging's aliases carry the repository's roles). Where the `RENAMES` row
  of "members_view_their_orgs" said its roles are not the repository's
  (`public`), the policy keeps those roles under the repository name, so
  from that paste on every run of the before-check reads `B3` "members can
  read their orgs" `DIFFERS` on its roles. That row is expected and is not a
  failed paste: the after-checks test the policy's command, not its roles,
  and pass. It goes to the architect, with the `RENAMES` row of the first
  paste beside it. The own-row alias gets no such row: `B4b` and the
  after-check A4 compare its text and command, never its roles, so roles
  other than the repository's stay under the repository name with `B4b`
  reading `ok`; its `B4b` row prints them on every run, its `RENAMES` row
  of the first paste says they are not the repository's, and its `B11` row
  of that paste records them. The line above (any other
  row means no paste) is about staging's first paste, where this row cannot
  arise.
- Staging: 0115 first, then the full e2e and lifecycle regression on the
  older code and lifecycle spec 80's database group by hand
  (`tests/bot/lifecycle/80-membership-status-access.spec.ts`; it fails, and
  never skips, on a database without 0115), then the app code (ADR 0030
  pull request B). Production: 0115
  in a small sitting of its own once staging is green, ahead of ADR 0024's
  sitting and without changing it; the code with the next tag. Before that
  sitting, besides its before-check, every policy on the tables of ADR 0030
  section C is listed read-only, as on staging: the before-check lists only
  the policies, functions and views that read `organization_members`, and a
  database set up by hand can carry other ones. 0115 touches
  nothing defined after 0056, so it is pasted before or after 0105 to 0114.
  On production 0110 (ADR 0026) always comes after 0115; whichever of the two
  is pasted second, `ops/0115-after-checks.sql` is run after it.
- The re-paste rule: After 0115, none of 0001, 0002, 0006, 0010, 0019, 0026, 0027, 0030, 0031, 0055 and 0056 is pasted again on that database. If one is pasted, 0115 is pasted again directly after it, in the same sitting, and its after-checks are read. Where 0110 is applied and the file was 0027, 0110 follows 0115. A paste of 0105, 0106, 0107, 0108 or 0112 needs nothing from 0115. The after-checks of 0115 are also kept as a read-only block that can be run alone (`ops/0115-after-checks.sql`); it is run after every sitting that pastes a migration, whatever its number.
  `tests/unit/membership-rule-migrations.test.ts` holds the list of this
  sentence equal to its own, and fails any other migration that restates a
  helper or one of the seven policies without the rule, or that adds a
  function or a view reading `organization_members` with `auth.uid()`
  without it.
- Reverse: `ops/0115-reverse.sql`, for a paste that went wrong only (it
  brings back the old rule). A code rollback needs no reverse. It gives no
  alias its old name back and does not restore the policy removed from
  `public.enrollments`; that policy is written back by hand from its `B11`
  row on the owner's word only, and from then on
  `ops/0115-after-checks.sql` run alone fails on that database (A4) and the
  next paste of 0115 removes it again. After the reverse, only the `B11` row
  of "members_view_their_orgs" is run (where its text differed); the `B11`
  row of "View own membership" is printed in parts, not as a statement, and
  is never written back (the own-row policy keeps the repository's spelling,
  and the alias's spelling would make the next paste of 0115 roll back on
  A4).

## Paste order: the tenant mail waiting list

- **0118** (`0118_mail_outbox.sql`): adds `mail_outbox`, the waiting list
  for tenant mail (one row for each mail waiting to be sent through the
  organisation's own SMTP; never a credential event, never a password or a
  one-time code in its values; the address and the values are emptied when
  a row ends), and three functions: `mail_outbox_claim` (ends what can no
  longer be sent, each with one failed `notification_log` row, then claims
  up to 8 waiting rows of one organisation for 5 minutes),
  `mail_outbox_finish` (ends claimed rows with their outcomes and log rows,
  writes a reminder's state and a completion notice's sent stamp, and can
  hold one organisation's waiting rows for at most 60 minutes) and
  `mail_outbox_summary` (read-only counts). Written and rehearsed
  (`scripts/migration-rehearsal`: `0118-defaults`, `0118-no-defaults`,
  `0118-repaste`, `0118-without-0107`, `0118-drift`). **Pasted on
  staging** on 2026-12-06, at the owner's sitting (the before-check read 13
  rows with no `REFUSES`; the paste reported success; A1 to A8 each gave
  the answer `ops/0118-after-checks.sql` names; the before-check read again gave `ok` or `info` on every
  row and Q13 `pasted`). **Pasted on production** on 2026-12-21, at the owner's sitting, after 0113, 0114 and 0117 (the before-check read 13 rows with no `REFUSES` at the sitting's opening; the paste reported success; A1 to A8 each as expected, with 0 rows in the table, read through one-result versions of the same checks, written for the sitting and first tried read-only on staging that day; `ops/0115-after-checks.sql` passed; the before-check read again gave `ok` or `info` on every row and Q13 `pasted`). The table is deny-all and service-role only
  (select, insert, update; never delete); the three functions are security
  invoker with an empty `search_path`, and only the service role executes
  them. It needs `organizations`, `auth.users`, `courses`,
  `notification_log` and `reminder_state` (0001 to 0014) and the service
  role's rights on them that its before-check lists; it reads
  `completion_notices` (0107) only where that table exists, so it pastes on
  a database without 0107, and it does not need 0114. Paste it **ahead of**
  the code that uses it (code that comes first finds no list and sends as
  it did before the list, less the one call each queueing action spends to
  find that out). Rows finished more than 30 days ago are deleted
  by hand with the statement in the file's header. Reverse with
  `ops/0118-reverse.sql` once the code is rolled back, or with the owner
  told in plain words that mail still waiting will not be sent; it drops the
  list with every row (each row that ended already has its
  `notification_log` row, which stays), and its header shows the read-only
  count of what is still waiting, to run and save first. Until it commits it
  holds `organizations` and `auth.users` against reads as well as writes
  (sign-ins and most pages wait; the 5 s lock timeout applies to each lock
  it asks for, so at worst a few times 5 s), so run it at a quiet moment.
- **The 0118 sitting.** On staging, with the owner at the SQL editor (role
  selector on postgres, never the Supabase CLI):
  1. A quiet window: no e2e run, nightly or harness against staging, and
     nothing is pushed.
  2. Run `ops/0118-before-checks.sql` by itself. It only reads and always
     gives 13 rows (Q1 to Q13); save them all as a file. If any row says
     `REFUSES`, or anything looks unexpected, stop: paste nothing and send
     the rows to the architect.
  3. Paste 0118 in full. A success message means its built-in after-checks
     passed; on any failure it rolls back whole and can be pasted again.
  4. Run `ops/0118-after-checks.sql` (A1 to A8) and save the results.
  5. Run the before-check again: every row `ok` or `info`, and Q13 reads
     `pasted`. Note the date on this page.

  The file's section 0 tests the facts the before-check reads as `REFUSES`
  (Q1 to Q11) and stops before creating anything, and the file is a single
  transaction, so a stopped or failed paste leaves no trace. Production
  gets the same five steps in its own sitting, before the tag that carries
  the code, after 0114 and 0117, run by the owner after it has been
  explained. The rehearsal covers staging's baseline as `0118-defaults`,
  `0118-no-defaults` and `0118-repaste`, and production's (no
  `completion_notices`) as `0118-without-0107`.

  The staging sitting comes before the pull request that carries the code
  is merged, because the Workers staging deploys `main` at once. After it,
  on staging: lifecycle spec 79's opening check calls the three functions
  and fails on any error, its waiting-list cases write and read
  `mail_outbox`, and `email_checks.mail_queue` reads other than `unknown`.
  Specs 62 and 80 count a mail still on the list as well as one in
  `notification_log`, and read a missing table as holding none. What to
  read once it is pasted, and the 30-day delete, are in `ops/RUNBOOK.md`
  §6.3c.
