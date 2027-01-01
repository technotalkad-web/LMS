/**
 * Every path of some learners at once, for the manager's Report Card
 * (loadPathsOfLearners in lib/paths/report-read.ts), over the real client with
 * a stubbed fetch that filters, orders, pages and counts as PostgREST does:
 *   1. the status, the steps and the dates, by the path rule's own roll-up;
 *   2. a live attempt comes from the caller's rows: no reset attempt, no
 *      review visit, no other context;
 *   3. the requests: three a hundred learners, one when nobody has a path;
 *   4. each read names the organisation and the learners;
 *   5. a failed, cut or missing read is a failure, never fewer rows.
 *
 * That the answer is v_path_progress's is shown on a database by
 * scripts/refresh-timing/path-report-proof.mjs.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/paths-of-learners.test.ts   (or npm run test:unit)
 */
import { createClient } from "@supabase/supabase-js";
import { LEARNERS_A_ROUND, liveInPath, loadPathsOfLearners, type LearnerPath, type ReportFailure } from "../../lib/paths/report-read";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
const uuid = (kind: string, n: number) => `00000000-0000-4000-8000-${kind}${String(n).padStart(8, "0")}`;
const ORG = uuid("00aa", 1), OTHER = uuid("00aa", 2);
const [P, Q, FAR] = [1, 2, 3].map((n) => uuid("00ab", n));
const [A, B, C] = [1, 2, 3].map((n) => uuid("00ae", n));
const L = (n: number) => uuid("00af", n);
const STEPS = new Map([[P, [{ course_id: A, step_number: 1 }, { course_id: B, step_number: 2 }]], [Q, [{ course_id: C, step_number: 1 }]], [FAR, [{ course_id: A, step_number: 1 }]]]);

type Req = { table: string; query: URLSearchParams };
let requests: Req[] = [];
let tables: Record<string, Row[]> = {};
/** How a table answers instead: an error, a code, no rows, or a page that is cut below the count. */
let broken: Record<string, "error" | "missing" | "null" | "cut"> = {};
const client = createClient("http://stub.supabase.test", "stub-key", {
  auth: { persistSession: false },
  global: {
    fetch: async (input) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      const table = url.pathname.replace("/rest/v1/", ""), q = url.searchParams;
      requests.push({ table, query: q });
      const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
      if (broken[table] === "error") return json({ code: "57014", message: "canceling statement due to statement timeout" }, 400);
      if (broken[table] === "missing") return json({ code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` }, 404);
      if (broken[table] === "null") return json(null);
      let rows = tables[table] ?? [];
      const says = (r: Row, k: string, v: string) =>
        v.startsWith("eq.") ? String(r[k]) === v.slice(3)
        : v.startsWith("in.(") ? v.slice(4, -1).split(",").includes(String(r[k]))
        : v === "is.true" ? r[k] === true
        : v === "not.is.null" ? (r[k] ?? null) !== null
        : (() => { throw new Error(`the stub does not know ${k}=${v}`); })();
      for (const [k, v] of q) {
        if (["select", "order", "limit", "offset"].includes(k)) continue;
        if (k === "or") rows = rows.filter((r) => v.slice(1, -1).split(",").some((one) => says(r, one.slice(0, one.indexOf(".")), one.slice(one.indexOf(".") + 1))));
        else rows = rows.filter((r) => says(r, k, v));
      }
      const total = rows.length;
      const by = (q.get("order") ?? "").split(",").map((o) => o.split(".")[0]);
      rows = [...rows].sort((x, y) => { for (const k of by) { const a = x[k] as string, b = y[k] as string; if (a !== b) return a < b ? -1 : 1; } return 0; });
      const from = Number(q.get("offset") ?? 0);
      rows = rows.slice(from, from + Number(q.get("limit") ?? 1000));
      if (broken[table] === "cut") rows = rows.slice(1);
      return json(rows, 200, { "content-range": `${from}-${from + rows.length - 1}/${total}` });
    },
  },
});

const term = (path_id: string, user_id: string, extra: Row = {}) => ({ organization_id: ORG, path_id, user_id, due_at: null, enrolled_at: "2026-10-01T00:00:00Z", ...extra });
const step = (path_id: string, user_id: string, course_id: string, step_number: number, extra: Row = {}) => ({
  organization_id: ORG, path_id, user_id, course_id, step_number, done: false, failed: false, retake_live: false, latest_result: null, latest_score: null, official_attempt_id: null, ...extra,
});
const attempt = (user_id: string, course_id: string, extra: Row = {}) => ({ user_id, course_id, context_key: `path:${P}`, status: "in_progress", is_revision: false, ...extra }) as { user_id: string; course_id: string };
/** One learner for each status, all in path P; the last one is in Q too. */
const PASSED = { done: true, latest_result: "passed", latest_score: "0.9", official_attempt_id: "a1" };
const FAILED = { failed: true, latest_result: "failed", latest_score: 0.2, official_attempt_id: "a2" };
const world = () => ({
  v_path_enrollment_terms: [
    ...[1, 2, 3, 4, 5, 6].map((n) => term(P, L(n), n === 1 ? { due_at: "2026-11-01T00:00:00Z" } : {})),
    term(Q, L(6)),
    { ...term(FAR, L(1)), organization_id: OTHER },
  ],
  learning_path_completions: [4, 5].map((n) => ({ organization_id: ORG, path_id: P, user_id: L(n), completed_at: "2026-12-01T00:00:00Z" })),
  v_path_step_status: [
    ...[1, 2, 3, 4, 5, 6].flatMap((n) => [
      step(P, L(n), A, 1, n === 3 ? FAILED : n >= 4 ? { ...PASSED, retake_live: n === 5 } : {}),
      step(P, L(n), B, 2, n === 4 || n === 5 ? PASSED : {}),
    ]),
    step(Q, L(6), C, 1),
    { ...step(FAR, L(1), A, 1, FAILED), organization_id: OTHER },
  ],
});
const read = async (userIds: string[], attempts = [attempt(L(2), A)], room = { left: 40 }) => {
  requests = [];
  return loadPathsOfLearners(client, ORG, { userIds, stepsOf: STEPS, live: liveInPath(attempts), room });
};
const rowsOf = (r: { ok: true; rows: LearnerPath[] } | ReportFailure) => (r.ok ? r.rows : []);
const EVERY = [1, 2, 3, 4, 5, 6].map(L);

async function main() {
  tables = world();
  console.log("\n1. the rule's answer");
  const all = rowsOf(await read(EVERY));
  eq("each status", all.map((r) => [r.user_id.slice(-1), r.path_id === P ? "P" : "Q", r.status, r.completed, `${r.steps_done}/${r.steps_total}`]), [
    ["1", "P", "not_started", false, "0/2"], ["2", "P", "in_progress", false, "0/2"], ["3", "P", "failed", false, "0/2"], ["4", "P", "completed", true, "2/2"],
    ["5", "P", "in_progress", true, "2/2"], ["6", "P", "in_progress", false, "1/2"], ["6", "Q", "not_started", false, "0/1"],
  ]);
  eq("the dates: the terms' and the stored completion's", all.filter((r) => ["1", "4"].includes(r.user_id.slice(-1))).map((r) => [r.due_at, r.enrolled_at, r.completed_at]),
    [["2026-11-01T00:00:00Z", "2026-10-01T00:00:00Z", null], [null, "2026-10-01T00:00:00Z", "2026-12-01T00:00:00Z"]]);
  eq("a step that says nothing is there, not done", all[2].steps.map((s) => [s.course_id, s.done, s.failed, s.latest_result]), [[A, false, true, "failed"], [B, false, false, null]]);
  eq("nobody of another organisation's path", all.some((r) => r.path_id === FAR), false);

  console.log("\n2. what starts a step");
  const statusOf = async (extra: Row, course = A) => rowsOf(await read([L(1)], [attempt(L(1), course, extra)]))[0].status;
  eq("an attempt in the path", await statusOf({}), "in_progress");
  eq("one that failed and was never completed", await statusOf({ status: "failed" }), "in_progress");
  eq("a reset attempt does not", await statusOf({ status: "abandoned" }), "not_started");
  eq("a review visit does not", await statusOf({ is_revision: true }), "not_started");
  eq("a Library attempt does not", await statusOf({ context_key: "individual" }), "not_started");
  eq("an attempt in another path does not", await statusOf({ context_key: `path:${Q}` }), "not_started");
  eq("an attempt on a course that is no step does not", await statusOf({}, C), "not_started");

  console.log("\n3. the requests");
  await read(EVERY);
  const names = () => requests.map((r) => r.table);
  eq("three for a round, whatever the number of paths", names(), ["v_path_enrollment_terms", "learning_path_completions", "v_path_step_status"]);
  await read([L(50)]);
  eq("one when nobody has a path", names(), ["v_path_enrollment_terms"]);
  const many = Array.from({ length: LEARNERS_A_ROUND + 1 }, (_, i) => L(i + 1));
  tables = { ...world(), v_path_enrollment_terms: many.map((u) => term(P, u)), v_path_step_status: many.flatMap((u) => [step(P, u, A, 1, PASSED), step(P, u, B, 2)]) };
  eq("101 learners: two rounds, every learner once", [rowsOf(await read(many)).length, requests.length], [101, 6]);
  eq("  no round asks for more than 100", requests.map((r) => (r.query.get("user_id") ?? "").split(",").length), [100, 100, 100, 1, 1, 1]);
  const wide = Array.from({ length: 60 }, (_, i) => ({ course_id: uuid("00be", i), step_number: i + 1 }));
  STEPS.set(P, wide);
  tables = { v_path_enrollment_terms: many.slice(0, 20).map((u) => term(P, u)), v_path_step_status: many.slice(0, 20).flatMap((u) => wide.map((s) => step(P, u, s.course_id, s.step_number, PASSED))) };
  eq("1,200 rows of steps: a second page, nothing lost", [rowsOf(await read(many.slice(0, 20))).reduce((n, r) => n + r.steps_done, 0), requests.length], [1200, 4]);
  const none = await read(many.slice(0, 20), [], { left: 3 });
  eq("no room for that page: a failure, not half of the steps", none.ok ? "ok" : none.code, "no_room");
  STEPS.set(P, [{ course_id: A, step_number: 1 }, { course_id: B, step_number: 2 }]);

  console.log("\n4. what each read names");
  tables = world();
  await read(EVERY);
  eq("the organisation", requests.map((r) => r.query.get("organization_id")), Array(3).fill(`eq.${ORG}`));
  eq("the learners", requests.map((r) => r.query.get("user_id")), Array(3).fill(`in.(${EVERY.join(",")})`));

  console.log("\n5. never fewer rows without words");
  for (const table of ["v_path_enrollment_terms", "learning_path_completions", "v_path_step_status"]) {
    const codes: unknown[] = [];
    for (const how of ["error", "null", "cut", "missing"] as const) {
      broken = { [table]: how };
      const r = await read(EVERY);
      codes.push(r.ok ? "ok" : [r.code, r.missing]);
    }
    broken = {};
    eq(table, codes, [["57014", false], ["empty_answer", false], ["rows_cut", false], ["PGRST205", true]]);
  }
  (tables.v_path_step_status as Row[]).push(step(P, L(1), C, 9, PASSED));
  const odd = await read(EVERY);
  eq("a row for a course that is no step of the path: the reads do not belong together", odd.ok ? "ok" : odd.code, "reads_disagree");

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}
void main();
