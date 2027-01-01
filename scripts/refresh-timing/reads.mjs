// scripts/refresh-timing/reads.mjs — the reads that a person waits for, in the
// states a real database can be in. run.mjs calls it with --reads or --gate;
// see README.md in this folder.
//
// Each read runs in three states of the planner's statistics and with two kinds
// of plan. A database can be without statistics (small tables are never
// analysed by autovacuum), or hold old ones (a new organisation), and
// Postgres 17 plans the body of a SQL function without the argument's value.
import { Worker } from "node:worker_threads";

/** none: never analysed. fresh: ANALYZE on everything. stale: taken before the largest organisation existed. */
export const STATES = ["none", "fresh", "stale"];
/** normal: the server's choice. generic: a plan made without the arguments' values. */
export const PLANS = ["normal", "generic"];
/** A statement that takes longer is a failure, whatever its limit. */
export const CAP_MS = 60_000;

/** The limits in ms by scale (`wide` = the seeds with many enrolments, at any scale). A read without limits is recorded only. */
export const READ_LIMITS = {
  overdue_count: { 1000: 250, 2000: 250, 4000: 250, 8000: 250, 20000: 250, 60000: 500, wide: 500 },
  overdue_count_small: { 1000: 250, 2000: 250, 4000: 250, 8000: 250, 20000: 250, 60000: 500, wide: 500 },
  steps_learner: { 1000: 100, 2000: 100, 4000: 100, 8000: 100, 20000: 100, 60000: 250, wide: 250 },
  step_delete: { 1000: 200, 2000: 200, 4000: 200, 8000: 200, 20000: 500, 60000: 1500 },
  course_rule: { 1000: 200, 2000: 200, 4000: 200, 8000: 200, 20000: 500, 60000: 1500 },
  report_enrolled: { 1000: 250, 2000: 250, 4000: 250, 8000: 250, 20000: 250, 60000: 500, wide: 500 },
  report_started: { 1000: 250, 2000: 250, 4000: 250, 8000: 250, 20000: 250, 60000: 500, wide: 500 },
  report_steps: { 1000: 250, 2000: 250, 4000: 250, 8000: 250, 20000: 250, 60000: 500, wide: 500 },
  card_round: { 1000: 500, 2000: 500, 4000: 500, 8000: 500, 20000: 500, 60000: 1500, wide: 1500 },
};

const COUNTED = (from) => `select count(*)::int as n, max(t::text) as m from (${from}) t`;
/** A page of 1,000 rows and the count of all of them, which the Data API answers in one statement. */
const PAGED = (columns, from, order) => `select count(*)::int as n, max(t::text) as m, (select count(*) from ${from}) as total from (select ${columns} from ${from} order by ${order} limit 1000) t`;
/** The subjects that are lists, with their type. */
const LISTS = { learners: "uuid[]" };
/** The columns loadPathsOfLearners() asks the step view for. */
const CARD_STEPS = "path_id, user_id, course_id, step_number, done, failed, retake_live, latest_result, latest_score, official_attempt_id";
/**
 * `{org}` and the like are the subjects; `write` = in a transaction that is
 * rolled back; `noted` = known to be slow and read by no page, so it runs with
 * --noted only (tests/unit/scoring-view-readers.test.ts fails when a reader
 * appears); `sum` = no read of its own: the time of all pages of these reads,
 * one after the other.
 */
export const READS = [
  { key: "overdue_count", name: "overdue count, largest organisation", with0109: true, sql: "select overdue_count as n from public.attention_overdue_count({org})" },
  { key: "overdue_count_small", name: "overdue count, a small organisation", with0109: true, sql: "select overdue_count as n from public.attention_overdue_count({small})" },
  { key: "ind_org", name: "Individual status, one organisation", with0109: true, sql: COUNTED("select * from public.v_individual_enrollment_status where organization_id = {org}") },
  { key: "ind_org_overdue", name: "Individual status, one organisation, overdue", with0109: true, sql: COUNTED("select * from public.v_individual_enrollment_status where organization_id = {org} and overdue") },
  { key: "ind_learner", name: "Individual status, one learner", with0109: true, sql: COUNTED("select * from public.v_individual_enrollment_status where user_id = {learner}") },
  { key: "ind_course", name: "Individual status, one course", with0109: true, sql: COUNTED("select * from public.v_individual_enrollment_status where course_id = {course}") },
  { key: "path_org_overdue", name: "path progress, one organisation, overdue", noted: true, sql: COUNTED("select * from public.v_path_progress where organization_id = {org} and overdue") },
  { key: "products_org_overdue", name: "all products, one organisation, overdue", with0109: true, noted: true, sql: COUNTED("select * from public.v_product_enrollments where organization_id = {org} and overdue") },
  { key: "steps_path", name: "path steps, one path", sql: COUNTED("select * from public.v_path_step_status where path_id = {path}") },
  { key: "steps_learner", name: "one path step of one learner (the completion message)", sql: COUNTED("select passed_ever, passed_by_rule, done_recorded_at from public.v_path_step_status where path_id = {path} and user_id = {stepper} and course_id = {step}") },
  // the first page of each read of the admin's path report (lib/paths/report-read.ts), with the count where the page asks for it
  { key: "report_enrolled", name: "path report, the enrolments", sql: PAGED("user_id", "public.v_path_enrollments_expanded where path_id = {path}", "user_id") },
  { key: "report_started", name: "path report, started without a result", sql: PAGED("user_id, course_id", "public.v_context_attempt_summary where context_key = 'path:' || {path}::text and official_status is null and live_attempt_count > 0", "user_id, course_id") },
  // no page reads the view itself: 343 ms at 20,000 attempts and 2.8 s at 60,000 on Postgres 17 (fresh statistics)
  { key: "report_progress", name: "path report, the same learners from v_path_progress", noted: true, sql: COUNTED("select user_id, status, completed, steps_done, steps_total, next_step, next_course_id from public.v_path_progress where organization_id = {pathorg} and path_id = {path} order by user_id limit 1000") },
  { key: "report_steps", name: "path report, one page of steps", sql: COUNTED("select user_id, course_id, step_number, done, failed, retake_live, open_attempt, latest_result, latest_score from public.v_path_step_status where organization_id = {pathorg} and path_id = {path} order by user_id, step_number, course_id limit 1000") },
  // one round of the manager's Report Card: 100 learners (loadPathsOfLearners in lib/paths/report-read.ts)
  { key: "card_terms", name: "Report Card, 100 learners: the terms", sql: PAGED("path_id, user_id, due_at, enrolled_at", "public.v_path_enrollment_terms where organization_id = {org} and user_id = any({learners})", "user_id, path_id") },
  { key: "card_completions", name: "Report Card, 100 learners: the completions", sql: PAGED("path_id, user_id, completed_at", "public.learning_path_completions where organization_id = {org} and user_id = any({learners})", "user_id, path_id") },
  { key: "card_steps", name: "Report Card, 100 learners: the steps that say something", sql: PAGED(CARD_STEPS, "public.v_path_step_status where organization_id = {org} and user_id = any({learners}) and (done is true or retake_live is true or latest_result is not null)", "user_id, path_id, step_number, course_id") },
  { key: "card_round", name: "Report Card, 100 learners: every page of these", sum: ["card_terms", "card_completions", "card_steps"] },
  { key: "steps_path_failed", name: "path steps, one path, failed", sql: COUNTED("select * from public.v_path_step_status where path_id = {path} and failed") },
  { key: "step_delete", name: "one path step deleted (trigger)", write: true, sql: "with d as (delete from public.learning_path_courses where path_id = {path} and course_id = {step} returning 1) select count(*)::int as n from d" },
  { key: "course_rule", name: "a course's pass rule changed (trigger)", write: true, sql: "with u as (update public.courses set pass_required = not pass_required where id = {step} returning 1) select count(*)::int as n from u" },
];

/** The subjects of the reads: chosen once, before any statistics are taken. */
export async function subjects(db) {
  const one = async (sql, params) => (await db.query(sql, params)).rows[0]?.id ?? null;
  const org = await one("select organization_id as id from public.organization_members where status = 'active' group by 1 order by count(*) desc, 1 limit 1");
  const path = await one("select path_id as id from public.v_path_enrollments_expanded group by 1 order by count(*) desc, 1 limit 1");
  // the 100 learners of the largest organisation with the most paths, of those the ones who did the most
  const learners = (await db.query(`select t.user_id as id from public.v_path_enrollment_terms t where t.organization_id = $1 group by 1
    order by count(*) desc, (select count(*) from public.course_attempts a where a.user_id = t.user_id and a.context_kind = 'path') desc, 1 limit 100`, [org])).rows.map((r) => r.id);
  return {
    org, path, learners,
    pathorg: await one("select organization_id as id from public.learning_paths where id = $1", [path]),
    small: await one("select organization_id as id from public.course_assignments where organization_id <> $1 group by 1 order by count(*) desc, 1 limit 1", [org]),
    learner: await one("select user_id as id from public.course_attempts where organization_id = $1 and context_kind = 'individual' group by 1 order by count(*) desc, 1 limit 1", [org]),
    stepper: await one("select e.user_id as id from public.v_path_enrollments_expanded e left join public.course_attempts a on a.user_id = e.user_id and a.learning_path_id = e.path_id where e.path_id = $1 group by 1 order by count(a.id) desc, 1 limit 1", [path]),
    course: await one("select course_id as id from public.course_assignments where organization_id = $1 group by 1 order by count(*) desc, 1 limit 1", [org]),
    step: await one("select course_id as id from public.learning_path_courses where path_id = $1 order by step_number desc limit 1", [path]),
  };
}

/** Autovacuum must not take statistics in the middle of a run (a server; PGlite has none). */
export const keepStatistics = (db) => db.exec(`do $$
declare t regclass;
begin
  for t in select c.oid::regclass from pg_class c where c.relkind = 'r' and c.relnamespace in ('public'::regnamespace, 'auth'::regnamespace) loop
    execute format('alter table %s set (autovacuum_enabled = false)', t);
  end loop;
end $$`);

/** Statistics as they were before the organisation existed: its rows are taken out, everything is analysed, and the rows are put back. */
export async function makeStale(db, org) {
  const owned = (await db.query(`select c.table_name as t from information_schema.columns c
      join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name and x.table_type = 'BASE TABLE'
     where c.table_schema = 'public' and c.column_name = 'organization_id' order by 1`)).rows
    .map(({ t }) => [t, `organization_id = '${org}'`]);
  const list = [
    ["course_versions", `course_id in (select id from public.courses where organization_id = '${org}')`],
    ["course_packages", `course_id in (select id from public.courses where organization_id = '${org}')`],
    ["learning_path_courses", `path_id in (select id from public.learning_paths where organization_id = '${org}')`],
    ...owned,
  ];
  const held = [];
  await db.exec("set session_replication_role = replica");
  for (const [i, [t, where]] of list.entries()) {
    await db.exec(`create temporary table rt_held_${i} as select * from public.${t} where ${where}`);
    if (Number((await db.query(`select count(*)::int as n from rt_held_${i}`)).rows[0].n) > 0) held.push([i, t]);
  }
  for (const [i, t] of held) await db.exec(`delete from public.${t} where ${list[i][1]}`);
  await db.query("vacuum");
  await db.query("analyze");
  for (const [i, t] of held) {
    const cols = (await db.query(`select string_agg(quote_ident(attname), ', ' order by attnum) as c from pg_attribute
      where attrelid = 'public.${t}'::regclass and attnum > 0 and not attisdropped and attgenerated = ''`)).rows[0].c;
    await db.exec(`insert into public.${t} (${cols}) overriding system value select ${cols} from rt_held_${i}`);
  }
  await db.exec("set session_replication_role = origin");
}

/** PGlite does not end a statement at statement_timeout: a second thread ends the process instead. */
function watchdog() {
  const flag = new Int32Array(new SharedArrayBuffer(4)); // 0 = idle, else the number of the statement that runs
  const label = new Uint8Array(new SharedArrayBuffer(200)); // its name
  const w = new Worker(`const { workerData } = require("node:worker_threads"); const fs = require("node:fs");
    let seen = 0, since = 0;
    setInterval(() => {
      const now = Atomics.load(workerData.flag, 0);
      if (now !== seen) { seen = now; since = Date.now(); }
      else if (now !== 0 && Date.now() - since > ${CAP_MS}) {
        fs.writeSync(1, "\\nRESULT: a read ran over ${CAP_MS / 1000} s and the run was ended there: " + Buffer.from(workerData.label).toString().replace(/\\0+$/, "") + "\\n");
        process.kill(process.pid, "SIGKILL");
      }
    }, 250);`, { eval: true, workerData: { flag, label } });
  w.unref();
  let n = 0;
  return {
    start: (name) => {
      label.fill(0);
      new TextEncoder().encodeInto(name, label);
      Atomics.store(flag, 0, (n += 1));
    },
    stop: () => Atomics.store(flag, 0, 0),
  };
}

const middle = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

/** The reads of a run. */
export const readsOf = ({ with0109, noted }) => READS.filter((r) => (with0109 || !r.with0109) && (noted || !r.noted));

/** The reads under both plans, in one state. Answers [{key, state, plan, ms, n, over60}]. */
export async function readMatrix(db, { state, who, reads }) {
  const out = [];
  const pglite = db.engine.startsWith("PGlite");
  const guard = pglite ? watchdog() : null;
  await db.exec(`set statement_timeout = ${CAP_MS}`);
  for (const plan of PLANS) {
    await db.exec(`set plan_cache_mode = ${plan === "generic" ? "force_generic_plan" : "auto"}`);
    for (const r of reads) {
      if (r.sum) {
        const parts = r.sum.map((key) => out.find((c) => c.key === key && c.plan === plan));
        out.push({ key: r.key, state, plan, ms: parts.reduce((ms, c) => ms + c.ms * c.pages, 0), n: parts.reduce((n, c) => n + c.pages, 0), over60: parts.some((c) => c.over60) });
        continue;
      }
      const names = [...new Set([...r.sql.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];
      const literal = (k) => (LISTS[k] ? `'{${who[k].join(",")}}'` : `'${who[k]}'`);
      const typeOf = (k) => LISTS[k] ?? "uuid";
      const prepared = plan === "generic";
      if (prepared) await db.exec(`prepare rt_read(${names.map(typeOf).join(", ")}) as ${r.sql.replace(/\{(\w+)\}/g, (_, k) => `$${names.indexOf(k) + 1}`)}`);
      const sql = prepared ? `execute rt_read(${names.map(literal).join(", ")})` : r.sql.replace(/\{(\w+)\}/g, (_, k) => `${literal(k)}::${typeOf(k)}`);
      const ms = [];
      let n = null;
      let total = 0;
      let over60 = false;
      for (let i = 0; i < 3 && !over60; i += 1) {
        if (r.write) await db.exec("begin");
        guard?.start(`${r.name}, statistics ${state}, ${plan} plan`);
        const t0 = performance.now();
        try {
          const answer = (await db.query(sql)).rows[0];
          n = answer.n;
          total = Number(answer.total ?? total);
        } catch (e) {
          if (e?.code !== "57014") throw e;
          over60 = true;
        } finally {
          guard?.stop();
          ms.push(performance.now() - t0);
          if (r.write) await db.exec("rollback");
        }
        if (ms[0] > 1000) break; // slow: once is enough
      }
      if (prepared) await db.exec("deallocate rt_read");
      out.push({ key: r.key, state, plan, ms: middle(ms), n, over60, pages: Math.floor(total / 1000) + 1 });
    }
  }
  await db.exec("set plan_cache_mode = auto");
  await db.exec("set statement_timeout = 0");
  return out;
}

/** Every scan of course_attempts in the plan of the overdue count's body, prepared with no value: its conditions. */
export async function countScans(db, org) {
  const body = (await db.query("select prosrc as s from pg_proc where oid = 'public.attention_overdue_count(uuid)'::regprocedure")).rows[0].s;
  return scansOf(db, body.replace(/\bp_org\b/g, "$1").replace(/;\s*$/, ""), org, "force_generic_plan");
}

/** Every scan of course_attempts in the plan of a statement with one uuid, $1: its conditions. */
export async function scansOf(db, sql, value, plan) {
  await db.exec(`set plan_cache_mode = ${plan}`);
  await db.exec(`prepare rt_count(uuid) as ${sql}`);
  const v = (await db.query(`explain (costs off, format json) execute rt_count('${value}')`)).rows[0]["QUERY PLAN"];
  await db.exec("deallocate rt_count");
  await db.exec("set plan_cache_mode = auto");
  const scans = [];
  const conds = (n) => [n["Index Cond"], n["Recheck Cond"], n.Filter, ...(n.Plans ?? []).filter((p) => p["Node Type"].startsWith("Bitmap")).map(conds)].filter(Boolean).join(" and ");
  const walk = (n) => {
    if (n["Relation Name"] === "course_attempts") scans.push(conds(n));
    for (const p of n.Plans ?? []) walk(p);
  };
  walk((typeof v === "string" ? JSON.parse(v) : v)[0].Plan);
  return scans;
}
