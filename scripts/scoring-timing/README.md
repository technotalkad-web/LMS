# The scoring views' times (ADR 0024 step 9)

A local harness that puts 0107's two scoring views and 0122's one-pass bodies side by side in one database: the same rows, the plan, and the time of every read that meets them. **It never runs on staging or production.** It builds its own throwaway databases, in memory or (with `--server`) on an empty Postgres on this machine (`scripts/refresh-timing/local-db.mjs`: always 127.0.0.1, any other server refused). It reads no `.env` file and needs no credential.

```bash
node scripts/scoring-timing/run.mjs                                  # 1,000, 20,000 and 60,000 attempts, 5 rounds, three runs
node scripts/scoring-timing/run.mjs --scales 1000,20000 --rounds 7 --runs 1
node scripts/scoring-timing/run.mjs --with-0109                      # 0122's bodies only, on the schema with 0109
node scripts/scoring-timing/run.mjs --with-0109 --plans              # no times: the path writer's plans at 60,000; by hand, not in the job
```

PGlite comes from the migration rehearsal's install (`PGLITE_DIR`, or the rehearsal's folder under the system temp directory); nothing is installed here.

## What it does

For each scale: the migrations 0001 to 0107, 0112 and 0108 with the rehearsal's shim; the rows of `scripts/refresh-timing/seed.sql` (the seed of the timed refresh test, step 71); then `analyze`, then one warm-up round and the measured rounds. A round sets 0107's bodies and measures what a limit or a control compares with (the `official_attempt_in_context` call and the two full reads), then sets 0122's and measures everything, so load on the machine falls on both. The median is printed. Both bodies are read from the migration files (`one-pass-oracle.mjs` of the rehearsal).

The whole is done three times (`--runs`), each time on new databases, and the middle figure of the three counts. For the path row and the row that completes a path the worst of the three counts, against the cap and, in each plan state, against twice the middle one of the smaller size: the path row was seen to have two values at 60,000 (34.6, 34.1 and 12.9 ms), and a middle figure can hide one. All three are printed.

A writer call reads the learner's own attempts, and the seed gives a learner about 20 at 1,000 and about 200 at 20,000 and above. A limit that is a multiple of the 1,000 figure would then compare a light learner with a heavy one. So the learner of the path calls holds 200 attempts at every size: the timer takes one with 200 or fewer and adds closed, settled ones. At most four of them stand on any one path step, the measured one included, because a learner of the 20,000 seed holds about that many on a step and a heavier learner at 1,000 would loosen the limit; the others are Individual. The timer checks that no path step of the learner changed, and takes the statistics after that. At 1,000 it adds about 180 rows; the counts are printed.

Everything is measured twice in each database, one pass after the other: with the server's own just-in-time setting (printed) and with `jit` off for the session. A database without that compiler gives the second figure. Every limit is judged under both. Each pass starts with the functions as a new session finds them, or the second would read faster only because the first had left its plans behind.

The path row and the row that completes a path are timed in two plan states, each by force and each judged against itself. A function plans its statements anew at the first calls of a session, and again after a `vacuum` or an `analyze` of a table it reads; after that the server keeps the plans. The first state costs up to three times as much as the second, so a figure that falls on one side at 1,000 and on the other at 60,000 says nothing about growth. The timer takes every statement planned anew (`plan_cache_mode = force_custom_plan`) and the plans kept (`force_generic_plan`), after one call that is not counted, on 0122's bodies; and the path row on 0107's body in both states, one call each, for the control. The cap of 100 ms is judged on the planned state and on the first call of a new session, the two dear ones.

The row "as the server chooses" is judged against the cap only. The timer also prints it against twice the smaller sizes, as the rule was first written: a figure over that reads "missed", also in the RESULT line, and does not fail the run. What this measure does not see is a shift between the two states, when more calls than before are planned ones. Only the cap holds that.

`--plans` (`plans.mjs`) times nothing and judges nothing; it is run by hand when a figure needs an explanation. At 60,000 attempts, on three databases, with `jit` off, it prints whether the statistics of `course_attempts` come from a sample, twelve path row calls in a row of a new session, four more after a `vacuum` and after an `analyze` of that table, the time of every statement in such calls (`auto_explain`), and the whole plans of one call under `force_custom_plan` and one under `force_generic_plan`.

0109 replaces `v_path_step_status`, which the writer call, the launch and the step trigger read. `--with-0109` measures them on the schema with it (0122, 0108 and 0109 after 0112): 0122's bodies only, so the comparison of the two bodies, the control and the two full reads, whose limit is a multiple of 0107's time, do not apply; the plans and the fixed limits do.

It fails (exit 1) when:

- the md5 of every row of the two scoring views, the two summaries, `v_path_step_status` or `v_path_progress` differs between the bodies;
- the plan of a read of one context does not hold the learner and the context on the scan of `course_attempts` inside the scoring subquery, or that of one path and learner of `v_path_step_status` does not hold the learner there;
- 0107's body is not the slow one at 20,000 attempts and above, or keeps the path writer's limits there in either plan state (the controls: the measure would be empty);
- a measured time is over its limit in the table.

The writer calls work on a row whose settled mark is taken off first, in a transaction that is rolled back, and each answer is checked (official, and the path completed or not), so a call that returns early is an error and not a good time.

## The limits (0122)

They stand in `limits.mjs`; `tests/unit/report-timing.test.ts` compares them with this table.

| Measure | 1,000 | 20,000 | 60,000 |
|---|---|---|---|
| One `official_attempt_in_context` call | 10 ms | 10 ms | 10 ms, and at most twice the 1,000 figure |
| One writer call, Individual row; one `launch_context` with a path | 60 ms | 60 ms | 60 ms, and at most twice the 1,000 figure |
| One writer call, path row; the row that completes a path: as the server chooses, and the first call of a session | 100 ms | 100 ms | 100 ms |
| The same two rows, every statement planned anew | 100 ms | 100 ms, and at most twice the 1,000 figure | 100 ms, and at most twice the 1,000 figure and twice the 20,000 figure |
| The same two rows, the plans kept | recorded | at most twice the 1,000 figure | at most twice the 1,000 figure and twice the 20,000 figure |
| Full read of each summary | at most 1.1 times 0107's body | the same | the same |
| Delete of one path step (the trigger) | 0.2 s | 0.5 s | 1.5 s |
| `refresh_gamification_views()` | 0.5 s | 1.0 s | 3.0 s |

The machine must be idle. "Twice" has a floor of 1 ms, below which the clock decides; in the two plan states it means twice the same state's own figure. `refresh_report_views()`, `v_journey_progress` and the function that completes a path after a step is removed are timed by `scripts/refresh-timing`, on the schema with 0109.

**The method of record** for the path row and the row that completes a path was at most 100 ms and at most three times the 1,000 figure, on a learner as the seed made it (about 20 attempts). The timer takes that figure at 1,000 before it adds a row, in each plan state, and prints the larger sizes against three times their own state's. A figure over it reads "missed by the method of record", also in the RESULT line. This reports; it does not fail the run.

What one weight of learner no longer shows is the growth of a call with the learner's own attempts. Only the 100 ms hold that.

## What a result means

PGlite is Postgres 18 in WebAssembly, in one process; the hosted databases run Postgres 17. The rows do not depend on the version, but the plan and the times do: a result here is a smoke run. **The limits are met only when they hold on a real Postgres 17**, with the engine, version and hardware recorded beside them: the manual job `.github/workflows/report-timing.yml` runs this script with `--server`, without and with 0109.
