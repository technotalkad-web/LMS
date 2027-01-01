// scripts/refresh-timing/path-report-proof.mjs — the admin's path report
// against the path rule in the database (ADR 0024 steps 43 and 44).
//
// lib/paths/report-read.ts does not read v_path_progress: the view is too
// slow for a page. It reads the view's parts and puts them together. This
// script shows that both answer the same: it builds the timers' database
// (PGlite, seed.sql at 1,000 attempts, with 0109 unless --without-0109), adds
// one path with a learner for each case below, runs the page's own loader for
// every path over a small stand-in for the Data API, and compares, both ways,
// the learners and their status, completed, steps_done, steps_total,
// next_step and next_course_id. The view's dates (started_at, due_at,
// overdue) are on no page of the report, so the loader does not read them.
//
// The reader of the manager's Report Card (loadPathsOfLearners) is compared the
// same way: every path of the learners of an organisation at once, with the
// view's dates and each step beside the status.
//
// And the Report Card itself (computeLearnerInsights) for every learner of every
// organisation: each path line against v_path_step_status,
// learning_path_completions and the path report's own rows, and no learner or
// path missing or added. An inactive path nobody did anything in has no line.
//
// It then adds assignments that do not count (a team and a group of another
// organisation) and expects the page to stay as it was.
//
// Last it leaves the read of the attempt summary out and expects the learners
// it is there for to differ, and reads the plan of that read: every scan of
// course_attempts must hold the path's context key.
//
//   node node_modules/tsx/dist/cli.mjs scripts/refresh-timing/path-report-proof.mjs [--without-0109]
//
// Exit 0: all of it held. 1: a difference. 2: it could not start.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./local-db.mjs";
import { READS, scansOf } from "./reads.mjs";
import { computeLearnerInsights } from "../../lib/manager/insights.ts";
import { liveInPath, loadPathAssignments, loadPathReport, loadPathsOfLearners } from "../../lib/paths/report-read.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIG = path.join(HERE, "..", "..", "supabase", "migrations");
const sqlOf = (...p) => fs.readFileSync(path.join(...p), "utf8");
const WITH_0109 = !process.argv.includes("--without-0109");
let wrong = 0;
const check = (what, ok, detail = "") => {
  if (!ok) wrong += 1;
  console.log(`  ${ok ? "ok   " : "WRONG"} ${what}${ok ? "" : `: ${detail}`}`);
};

const db = await openDatabase({ server: false }).catch((e) => {
  console.log(`SETUP ERROR: ${String(e?.message ?? e).split("\n")[0]}`);
  process.exit(2);
});
const files = fs.readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
const order = [...files.filter((f) => Number(f.slice(0, 4)) <= 107), ...[112, 122, 108, ...(WITH_0109 ? [109] : [])].map((n) => files.find((f) => Number(f.slice(0, 4)) === n))];
for (const f of ["shim.sql", "shim-dashboard.sql"]) await db.exec(sqlOf(HERE, "..", "migration-rehearsal", f));
for (const f of order) await db.exec(sqlOf(MIG, f));
await db.exec("select set_config('refresh_timing.scale', '1000', false), set_config('refresh_timing.statements', '', false)");
await db.exec(sqlOf(HERE, "seed.sql"));

// --- the learners of the cases -----------------------------------------------
/** name: [the assignments that reach them, the attempts [step, status, completion, success, extra], completed, facts, the status expected] */
const DONE = ["completed", "completed"];
const CASES = {
  "nothing yet": [["user"], [], false, [], "not_started"],
  "one open attempt": [["user"], [[2, "in_progress", "in_progress", "unknown"]], false, [], "in_progress"],
  "a failed step": [["user"], [[1, "failed", "completed", "failed"]], false, [], "failed"],
  "a granted retake of a failed step": [["user"], [[1, "failed", "completed", "failed"], [1, "in_progress", "in_progress", "unknown", "retake"]], false, [], "in_progress"],
  "a granted retake on a completed path": [["user"], [[1, "passed", "completed", "passed"], [1, "in_progress", "in_progress", "unknown", "retake"]], true, [1, 2, 3, 4], "in_progress"],
  "completed, then a step was added": [["user"], [[1, "passed", "completed", "passed"], [2, ...DONE, "unknown"], [3, ...DONE, "unknown"]], true, [1, 2, 3], "completed"],
  "every step done, no completion yet": [["user"], [[1, "passed", "completed", "passed"], [2, ...DONE, "unknown"], [3, ...DONE, "unknown"], [4, "passed", "completed", "passed"]], false, [], "in_progress"],
  "a reset attempt only": [["user"], [[1, "abandoned", "in_progress", "unknown"]], false, [], "not_started"],
  "a review visit only": [["user"], [[2, "in_progress", "in_progress", "unknown", "revision"]], false, [], "not_started"],
  "a stored fact and no attempt": [["user"], [], false, [2], "not_started"],
  "an Individual attempt only": [["user"], [[2, ...DONE, "unknown", "individual"]], false, [], "not_started"],
  "through a Custom Group only": [["group"], [[2, ...DONE, "unknown"]], false, [], "in_progress"],
  "directly, through a team and a group": [["user", "team", "group"], [[1, "failed", "completed", "failed"]], false, [], "failed"],
  "no longer in the organisation": [["team", "gone"], [[2, ...DONE, "unknown"]], false, [], "in_progress"],
  "failed and never completed": [["user"], [[1, "failed", "in_progress", "failed"]], false, [], "in_progress"],
  "one attempt, on a course whose old rule row names the second": [["user"], [[4, "failed", "completed", "failed"]], false, [], "failed"],
  "not enrolled, with an attempt": [[], [[1, "failed", "in_progress", "failed"]], false, [], null],
};
const id = (kind, n) => `00000000-0000-4000-8000-${kind}${String(n).padStart(8, "0")}`;
const org = (await db.query("select organization_id as id from public.learning_paths group by 1 order by count(*) desc, 1 limit 1")).rows[0].id;
const PATH = id("00aa", 1), EMPTY = id("00aa", 2), TEAM = id("00ab", 1), GROUP = id("00ac", 1);
const learner = (name) => id("00ad", Object.keys(CASES).indexOf(name) + 1);
const run = [];
for (const n of [1, 2, 3, 4]) {
  run.push(`insert into public.courses (id, organization_id, title, slug, pass_required) values ('${id("00ae", n)}', '${org}', 'Proof course ${n}', 'proof-course-${n}', ${n === 1 || n === 4})`,
    `insert into public.course_packages (id, course_id, language, is_active) values ('${id("00af", n)}', '${id("00ae", n)}', null, true)`,
    `insert into public.course_versions (id, course_id, package_id, version_number, manifest_type, launch_url, storage_prefix, manifest_data)
     values ('${id("00ba", n)}', '${id("00ae", n)}', '${id("00af", n)}', 1, 'cmi5', 'index.html', 'courses/proof-${n}/v1/', '{}')`);
}
run.push(`insert into public.attempt_scoring_rules (organization_id, scope, target_id, max_scored_attempts, official_basis, official_attempt_number) values ('${org}', 'course', '${id("00ae", 4)}', 3, 'nth', 2)`,
  `insert into public.learning_paths (id, organization_id, name, slug, is_active, visibility) values ('${PATH}', '${org}', 'Proof path', 'proof-path', true, 'private'), ('${EMPTY}', '${org}', 'Proof path, no step', 'proof-path-empty', true, 'private')`,
  `insert into public.learning_path_courses (path_id, course_id, step_number) values ${[1, 2, 3, 4].map((n) => `('${PATH}', '${id("00ae", n)}', ${n * 2})`).join(", ")}`,
  `insert into public.teams (id, organization_id, name, slug) values ('${TEAM}', '${org}', 'Proof team', 'proof-team')`,
  `insert into public.org_groups (id, organization_id, name, group_type) values ('${GROUP}', '${org}', 'Proof group', 'static')`,
  `insert into public.learning_path_assignments (path_id, organization_id, assignee_type, team_id) values ('${PATH}', '${org}', 'team', '${TEAM}')`,
  `insert into public.learning_path_assignments (path_id, organization_id, assignee_type, group_id) values ('${PATH}', '${org}', 'group', '${GROUP}')`);
let row = 0;
for (const [name, [ways, attempts, completed, facts]] of Object.entries(CASES)) {
  const u = learner(name);
  run.push(`insert into auth.users (id, email) values ('${u}', 'proof-${u.slice(-2)}')`);
  if (!ways.includes("gone")) run.push(`insert into public.organization_members (organization_id, user_id, role) values ('${org}', '${u}', 'user')`);
  if (ways.includes("user")) run.push(`insert into public.learning_path_assignments (path_id, organization_id, assignee_type, user_id) values ('${PATH}', '${org}', 'user', '${u}')`);
  if (ways.includes("team")) run.push(`insert into public.team_members (team_id, user_id) values ('${TEAM}', '${u}')`);
  if (ways.includes("group")) run.push(`insert into public.org_group_members (group_id, organization_id, user_id) values ('${GROUP}', '${org}', '${u}')`);
  for (const [step, status, completion, success, extra] of attempts) {
    const a = id("00bb", ++row), days = 100 - row;
    run.push(`insert into public.course_attempts (id, course_version_id, user_id, organization_id, status, completion_status, success_status, score, started_at, completed_at, context_kind, learning_path_id, is_revision, launch_mode)
      values ('${a}', '${id("00ba", step)}', '${u}', '${org}', '${status}', '${completion}', '${success}', ${success === "unknown" ? "null" : 0.5}, now() - interval '${days} days',
        ${completion === "completed" ? `now() - interval '${days} days' + interval '1 hour'` : "null"}, '${extra === "individual" ? "individual" : "path"}', ${extra === "individual" ? "null" : `'${PATH}'`}, ${extra === "revision"}, '${extra === "revision" ? "Review" : "Normal"}')`);
    if (extra === "retake") run.push(`insert into public.attempt_requests (organization_id, course_id, user_id, status, source, used_at, used_attempt_id) values ('${org}', '${id("00ae", step)}', '${u}', 'approved', 'bulk', now(), '${a}')`);
  }
  if (completed) run.push(`insert into public.learning_path_completions (organization_id, path_id, user_id) values ('${org}', '${PATH}', '${u}')`);
  for (const step of facts) run.push(`insert into public.learning_path_step_completions (organization_id, path_id, course_id, user_id, rule_pass_required) values ('${org}', '${PATH}', '${id("00ae", step)}', '${u}', false)`);
}
run.push(`insert into public.learning_path_assignments (path_id, organization_id, assignee_type, user_id) values ('${EMPTY}', '${org}', 'user', '${learner("nothing yet")}'), ('${EMPTY}', '${org}', 'user', '${learner("a failed step")}')`,
  `insert into public.learning_path_completions (organization_id, path_id, user_id) values ('${org}', '${EMPTY}', '${learner("a failed step")}')`);
for (const s of run) await db.exec(s);

// --- the loader, over a stand-in for the Data API ------------------------------
const WORDS = /^[a-z_]+(, [a-z_]+)*$/;
const quoted = (v) => `'${String(v).replace(/'/g, "''")}'`;
/** The column that names a row of another relation. */
const KEYS = { teams: "team_id", org_groups: "group_id", journey_versions: "version_id" };
/** As the Data API writes a row: dates as text. */
const sent = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v])));
/** What the loaders ask: these filters over plain columns (or all), a value inside a document, and the columns of a row they name (a team, a group, a journey's version). `drop`: a relation that answers no rows. */
const client = (drop) => ({
  from(relation) {
    const where = [], by = [];
    let columns = "", counted = false, limit = "";
    const q = {
      select(c, o) {
        // A name for a value inside a document: units:cmi_data->cmi5->units.
        const inside = /, ([a-z_0-9]+):([a-z_]+)((?:->[A-Za-z_0-9]+)+)/g;
        const other = /, (teams|org_groups|journey_versions)(?:!inner)?\(([a-z_, ]+)\)/g;
        const plain = c.replace(other, "").replace(inside, "");
        if (plain !== "*" && !WORDS.test(plain)) throw new Error(`not a plain column list: ${c}`);
        columns = [plain === "*" ? `${relation}.*` : plain, ...[...c.matchAll(inside)].map(([, name, of, way]) => `${of}${way.replace(/->([A-Za-z_0-9]+)/g, "->'$1'")} as ${name}`), ...[...c.matchAll(other)].map(([, t, of]) => `(select json_build_object(${of.split(", ").map((x) => `'${x}', x.${x}`).join(", ")}) from public.${t} x where x.id = ${KEYS[t]}) as ${t}`)].join(", ");
        counted = o?.count === "exact";
        return q;
      },
      eq(c, v) { where.push(`${c === "teams.organization_id" ? "(select x.organization_id from public.teams x where x.id = team_id)" : c} = ${quoted(v)}`); return q; },
      neq(c, v) { where.push(`${c} <> ${quoted(v)}`); return q; },
      in(c, v) { where.push(v.length ? `${c} in (${v.map(quoted).join(", ")})` : "false"); return q; },
      not(c, op, v) { if (op !== "is") throw new Error(`not a known filter: not ${op}`); where.push(`${c} is not ${v}`); return q; },
      limit(n) { limit = ` limit ${n}`; return q; },
      maybeSingle() { return q.then((r) => ({ ...r, data: r.data[0] ?? null })); },
      is(c, v) { where.push(`${c} is ${v}`); return q; },
      gt(c, v) { where.push(`${c} > ${quoted(v)}`); return q; },
      or(v) {
        const said = { "done.is.true": "done is true", "retake_live.is.true": "retake_live is true", "latest_result.not.is.null": "latest_result is not null" };
        where.push(`(${v.split(",").map((x) => said[x] ?? (() => { throw new Error(`not a known filter: ${x}`); })()).join(" or ")})`);
        return q;
      },
      abortSignal() { return q; },
      order(c) { by.push(c); return q; },
      range(from, to) { limit = ` offset ${from} limit ${to - from + 1}`; return q; },
      then(ok, no) {
        const from = `from public.${relation} where ${[...where, relation === drop ? "false" : "true"].join(" and ")}`;
        return (async () => ({
          error: null,
          data: sent((await db.query(`select ${columns} ${from}${by.length ? ` order by ${by.join(", ")}` : ""}${limit}`)).rows),
          count: counted ? Number((await db.query(`select count(*) as n ${from}`)).rows[0].n) : null,
        }))().catch((e) => ({ data: null, count: null, error: { code: e.code, message: String(e.message) } })).then(ok, no);
      },
    };
    return q;
  },
});
const FIELDS = ["status", "completed", "steps_done", "steps_total", "next_step", "next_course_id"];
const line = (r) => `${r.user_id} ${FIELDS.map((f) => r[f]).join(" | ")}`;
/** The rows of each side the other does not have, over every path. */
async function compare(drop) {
  const paths = (await db.query("select id, organization_id from public.learning_paths order by id")).rows;
  const out = { paths: paths.length, learners: 0, view: [], page: [], proof: new Map() };
  for (const p of paths) {
    const view = (await db.query(`select user_id, ${FIELDS.join(", ")} from public.v_path_progress where organization_id = $1 and path_id = $2 order by user_id`, [p.organization_id, p.id])).rows;
    const steps = (await db.query("select course_id, step_number, '' as title from public.learning_path_courses where path_id = $1", [p.id])).rows;
    const room = { left: 100 };
    const assignments = await loadPathAssignments(client(drop), p.organization_id, p.id, room);
    if (!assignments.ok) throw new Error(`the assignments were not read: ${JSON.stringify(assignments)}`);
    const page = await loadPathReport(client(drop), p.organization_id, p.id, { room, keep: 0, steps, assignments });
    if (!page.ok || page.cut) throw new Error(`the loader did not read a path: ${JSON.stringify(page)}`);
    const a = view.map(line), b = page.learners.map(line);
    out.learners += view.length;
    out.view.push(...a.filter((x) => !b.includes(x)));
    out.page.push(...b.filter((x) => !a.includes(x)));
    if (p.id === PATH) for (const l of page.learners) out.proof.set(l.user_id, l.status);
  }
  return out;
}

const DATES = ["due_at", "enrolled_at", "completed_at"];
const STEP = ["done", "failed", "retake_live", "latest_result", "latest_score", "official_attempt_id"];
const cell = (v) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? "-" : String(v));
/** The rows of v_path_progress and v_path_step_status against the Report Card's reader. `lose`: leaves out the attempts it says yes to. */
async function compareLearners(lose = () => false) {
  const out = { rows: 0, view: [], card: [] };
  const attempts = (await db.query(`select a.user_id, cv.course_id, a.context_key, a.status, a.is_revision, a.organization_id
    from public.course_attempts a join public.course_versions cv on cv.id = a.course_version_id`)).rows.filter((a) => !lose(a));
  for (const { id: o } of (await db.query("select distinct organization_id as id from public.learning_paths order by 1")).rows) {
    const userIds = (await db.query("select user_id as id from public.v_path_progress where organization_id = $1 union select user_id from public.organization_members where organization_id = $1", [o])).rows.map((r) => r.id);
    const stepsOf = new Map();
    for (const s of (await db.query("select l.path_id, l.course_id, l.step_number from public.learning_path_courses l join public.learning_paths p on p.id = l.path_id where p.organization_id = $1", [o])).rows) {
      stepsOf.set(s.path_id, [...(stepsOf.get(s.path_id) ?? []), s]);
    }
    const view = (await db.query(`select path_id, user_id, ${[...FIELDS, ...DATES].join(", ")} from public.v_path_progress where organization_id = $1`, [o])).rows;
    const steps = (await db.query(`select path_id, user_id, course_id, ${STEP.join(", ")} from public.v_path_step_status where organization_id = $1`, [o])).rows;
    const card = await loadPathsOfLearners(client(null), o, { userIds, stepsOf, live: liveInPath(attempts.filter((a) => a.organization_id === o)), room: { left: 100 } });
    if (!card.ok) throw new Error(`the learners' paths were not read: ${JSON.stringify(card)}`);
    const lines = (r) => `${r.path_id} ${r.user_id} ${[...FIELDS, ...DATES].map((f) => cell(r[f])).join(" | ")}`;
    const stepLine = (r, s) => `${r.path_id} ${r.user_id} ${s.course_id} ${STEP.map((f) => cell(s[f])).join(" | ")}`;
    const a = new Set([...view.map(lines), ...steps.map((s) => stepLine(s, s))]), b = new Set(card.rows.flatMap((r) => [lines(r), ...r.steps.map((s) => stepLine(r, s))]));
    out.rows += view.length;
    out.view.push(...[...a].filter((x) => !b.has(x)));
    out.card.push(...[...b].filter((x) => !a.has(x)));
  }
  return out;
}

/** One text a path line: the path rule's figures, the completion's date, the steps with their result. */
const lineOf = (x) => JSON.stringify([x.path, x.user, x.status, x.completed, x.at, x.done, x.of, x.steps.sort()]);
/**
 * The card's lines of every learner against three sources of their own: the
 * steps by v_path_step_status, the completion by learning_path_completions,
 * the status and the count by the path report (loadPathReport).
 * `drop`: a relation the card gets no rows of.
 */
async function compareCard(drop = null) {
  const out = { people: 0, lines: 0, wrong: [] };
  for (const { id: o } of (await db.query("select distinct organization_id as id from public.learning_paths order by 1")).rows) {
    const people = (await db.query("select user_id as id from public.organization_members where organization_id = $1 union select user_id from public.v_path_enrollment_terms where organization_id = $1", [o])).rows.map((r) => r.id);
    const inactive = new Set((await db.query("select id from public.learning_paths where not is_active")).rows.map((r) => r.id));
    const steps = new Map(), at = new Map(), want = [];
    for (const s of (await db.query(`select path_id, user_id, course_id, ${STEP.join(", ")} from public.v_path_step_status where organization_id = $1`, [o])).rows) {
      const k = `${s.path_id} ${s.user_id}`;
      steps.set(k, [...(steps.get(k) ?? []), [s.course_id, s.done, s.failed, s.latest_result, s.latest_score === null ? null : Math.round(Number(s.latest_score) * 100)].join(" ")]);
    }
    for (const c of (await db.query("select path_id, user_id, completed_at from public.learning_path_completions where organization_id = $1", [o])).rows) at.set(`${c.path_id} ${c.user_id}`, cell(c.completed_at));
    for (const p of (await db.query("select id from public.learning_paths where organization_id = $1", [o])).rows) {
      const room = { left: 100 };
      const own = (await db.query("select course_id, step_number, '' as title from public.learning_path_courses where path_id = $1", [p.id])).rows;
      const report = await loadPathReport(client(null), o, p.id, { room, keep: 0, steps: own, assignments: await loadPathAssignments(client(null), o, p.id, room) });
      for (const l of report.learners) {
        const k = `${p.id} ${l.user_id}`;
        want.push([p.id, lineOf({ path: p.id, user: l.user_id, status: l.status, completed: at.has(k), at: at.get(k) ?? null, done: l.steps_done, of: l.steps_total, steps: steps.get(k) ?? [] })]);
      }
    }
    const got = (await computeLearnerInsights(client(drop), { orgId: o, orgSlug: "proof", userIds: people, periodDays: 30 })).learners.flatMap((l) =>
      l.paths.map((p) => lineOf({ path: p.pathId, user: l.userId, status: p.status, completed: p.completed, at: p.completedAt, done: p.stepsDone, of: p.stepsTotal, steps: p.steps.map((s) => [s.courseId, s.done, s.failed, s.result, s.score].join(" ")) })));
    const a = new Set(want.map(([, x]) => x)), b = new Set(got);
    out.people += people.length;
    out.lines += got.length;
    out.wrong.push(...got.filter((x) => !a.has(x)).map((x) => `on the card only: ${x}`), ...want.filter(([p, x]) => !b.has(x) && !inactive.has(p)).map(([, x]) => `not on the card: ${x}`));
  }
  return out;
}

console.log(`path report proof: ${db.engine}, 0109 ${WITH_0109 ? "in place" : "left out"}`);
const same = await compare(null);
console.log(`${same.paths} paths, ${same.learners} learners`);
check("every row of v_path_progress is a row of the page", same.view.length === 0, same.view.join("; "));
check("every row of the page is a row of v_path_progress", same.page.length === 0, same.page.join("; "));
for (const [name, c] of Object.entries(CASES)) {
  const got = same.proof.get(learner(name)) ?? null;
  check(`${name}: ${c[4] ?? "no row"}`, got === c[4], String(got));
}
{
  const card = await compareLearners();
  check(`the Report Card's path reader: ${card.rows} learners in paths, each status, date and step as the views have it`, card.rows === same.learners && card.view.length + card.card.length === 0, [...card.view, "/", ...card.card].join("; "));
  const without = await compareLearners((a) => a.context_key === `path:${PATH}` && a.status === "failed" && a.user_id === learner("failed and never completed"));
  check("fault: without the attempt that failed and was never completed that learner differs", without.card.length === 1 && without.card[0].includes(learner("failed and never completed")), without.card.join("; "));
}
const ofCard = await compareCard();
check(`the Report Card: ${ofCard.lines} path lines of ${ofCard.people} people, each as the step view, the stored completion and the path report have it`, ofCard.lines > 0 && ofCard.wrong.length === 0, ofCard.wrong.slice(0, 5).join("; "));
for (const [relation, name] of [["learning_path_completions", "completed, then a step was added"], ["v_path_step_status", "a failed step"], ["course_attempts", "failed and never completed"], ["v_path_enrollment_terms", "nothing yet"]]) {
  const spoilt = await compareCard(relation);
  check(`fault: the card without the rows of ${relation} differs for "${name}"`, spoilt.wrong.some((x) => x.includes(learner(name))), `${spoilt.wrong.length} differ`);
}
{
  const far = (await db.query("select user_id as id, organization_id from public.organization_members m where organization_id <> $1 and not exists (select 1 from public.organization_members o where o.organization_id = $1 and o.user_id = m.user_id) order by organization_id, user_id limit 2", [org])).rows;
  const FAR_TEAM = id("00ab", 2), FAR_GROUP = id("00ac", 2);
  for (const sql of [
    `insert into public.teams (id, organization_id, name, slug) values ('${FAR_TEAM}', '${far[0].organization_id}', 'Far team', 'far-team')`,
    `insert into public.team_members (team_id, user_id) values ('${FAR_TEAM}', '${far[0].id}'), ('${FAR_TEAM}', '${learner("a failed step")}')`,
    `insert into public.org_groups (id, organization_id, name, group_type, is_active) values ('${FAR_GROUP}', '${far[1].organization_id}', 'Far group', 'static', true)`,
    `insert into public.org_group_members (group_id, organization_id, user_id) values ('${FAR_GROUP}', '${far[1].organization_id}', '${far[1].id}')`,
    `insert into public.learning_path_assignments (path_id, organization_id, assignee_type, team_id) values ('${PATH}', '${org}', 'team', '${FAR_TEAM}')`,
    `insert into public.learning_path_assignments (path_id, organization_id, assignee_type, group_id) values ('${PATH}', '${org}', 'group', '${FAR_GROUP}')`,
  ]) await db.exec(sql);
  const other = await compare(null);
  check("two more teams: the two learners they add, and only they, are not on the page",
    far.length === 2 && other.view.length === 2 && far.every((f) => other.view.some((x) => x.startsWith(f.id))), other.view.join("; "));
  check("the page is as before", other.page.length === 0 && far.every((f) => !other.proof.has(f.id)) && JSON.stringify([...other.proof]) === JSON.stringify([...same.proof]), other.page.join("; "));
  await db.exec(`delete from public.learning_path_assignments where path_id = '${PATH}' and (team_id = '${FAR_TEAM}' or group_id = '${FAR_GROUP}')`);
}
/** Learners of the proof path who read otherwise than the view, by name, when `drop` answers no rows. */
const differ = async (drop) => {
  const read = await compare(drop);
  return Object.keys(CASES).filter((name) => read.page.some((x) => x.startsWith(learner(name)) && x.endsWith(id("00ae", 1)))).join("; ");
};
const FAILED_ONLY = "failed and never completed", SECOND = "one attempt, on a course whose old rule row names the second";
let got = await differ("v_context_attempt_summary");
check("fault: without the summary read the started learners without a result differ", got === `one open attempt; ${FAILED_ONLY}`, got);
// Since 0103 the first attempt is the official one, whatever an old rule row
// says, so an attempt that is scored always has a result. The page must not
// depend on that: with a policy that names the second attempt, both still agree.
await db.exec(`create or replace function public.effective_attempt_policy(p_course_id uuid)
  returns table (max_scored_attempts integer, official_basis text, official_attempt_number integer, retain_first_attempt boolean, after_limit text, source text, source_id uuid)
  language sql stable security definer set search_path = public
  as $$ select 3, case when p_course_id = '${id("00ae", 4)}' then 'nth' else 'first' end, 2, true, 'practice'::text, 'default'::text, null::uuid $$`);
const second = await compare(null);
check("with a policy that names the second attempt: the same rows on both sides", second.view.length + second.page.length === 0, second.page.join("; "));
check("and that learner is in progress", second.proof.get(learner(SECOND)) === "in_progress", String(second.proof.get(learner(SECOND))));
got = await differ("v_context_attempt_summary");
check("fault: without the summary read that learner differs too", got === `one open attempt; ${FAILED_ONLY}; ${SECOND}`, got);
await db.exec("analyze");
const read = READS.find((r) => r.key === "report_started");
for (const plan of ["auto", "force_generic_plan"]) {
  const scans = await scansOf(db, read.sql.replaceAll("{path}", "$1"), PATH, plan);
  check(`the plan of the summary read (${plan}): ${scans.length} scan(s) of course_attempts, each by the path's context key`,
    scans.length > 0 && scans.every((s) => s.includes("context_key")), JSON.stringify(scans));
}
await db.close();
console.log(wrong === 0 ? "RESULT: the page and the path rule answer the same" : `RESULT: ${wrong} wrong`);
process.exit(wrong === 0 ? 0 : 1);
