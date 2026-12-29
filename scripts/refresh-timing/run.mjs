#!/usr/bin/env node
// scripts/refresh-timing/run.mjs — the timed refresh test's timer (ADR 0024
// step 71). See README.md in this folder. Local or CI only: it builds its
// own throwaway database and never connects to staging or production.
//
//   node scripts/refresh-timing/run.mjs                       PGlite, scale 20000
//   node scripts/refresh-timing/run.mjs --scale 20000 --statements 100000
//   node scripts/refresh-timing/run.mjs --runs 2              time each function twice
//   node scripts/refresh-timing/run.mjs --with-0109           0109 too, and a year of daily counts
//
// What it does: builds a database at 0107 + 0112 + 0122 + 0108 on an
// embedded
// Postgres (PGlite; the version the migration rehearsal pins), with the
// rehearsal's Supabase shim: shim.sql and shim-dashboard.sql, every
// migration from 0001 through 0107 in order, then 0112, 0122 and 0108 (the
// production order of the sitting, without 0109 unless --with-0109 is
// given); runs seed.sql at the scale asked for (and, with --with-0109,
// seed-0109.sql: a year of daily counts); then calls
// refresh_report_views() and refresh_gamification_views() and prints, for
// each entry of their answers, the milliseconds and rows the function
// measured, every error, and the wall time of each call, with the engine
// and its version, the scale and the row counts; then the size on disk of
// each materialized view, its index included. It writes nothing inside
// the repository; the database lives in memory and goes with the process.
//
// PGlite: PGLITE_DIR names a folder where @electric-sql/pglite is installed
// (as for the rehearsal). Without it, the folder the rehearsal's runner
// installs into under the system temp directory is used if it is there;
// this script installs nothing.
//
// Exit code: 0 every entry's error is null, 1 an entry carried an error or a
// call failed, 2 the run could not start.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const REHEARSAL = path.join(ROOT, "scripts", "migration-rehearsal");
const PGLITE_VERSION = JSON.parse(fs.readFileSync(path.join(REHEARSAL, "expectations.json"), "utf8")).pglite;

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
};
const SCALE = Number(opt("scale", "20000"));
const STATEMENTS = opt("statements", "");
const RUNS = Number(opt("runs", "1"));
const WITH_0109 = argv.includes("--with-0109");
const LABEL = opt("label", "SMOKE, not a timing");

function setupError(text) {
  console.log(`SETUP ERROR: ${text}`);
  process.exit(2);
}
if (!Number.isInteger(SCALE) || SCALE < 100) setupError("--scale must be a whole number of at least 100");
if (STATEMENTS !== "" && !/^\d+$/.test(STATEMENTS)) setupError("--statements must be a whole number");
if (!Number.isInteger(RUNS) || RUNS < 1) setupError("--runs must be 1 or more");

// --- PGlite (the rehearsal's install; nothing is installed here) -----------
function packageDir(dir) {
  const own = path.join(dir, "package.json");
  if (fs.existsSync(own)) {
    try {
      if (JSON.parse(fs.readFileSync(own, "utf8")).name === "@electric-sql/pglite") return dir;
    } catch {
      // not a package folder; fall through to the npm prefix layout
    }
  }
  return path.join(dir, "node_modules", "@electric-sql", "pglite");
}
async function loadPglite() {
  const dir = process.env.PGLITE_DIR
    ? path.resolve(process.env.PGLITE_DIR)
    : path.join(os.tmpdir(), `lms-migration-rehearsal-pglite-${PGLITE_VERSION}`);
  const pkgFile = path.join(packageDir(dir), "package.json");
  if (!fs.existsSync(pkgFile)) {
    setupError(`@electric-sql/pglite not found under ${dir}: run the migration rehearsal once, or set PGLITE_DIR`);
  }
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
  if (pkg.version !== PGLITE_VERSION) setupError(`@electric-sql/pglite ${pkg.version} found; the rehearsal pins ${PGLITE_VERSION}`);
  const dot = pkg.exports?.["."];
  const entry = (typeof dot === "string" ? dot : dot?.import?.default ?? dot?.import) ?? pkg.module ?? pkg.main;
  const mod = await import(pathToFileURL(path.join(packageDir(dir), entry)).href);
  return { PGlite: mod.PGlite, version: pkg.version };
}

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

const { PGlite, version } = await loadPglite();
const db = await PGlite.create();
const engine = (await db.query("show server_version")).rows[0].server_version;
console.log(`refresh timing: ${LABEL}`);
console.log(`engine: PGlite ${version} (Postgres ${engine}), in memory, on ${os.cpus()[0]?.model ?? "an unknown CPU"} (${os.cpus().length} threads), Node ${process.version}`);

let ms = await exec(db, "shim.sql", fs.readFileSync(path.join(REHEARSAL, "shim.sql"), "utf8"));
ms += await exec(db, "shim-dashboard.sql", fs.readFileSync(path.join(REHEARSAL, "shim-dashboard.sql"), "utf8"));
for (const f of order) {
  if (num(f) === 109) await exec(db, "the 0109 draft lock", "set adr0024.rehearsal_0109 = 'on'");
  ms += await exec(db, f, fs.readFileSync(path.join(MIG, f), "utf8"));
}
console.log(`schema: ${order.length} migration files (0001-0107, 0112, 0122, 0108${WITH_0109 ? ", 0109" : ""}) in ${(ms / 1000).toFixed(1)} s`);

await exec(db, "the scale", `select set_config('refresh_timing.scale', '${SCALE}', false), set_config('refresh_timing.statements', '${STATEMENTS}', false)`);
const seedMs = await exec(db, "seed.sql", fs.readFileSync(path.join(HERE, "seed.sql"), "utf8"));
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

let errors = 0;
for (let run = 1; run <= RUNS; run += 1) {
  for (const fn of ["refresh_report_views", "refresh_gamification_views"]) {
    const t0 = performance.now();
    let entries;
    try {
      entries = (await db.query(`select public.${fn}() as r`)).rows[0].r;
    } catch (e) {
      errors += 1;
      console.log(`\n${fn}() run ${run}: FAILED ${e?.code ?? ""} ${String(e?.message ?? e).split("\n")[0]}`);
      continue;
    }
    const wall = performance.now() - t0;
    console.log(`\n${fn}() run ${run}: ${wall.toFixed(0)} ms wall`);
    console.log(`  ${"entry".padEnd(34)} ${"ms".padStart(10)} ${"rows".padStart(10)}  error`);
    for (const e of entries) {
      if (e.error != null) errors += 1;
      const extra = e.view === "completion_sweep" && e.sweep ? ` (sweep: candidates ${e.sweep.candidates}, stopped ${e.sweep.stopped})` : "";
      console.log(`  ${String(e.view).padEnd(34)} ${Number(e.ms).toFixed(1).padStart(10)} ${String(e.rows ?? "-").padStart(10)}  ${e.error ?? "null"}${extra}`);
    }
  }
}
const sizes = (await db.query(`select c.relname, pg_total_relation_size(c.oid) as bytes
  from pg_class c where c.relkind = 'm' and c.relnamespace = 'public'::regnamespace order by 2 desc, 1`)).rows;
console.log("\nmaterialized views on disk, indexes included (kB): " +
  sizes.map((s) => `${s.relname} ${Math.round(Number(s.bytes) / 1024)}`).join(", "));
await db.close();
console.log(`\nRESULT: ${errors === 0 ? "every error null" : `${errors} error(s)`} (${LABEL})`);
process.exitCode = errors === 0 ? 0 : 1;
