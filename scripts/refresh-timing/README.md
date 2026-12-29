# Timed refresh test (ADR 0024 step 71)

A local harness that measures how long the two report refresh functions take, `refresh_report_views()` and `refresh_gamification_views()`, on synthetic data of a chosen size. It is the base of the timed gate that 0109 must pass before its paste (ADR 0024 phase 7).

**It never runs on staging or production.** It builds its own throwaway database, in memory or (with `--server`) on an empty Postgres on this machine, and drops it afterwards. It takes no address: the host is always 127.0.0.1, and a server that belongs to a hosted project or holds any database of its own is refused. It reads no `.env` file and needs no credential. It writes nothing inside the repository.

## Files

| File | What it is |
|---|---|
| `run.mjs` | the timer (Node only). It builds a database at 0107 + 0112 + 0122 + 0108 on PGlite with the migration rehearsal's Supabase shim (`scripts/migration-rehearsal/shim.sql` and `shim-dashboard.sql`): every migration from 0001 through 0107 in order, then 0112, 0122 and 0108, the order of the production sitting without 0109. Then it runs `seed.sql` at the scale asked for and calls both refresh functions. It prints the engine and its version, the machine, the scale, the row counts and the attempt mix, then for each function the wall time of the call and, for each entry of its answer, the milliseconds and rows the function measured and the error (null when the view refreshed); last, the size on disk of each materialized view. Exit code 0 means every error was null, 1 means an entry carried an error or a call failed, and 2 means the run could not start |
| `local-db.mjs` | the throwaway database both timers use (this folder and `scripts/scoring-timing`): PGlite, or the local server of `--server` |
| `seed.sql` | the synthetic rows: set-based SQL driven by one scale number, the session setting `refresh_timing.scale` (the number of `course_attempts` rows), with `refresh_timing.statements` as an optional override of the statement count. Every `course_attempts` insert names its `context_kind`. Its header records the shape: 20 organisations, one of them holding 60% of the rows; the context mix (55% Individual, 35% path, 8% journey, 2% preview); revision and abandoned rows; the statements in the shapes the two interaction matviews and the feedback view read; the enrolments and points |
| `seed-0109.sql` | with `--with-0109` only, after `seed.sql`: 365 past days of rows in `product_metrics_daily`, one per row of the Overview aggregate, so the nightly run's snapshot inserts into a table that holds a year. No row for today, so the first run stores a whole day and a second run stores nothing |

## Run it

```bash
node scripts/refresh-timing/run.mjs                                   # 20,000 attempts
node scripts/refresh-timing/run.mjs --scale 20000 --statements 100000
node scripts/refresh-timing/run.mjs --scale 600000 --runs 2           # time each function twice
node scripts/refresh-timing/run.mjs --with-0109                       # 0109 too, and a year of daily counts
node scripts/refresh-timing/run.mjs --label "baseline"                # the label printed with the result
node scripts/refresh-timing/run.mjs --with-0109 --gate --scale 60000  # three runs, judged against the limits
```

PGlite comes from the migration rehearsal's install: `PGLITE_DIR`, or else the folder the rehearsal's runner installs into under the system temp directory. Run `node scripts/migration-rehearsal/run.mjs` once first if neither exists. This script installs nothing.

Building the schema takes about half a minute. The seed and the refresh calls grow with the scale.

## What a result means

- A PGlite result is a **smoke run, not a timing**. PGlite is Postgres 18 in WebAssembly, in one process, while staging runs Postgres 17.6. It shows that the seed and both functions work at a given size, with every error null.
- The gate's numbers come from a real Postgres 17: the manual job `.github/workflows/report-timing.yml` (a service container, no secret, never staging) runs `--server --with-0109 --gate` at 1,000, 20,000 and 60,000 attempts, then `scripts/scoring-timing`. It can be started once the file is on the default branch. Each result is recorded with its scale, engine, version and hardware.
- `--gate` calls each function three times, and the overdue count five times, and judges the middle time (exit code 1 when one is over). A limit missed on Postgres 17 means 0109 is not pasted on production:

  | Middle time | 1,000 | 20,000 | 60,000 |
  |---|---|---|---|
  | `refresh_report_views()` (nightly) | 0.5 s | 3.0 s | recorded |
  | `refresh_gamification_views()` (every 15 minutes) | 0.5 s | 1.0 s | 3.0 s |
  | Full read of `v_journey_progress` | recorded | 0.5 s | 1.5 s |
  | `learning_path_complete_finished()` on the largest path | 0.2 s | 0.5 s | 1.5 s |
  | `attention_overdue_count()` of the largest organisation, middle of five | recorded | 0.25 s | 0.5 s |

- 600,000 and 6 million attempts are capacity runs: they are recorded when a machine can hold them, and they decide nothing about the paste.
- Before 0109 the two functions of 0112 give a duration's seconds field only (`extract(milliseconds …)`), so a view that takes 75 s reads as 15,000 ms. Read the wall time of such a call. 0109's functions give the whole elapsed time.
- The seed marks every completed row as settled, the way 0107's backfill marks history. The completion sweep at the start of each function therefore finds no candidate, and the timing is the views' own. The sweep's entry is still printed.
- The seed's shape is the architect's assumption, not a measurement of production. It is recorded with every result (the counts and the mix are printed).
