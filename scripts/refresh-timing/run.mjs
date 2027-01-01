#!/usr/bin/env node
// scripts/refresh-timing/run.mjs — the timed refresh test's timer (ADR 0024
// step 71). See README.md in this folder. Local or CI only: it builds its
// own throwaway database and never connects to staging or production.
//
//   node scripts/refresh-timing/run.mjs                       PGlite, scale 20000
//   node scripts/refresh-timing/run.mjs --scale 20000 --statements 100000
//   node scripts/refresh-timing/run.mjs --runs 2              time each function twice
//   node scripts/refresh-timing/run.mjs --with-0109           0109 too, and a year of daily counts
//   node scripts/refresh-timing/run.mjs --with-0109 --gate --scale 60000 [--server]
//
// What it does: builds a database at 0107 + 0112 + 0122 + 0108 on an
// embedded Postgres (PGlite; the version the migration rehearsal pins), with
// the rehearsal's Supabase shim: shim.sql and shim-dashboard.sql, every
// migration from 0001 through 0107 in order, then 0112, 0122 and 0108 (the
// production order of the sitting, without 0109 unless --with-0109 is
// given); runs seed.sql at the scale asked for (and, with --with-0109,
// seed-0109.sql: a year of daily counts); then calls
// refresh_report_views(), with 0109 also its four parts, each in a statement
// of its own, and refresh_gamification_views() and prints, for
// each entry of their answers, the milliseconds and rows the function
// measured, every error, and the wall time of each call, with the engine
// and its version, the scale and the row counts; then the size on disk of
// each materialized view, its index included. It writes nothing inside
// the repository; the database lives in memory and goes with the process.
//
// The database: PGlite, the migration rehearsal's install (PGLITE_DIR, or its
// folder under the system temp directory); or, with --server, an empty
// Postgres on this machine. local-db.mjs says what it refuses. This script
// installs nothing.
//
// --gate (with --with-0109): the limits of ADR 0024 step 71 on the schema with
// 0109, and the reads below. Each function runs three times
// and the middle one counts; so do a full read of v_journey_progress and
// learning_path_complete_finished() on the path with the most learners, after
// one of its steps was removed, in a transaction that is rolled back; and
// attention_overdue_count() of the organisation with the most members, five
// times, because the Attention Center calls it while a person waits. On an
// engine other than Postgres 17 the figures are printed and prove nothing.
//
// The nightly work is judged part by part (parts.mjs): each part alone, on a
// session with the Data API's 8 s cancel, and the four together at 1,000. The
// single call stays timed, without that cancel. At 60,000 the single call must
// be cancelled under it and change nothing, and the four parts must then all
// refresh; PGlite cannot cancel a statement, so there the proof is not run.
//
// --reads (part of --gate): the reads a person waits for (reads.mjs), without
// statistics, with fresh and with old ones, under a normal and a generic plan;
// scales 1000, 2000, 4000, 8000, 20000 and 60000. --noted adds the slow reads no
// page makes. --wide courses or --wide paths: many enrolments (seed-wide.sql).
//
// Exit code: 0 every entry's error is null (and, with --gate, every limit
// holds), 1 an entry carried an error, a call failed or a limit is exceeded, 2
// the run could not start.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./local-db.mjs";
import { CANCEL, cancelProof, judgeCall, judgeParts, PARTS, PROOF_SCALE } from "./parts.mjs";
import { CAP_MS, countScans, keepStatistics, makeStale, READ_LIMITS, readMatrix, readsOf, subjects } from "./reads.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const REHEARSAL = path.join(ROOT, "scripts", "migration-rehearsal");

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
};
const SCALE = Number(opt("scale", "20000"));
const STATEMENTS = opt("statements", "");
const WITH_0109 = argv.includes("--with-0109");
const SERVER = argv.includes("--server");
const GATE = argv.includes("--gate");
const WITH_READS = GATE || argv.includes("--reads");
const WIDE = opt("wide", "");
const CHOSEN = readsOf({ with0109: WITH_0109, noted: argv.includes("--noted") });
const RUNS = Number(opt("runs", GATE ? "3" : "1"));
/** The limits in ms (null = recorded only), by scale. */
const LIMITS = {
  refresh_report_views: { 1000: 500, 20000: 3000, 60000: null },
  refresh_gamification_views: { 1000: 500, 20000: 1000, 60000: 3000 },
  v_journey_progress: { 1000: null, 20000: 500, 60000: 1500 },
  learning_path_complete_finished: { 1000: 200, 20000: 500, 60000: 1500 },
  attention_overdue_count: { 1000: 250, 20000: 250, 60000: 500 },
};
/** The limit at this scale. The seeds with many enrolments: 3 s for the nightly run in one call and 500 ms for the overdue count, at any scale. */
const WIDE_LIMITS = { refresh_report_views: 3000, attention_overdue_count: 500 };
/** The nightly run in one call: its 3 s (above 1,000 attempts, and on the seeds with many enrolments) is printed as met or missed and fails nothing, because the route calls the parts, which are judged. With true a miss fails the run. Its 500 ms at 1,000 always does. */
const SINGLE_CALL_GATES = false;
const limitOf = (key, byScale) => (WIDE && key in WIDE_LIMITS ? WIDE_LIMITS[key] : byScale[SCALE] ?? null);
/** How often the overdue count is read; the middle one counts. */
const OVERDUE_READS = 5;
const LABEL = opt("label", "SMOKE, not a timing");

function setupError(text) {
  console.log(`SETUP ERROR: ${text}`);
  process.exit(2);
}
if (!Number.isInteger(SCALE) || SCALE < 100) setupError("--scale must be a whole number of at least 100");
if (STATEMENTS !== "" && !/^\d+$/.test(STATEMENTS)) setupError("--statements must be a whole number");
if (!Number.isInteger(RUNS) || RUNS < 1) setupError("--runs must be 1 or more");
if (GATE && !WITH_0109) setupError("--gate needs --with-0109");
if (WITH_READS && !(SCALE in READ_LIMITS.overdue_count)) setupError(`--gate and --reads take a scale of ${Object.keys(READ_LIMITS.overdue_count).filter((k) => k !== "wide").join(", ")}`);
if (!["", "courses", "paths"].includes(WIDE)) setupError("--wide takes courses or paths");

// --- the database ------------------------------------------------------------
const files = fs.readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
const num = (f) => Number(f.slice(0, 4));
const byNum = new Map(files.map((f) => [num(f), f]));
const order = [
  ...files.filter((f) => num(f) <= 107),
  byNum.get(112),
  byNum.get(122),
  byNum.get(108),
  ...(WITH_0109 ? [byNum.get(109)] : []),
];
if (order.some((f) => !f)) setupError("a migration of the order 0001-0107, 0112, 0122, 0108 is missing");

async function exec(db, label, sql) {
  const t0 = performance.now();
  try {
    await db.exec(sql);
  } catch (e) {
    setupError(`${label} failed: ${e?.code ?? ""} ${String(e?.message ?? e).split("\n")[0]}`);
  }
  return performance.now() - t0;
}

const db = await openDatabase({ server: SERVER }).catch((e) => setupError(String(e?.message ?? e).split("\n")[0]));
console.log(`refresh timing: ${LABEL}`);
console.log(`engine: ${db.engine}, on ${os.cpus()[0]?.model ?? "an unknown CPU"} (${os.cpus().length} threads), Node ${process.version}`);

let ms = await exec(db, "shim.sql", fs.readFileSync(path.join(REHEARSAL, "shim.sql"), "utf8"));
ms += await exec(db, "shim-dashboard.sql", fs.readFileSync(path.join(REHEARSAL, "shim-dashboard.sql"), "utf8"));
for (const f of order) {
  ms += await exec(db, f, fs.readFileSync(path.join(MIG, f), "utf8"));
}
console.log(`schema: ${order.length} migration files (0001-0107, 0112, 0122, 0108${WITH_0109 ? ", 0109" : ""}) in ${(ms / 1000).toFixed(1)} s`);

await exec(db, "the scale", `select set_config('refresh_timing.scale', '${SCALE}', false), set_config('refresh_timing.statements', '${STATEMENTS}', false)`);
const seedMs = await exec(db, "seed.sql", fs.readFileSync(path.join(HERE, "seed.sql"), "utf8"));
if (WIDE) await exec(db, "seed-wide.sql", `select set_config('refresh_timing.wide', '${WIDE}', false);\n${fs.readFileSync(path.join(HERE, "seed-wide.sql"), "utf8")}`);
const seed0109Ms = WITH_0109
  ? await exec(db, "seed-0109.sql", fs.readFileSync(path.join(HERE, "seed-0109.sql"), "utf8"))
  : 0;
const count = async (sql) => Number((await db.query(sql)).rows[0].n);
const counts = {
  organisations: await count("select count(*) as n from public.organizations"),
  learners: await count("select count(*) as n from auth.users"),
  courses: await count("select count(*) as n from public.courses"),
  paths: await count("select count(*) as n from public.learning_paths"),
  journeys: await count("select count(*) as n from public.journey_programs"),
  journey_enrolments: await count("select count(*) as n from public.journey_enrollments"),
  attempts: await count("select count(*) as n from public.course_attempts"),
  statements: await count("select count(*) as n from public.xapi_statements"),
  xp_events: await count("select count(*) as n from public.xp_events"),
  ...(WITH_0109 ? { daily_rows: await count("select count(*) as n from public.product_metrics_daily") } : {}),
};
const mix = (await db.query(`select context_kind, count(*) as n,
    count(*) filter (where is_revision) as revision, count(*) filter (where status = 'abandoned') as abandoned,
    count(*) filter (where completion_status = 'completed') as completed
  from public.course_attempts group by 1 order by 1`)).rows;
console.log(`scale: ${SCALE} attempts asked; seeded in ${((seedMs + seed0109Ms) / 1000).toFixed(1)} s: ` +
  Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", "));
for (const r of mix) {
  console.log(`  ${String(r.context_kind).padEnd(10)} ${String(r.n).padStart(9)} rows: revision ${r.revision}, abandoned ${r.abandoned}, completed ${r.completed}`);
}

// --- the reads a person waits for, before any statistics are taken --------------
await keepStatistics(db);
const cells = [];
const who = WITH_READS ? await subjects(db) : null;
if (WITH_READS) {
  const enrolled = await count("select count(*) as n from public.v_course_enrollments_expanded");
  const pathEnrolled = await count("select count(*) as n from public.v_path_enrollments_expanded");
  console.log(`  enrolments: Individual ${enrolled}, learning paths ${pathEnrolled}${WIDE ? ` (the seed with many ${WIDE} enrolments)` : ""}`);
  console.log(`  the Report Card's round: ${who.learners.length} learners`);
  cells.push(...await readMatrix(db, { state: "none", who, reads: CHOSEN }));
}
await db.exec("analyze");
if (WITH_READS) cells.push(...await readMatrix(db, { state: "fresh", who, reads: CHOSEN }));

let errors = 0;
const walls = {};
const wallOf = async (key, call) => {
  const t0 = performance.now();
  const rows = (await call()).rows;
  (walls[key] ??= []).push(performance.now() - t0);
  return rows;
};
const partWalls = {};
const CALLS = [
  { fn: "refresh_report_views", args: "" },
  ...(WITH_0109 ? PARTS.map((part) => ({ fn: "refresh_report_views_part", args: String(part), part })) : []),
  { fn: "refresh_gamification_views", args: "" },
];
for (let run = 1; run <= (WITH_READS && !GATE ? 0 : RUNS); run += 1) {
  for (const { fn, args, part } of CALLS) {
    if (part) await db.exec(`set statement_timeout = '${CANCEL}'`);
    const t0 = performance.now();
    let entries;
    try {
      entries = (await db.query(`select public.${fn}(${args}) as r`)).rows[0].r;
    } catch (e) {
      errors += 1;
      console.log(`\n${fn}(${args}) run ${run}: FAILED ${e?.code ?? ""} ${String(e?.message ?? e).split("\n")[0]}`);
      continue;
    } finally {
      if (part) await db.exec("reset statement_timeout");
    }
    const wall = performance.now() - t0;
    (part ? partWalls[part] ??= [] : walls[fn] ??= []).push(wall);
    console.log(`\n${fn}(${args}) run ${run}: ${wall.toFixed(0)} ms wall`);
    console.log(`  ${"entry".padEnd(34)} ${"ms".padStart(10)} ${"rows".padStart(10)}  error`);
    for (const e of entries) {
      if (e.error != null) errors += 1;
      const extra = e.view === "completion_sweep" && e.sweep ? ` (sweep: candidates ${e.sweep.candidates}, stopped ${e.sweep.stopped})` : "";
      console.log(`  ${String(e.view).padEnd(34)} ${Number(e.ms).toFixed(1).padStart(10)} ${String(e.rows ?? "-").padStart(10)}  ${e.error ?? "null"}${extra}`);
    }
  }
}
let over = 0;
if (WITH_0109 && (GATE || !WITH_READS)) {
  console.log(`\nthe nightly run's four parts at ${SCALE} attempts${WIDE ? `, many ${WIDE} enrolments` : ""}, each alone under the ${CANCEL} cancel; the middle one of ${RUNS} runs, ms`);
  for (const r of judgeParts(partWalls, { scale: SCALE, wide: WIDE, times: RUNS })) {
    if (GATE && r.over) over += 1;
    console.log(`  ${r.name.padEnd(34)} ${(r.mid ?? NaN).toFixed(0).padStart(7)}  (${r.all.map((x) => x.toFixed(0)).join(", ")})  limit ${r.limit ?? "none, recorded"}${r.over ? "  OVER" : ""}`);
  }
}
if (GATE) {
  try {
    // the path with the most learners, and its last step
    const [p] = (await db.query(`select t.path_id,
        (select l.course_id from public.learning_path_courses l where l.path_id = t.path_id order by l.step_number desc limit 1) as course_id
      from (select path_id, count(*) as n from public.v_path_progress group by 1 order by 2 desc, 1 limit 1) t`)).rows;
    let completed = 0;
    for (let run = 1; run <= RUNS; run += 1) {
      await wallOf("v_journey_progress", () => db.query("select count(*), max(pct), max(journey_score) from public.v_journey_progress"));
      await db.exec("begin");
      try {
        await db.query("delete from public.learning_path_courses where path_id = $1 and course_id = $2", [p.path_id, p.course_id]);
        const [r] = await wallOf("learning_path_complete_finished", () =>
          db.query("select count(*) as n from public.learning_path_complete_finished($1)", [p.path_id]));
        completed = Number(r.n);
      } finally {
        await db.exec("rollback");
      }
    }
    const [o] = (await db.query(`select organization_id, count(*) as n from public.organization_members
      where status = 'active' group by 1 order by 2 desc, 1 limit 1`)).rows;
    let overdue = 0;
    for (let read = 1; read <= OVERDUE_READS; read += 1) {
      const [r] = await wallOf("attention_overdue_count", () =>
        db.query("select overdue_count as n from public.attention_overdue_count($1)", [o.organization_id]));
      overdue = Number(r.n);
    }
    console.log(`\ngate at ${SCALE} attempts, ${counts.journey_enrolments} journey enrolments; the middle one of ${RUNS} runs (of ${OVERDUE_READS} for the overdue count), ms`);
    for (const [key, byScale] of Object.entries(LIMITS)) {
      const all = walls[key] ?? [];
      const mid = [...all].sort((x, y) => x - y)[Math.floor(all.length / 2)];
      const limit = limitOf(key, byScale);
      const { red, words } = judgeCall(key, mid, limit, { scale: SCALE, wide: WIDE, gates: SINGLE_CALL_GATES });
      if (red) over += 1;
      console.log(`  ${key.padEnd(34)} ${(mid ?? NaN).toFixed(0).padStart(7)}  (${all.map((x) => x.toFixed(0)).join(", ")})  limit ${limit ?? "none, recorded"}${words}`);
    }
    console.log(`  the completion call completed ${completed} learner(s); the overdue count, of an organisation of ${o.n} active members, reads ${overdue}`);
    if (SCALE === PROOF_SCALE && !WIDE) {
      if (SERVER) {
        const single = [...(walls.refresh_report_views ?? [])].sort((x, y) => x - y);
        const proof = await cancelProof(db, single[Math.floor(single.length / 2)]);
        over += proof.wrong.length;
        console.log(`  ${proof.text}${proof.wrong.map((w) => `\n    OVER: ${w}`).join("")}`);
      } else console.log("  the proof of the cancel is not run: PGlite cannot cancel a statement");
    }
    if (!db.version.startsWith("17")) console.log(`  Postgres ${db.version} is not the hosted version (17): a smoke run, which proves no limit`);
  } catch (e) {
    errors += 1;
    console.log(`gate: FAILED ${e?.code ?? ""} ${String(e?.message ?? e).split("\n")[0]}`);
  }
}
if (WITH_READS) {
  await makeStale(db, who.org);
  cells.push(...await readMatrix(db, { state: "stale", who, reads: CHOSEN }));
  const cell = (key, state, plan) => cells.find((c) => c.key === key && c.state === state && c.plan === plan);
  const text = (c) => (c.over60 ? `>${CAP_MS / 1000}s` : c.ms.toFixed(c.ms < 10 ? 1 : 0));
  console.log(`\nreads at ${SCALE} attempts${WIDE ? `, many ${WIDE} enrolments` : ""}, ms: no statistics | fresh | from before the largest organisation; each: normal plan / generic plan`);
  for (const r of CHOSEN) {
    const limit = (WIDE && READ_LIMITS[r.key]?.wide) || (READ_LIMITS[r.key]?.[SCALE] ?? null);
    const mine = cells.filter((c) => c.key === r.key);
    const bad = mine.filter((c) => c.over60 || (limit !== null && c.ms > limit)).length;
    over += bad;
    console.log(`  ${r.name.padEnd(46)} ${["none", "fresh", "stale"].map((s) => `${text(cell(r.key, s, "normal"))} / ${text(cell(r.key, s, "generic"))}`.padStart(15)).join(" |")}  limit ${limit ?? "none, recorded"}, rows ${[...new Set(mine.map((c) => c.n))].join(" or ")}${bad ? `  OVER (${bad} of ${mine.length})` : ""}`);
  }
  if (WITH_0109) {
    const scans = await countScans(db, who.org);
    const open = scans.filter((s) => !/user_id = /.test(s) && !/\bid = /.test(s));
    if (!scans.length || open.length) over += 1;
    console.log(`  the overdue count's body, prepared: ${scans.length} scan(s) of course_attempts, ${open.length} without the learner's key${!scans.length || open.length ? "  OVER" : ""}`);
  }
}
const sizes = (await db.query(`select c.relname, pg_total_relation_size(c.oid) as bytes
  from pg_class c where c.relkind = 'm' and c.relnamespace = 'public'::regnamespace order by 2 desc, 1`)).rows;
console.log("\nmaterialized views on disk, indexes included (kB): " +
  sizes.map((s) => `${s.relname} ${Math.round(Number(s.bytes) / 1024)}`).join(", "));
await db.close();
console.log(`\nRESULT: ${errors === 0 ? "every error null" : `${errors} error(s)`}${WITH_READS ? `, ${over} limit(s) exceeded` : ""} (${LABEL})`);
process.exitCode = errors === 0 && over === 0 ? 0 : 1;
