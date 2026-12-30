#!/usr/bin/env node
// scripts/scoring-timing/run.mjs — 0107's scoring views against 0122's one
// pass: the same rows, the plan, and the time of every read that meets them
// (ADR 0024 step 9). See README.md in this folder. It builds its own
// throwaway databases, in memory or, with --server, on an empty Postgres of
// this machine (scripts/refresh-timing/local-db.mjs says what it refuses).
//
//   node scripts/scoring-timing/run.mjs                          1,000, 20,000 and 60,000 attempts, three runs
//   node scripts/scoring-timing/run.mjs --scales 1000,20000 --rounds 5 --runs 1 [--server]
//   node scripts/scoring-timing/run.mjs --with-0109               0122's bodies only, on the schema with 0109
//
// A run builds every database again. The limits are judged on the middle one
// of the runs (three by default).
//
// Exit code: 0 the rows are equal, the filter is in the plan and every
// measured limit holds; 1 one of them does not; 2 the run could not start.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../refresh-timing/local-db.mjs";
import { explain, hashRows, SCORING_VIEWS, scoringScans, viewStatement } from "../migration-rehearsal/one-pass-oracle.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const MIG = path.join(ROOT, "supabase", "migrations");
const REHEARSAL = path.join(ROOT, "scripts", "migration-rehearsal");
const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
};
const SCALES = opt("scales", "1000,20000,60000").split(",").map(Number);
const ROUNDS = Number(opt("rounds", "5"));
const RUNS = Number(opt("runs", "3"));
/** The attempts the path subject's learner holds, at every size: a limit that is a multiple of the 1,000 figure compares the same learner. */
const OWN = 200;
const SERVER = argv.includes("--server");
/** 0109 replaces v_path_step_status, which the writer, the launch and the step trigger read: the fixed limits, on 0122's bodies alone. */
const WITH_0109 = argv.includes("--with-0109");
const COMPARED = WITH_0109 ? ["new"] : ["old", "new"];
function setupError(text) {
  console.log(`SETUP ERROR: ${text}`);
  process.exit(2);
}
if (SCALES.some((s) => !Number.isInteger(s) || s < 1000)) setupError("--scales takes whole numbers of at least 1000");
if (!Number.isInteger(ROUNDS) || ROUNDS < 1) setupError("--rounds must be 1 or more");
if (!Number.isInteger(RUNS) || RUNS < 1) setupError("--runs must be 1 or more");

let failures = 0;
const check = (ok, text) => {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
};

const files = fs.readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
const byNum = (n) => files.find((f) => Number(f.slice(0, 4)) === n) ?? setupError(`migration ${n} is missing`);
const BODIES = {
  old: SCORING_VIEWS.map((v) => viewStatement(read(path.join(MIG, byNum(107))), v)).join("\n"),
  new: SCORING_VIEWS.map((v) => viewStatement(read(path.join(MIG, byNum(122))), v)).join("\n"),
};
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

/** The measures. `limit(scale, old, first)`: the limit in ms (old = the old body's figure at that scale, first = the new body's figure at the first scale). */
const CALL = (cap, times = 2) => (scale, _old, first) => Math.min(cap, scale >= 60000 && first !== undefined ? Math.max(times * first, 1) : cap);
const MEASURES = [
  { key: "official", reps: 3, name: "one official_attempt_in_context call", limit: CALL(10) },
  { key: "writeIndividual", name: "writer call, Individual row", limit: CALL(60) },
  { key: "writePath", name: "writer call, path row", limit: CALL(100, 3) },
  { key: "writeCompleting", name: "writer call, completing path row", limit: CALL(100, 3) },
  { key: "launch", name: "launch_context with a path", limit: CALL(60) },
  { key: "contextSummary", reps: 3, name: "full read, v_context_attempt_summary", limit: (_s, old) => (old === undefined ? null : old * 1.1) },
  { key: "courseSummary", reps: 3, name: "full read, v_course_attempt_summary", limit: (_s, old) => (old === undefined ? null : old * 1.1) },
  { key: "stepDelete", name: "delete of one path step (the trigger)", limit: (s) => (s >= 60000 ? 1500 : s >= 20000 ? 500 : 200) },
  { key: "nightly", name: `refresh_report_views() ${WITH_0109 ? "with" : "without"} 0109`, limit: () => null },
  { key: "quarter", name: `refresh_gamification_views() ${WITH_0109 ? "with" : "without"} 0109`, limit: (s) => (s >= 60000 ? 3000 : s >= 20000 ? 1000 : 500) },
];

/**
 * The seed gives a learner about 20 attempts at 1,000 and about 200 at 20,000
 * and above, and a writer call reads the learner's own rows. So the path
 * subject gets closed, settled attempts up to OWN, three in five Individual
 * ones over the organisation's courses, the others repeats of path steps the
 * learner has done (no official result changes: the caller compares).
 */
const topUp = (db, who) => db.query(`with own as (
    select count(*) as n, max(greatest(started_at, completed_at)) as last from public.course_attempts where user_id = $1),
  slots as (
    select 0 as grp, c.current_version_id as ver, null::uuid as path_id, row_number() over (order by c.id) - 1 as k, count(*) over () as n
      from public.courses c where c.organization_id = $2
    union all
    select 1, c.current_version_id, st.path_id, row_number() over (order by st.path_id, st.course_id) - 1, count(*) over ()
      from public.v_path_step_status st join public.courses c on c.id = st.course_id where st.user_id = $1 and st.done),
  added as (
    insert into public.course_attempts (course_version_id, user_id, organization_id, status, completion_status, success_status, score,
        started_at, completed_at, last_activity_at, context_kind, learning_path_id)
    select s.ver, $1, $2, (array['passed', 'failed', 'completed'])[i % 3 + 1], 'completed', (array['passed', 'failed', 'unknown'])[i % 3 + 1],
           case when i % 3 < 2 then 0.5 end, own.last + i * interval '1 second', own.last + i * interval '1 second',
           own.last + i * interval '1 second', case when s.path_id is null then 'individual' else 'path' end, s.path_id
      from own cross join generate_series(1, ${OWN} - own.n::int) i
      join slots s on s.grp = case when i % 5 < 3 then 0 else 1 end and s.k = i % s.n
    returning id)
  select count(*)::int as n from added`, [who.user_id, who.org]);

const perRun = [];
let engine = "";
for (let runNo = 1; runNo <= RUNS; runNo += 1) for (const scale of SCALES) {
  const db = await openDatabase({ server: SERVER }).catch((e) => setupError(String(e?.message ?? e).split("\n")[0]));
  const run = async (label, sql) => {
    try {
      await db.exec(sql);
    } catch (e) {
      setupError(`${label}: ${e?.code ?? ""} ${String(e?.message ?? e).split("\n")[0]}`);
    }
  };
  engine = db.version;
  console.log(`\n== run ${runNo} of ${RUNS}: ${scale} attempts, ${ROUNDS} rounds of ${WITH_0109 ? "0122's bodies on the schema with 0109" : "old and new in turn"}; ${db.engine}, ${os.cpus()[0]?.model}, Node ${process.version}`);
  for (const f of ["shim.sql", "shim-dashboard.sql"]) await run(f, read(path.join(REHEARSAL, f)));
  for (const f of [...files.filter((x) => Number(x.slice(0, 4)) <= 107), byNum(112), ...(WITH_0109 ? [byNum(122)] : []), byNum(108), ...(WITH_0109 ? [byNum(109)] : [])]) await run(f, read(path.join(MIG, f)));
  await run("the scale", `select set_config('refresh_timing.scale', '${scale}', false), set_config('refresh_timing.statements', '', false)`);
  await run("seed.sql", read(path.join(ROOT, "scripts", "refresh-timing", "seed.sql")));
  await run("the statistics", "analyze");

  // the subjects: an official Individual row, an official row of an
  // unfinished path, and that learner and path for the completing call
  const one = async (sql, params) => (await db.query(sql, params)).rows[0] ?? setupError(`no subject for: ${sql.slice(0, 80)}`);
  const ind = await one(`select s.official_attempt_id as id from public.v_context_attempt_scoring s where s.context_key = 'individual' and s.official_status = 'passed' order by 1 limit 1`);
  const pat = await one(`with own as (select user_id, count(*)::int as n from public.course_attempts group by 1)
    select s.official_attempt_id as id, s.user_id, s.course_id, s.context_key, st.path_id, lp.organization_id as org
    from public.v_path_step_status st join public.v_context_attempt_scoring s
      on s.user_id = st.user_id and s.course_id = st.course_id and s.context_key = 'path:' || st.path_id::text
    join public.learning_paths lp on lp.id = st.path_id
    join public.v_path_progress p on p.path_id = st.path_id and p.user_id = st.user_id
    join own on own.user_id = st.user_id
   where s.official_status = 'passed' and p.steps_done < p.steps_total and own.n <= ${OWN} order by own.n desc, 1 limit 1`);
  const steps = async () => JSON.stringify((await db.query("select * from public.v_path_step_status where user_id = $1 order by path_id, step_number", [pat.user_id])).rows);
  const before = await steps();
  const added = (await topUp(db, pat)).rows[0].n;
  await run("the added rows settled", "update public.course_attempts set side_effects_sig = settle_sig, side_effects_at = coalesce(completed_at, started_at) where completion_status = 'completed' and side_effects_sig is distinct from settle_sig");
  await run("the statistics", "analyze");
  if ((await steps()) !== before) setupError("the added attempts changed a path step of the subject");

  const own = (await db.query("select count(*)::int as n from public.course_attempts where user_id = $1", [pat.user_id])).rows[0].n;
  if (own !== OWN) setupError(`the path subject's learner holds ${own} attempts, not ${OWN}`);
  console.log(`     the path subject's learner holds ${own} attempts, ${added} of them added`);

  const timed = async (sql, params) => {
    const t0 = performance.now();
    const rows = (await db.query(sql, params)).rows;
    return { ms: performance.now() - t0, row: rows[0] };
  };
  // a write in a transaction that is rolled back; `before` is not timed
  const inRollback = async (before, sql, params, expect) => {
    await db.exec("begin");
    try {
      const p = (await before()) ?? params;
      const t = await timed(sql, p);
      const wrong = expect(t.row);
      if (wrong) throw new Error(`the measured call did not do its work: ${wrong}`);
      return t.ms;
    } finally {
      await db.exec("rollback");
    }
  };
  // the seed marks every completed row settled: unsettle it, or the writer has nothing to do
  const unsettle = (id) => db.query("update public.course_attempts set side_effects_sig = null, side_effects_at = null where id = $1", [id]);
  const WRITE = "select public.record_learning_activity($1::uuid) as r";
  const wrote = (path_completed) => ({ r }) =>
    r.official === true && r.done !== null && r.path_completed === path_completed ? "" : JSON.stringify(r).slice(0, 200);
  const measure = {
    official: async () => (await timed("select public.official_attempt_in_context($1, $2, $3) as r", [pat.user_id, pat.course_id, pat.context_key])).ms,
    writeIndividual: () => inRollback(() => unsettle(ind.id).then(() => null), WRITE, [ind.id], wrote(false)),
    writePath: () => inRollback(() => unsettle(pat.id).then(() => null), WRITE, [pat.id], wrote(false)),
    writeCompleting: () => inRollback(async () => {
      const added = await db.query(`insert into public.course_attempts (course_version_id, user_id, organization_id, status, completion_status, success_status, score,
          started_at, completed_at, last_activity_at, context_kind, learning_path_id)
        select c.current_version_id, st.user_id, st.organization_id, 'passed', 'completed', 'passed', 1, '2020-01-01', '2020-01-01', now(), 'path', st.path_id
          from public.v_path_step_status st join public.courses c on c.id = st.course_id
         where st.path_id = $1 and st.user_id = $2 and not st.done returning id`, [pat.path_id, pat.user_id]);
      return [added.rows[0].id];
    }, WRITE, null, wrote(true)),
    launch: async () => (await timed("select public.launch_context($1, $2, $3, $4, null, null, null) as r", [pat.user_id, pat.org, pat.course_id, pat.path_id])).ms,
    contextSummary: async () => (await timed("select count(*), max(official_score), max(official_attempt_id::text) from public.v_context_attempt_summary")).ms,
    courseSummary: async () => (await timed("select count(*), max(official_score), max(official_attempt_id::text) from public.v_course_attempt_summary")).ms,
    stepDelete: () => inRollback(() => null, "with d as (delete from public.learning_path_courses where path_id = $1 and course_id = $2 returning 1) select count(*)::int as n from d",
      [pat.path_id, pat.course_id], ({ n }) => (n === 1 ? "" : `${n} rows deleted`)),
    nightly: async () => refresh("refresh_report_views"),
    quarter: async () => refresh("refresh_gamification_views"),
  };
  const refresh = async (fn) => {
    const t = await timed(`select public.${fn}() as r`);
    const bad = t.row.r.filter((e) => e.error != null);
    if (bad.length) throw new Error(`${fn}: ${bad[0].view}: ${bad[0].error}`);
    return t.ms;
  };

  const times = { old: {}, new: {} };
  const hashes = {};
  for (let round = 0; round <= ROUNDS; round += 1) {
    for (const body of COMPARED) {
      if (!WITH_0109) await db.exec(BODIES[body]);
      if (round === 0 && !WITH_0109) hashes[body] = await hashRows(db);
      for (const m of MEASURES) {
        for (let i = 0; i < (m.reps ?? 1); i += 1) {
          const ms = await measure[m.key]();
          if (round > 0) (times[body][m.key] ??= []).push(ms); // round 0 warms up
        }
      }
    }
  }
  const differ = WITH_0109 ? [] : Object.keys(hashes.old).filter((v) => hashes.old[v].h !== hashes.new[v].h || hashes.old[v].n !== hashes.new[v].n || hashes.old[v].n === 0);
  if (!WITH_0109) check(differ.length === 0, `the same rows under both bodies (md5 of every row): ${Object.entries(hashes.new).map(([v, x]) => `${v} ${x.n}`).join(", ")}${differ.length ? `: DIFFER ${differ.join(", ")}` : ""}`);

  // the new body is in place: the plans
  const has = (scans, ...keys) => scans.length > 0 && scans.every((s) => keys.every((k) => s.includes(k)));
  const context = `select official_attempt_id from public.v_context_attempt_scoring where user_id = '${pat.user_id}' and course_id = '${pat.course_id}' and context_key = '${pat.context_key}'`;
  check(has(scoringScans(await explain(db, context)), pat.user_id, pat.context_key), "explain, one context: the learner and the context on the scan of course_attempts inside the scoring subquery");
  // with 0109 the key is the enrolment's (a lateral read), not the literal
  const stepScans = scoringScans(await explain(db, `select * from public.v_path_step_status where path_id = '${pat.path_id}' and user_id = '${pat.user_id}'`));
  check(has(stepScans, WITH_0109 ? "user_id = " : pat.user_id), "explain, v_path_step_status for one path and learner: the learner on that scan");

  const row = { run: runNo, scale, old: {}, new: {} };
  for (const m of MEASURES) for (const body of COMPARED) row[body][m.key] = median(times[body][m.key]);
  perRun.push(row);
  await db.close();
}

/** One row per size: of each measure the middle one of the runs, and every run's figure of the new body. */
const results = SCALES.map((scale) => {
  const rows = perRun.filter((r) => r.scale === scale);
  const row = { scale, old: {}, new: {}, all: {} };
  for (const m of MEASURES) {
    for (const body of COMPARED) row[body][m.key] = median(rows.map((r) => r[body][m.key]));
    row.all[m.key] = rows.map((r) => r.new[m.key]);
  }
  return row;
});

console.log(`\nms, the middle one of ${RUNS} run(s) [each run], a run's figure the median of its rounds; ${WITH_0109 ? "0122's bodies with 0109" : "old body -> new body"} (limit), Postgres ${engine}`);
const f = (n) => (n >= 100 ? n.toFixed(0) : n.toFixed(1));
for (const m of MEASURES) {
  const cells = results.map((r) => {
    const limit = m.limit(r.scale, r.old[m.key], results[0].scale < r.scale ? results[0].new[m.key] : undefined);
    const over = limit !== null && r.new[m.key] > limit;
    if (over) failures += 1;
    return `${r.scale}: ${WITH_0109 ? "" : `${f(r.old[m.key])} -> `}${f(r.new[m.key])}${RUNS > 1 ? ` [${r.all[m.key].map(f).join(" ")}]` : ""} (${limit === null ? "recorded" : `${f(limit)}${over ? " OVER" : ""}`})`;
  });
  console.log(`  ${m.name.padEnd(44)} ${cells.join(" | ")}`);
}
// the control: 0107's body, judged by the same limits against its own 1,000 figure, is over them
if (!WITH_0109) {
  for (const r of results.filter((x) => x.scale >= 20000)) {
    check(r.old.official > 5 * r.new.official, `the control at ${r.scale}: 0107's body is the slow one (${f(r.old.official)} ms a call against ${f(r.new.official)} ms)`);
    const path = MEASURES.find((m) => m.key === "writePath");
    const limit = path.limit(r.scale, r.old.writePath, results[0].scale < r.scale ? results[0].old.writePath : undefined);
    check(r.old.writePath > limit, `the control at ${r.scale}: 0107's body is over the path writer's limit (${f(r.old.writePath)} ms, limit ${f(limit)})`);
  }
}
if (!WITH_0109) console.log("  not on this schema (they arrive with 0109): v_journey_progress, the function that completes a path after a step is removed, the nightly function with 0109's views");
if (!engine.startsWith("17")) console.log(`  Postgres ${engine} is not the hosted version (17): these figures and plans are a smoke run and do not prove a limit`);
console.log(`\nRESULT: ${failures === 0 ? "PASS" : `FAIL (${failures})`}`);
process.exitCode = failures === 0 ? 0 : 1;
