# Timed refresh test (ADR 0024 step 71)

A local harness that measures how long the report refresh functions take, `refresh_report_views()` (with 0109 also its four parts, `refresh_report_views_part(1)` to `(4)`, each alone) and `refresh_gamification_views()`, on synthetic data of a chosen size. It is the base of the timed gate that 0109 must pass before its paste (ADR 0024 phase 7).

**It never runs on staging or production.** It builds its own throwaway database, in memory or (with `--server`) on an empty Postgres on this machine, and drops it afterwards. It takes no address: the host is always 127.0.0.1, and a server that belongs to a hosted project or holds any database of its own is refused. It reads no `.env` file and needs no credential. It writes nothing inside the repository.

## Files

| File | What it is |
|---|---|
| `run.mjs` | the timer (Node only). It builds a database at 0107 + 0112 + 0122 + 0108 on PGlite with the migration rehearsal's Supabase shim (`scripts/migration-rehearsal/shim.sql` and `shim-dashboard.sql`): every migration from 0001 through 0107 in order, then 0112, 0122 and 0108, the order of the production sitting without 0109. Then it runs `seed.sql` at the scale asked for and calls both refresh functions. It prints the engine and its version, the machine, the scale, the row counts and the attempt mix, then for each function the wall time of the call and, for each entry of its answer, the milliseconds and rows the function measured and the error (null when the view refreshed); last, the size on disk of each materialized view. Exit code 0 means every error was null, 1 means an entry carried an error or a call failed, and 2 means the run could not start |
| `reads.mjs` | the reads a person waits for (`--reads`, and part of `--gate`): the overdue count of the largest and of a small organisation, the Individual status by organisation, learner and course, the path steps of one path, one path step of one learner (what the completion message reads), the pages of rows the admin's path report reads, what the manager's Report Card reads of the paths of 100 learners (each read, and every page of them together, which has the limit: 500 ms, and 1,500 ms at 60,000 attempts and with `--wide`), a path step deleted and a course's pass rule changed (their triggers). Each runs in three states of the planner's statistics and under two plans, see below |
| `path-report-proof.mjs` | shows that the admin's path report (`lib/paths/report-read.ts`), which reads the parts of `v_path_progress` instead of the view, answers what the view answers: a learner for each case of the path rule, compared both ways. It does the same for the Report Card's reader of every path of some learners, and for the card itself (`computeLearnerInsights`): each path line against the step view, the stored completion and the path report. Run it with `node node_modules/tsx/dist/cli.mjs scripts/refresh-timing/path-report-proof.mjs`, and once more with `--without-0109`, after a change to either |
| `parts.mjs` | with `--with-0109`: the limits of the nightly run's four parts, how they are judged, and the proof at 60,000 attempts that a cancel which ends the single call leaves each of the four calls room |
| `local-db.mjs` | the throwaway database both timers use (this folder and `scripts/scoring-timing`): PGlite, or the local server of `--server` |
| `seed.sql` | the synthetic rows: set-based SQL driven by one scale number, the session setting `refresh_timing.scale` (the number of `course_attempts` rows), with `refresh_timing.statements` as an optional override of the statement count. Every `course_attempts` insert names its `context_kind`. Its header records the shape: 20 organisations, one of them holding 60% of the rows; the context mix (55% Individual, 35% path, 8% journey, 2% preview); revision and abandoned rows; the statements in the shapes the two interaction matviews and the feedback view read; the enrolments and points. It takes no statistics: the timers do, when they want them |
| `seed-wide.sql` | with `--wide` only, after `seed.sql`: 500 more learners in the largest organisation, and either every course assigned to all of it (`--wide courses`, about 19,000 course enrolments) or ten paths assigned to all of it, half of them past due (`--wide paths`, about 5,300 path enrolments) |
| `seed-0109.sql` | with `--with-0109` only, after `seed.sql`: 365 past days of rows in `product_metrics_daily`, one per row of the Overview aggregate, so the nightly run's snapshot inserts into a table that holds a year. No row for today, so the first run stores a whole day and a second run stores nothing |

## Run it

```bash
node scripts/refresh-timing/run.mjs                                   # 20,000 attempts
node scripts/refresh-timing/run.mjs --scale 20000 --statements 100000
node scripts/refresh-timing/run.mjs --scale 600000 --runs 2           # time each function twice
node scripts/refresh-timing/run.mjs --with-0109                       # 0109 too, and a year of daily counts
node scripts/refresh-timing/run.mjs --label "baseline"                # the label printed with the result
node scripts/refresh-timing/run.mjs --with-0109 --gate --scale 60000  # three runs, judged against the limits
node scripts/refresh-timing/run.mjs --with-0109 --reads --scale 4000  # the reads only
node scripts/refresh-timing/run.mjs --with-0109 --gate --scale 4000 --wide paths
node scripts/refresh-timing/run.mjs --with-0109 --reads --scale 1000 --noted  # the slow reads no page makes, too
```

PGlite comes from the migration rehearsal's install: `PGLITE_DIR`, or else the folder the rehearsal's runner installs into under the system temp directory. Run `node scripts/migration-rehearsal/run.mjs` once first if neither exists. This script installs nothing.

Building the schema takes about half a minute. The seed and the refresh calls grow with the scale.

## What a result means

- A PGlite result is a **smoke run, not a timing**. PGlite is Postgres 18 in WebAssembly, in one process, while staging runs Postgres 17.6. It shows that the seed and both functions work at a given size, with every error null.
- The gate's numbers come from a real Postgres 17: the manual job `.github/workflows/report-timing.yml` (a service container, no secret, never staging) runs `--server --with-0109 --gate` at 1,000, 2,000, 4,000, 8,000, 20,000 and 60,000 attempts, and with each `--wide` seed at 1,000, 4,000 and 20,000, then `scripts/scoring-timing` without and with 0109, and the path writer's plans at 60,000. It can be started once the file is on the default branch. Each result is recorded with its scale, engine, version and hardware.
- The gate runs at the server's own settings, as a hosted database does, and prints `jit`, `jit_above_cost` and `pg_jit_available()` with the engine; the gate sets none of them (`scripts/scoring-timing` takes a second pass with `jit` off). Postgres 17 compiles a costly query again at every call of the function that holds it, so 0109 sets `jit = off` on the six functions that read a scoring or progress view or refresh a matview. PGlite has no such compiler: only a real Postgres 17 shows its cost.
- `--gate` calls each function three times, and the overdue count five times, and judges the middle time (exit code 1 when one is over). A limit missed on Postgres 17 means 0109 is not pasted on production, but for the single nightly call's 3.0 s (below):

  | Middle time | 1,000 | 20,000 | 60,000 |
  |---|---|---|---|
  | `refresh_report_views()` (nightly, in one call) | 0.5 s | 3.0 s | recorded |
  | `refresh_gamification_views()` (every 15 minutes) | 0.5 s | 1.0 s | 3.0 s |
  | Full read of `v_journey_progress` | recorded | 0.5 s | 1.5 s |
  | `learning_path_complete_finished()` on the largest path | 0.2 s | 0.5 s | 1.5 s |
  | `attention_overdue_count()` of the largest organisation, middle of five | 0.25 s | 0.25 s | 0.5 s |

- The nightly route does not make that one call: it calls the four parts, each a statement of its own, because the Data API cancels a statement at 8 s (read on the staging database, 2026-12-30). So each part is timed alone, on a session with that cancel, and judged by the middle of its three runs. The run prints each part and their sum. The single call keeps its 0.5 s at 1,000; its 3.0 s, at 20,000 and with `--wide`, is printed as met or missed and does not fail the run (`SINGLE_CALL_GATES` in `run.mjs`).

  | Middle of three | 1,000 | 2,000 to 8,000 | 20,000 | 60,000 | `--wide`, 20,000 |
  |---|---|---|---|---|---|
  | One part, `refresh_report_views_part(1)` to `(4)` | recorded | recorded | 1,250 ms | 3,750 ms | 3,750 ms |
  | The four parts together | 500 ms | recorded | recorded | recorded | recorded |

- At 60,000 attempts, on a server, the reason is shown as well, in a way that does not depend on the machine's speed: the cancel for this proof alone is half of the single call's own middle time. Under it the single call must end with 57014 and leave every `refreshed_at` (ten matviews; `mv_journey_progress` carries none) and the rows of the run log as they were, and each of the four parts must then finish; together they answer all eleven matviews with no error and move the ten. The largest part takes about a third of the single call. One that needs more than half of it fails the proof, and that is a finding; so does a cancel that is not in force. The limits of the parts are judged under the 8 s cancel, as above. PGlite cannot cancel a statement, so it does not run it, and it times a part without the cancel.

- `--gate` also judges the reads of `reads.mjs`, every cell on its own, at 1,000, 2,000, 4,000, 8,000, 20,000 and 60,000 attempts. The states: **none** (no statistics: autovacuum never analyses a small table), **fresh** (`analyze` of everything) and **stale** (as they were before the largest organisation existed: its rows are taken out, everything is analysed, the rows are put back). The plans: **normal**, and **generic** (made without the arguments' values, as Postgres 17 plans the body of a SQL function). A read that takes over 60 s is a failure whether it has a limit or not; PGlite cannot end such a read, so the run ends there and names it.

  | Every cell | 1,000 to 8,000 | 20,000 | 60,000 | `--wide`, any size |
  |---|---|---|---|---|
  | `attention_overdue_count()`, the largest and a small organisation | 250 ms | 250 ms | 500 ms | 500 ms |
  | A path step deleted; a course's pass rule changed | 200 ms | 500 ms | 1,500 ms | as without it |
  | One path step of one learner | 100 ms | 100 ms | 250 ms | 250 ms |
  | One page of the path report: the enrolments; started without a result; the steps | 250 ms | 250 ms | 500 ms | 500 ms |
  | The Report Card's paths of 100 learners, every page of its three reads together | 500 ms | 500 ms | 1,500 ms | 1,500 ms |
  | The other reads | none | none | none | none, all recorded |

  With `--wide` the nightly run in one call is printed against 3.0 s at any size, met or missed; its parts have their limit at 20,000. Every figure is taken alone: the job runs its steps one after another on one machine, and a local figure taken beside other work is repeated alone before it counts. The plan of the overdue count's body, prepared, must hold the learner's key on every scan of `course_attempts`.
- Two reads take about 30 s with stale statistics and many path enrolments at 1,000 attempts (PGlite): every column of `v_path_progress` and of `v_product_enrollments`, by organisation and `overdue`. No page makes them; the overdue count filters `v_path_progress` the same way for fewer columns, and the gate judges it. So the two run with `--noted` only; `tests/unit/scoring-view-readers.test.ts` fails when the app starts to read one of these views in another way than the reads it names.
- 600,000 and 6 million attempts are capacity runs: they are recorded when a machine can hold them, and they decide nothing about the paste.
- Before 0109 the two functions of 0112 give a duration's seconds field only (`extract(milliseconds …)`), so a view that takes 75 s reads as 15,000 ms. Read the wall time of such a call. 0109's functions give the whole elapsed time.
- The seed marks every completed row as settled, the way 0107's backfill marks history. The completion sweep at the start of each function therefore finds no candidate, and the timing is the views' own. The sweep's entry is still printed.
- The seed's shape is the architect's assumption, not a measurement of production. It is recorded with every result (the counts and the mix are printed).
