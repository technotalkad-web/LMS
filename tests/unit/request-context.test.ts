/**
 * Unit test for lib/attempts/request-context.ts (ADR 0024 steps 37 and 38):
 * the product context of a request for, or a grant of, an extra official
 * attempt.
 *   1. parseRequestContext: absent is the Individual course; one path by its
 *      id; a journey day and a Preview are refused by name; every other
 *      shape is malformed;
 *   2. contextInsertTags: the Individual course names no context column;
 *   3. contextOfRow: a stored row's key and tags, checked against
 *      contextKeyOf; a Preview or a broken shape answers null;
 *   4. readPathStepRule: another organisation's path, an inactive path and a
 *      course that is no step each refuse; the step's rule wins over the
 *      course's; a database without the step's rule refuses;
 *   5. readRecordsInContext: one context's result; a path is refused on a
 *      database without 0107, the Individual course reads as today;
 *   6. inRequestContext: the filter of the many-learner reads.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/request-context.test.ts   (or npm run test:unit)
 */
import {
  CONTEXT_MESSAGES,
  PATH_STEP_RULE_CALLS,
  RECORDS_CALLS,
  contextInsertTags,
  contextOfRow,
  inRequestContext,
  parseRequestContext,
  readPathStepRule,
  readRecordsInContext,
} from "../../lib/attempts/request-context";
import { REQUEST_MESSAGES } from "../../lib/attempts/request-decision";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const ORG = "10000000-0000-4000-8000-000000000001";
const OTHER_ORG = "10000000-0000-4000-8000-000000000002";
const PATH = "20000000-0000-4000-8000-00000000000a";
const COURSE = "30000000-0000-4000-8000-000000000001";
const ENROL = "40000000-0000-4000-8000-000000000001";
const DAY = "50000000-0000-4000-8000-000000000001";
const ME = "60000000-0000-4000-8000-000000000001";

type Row = Record<string, unknown>;
type PgErr = { code: string; message: string };
type Call = { table: string; select: string; filters: Array<[string, unknown]> };

/**
 * A by-table stub that applies .eq and .in to the rows it holds. A column
 * named in `missing` ("table.column") is one the database does not have:
 * selecting it or filtering by it answers 42703, as Postgres does.
 */
function stub(tables: Record<string, Row[]>, o: { missing?: string[]; fail?: (c: Call) => PgErr | null } = {}) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const c: Call = { table, select: "", filters: [] };
    calls.push(c);
    let single = false;
    const settle = () => {
      const named = [...c.select.split(",").map((s) => s.trim()), ...c.filters.map(([k]) => k)];
      const lost = named.find((n) => o.missing?.includes(`${table}.${n}`));
      if (lost) return { data: null, error: { code: "42703", message: `column ${table}.${lost} does not exist` } };
      const err = o.fail?.(c);
      if (err) return { data: null, error: err };
      const rows = (tables[table] ?? []).filter((r) => c.filters.every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : r[k] === v)));
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    const q = {
      select: (s: string) => ((c.select = s), q),
      eq: (k: string, v: unknown) => (c.filters.push([k, v]), q),
      in: (k: string, v: unknown[]) => (c.filters.push([k, v]), q),
      abortSignal: () => q,
      maybeSingle: () => ((single = true), q),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve().then(settle).then(res, rej),
    };
    return q;
  };
  return { client: { from }, calls };
}

function shapes() {
  console.log("\n1. parseRequestContext: the body's context");
  const individual = { ok: true, context: { kind: "individual" } };
  eq("absent is the Individual course", parseRequestContext(undefined), individual);
  eq("null is the Individual course", parseRequestContext(null), individual);
  eq("{kind: individual}", parseRequestContext({ kind: "individual" }), individual);
  eq("a path by its id", parseRequestContext({ kind: "path", path_id: PATH }), { ok: true, context: { kind: "path", pathId: PATH } });
  eq("…an upper-case id is read in lower case", parseRequestContext({ kind: "path", path_id: PATH.toUpperCase() }), { ok: true, context: { kind: "path", pathId: PATH } });
  const journey = { ok: false, reason: "journey" };
  eq("a journey day is refused by name", parseRequestContext({ kind: "journey", journey_enrollment_id: ENROL, day_id: DAY }), journey);
  eq("…a journey day by its number too", parseRequestContext({ kind: "journey", day: 3 }), journey);
  eq("a preview is refused by name", parseRequestContext({ kind: "preview", run_id: DAY }), { ok: false, reason: "preview" });
  const bad = { ok: false, reason: "malformed" };
  for (const [what, raw] of [
    ["a path with no id", { kind: "path" }],
    ["a path whose id is not a uuid", { kind: "path", path_id: "p1" }],
    ["a path with a filter written into its id", { kind: "path", path_id: `${PATH},context_key.eq.individual` }],
    ["a path with another key beside its id", { kind: "path", path_id: PATH, user_id: ME }],
    ["the Individual course with a path id", { kind: "individual", path_id: PATH }],
    ["an unknown kind", { kind: "course" }],
    ["an empty object", {}],
    ["a list", [{ kind: "path", path_id: PATH }]],
    ["a text", "individual"],
    ["a number", 1],
  ] as Array<[string, unknown]>) {
    eq(`${what}: malformed`, parseRequestContext(raw), bad);
  }

  console.log("\n2. contextInsertTags: what an insert names");
  eq("Individual names no context column", contextInsertTags({ kind: "individual" }), {});
  eq("a path names its kind and its id, never the generated key", contextInsertTags({ kind: "path", pathId: PATH }), { context_kind: "path", learning_path_id: PATH });

  console.log("\n3. contextOfRow: the context a stored row carries");
  const none = { learning_path_id: null, journey_enrollment_id: null, journey_day: null, journey_day_id: null };
  const ind = { key: "individual", tags: {}, context: { kind: "individual" } };
  eq("a row read without the context columns (no 0107) is Individual", contextOfRow({}), ind);
  eq("an Individual row", contextOfRow({ context_kind: "individual", ...none }), ind);
  eq("a path row: its key, its tags, its path", contextOfRow({ ...none, context_kind: "path", learning_path_id: PATH }),
    { key: `path:${PATH}`, tags: { context_kind: "path", learning_path_id: PATH }, context: { kind: "path", pathId: PATH } });
  eq("a journey row: its key and the four tags, and no context an extra attempt is decided in",
    contextOfRow({ ...none, context_kind: "journey", journey_enrollment_id: ENROL, journey_day: 3, journey_day_id: DAY }),
    { key: `journey:${ENROL}:${DAY}`, tags: { context_kind: "journey", journey_enrollment_id: ENROL, journey_day: 3, journey_day_id: DAY }, context: null });
  eq("a Preview, a path row with no path, a journey row with no day id or no number, a null kind: none", [
    contextOfRow({ ...none, context_kind: "preview" }),
    contextOfRow({ ...none, context_kind: "path" }),
    contextOfRow({ ...none, context_kind: "journey", journey_enrollment_id: ENROL, journey_day: 3 }),
    contextOfRow({ ...none, context_kind: "journey", journey_enrollment_id: ENROL, journey_day_id: DAY }),
    contextOfRow({ ...none, context_kind: null }),
  ], [null, null, null, null, null]);

  console.log("\n6. inRequestContext: the filter of the many-learner reads");
  const rec = () => {
    const f: Array<[string, string]> = [];
    const q = { eq: (k: string, v: string) => (f.push([k, v]), q) };
    return { f, q };
  };
  const seen = (ctx: Parameters<typeof inRequestContext>[1], apply: boolean) => {
    const r = rec();
    inRequestContext(r.q, ctx, apply);
    return r.f;
  };
  eq("Individual: context_kind when the filter applies, today's read when it does not",
    [seen({ kind: "individual" }, true), seen({ kind: "individual" }, false)], [[["context_kind", "individual"]], []]);
  eq("a path: its key, always",
    [seen({ kind: "path", pathId: PATH }, true), seen({ kind: "path", pathId: PATH }, false)], [[["context_key", `path:${PATH}`]], [["context_key", `path:${PATH}`]]]);

  console.log("\nthe texts");
  eq("the refusals to the learner", [CONTEXT_MESSAGES.not_enrolled, CONTEXT_MESSAGES.open_request_in_path, CONTEXT_MESSAGES.journey], [
    "You are not enrolled in this learning path for this course.",
    "You already have an open attempt request for this course in this learning path.",
    "Extra attempts for journey days are not available yet.",
  ]);
  eq("the refusal to the administrator", CONTEXT_MESSAGES.path_closed, "This learning path or step is no longer active. Reject the request instead.");
  eq("no key is written twice, here and in REQUEST_MESSAGES", Object.keys(CONTEXT_MESSAGES).filter((k) => k in REQUEST_MESSAGES), []);
}

async function stepRule() {
  console.log("\n4. readPathStepRule: the path, the step and its rule");
  const world = (over: { path?: Row; step?: Row | null; course?: Row } = {}) => ({
    learning_paths: [{ id: PATH, organization_id: ORG, is_active: true, name: "Path P", ...over.path }],
    learning_path_courses: over.step === null ? [] : [{ path_id: PATH, course_id: COURSE, pass_required: null, ...over.step }],
    courses: [{ id: COURSE, organization_id: ORG, pass_required: false, ...over.course }],
  });
  const ask = async (tables: Record<string, Row[]>, o: Parameters<typeof stub>[1] = {}, org = ORG) => {
    const s = stub(tables, o);
    let counted = 0;
    const answer = await readPathStepRule(s.client, org, PATH, COURSE, () => counted++);
    return { answer, tables: s.calls.map((c) => c.table), counted };
  };
  const no = (reason: string) => ({ ok: false, reason });
  let r = await ask(world({ path: { organization_id: OTHER_ORG } }));
  eq("another organisation's path refuses, and its step is not read", [r.answer, r.tables], [no("path_unavailable"), ["learning_paths"]]);
  r = await ask(world({ path: { is_active: false } }));
  eq("an inactive path refuses", [r.answer, r.tables], [no("path_unavailable"), ["learning_paths"]]);
  r = await ask(world({ step: null }));
  eq("a course that is no step of the path refuses", r.answer, no("not_a_step"));
  r = await ask(world({ course: { organization_id: OTHER_ORG } }));
  eq("a course of another organisation refuses", r.answer, no("not_a_step"));
  r = await ask(world({ step: { pass_required: true }, course: { pass_required: false } }));
  eq("the step requires a pass, the course does not: required", r.answer, { ok: true, passRequired: true, pathName: "Path P" });
  r = await ask(world({ step: { pass_required: false }, course: { pass_required: true } }));
  eq("the step requires none, the course does: not required", r.answer, { ok: true, passRequired: false, pathName: "Path P" });
  r = await ask(world({ course: { pass_required: true } }));
  eq("the step sets no rule: the course's", r.answer, { ok: true, passRequired: true, pathName: "Path P" });
  eq(`…in ${PATH_STEP_RULE_CALLS} calls, each counted`, [r.tables.length, r.counted], [PATH_STEP_RULE_CALLS, PATH_STEP_RULE_CALLS]);
  r = await ask(world({ course: { pass_required: true } }), { missing: ["learning_path_courses.pass_required"] });
  eq("a database without the step's rule refuses: the course's rule never stands in", r.answer, no("no_context_schema"));
  for (const table of ["learning_paths", "learning_path_courses", "courses"]) {
    r = await ask(world(), { fail: (c) => (c.table === table ? { code: "57014", message: "canceling statement due to statement timeout" } : null) });
    eq(`a failed ${table} read is unreadable, never a refusal or a rule`, r.answer, no("unreadable"));
  }
}

async function records() {
  console.log("\n5. readRecordsInContext: one context's official result");
  const at = (d: number, h: number) => `2026-12-0${d}T0${h}:00:00Z`;
  const row = (id: string, key: string, ss: "passed" | "failed", d: number): Row => ({
    id, course_version_id: "v1", user_id: ME, status: ss, completion_status: "completed", success_status: ss, score: ss === "passed" ? 0.9 : 0.3,
    started_at: at(d, 1), completed_at: at(d, 2), is_revision: false, context_kind: key.split(":")[0], context_key: key,
  });
  const PATH_KEY = `path:${PATH}`;
  const tables = {
    course_versions: [{ id: "v1", course_id: COURSE }],
    course_attempts: [row("a1", "individual", "passed", 1), row("a2", PATH_KEY, "failed", 2)],
    attempt_requests: [],
  };
  const read = async (key: string, missing: string[] = []) => {
    const s = stub(tables, { missing });
    const r = await readRecordsInContext(s.client, { userId: ME, courseId: COURSE, key, passRequired: true });
    return { r, calls: s.calls.length };
  };
  const status = (r: Awaited<ReturnType<typeof readRecordsInContext>>) => (r.ok ? [r.result.scoring.officialStatus, r.result.officialRows.length, r.contextColumns] : r);
  eq("the Individual course: its own pass, not the path's failure", status((await read("individual")).r), ["passed", 1, true]);
  eq("the path: its own failure, not the course's pass", status((await read(PATH_KEY)).r), ["failed", 1, true]);
  const no0107 = ["course_attempts.context_kind", "course_attempts.context_key", "attempt_requests.context_key"];
  const old = await read("individual", no0107);
  eq("without 0107 the Individual course reads the course's rows, as today", status(old.r), ["passed", 2, false]);
  eq("…a path is refused: another product's rows are never its result", (await read(PATH_KEY, no0107)).r, { ok: false, reason: "no_context_schema" });
  const oldest = await read("individual", [...no0107, "course_attempts.is_revision"]);
  eq(`without 0103 as well: the most calls it makes, ${RECORDS_CALLS}`, [oldest.r.ok, oldest.calls <= RECORDS_CALLS], [true, true]);
  // is_revision is named before the context columns, so its error decides both; the third form is the read without either.
  const strict = stub(tables, { missing: ["course_attempts.is_revision"] });
  await readRecordsInContext(strict.client, { userId: ME, courseId: COURSE, key: "individual", passRequired: true });
  eq("…the versions, three forms of the attempts, the grants", strict.calls.map((c) => c.table),
    ["course_versions", "course_attempts", "course_attempts", "course_attempts", "attempt_requests"]);
}

async function main() {
  shapes();
  await stepRule();
  await records();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
