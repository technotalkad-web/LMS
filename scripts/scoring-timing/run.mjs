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
//   node scripts/scoring-timing/run.mjs --with-0109 --plans       no times: the path writer's plans at 60,000 (plans.mjs); by hand, not in the job
//
// A run builds every database again. The limits (limits.mjs) are judged on the
// middle one of the runs (three by default), and on the worst one for the path
// row and the row that completes a path, those two in each plan state alone, once with the server's own
// just-in-time setting and once with jit off in the same database: a hosted
// database without the compiler gives the second figure.
//
// Exit code: 0 the rows are equal, the filter is in the plan and every
// measured limit holds, under both settings; 1 one of them does not; 2 the run
// could not start. The lines "method of record" and "the rule as first written"
// report and never change the exit code: the RESULT line counts what they missed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "../refresh-timing/local-db.mjs";
import { FORCED, judge, judged, measures, median, ofRecord, OWN, PER_STEP } from "./limits.mjs";
import { showPlans } from "./plans.mjs";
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
/** No times: the path writer's statements and plans, one database a run and size. */
const PLANS = argv.includes("--plans");
const SCALES = opt("scales", PLANS ? "60000" : "1000,20000,60000").split(",").map(Number);
const ROUNDS = Number(opt("rounds", "5"));
const RUNS = Number(opt("runs", "3"));
const SERVER = argv.includes("--server");
/** 0109 replaces v_path_step_status, which the writer, the launch and the step trigger read: the fixed limits, on 0122's bodies alone. */
const WITH_0109 = argv.includes("--with-0109");
const COMPARED = WITH_0109 ? ["new"] : ["old", "new"];
const MEASURES = measures(WITH_0109);
/** The two passes over one database, one after the other. */
const SETTINGS = ["server", "off"];
function setupError(text) {
  console.log(`SETUP ERROR: ${text}`);
  process.exit(2);
}
if (SCALES.some((s) => !Number.isInteger(s) || s < 1000)) setupError("--scales takes whole numbers of at least 1000");
if (!Number.isInteger(ROUNDS) || ROUNDS < 1) setupError("--rounds must be 1 or more");
if (!Number.isInteger(RUNS) || RUNS < 1) setupError("--runs must be 1 or more");
if (PLANS && !WITH_0109) setupError("--plans needs --with-0109");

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

/**
 * The seed gives a learner about 20 attempts at 1,000 and about 200 at 20,000
 * and above, and a writer call reads the learner's own rows. So the path
 * subject gets closed, settled attempts up to OWN: two in five repeat a path
 * step the learner has done, at most PER_STEP a step, and the others are
 * Individual ones over the organisation's courses. No step's result changes:
 * the caller compares.
 */
const topUp = (db, who) => db.query(`with own as (
    select count(*) as n, max(greatest(started_at, completed_at)) as last from public.course_attempts where user_id = $1),
  slots as (
    select false as on_path, c.current_version_id as ver, null::uuid as path_id, row_number() over (order by c.id) - 1 as k, count(*) over () as n
      from public.courses c where c.organization_id = $2
    union all
    select true, c.current_version_id, st.path_id, row_number() over (order by st.path_id, st.course_id) - 1, count(*) over ()
      from public.v_path_step_status st join public.courses c on c.id = st.course_id where st.user_id = $1 and st.done),
  wanted as (
    select i, i % 5 >= 3 and row_number() over (partition by i % 5 >= 3 order by i) <= ${PER_STEP} * (select count(*) from slots where on_path) as on_path
      from own cross join generate_series(1, ${OWN} - own.n::int) i),
  placed as (select i, on_path, row_number() over (partition by on_path order by i) - 1 as k from wanted),
  added as (
    insert into public.course_attempts (course_version_id, user_id, organization_id, status, completion_status, success_status, score,
        started_at, completed_at, last_activity_at, context_kind, learning_path_id)
    select s.ver, $1, $2, (array['passed', 'failed', 'completed'])[i % 3 + 1], 'completed', (array['passed', 'failed', 'unknown'])[i % 3 + 1],
           case when i % 3 < 2 then 0.5 end, own.last + i * interval '1 second', own.last + i * interval '1 second',
           own.last + i * interval '1 second', case when s.path_id is null then 'individual' else 'path' end, s.path_id
      from own cross join placed p join slots s on s.on_path = p.on_path and s.k = p.k % s.n
    returning course_version_id, learning_path_id)
  select coalesce(sum(n), 0)::int as n, coalesce(sum(n) filter (where learning_path_id is not null), 0)::int as on_steps,
         coalesce(max(n) filter (where learning_path_id is not null), 0)::int as most
    from (select learning_path_id, course_version_id, count(*) as n from added group by 1, 2) x`, [who.user_id, who.org]);

const perRun = [];
let engine = "";
for (let runNo = 1; runNo <= RUNS; runNo += 1) for (const scale of SCALES) {
  const db = await openDatabase({ server: SERVER, plans: PLANS }).catch((e) => setupError(String(e?.message ?? e).split("\n")[0]));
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
  const pathSubject = (which) => one(`with own as (select user_id, count(*)::int as n from public.course_attempts group by 1)
    select s.official_attempt_id as id, s.user_id, s.course_id, s.context_key, st.path_id, lp.organization_id as org, own.n as own
    from public.v_path_step_status st join public.v_context_attempt_scoring s
      on s.user_id = st.user_id and s.course_id = st.course_id and s.context_key = 'path:' || st.path_id::text
    join public.learning_paths lp on lp.id = st.path_id
    join public.v_path_progress p on p.path_id = st.path_id and p.user_id = st.user_id
    join own on own.user_id = st.user_id
   where s.official_status = 'passed' and p.steps_done < p.steps_total ${which} limit 1`);
  const pat = await pathSubject(`and own.n <= ${OWN} order by own.n desc, 1`);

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
  const measureOf = (pat) => ({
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
    quarter: async () => refresh("refresh_gamification_views"),
  });
  const refresh = async (fn) => {
    const t = await timed(`select public.${fn}() as r`);
    const bad = t.row.r.filter((e) => e.error != null);
    if (bad.length) throw new Error(`${fn}: ${bad[0].view}: ${bad[0].error}`);
    return t.ms;
  };

  // The just-in-time setting of this session, and every function as a new
  // session finds it. A function plans a statement again at each of its first
  // five calls and may keep one plan after that, so a pass that follows
  // another would read faster than the first. An ALTER that changes nothing
  // makes the server forget what it kept of a function.
  const newSession = async (setting) => {
    await db.exec(setting === "off" ? "set jit = off" : "reset jit");
    await db.exec("discard plans");
    await db.exec(`do $$ declare r record; begin
      for r in select oid::regprocedure as f, procost from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f' loop
        execute format('alter function %s cost %s', r.f, r.procost);
      end loop; end $$`);
    const now = (await db.query("select current_setting('jit') as jit")).rows[0].jit;
    if (setting === "off" && now !== "off") setupError(`jit is ${now}, not off`);
    return now;
  };
  const empty = () => Object.fromEntries(SETTINGS.map((s) => [s, { old: {}, new: {} }]));

  // the path writer's rows in each plan state by force, after `warm` calls that are not counted
  const inStates = async (measure, setting, rounds, wanted, take, warm = 1) => {
    await newSession(setting);
    for (const [state, mode] of Object.entries(FORCED)) {
      await db.exec(`set plan_cache_mode = ${mode}`);
      for (let i = 0; i < warm + rounds; i += 1) for (const m of wanted.filter((x) => x.state === state)) {
        const ms = await measure[m.of]();
        if (i >= warm) take(m.key, ms);
      }
    }
    await db.exec("reset plan_cache_mode");
  };

  // the method of record: the path calls of a learner as the seed made it,
  // chosen as the record's own runs did, before a row is added
  const natural = Object.fromEntries(SETTINGS.map((s) => [s, {}]));
  if (scale === 1000 && !PLANS) {
    const nat = await pathSubject("order by 1");
    const measure = measureOf(nat);
    if (!WITH_0109) await db.exec(BODIES.new);
    for (const setting of SETTINGS) {
      const seen = {};
      await inStates(measure, setting, ROUNDS, MEASURES.filter((x) => x.record), (key, ms) => (seen[key] ??= []).push(ms));
      for (const [k, v] of Object.entries(seen)) natural[setting][k] = median(v);
    }
    console.log(`     the method of record's learner holds ${nat.own} attempts, none added`);
  }

  const steps = async () => JSON.stringify((await db.query("select * from public.v_path_step_status where user_id = $1 order by path_id, step_number", [pat.user_id])).rows);
  const before = await steps();
  const added = (await topUp(db, pat)).rows[0];
  await run("the added rows settled", "update public.course_attempts set side_effects_sig = settle_sig, side_effects_at = coalesce(completed_at, started_at) where completion_status = 'completed' and side_effects_sig is distinct from settle_sig");
  await run("the statistics", "analyze");
  if ((await steps()) !== before) setupError("the added attempts changed a path step of the subject");
  if (added.most > PER_STEP) setupError(`one path step holds ${added.most} added attempts, more than ${PER_STEP}`);
  const held = (await db.query(`select count(*)::int as own, count(*) filter (where a.learning_path_id = $2 and v.course_id = $3)::int as step
    from public.course_attempts a join public.course_versions v on v.id = a.course_version_id where a.user_id = $1`, [pat.user_id, pat.path_id, pat.course_id])).rows[0];
  if (held.own !== OWN) setupError(`the path subject's learner holds ${held.own} attempts, not ${OWN}`);
  console.log(`     the path subject's learner holds ${held.own} attempts, ${held.step} on the measured step; ${added.n} of them added, ${added.on_steps} on path steps (at most ${added.most} a step), the others Individual`);

  const measure = measureOf(pat);
  if (PLANS) {
    await showPlans(db, { call: measure.writePath, newSession: () => newSession("off") }).catch((e) => setupError(String(e?.message ?? e).split("\n")[0]));
    await db.close();
    continue;
  }
  const times = empty();
  const hashes = {};
  const seenJit = {};
  for (const setting of SETTINGS) {
    seenJit[setting] = await newSession(setting);
    for (let round = 0; round <= ROUNDS; round += 1) {
      for (const body of COMPARED) {
        if (!WITH_0109) await db.exec(BODIES[body]);
        if (setting === SETTINGS[0] && round === 0 && !WITH_0109) hashes[body] = await hashRows(db);
        for (const m of MEASURES.filter((x) => !x.of && (body === "new" || x.old))) {
          for (let i = 0; i < (m.reps ?? 1); i += 1) { // a warm-up round and the counted ones
            const ms = await measure[m.key]();
            if (round > 0) (times[setting][body][m.key] ??= []).push(ms); // round 0 warms up
          }
        }
      }
    }
    // the path writer's rows in each plan state: 0107's body on the path row
    // alone, one call a state for the control (it takes seconds, and the limit
    // it must miss is far below), then 0122's, which stays in place
    if (!WITH_0109) {
      await db.exec(BODIES.old);
      await inStates(measure, setting, 1, MEASURES.filter((x) => x.of === "writePath"), (key, ms) => (times[setting].old[key] ??= []).push(ms), 0);
      await db.exec(BODIES.new);
    }
    await inStates(measure, setting, ROUNDS, MEASURES, (key, ms) => (times[setting].new[key] ??= []).push(ms));
    // the first call of a session, one session for each row
    for (const m of MEASURES.filter((x) => x.first)) {
      await newSession(setting);
      times[setting].new[m.key] = [await measure[m.of]()];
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

  const row = { run: runNo, scale, seenJit, natural, figures: empty() };
  for (const s of SETTINGS) for (const m of MEASURES) for (const body of COMPARED) if (times[s][body][m.key]) row.figures[s][body][m.key] = median(times[s][body][m.key]);
  perRun.push(row);
  await db.close();
}

if (PLANS) {
  console.log("\nRESULT: plans printed, no limit judged");
  process.exit(0);
}

const f = (n) => (n >= 100 ? n.toFixed(0) : n.toFixed(1));
/** Of one setting, body, size and measure: every run's figure, and the middle one. */
const each = (setting, scale, body, key) => perRun.filter((r) => r.scale === scale).map((r) => r.figures[setting][body][key]);
const middle = (setting, scale, body, key) => (SCALES.includes(scale) && COMPARED.includes(body) ? median(each(setting, scale, body, key)) : undefined);
const missedByRecord = [], missedAsWritten = [];
for (const setting of SETTINGS) {
  const own = perRun[0].seenJit[setting];
  const label = setting === "off" ? "jit off for the session" : `the server's own setting (jit ${own})`;
  console.log(`\n${label}: ms, the middle one of ${RUNS} run(s) [each run; the worst one is judged for the path writer's rows], a run's figure the median of its rounds; ${WITH_0109 ? "0122's bodies with 0109" : "old body -> new body"} (smallest limit), Postgres ${engine}`);
  for (const m of MEASURES) {
    const cells = SCALES.map((scale) => {
      const old = middle(setting, scale, "old", m.key), figure = middle(setting, scale, "new", m.key);
      const { limit, over } = judge(m, scale, judged(m, each(setting, scale, "new", m.key)), (n) => middle(setting, n, "new", m.key), old);
      if (over.length) failures += 1;
      const runs = RUNS > 1 ? ` [${each(setting, scale, "new", m.key).map(f).join(" ")}]` : "";
      return `${scale}: ${old === undefined ? "" : `${f(old)} -> `}${f(figure)}${runs} (${limit === null ? "recorded" : f(limit)}${over.length ? ` OVER ${over.join(", ")}` : ""})`;
    });
    console.log(`  ${m.name.padEnd(58)} ${cells.join(" | ")}`);
  }
  // reported only: no line here touches the exit code
  // the rule as first written, on the row as the server chooses: it may compare one plan state with the other
  for (const m of MEASURES.filter((x) => x.asWritten)) {
    const cells = SCALES.filter((s) => s >= 20000).map((scale) => {
      const { limit, over } = judge({ limits: m.asWritten }, scale, judged(m, each(setting, scale, "new", m.key)), (n) => middle(setting, n, "new", m.key));
      if (over.length) missedAsWritten.push(`${m.name}, ${scale}, ${setting === "off" ? "jit off" : `the server's own jit ${own}`}`);
      return `${scale}: ${f(judged(m, each(setting, scale, "new", m.key)))} (${limit === null ? "no smaller size" : f(limit)}) ${over.length ? `missed: ${over.join(", ")}` : "within"}`;
    });
    console.log(`  the rule as first written, ${m.name}: ${cells.join(" | ") || "no larger size taken"}`);
  }
  for (const m of MEASURES.filter((x) => x.record && SCALES.includes(1000))) {
    const natural = median(perRun.filter((r) => r.scale === 1000).map((r) => r.natural[setting][m.key]));
    const cells = SCALES.filter((s) => s >= 20000).map((scale) => {
      const figure = middle(setting, scale, "new", m.key), r = ofRecord(figure, natural);
      if (r.missed) missedByRecord.push(`${m.name.trim()}, ${scale}, ${setting === "off" ? "jit off" : `the server's own jit ${own}`}`);
      return `${scale}: ${f(figure)} (${f(r.limit)}) ${r.text}`;
    });
    console.log(`  method of record, ${m.name.trim()}: a natural learner at 1000 ${f(natural)}; ${cells.join(" | ") || "no larger size taken"}`);
  }
  // the control: 0107's body, judged by the same limits against its own figures, is over them
  if (!WITH_0109) {
    for (const scale of SCALES.filter((s) => s >= 20000)) {
      const old = (key) => middle(setting, scale, "old", key), slow = old("official"), fast = middle(setting, scale, "new", "official");
      check(slow > 5 * fast, `the control at ${scale}: 0107's body is the slow one (${f(slow)} ms a call against ${f(fast)} ms)`);
      for (const writer of MEASURES.filter((m) => m.of === "writePath" && m.state)) {
        const { limit, over } = judge(writer, scale, judged(writer, each(setting, scale, "old", writer.key)), (n) => middle(setting, n, "old", writer.key));
        // without 1,000 among the sizes the kept state has no limit to miss
        if (limit === null) { console.log(`     the control at ${scale}: ${writer.name.trim()} has no smaller size to compare with`); continue; }
        check(over.length > 0, `the control at ${scale}: 0107's body is over the limit of the ${writer.name.trim()} (${f(old(writer.key))} ms, smallest limit ${f(limit)}: ${over.join(", ") || "none missed"})`);
      }
    }
  }
}
if (!WITH_0109) console.log("  not on this schema (they arrive with 0109): v_journey_progress, the function that completes a path after a step is removed, the nightly function with 0109's views");
if (!engine.startsWith("17")) console.log(`  Postgres ${engine} is not the hosted version (17): these figures and plans are a smoke run and do not prove a limit`);
if (missedAsWritten.length) console.log(`\nmissed by the rule as first written (reported, not a failure of this run): ${missedAsWritten.join("; ")}`);
if (missedByRecord.length) console.log(`\nmissed by the method of record (reported, not a failure of this run): ${missedByRecord.join("; ")}`);
console.log(`\nRESULT: ${failures === 0 ? "PASS" : `FAIL (${failures})`}${missedAsWritten.length ? `, ${missedAsWritten.length} figure(s) missed by the rule as first written` : ""}${missedByRecord.length ? `, ${missedByRecord.length} figure(s) missed by the method of record` : ""}`);
process.exitCode = failures === 0 ? 0 : 1;
