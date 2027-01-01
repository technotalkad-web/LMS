/**
 * The admin's four path surfaces on the path rule (ADR 0024 steps 43, 44 and
 * 49; lib/paths/report-read.ts), each rendered or answered for real under a
 * stubbed fetch that filters, orders, pages and counts as PostgREST does:
 *   1. the Reports page: tiles, the step table, the learners;
 *   2. the Learners page: statuses, sources, filters, dates;
 *   3. the CSV: every learner, the open step and what its newest attempt says;
 *   4. the paths index: stored facts and completions, never the attempts;
 *   5. a failed read, a cut page and a database without 0107 are never a number;
 *   6. nobody of another organisation, and nobody who is not enrolled;
 *   7. the requests: at most 30 a page and 40 for the CSV, with a path that is
 *      too large, and the words over what was cut;
 *   8. the source rule: no "done" and no status from course_attempts;
 *   9. a team or a group of another organisation reaches nobody;
 *  10. who may not manage the organisation gets no report, and nothing is read.
 *
 * That the loader answers what v_path_progress answers is shown on a database
 * by scripts/refresh-timing/path-report-proof.mjs.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/path-report-read.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
const SUPABASE = "http://stub.supabase.test";
const uuid = (kind: string, n: number) => `00000000-0000-4000-8000-${kind}${String(n).padStart(8, "0")}`;
const USER = { id: uuid("00ff", 1), aud: "authenticated", role: "authenticated", email: "admin@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: USER });
const ORG = uuid("00aa", 1), OTHER_ORG = uuid("00aa", 2), PATH = uuid("00ab", 1), OTHER_PATH = uuid("00ab", 2);
const TEAM = uuid("00ac", 1), GROUP = uuid("00ad", 1);
const COURSES = [1, 2, 3].map((n) => uuid("00ae", n));
const TITLES = ["Alpha", "Bravo", "Charlie"];
const L = (n: number) => uuid("00af", n);
const S9 = "This report could not be read. Reload the page.";
const S9_UPDATE = "This report needs a database update that is not on this site yet.";
const S8 = (n: string) => `Showing the first ${n} learners.`;
const S8_CSV = " Download the CSV for all of them.";
const TOO_MANY = "This path has too many learners for one CSV.";
/** What the site asks beside a page of the admin area: 7 for its layouts and 1 for the middleware; a route has the middleware only. */
const BEFORE_A_PAGE = 8, BEFORE_A_ROUTE = 1;

(globalThis as { React?: unknown }).React = React;
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }], get: () => undefined, set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  if (request === "@/components/ui/toast") return { useToast: () => ({}) };
  if (request === "@/components/ui/confirm") return { useConfirm: () => async () => false };
  const real = load.call(this, request, ...rest);
  if (request === "next/navigation") {
    return { ...(real as Row), useRouter: () => ({ push() {}, replace() {}, refresh() {} }), usePathname: () => "/acme", useSearchParams: () => new URLSearchParams() };
  }
  return real;
};

/* ---------------- the database ---------------- */
type World = {
  tables: Tables;
  /** Tables whose read answers an error. */
  failing: string[];
  /** Relations of 0107: not there yet. */
  no0107: boolean;
  /** The most rows the server gives for a table, below what was asked. */
  short: Record<string, number>;
  /** A single read that answers an error. */
  failingRead?: (table: string, q: URLSearchParams) => boolean;
  /** Tables that answer without a count, as a server that was not asked. */
  uncounted: boolean;
};
let world: World;
type Req = { table: string; query: URLSearchParams };
let requests: Req[] = [];
/** The order of every paged read of the whole run, by table. */
const orders = new Map<string, Set<string>>();
/** What it must be. Each ends in a key, so no row can move from one page to the next; the learner, or the path and the learner, first where a list is cut at a whole one. */
const ORDERS: Record<string, string[]> = {
  content_scopes: ["content_id"], courses: ["title,id"], org_groups: ["name,id"], teams: ["name,id"], organization_members: ["user_id"], profiles: ["id"],
  learning_paths: ["id"], learning_path_courses: ["step_number,course_id", "path_id,step_number,course_id"], learning_path_assignments: ["id", "path_id,id"],
  v_path_enrollments_expanded: ["user_id", "path_id,user_id"], learning_path_completions: ["user_id", "path_id,user_id"], learning_path_step_completions: ["path_id,user_id,course_id"],
  v_context_attempt_summary: ["user_id,course_id"], v_path_step_status: ["user_id,step_number,course_id"], course_attempts: ["user_id,started_at,id"],
  team_members: ["user_id,team_id"], v_group_members_expanded: ["user_id,group_id"],
};
const asked = (table: string) => requests.filter((r) => r.table === table);
const OF_0107 = ["learning_path_completions", "learning_path_step_completions", "v_context_attempt_summary", "v_path_step_status"];

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const at = (r: Row, column: string): unknown => column.split(".").reduce<unknown>((v, k) => (v as Row | null | undefined)?.[k], r);
const list = (v: string) => v.slice(4, -1).split(",").map((x) => x.replace(/^"|"$/g, ""));
function answer(table: string, q: URLSearchParams, prefer: string): Response {
  if (world.no0107 && OF_0107.includes(table)) return json({ code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` }, 404);
  if (world.failing.includes(table) || world.failingRead?.(table, q)) return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
  let rows = world.tables[table] ?? [];
  for (const [k, v] of q) {
    if (["select", "order", "limit", "offset"].includes(k)) continue;
    if (v.startsWith("eq.")) rows = rows.filter((r) => String(at(r, k)) === v.slice(3));
    else if (v.startsWith("neq.")) rows = rows.filter((r) => String(at(r, k)) !== v.slice(4));
    else if (v.startsWith("gt.")) rows = rows.filter((r) => Number(at(r, k)) > Number(v.slice(3)));
    else if (v === "is.null") rows = rows.filter((r) => (at(r, k) ?? null) === null);
    else if (v.startsWith("in.")) { const l = new Set(list(v)); rows = rows.filter((r) => l.has(String(at(r, k)))); }
    else throw new Error(`the stub does not know ${k}=${v}`);
  }
  const total = rows.length;
  const by = (q.get("order") ?? "").split(",").filter(Boolean).map((o) => o.split("."));
  // Rows the order leaves equal come in another order at every request, as they may from a database.
  let seed = requests.length * 7919 + 1;
  rows = rows.map((r) => ({ r, n: (seed = (seed * 48271) % 2147483647) })).sort((a, b) => a.n - b.n).map((x) => x.r);
  rows.sort((a, b) => {
    for (const [k, way] of by) {
      const x = a[k] as string, y = b[k] as string;
      if (x !== y) return (x < y ? -1 : 1) * (way === "desc" ? -1 : 1);
    }
    return 0;
  });
  const from = Number(q.get("offset") ?? 0);
  rows = rows.slice(from, from + Math.min(Number(q.get("limit") ?? 1000), world.short[table] ?? 1000));
  return json(rows, 200, prefer.includes("count=exact") && !world.uncounted ? { "content-range": `${from}-${from + rows.length - 1}/${total}` } : {});
}
const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const table = url.pathname.replace("/rest/v1/", "");
  requests.push({ table, query: url.searchParams });
  if (url.searchParams.has("limit") || url.searchParams.has("offset")) orders.set(table, (orders.get(table) ?? new Set()).add((url.searchParams.get("order") ?? "none").replace(/\.asc/g, "")));
  if (table === "/auth/v1/user") return json(USER);
  return answer(table, url.searchParams, new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get("prefer") ?? "");
};

/* ---------------- the learners ---------------- */
type StepCase = { done?: boolean; result?: "passed" | "failed" | "completed"; score?: number; open?: boolean; retake?: boolean; failed?: boolean };
type Attempt = { step: number; started: string; completed?: string; pct?: number; status?: string; revision?: boolean; context?: "path" | "individual"; path?: string };
type Case = { steps?: StepCase[]; completed?: boolean; facts?: number[]; startedOnly?: number[]; resetOnly?: number[]; attempts?: Attempt[]; member?: boolean; employee?: string; first?: string };
const passed: StepCase = { done: true, result: "passed", score: 0.9 };

/** One path of three steps with these learners; learner n's address is n00@example.test. */
function build(cases: Case[], assignments: Row[]): Tables {
  const t: Tables = {
    organizations: [{ id: ORG, name: "Acme", slug: "acme", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null }],
    organization_members: [{ organization_id: ORG, user_id: USER.id, role: "admin", status: "active", employee_id: null }],
    profiles: [{ id: USER.id, must_change_password: false, first_name: "Ada", last_name: "Admin", email: USER.email }],
    learning_paths: [
      { id: PATH, name: "Onboarding", organization_id: ORG, sequence_mode: "strict", is_active: true, visibility: "private", created_at: "2026-01-01T00:00:00Z" },
      { id: OTHER_PATH, name: "Elsewhere", organization_id: OTHER_ORG, sequence_mode: "strict", is_active: true, visibility: "private", created_at: "2026-01-01T00:00:00Z" },
    ],
    learning_path_courses: COURSES.map((course_id, i) => ({ path_id: PATH, course_id, step_number: (i + 1) * 10, release_at: null, courses: { title: TITLES[i] } })),
    learning_path_assignments: assignments.map((a, i) => ({ id: uuid("00ba", i + 1), organization_id: ORG, path_id: PATH, user_id: null, team_id: null, group_id: null, due_at: null, teams: a.team_id ? { organization_id: ORG } : null, org_groups: a.group_id ? { organization_id: ORG } : null, ...a })),
    team_members: [], v_group_members_expanded: [], v_path_enrollments_expanded: [], learning_path_completions: [], learning_path_step_completions: [],
    v_context_attempt_summary: [], v_path_step_status: [], course_attempts: [],
  };
  cases.forEach((c, i) => {
    const user_id = L(i + 1);
    if (c.member !== false) t.organization_members.push({ organization_id: ORG, user_id, role: "user", status: "active", employee_id: c.employee ?? null });
    t.profiles.push({ id: user_id, email: `${String(i + 1).padStart(2, "0")}@example.test`, first_name: c.first ?? null, last_name: null });
    t.v_path_enrollments_expanded.push({ path_id: PATH, user_id });
    if (c.completed) t.learning_path_completions.push({ organization_id: ORG, path_id: PATH, user_id });
    for (const f of c.facts ?? []) t.learning_path_step_completions.push({ organization_id: ORG, path_id: PATH, user_id, course_id: COURSES[f] });
    for (const s of c.startedOnly ?? []) t.v_context_attempt_summary.push({ context_key: `path:${PATH}`, user_id, course_id: COURSES[s], official_status: null, live_attempt_count: 1 });
    for (const s of c.resetOnly ?? []) t.v_context_attempt_summary.push({ context_key: `path:${PATH}`, user_id, course_id: COURSES[s], official_status: null, live_attempt_count: 0 });
    COURSES.forEach((course_id, n) => {
      const s = c.steps?.[n] ?? {};
      t.v_path_step_status.push({
        organization_id: ORG, path_id: PATH, user_id, course_id, step_number: (n + 1) * 10, done: s.done ?? false, failed: s.failed ?? false,
        retake_live: s.retake ?? false, open_attempt: s.open ?? false, latest_result: s.result ?? null, latest_score: s.score ?? null,
      });
    });
    for (const [k, a] of (c.attempts ?? []).entries()) t.course_attempts.push({
      id: uuid("00bb", i * 100 + 50 - k), organization_id: ORG, user_id, context_key: a.context === "individual" ? "individual" : `path:${a.path ?? PATH}`, is_revision: a.revision ?? false,
      status: a.status ?? "in_progress", started_at: a.started, completed_at: a.completed ?? null, progress_pct: a.pct ?? null, course_versions: { course_id: COURSES[a.step] },
      // what a page that judged attempts would read
      completion_status: "completed", success_status: "passed", score: 1, course_version_id: `v${a.step}`, learning_path_id: PATH, context_kind: a.context ?? "path",
    });
  });
  return t;
}
const day = (n: number) => `2026-03-${String(n).padStart(2, "0")}T10:00:00+00:00`;
/** 1 to 7: the plan's cases and a few more. */
const CASES: Case[] = [
  // 1: through a Custom Group only, not started; a Library attempt, a review visit and a reset attempt are no activity of the path
  { first: "Gita", resetOnly: [1], attempts: [{ step: 0, started: day(20), context: "individual" }, { step: 0, started: day(21), revision: true }] },
  // 2: passed earlier, relaunched since: the step stays done; the next step is open at 40 %
  { employee: "E-77", facts: [0], steps: [{ ...passed, open: true }, { open: true }], startedOnly: [1], attempts: [
    { step: 1, started: day(2), pct: 90, status: "abandoned" }, { step: 1, started: day(3), pct: 70, status: "failed" }, { step: 1, started: day(5), pct: 40 }, { step: 0, started: day(9), pct: 5 }, { step: 1, started: day(8), pct: 99, revision: true }] },
  // 3: completed before the third step was added
  { completed: true, facts: [0, 1], steps: [passed, { done: true, result: "completed" }], attempts: [{ step: 0, started: day(1), completed: day(4), pct: 100, status: "passed" }] },
  // 4: a failed step
  { steps: [{ result: "failed", score: 0.2, failed: true }], attempts: [{ step: 0, started: day(6), completed: day(7), pct: 100, status: "failed" }] },
  // 5: every step done, the completion not stored
  { facts: [0, 1, 2], steps: [passed, passed, passed], attempts: [{ step: 2, started: day(10), completed: day(11), status: "passed" }] },
  // 6: completed, a granted retake runs
  { completed: true, facts: [0, 1, 2], steps: [{ ...passed, retake: true, open: true }, passed, passed], attempts: [{ step: 0, started: day(12) }] },
  // 7: left the organisation, still in the team; failed once and never completed
  { member: false, startedOnly: [0], attempts: [{ step: 0, started: day(13), status: "failed" }] },
];
const WAYS: Row[] = [{ assignee_type: "group", group_id: GROUP }, { assignee_type: "team", team_id: TEAM }, ...[2, 3, 4, 5, 6].map((n) => ({ assignee_type: "user", user_id: L(n) }))];
function small(): World {
  const tables = build(CASES, WAYS);
  tables.v_group_members_expanded = [1, 2].map((n) => ({ group_id: GROUP, organization_id: ORG, user_id: L(n) }));
  tables.team_members = [2, 7].map((n) => ({ team_id: TEAM, user_id: L(n), teams: { organization_id: ORG } }));
  return { tables, failing: [], no0107: false, short: {}, uncounted: false };
}
/** A path of n learners who all did something; every read has full pages of 1,000 rows. */
function large(n: number): World {
  const one: Case = { facts: [0, 1], completed: true, steps: [passed, passed, { open: true }], startedOnly: [2], attempts: [0, 1, 2].map((step) => ({ step, started: day(1 + step), pct: 10 })) };
  return { ...small(), tables: build(Array.from({ length: n }, () => one), [{ assignee_type: "org" }]) };
}

const decode = (h: string) => h.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** The rows of a table that starts after `after`: the text of each cell. */
const rowsOf = (html: string, after = "") => [...(/<tbody.*?<\/tbody>/.exec(html.slice(html.indexOf(after)))?.[0] ?? "").matchAll(/<tr.*?<\/tr>/g)]
  .map((r) => [...r[0].matchAll(/<td.*?<\/td>/g)].map((c) => c[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()));

async function main() {
  const reports = (await import("../../app/[org]/(admin)/learning-paths/[pathId]/reports/page")).default;
  const learnersPage = (await import("../../app/[org]/(admin)/learning-paths/[pathId]/learners/page")).default;
  const index = (await import("../../app/[org]/(admin)/learning-paths/page")).default;
  const client = await import("../../app/[org]/(admin)/learning-paths/learning-paths-client");
  const { csvHolds } = await import("../../lib/paths/report-read");
  const { GET } = await import("../../app/api/learning-paths/[id]/learners/export/route");
  const logs: string[] = [];
  console.warn = (...m: unknown[]) => { logs.push(m.map(String).join(" ")); };
  const start = (w: World) => { world = w; requests = []; logs.length = 0; };
  const seeReports = async (w: World) => {
    start(w);
    const html = decode(renderToStaticMarkup((await reports({ params: Promise.resolve({ org: "acme", pathId: PATH }) })) as ReactElement));
    const tile = (label: string) => new RegExp(`>${label}</div><div[^>]*>([^<]*)</div>(?:<div[^>]*>([^<]*)</div>)?`).exec(html)?.slice(1).filter(Boolean).join(", ");
    return { html, tiles: ["Assigned learners", "Completed", "In progress", "Not started", "Failed"].map(tile), steps: rowsOf(html, "Per step"), learners: rowsOf(html, "Per learner</h2>") };
  };
  const seeLearners = async (w: World, sp: Record<string, string> = {}) => {
    start(w);
    const html = decode(renderToStaticMarkup((await learnersPage({ params: Promise.resolve({ org: "acme", pathId: PATH }), searchParams: Promise.resolve(sp) })) as ReactElement));
    return { html, rows: rowsOf(html), chips: [...html.matchAll(/<button[^>]*><span>([^<]*)<\/span><span[^>]*>(\d+)</g)].map((m) => `${m[1]} ${m[2]}`) };
  };
  const download = async (w: World) => {
    start(w);
    const res = await GET(new Request("http://lms.test/x?orgSlug=acme"), { params: Promise.resolve({ id: PATH }) });
    const text = await res.text();
    return { status: res.status, text, rows: text.replace(/^\uFEFF/, "").trim().split("\r\n").map((l) => l.split(",")) };
  };
  const seeIndex = async (w: World) => {
    start(w);
    const tree = (await index({ params: Promise.resolve({ org: "acme" }) })) as ReactElement<Parameters<typeof client.LearningPathsClient>[0]>;
    const p = tree.props;
    return { props: p, table: decode(renderToStaticMarkup(client.PathEnrolledTable({ enrollees: p.pathEnrollees.filter((e) => e.path_id === PATH), note: p.enrolledNotes?.[PATH] }))), card: () => {
      // The whole client with this path's card and list open. A static render cannot click, so its empty records start with
      // the path in them: the 1st (which cards are open) and the 11th (which lists of enrolled learners are).
      const real = React.useState;
      let n = 0;
      const empty = (x: unknown) => typeof x === "object" && x !== null && !Array.isArray(x) && Object.keys(x).length === 0;
      (React as { useState: unknown }).useState = (init: unknown) => real(empty(init) && [1, 11].includes(++n) ? { [PATH]: true } : init);
      try {
        const html = decode(renderToStaticMarkup(tree));
        const from = html.indexOf("Enrolled learners");
        return { heading: /^Enrolled learners[^<]*/.exec(html.slice(from))?.[0].trim(), hide: html.slice(from).includes(">Hide<"), html };
      } finally { (React as { useState: unknown }).useState = real; }
    } };
  };

  console.log("\n1. the Reports page");
  {
    const r = await seeReports(small());
    eq("the tiles: the stored completion is Completed; the others count the status", r.tiles, ["7", "29%, 2 of 7", "4", "1", "1"]);
    eq("all current steps done: two learners, one of them without a stored completion", /All current steps done: <span[^>]*>([^<]*)</.exec(r.html)?.[1], "2 of 7");
    eq("the steps: started (the failed attempt never completed too, the reset one not), done, passed / failed, the mean score", r.steps, [
      ["10", "Alpha", "6", "4 (57%)", "4 / 1", "76%"], ["20", "Bravo", "4", "3 (43%)", "2 / 0", "90%"], ["30", "Charlie", "2", "2 (29%)", "2 / 0", "90%"]]);
    eq("the learners: the group's learner, a passed step relaunched, a step added later, a failed step, a retake, a failed attempt never completed", r.learners, [
      ["01@example.test", "Not started", "0 / 3", "—"], ["02@example.test", "In progress", "1 / 3", "2026-03-09"], ["03@example.test", "Completed", "2 / 3", "2026-03-04"],
      ["04@example.test", "Failed", "0 / 3", "2026-03-07"], ["05@example.test", "In progress", "3 / 3", "2026-03-11"], ["06@example.test", "In progress", "3 / 3", "2026-03-12"], ["07@example.test", "In progress", "0 / 3", "2026-03-13"]]);
    eq("no Avg time and no learner reads Passed; nothing is cut, nothing is logged", ["Avg time", ">Passed<", "Showing"].filter((x) => r.html.includes(x)).concat(logs), []);
  }

  {
    const w = small();
    const step = (n: number, i: number) => w.tables.v_path_step_status[(n - 1) * 3 + i];
    // 3: completed, and fails the step that was added since; 5: done once, a granted retake failed; 1: an attempt on a course that is no step any more
    Object.assign(step(3, 2), { failed: true, latest_result: "failed", latest_score: 0.1 });
    Object.assign(step(5, 0), { latest_result: "failed", latest_score: 0.9 });
    w.tables.course_attempts.push({ ...w.tables.course_attempts[0], id: uuid("00bc", 2), user_id: L(1), context_key: `path:${PATH}`, is_revision: false, started_at: day(25), course_versions: { course_id: uuid("00ae", 9) } });
    const r = await seeReports(w);
    eq("a failed step that was added does not take Completed away", [r.tiles[1], r.tiles[4], r.learners[2].slice(1, 3)], ["29%, 2 of 7", "1", ["Completed", "2 / 3"]]);
    eq("a step's Failed is its latest result, also when the step was done before", r.steps.map((x) => [x[3], x[4]]), [["4 (57%)", "3 / 2"], ["3 (43%)", "2 / 0"], ["2 (29%)", "2 / 1"]]);
    const l = await seeLearners(w, { sort: "email_asc" });
    const c = await download(w);
    eq("…the same on the Learners page and in the CSV", [l.rows[2][2], c.rows[3][4]], ["Completed", "completed"]);
    eq("who is Not started has no date, also with an attempt on a course that is no step now", [r.learners[0].slice(1), l.rows[0].slice(2, 5), c.rows[1][4], c.rows[1][10]], [["Not started", "0 / 3", "—"], ["Not started", "0/3 courses", "—"], "not_started", ""]);
  }
  {
    // one step, every way a learner can stand on it: whoever is not Not started has started it
    const w: World = { ...small(), tables: build([{}, { resetOnly: [0] }, { startedOnly: [0], steps: [{ open: true }] }, { startedOnly: [0] }, { steps: [{ result: "failed", failed: true }] },
      { steps: [{ done: true, result: "failed" }] }, { steps: [passed], facts: [0], completed: true }, { steps: [{ ...passed, retake: true, open: true }], completed: true }], [2, 3, 4, 5, 6, 7, 8, 1].map((n) => ({ assignee_type: "user", user_id: L(n) }))) };
    w.tables.learning_path_courses = w.tables.learning_path_courses.slice(0, 1);
    w.tables.v_path_step_status = w.tables.v_path_step_status.filter((s) => s.course_id === COURSES[0]);
    const r = await seeReports(w);
    eq("one step: Started is everyone whose status is not Not started, a step done by a relaxed rule too", [r.steps[0][2], r.tiles[0], r.tiles[3]], ["6", "8", "2"]);
  }

  console.log("\n2. the Learners page");
  {
    const r = await seeLearners(small());
    eq("the newest activity first, with every way a learner is reached", r.rows.map((x) => [x[0], x[1], x[2], x[3], x[4]]), [
      ["07@example.test", "Team", "In progress", "0/3 courses", "2026-03-13"], ["06@example.test", "Direct", "In progress", "3/3 courses", "2026-03-12"], ["05@example.test", "Direct", "In progress", "3/3 courses", "2026-03-11"],
      ["02@example.test E-77", "Direct · Team · Custom Group", "In progress", "1/3 courses", "2026-03-09"], ["04@example.test", "Direct", "Failed", "0/3 courses", "2026-03-07"],
      ["03@example.test", "Direct", "Completed", "2/3 courses", "2026-03-04"], ["Gita 01@example.test", "Custom Group", "Not started", "0/3 courses", "—"]]);
    eq("four statuses to filter by, no Passed", r.chips, ["All 7", "Not started 1", "In progress 4", "Completed 1", "Failed 1"]);
    const who = async (sp: Record<string, string>) => (await seeLearners(small(), sp)).rows.map((x) => /\d\d(?=@)/.exec(x[0])?.[0]).join(" ");
    eq("filter: status; an old link to status=passed shows everybody", [await who({ status: "failed" }), (await who({ status: "passed" })).split(" ").length], ["04", 7]);
    eq("filter: Custom Group; team", [await who({ via: "group" }), await who({ via: "team" })], ["02 01", "07 02"]);
    eq("search: an employee id, a name, an address", [await who({ q: "e-77" }), await who({ q: "gita" }), await who({ q: "04@" })], ["02", "01", "04"]);
    eq("sort: address, progress, oldest activity; an unknown sort is the default", [await who({ sort: "email_asc" }), (await who({ sort: "progress_desc" })).slice(0, 5), (await who({ sort: "last_asc" })).slice(0, 5), await who({ sort: "x" })],
      ["01 02 03 04 05 06 07", "05 06", "01 03", "07 06 05 02 04 03 01"]);
    const org = small();
    org.tables.learning_path_assignments = [{ ...org.tables.learning_path_assignments[0], assignee_type: "org", group_id: null }];
    eq("Org-wide is for members of today only", (await seeLearners(org, { sort: "email_asc" })).rows.map((x) => x[1]), ["Org-wide", "Org-wide", "Org-wide", "Org-wide", "Org-wide", "Org-wide", ""]);
  }

  {
    const w = small();
    w.tables.profiles = w.tables.profiles.filter((p) => p.id !== L(4));
    const short = L(4).slice(0, 8);
    eq("a learner without a profile is still listed, by the start of the id, on both pages and in the CSV", [(await seeReports(w)).learners.filter((x) => x[0] === short).length, (await seeLearners(w)).rows.filter((x) => x[0].startsWith(short)).length, (await download(w)).rows.filter((x) => x[1] === short).length], [1, 1, 1]);
  }

  console.log("\n3. the CSV");
  {
    const r = await download(small());
    eq("200, one row a learner", [r.status, r.rows.length], [200, 8]);
    eq("the columns", r.rows[0], ["Employee ID", "Email", "First name", "Last name", "Status", "Overall progress (%)", "Current step", "Current step progress (%)", "Courses done", "Courses total", "Last activity (ISO)", "Enrolled via"]);
    const row = (n: number) => r.rows[n].slice(4).join(" | ");
    eq("in progress: whole steps, the open step, and the 40 % its newest attempt in the path reports, not the reset one's, the older one's or the review's", [r.rows[2][0], row(2)], ["E-77", `in_progress | 33 | Step 2: Bravo | 40 | 1 | 3 | ${day(9)} | user+team+group`]);
    eq("completed before a step was added: the added step, which has no attempt", row(3), `completed | 67 | Step 3: Charlie |  | 2 | 3 | ${day(4)} | user`);
    eq("a failed step's figure is its attempt's own; every step done: no step", [row(4), row(5)], [`failed | 0 | Step 1: Alpha | 100 | 0 | 3 | ${day(7)} | user`, `in_progress | 100 |  |  | 3 | 3 | ${day(11)} | user`]);
    eq("not started: no figure from the Library attempt", row(1), "not_started | 0 | Step 1: Alpha |  | 0 | 3 |  | group");
    eq("the attempts are read once, for the path's context, without reviews and resets", asked("course_attempts").map((x) => [x.query.get("organization_id"), x.query.get("context_key"), x.query.get("is_revision"), x.query.get("status")]), [[`eq.${ORG}`, `eq.path:${PATH}`, "eq.false", "neq.abandoned"]]);
    const flipped = small();
    for (const a of flipped.tables.course_attempts) { a.status = "completed"; a.progress_pct = 100; a.completed_at = day(28); }
    const f = await download(flipped);
    eq("an attempt that says it is finished moves the figure and the date only: status, steps and next step stay", f.rows.map((x) => [x[4], x[5], x[6], x[8], x[9]].join()), r.rows.map((x) => [x[4], x[5], x[6], x[8], x[9]].join()));
  }

  console.log("\n4. the paths index");
  {
    const r = await seeIndex(small());
    const line = (n: number) => { const e = r.props.pathEnrollees.find((x) => x.user_id === L(n)); return e && [e.done, e.total, e.completed, e.current ? `${e.current.index} ${e.current.title}` : null, e.via.join("+")]; };
    eq("a learner of a Custom Group is listed; the steps come from the stored facts, Completed from the stored completion", [1, 2, 3, 5, 7].map(line),
      [[0, 3, false, "1 Alpha", "Custom Group"], [1, 3, false, "2 Bravo", "Direct+Team+Custom Group"], [2, 3, true, "3 Charlie", "Direct"], [3, 3, false, null, "Direct"], [0, 3, false, "1 Alpha", "Team"]]);
    eq("in the table: a title without a %, Completed, All current steps done", rowsOf(r.table).map((x) => x.slice(2).join(" | ")), [
      "0% | Step 1: Alpha | 0/3", "33% | Step 2: Bravo | 1/3", "67% | Completed | 2/3", "0% | Step 1: Alpha | 0/3", "100% | All current steps done | 3/3", "100% | Completed | 3/3", "0% | Step 1: Alpha | 0/3"]);
    eq("no attempt and no view of the path rule is read", ["course_attempts", "v_path_step_status", "v_path_progress", "v_context_attempt_summary"].filter((t) => asked(t).length > 0), []);
    const missingFact = small();
    missingFact.tables.learning_path_step_completions = missingFact.tables.learning_path_step_completions.filter((f) => f.user_id !== L(5) || f.course_id !== COURSES[2]);
    const m = await seeIndex(missingFact);
    eq("a step without its fact is not counted: fewer than the path's report, never more", rowsOf(m.table)[4].slice(2), ["67%", "Step 3: Charlie", "2/3"]);
    const removed = small();
    removed.tables.learning_path_step_completions.push(...[2, 5].map((n) => ({ organization_id: ORG, path_id: PATH, user_id: L(n), course_id: uuid("00ae", 9) })));
    eq("the fact of a course that is no step any more is not counted", (await seeIndex(removed)).table, r.table);
    const noSteps = small();
    noSteps.tables.learning_path_courses = [];
    eq("a path without a step: never All current steps done", rowsOf((await seeIndex(noSteps)).table)[0].slice(2), ["0%", "—", "0/0"]);
    eq("without the note the table is as before", decode(renderToStaticMarkup(client.PathEnrolledTable({ enrollees: [] }))).includes("Nobody is enrolled yet. Add an assignee in the Assignments section above."), true);
  }

  {
    const plain = (await seeIndex(small())).card();
    eq("on the page: the number of learners, the open list, and the way to the path's report above it", [plain.heading, plain.hide, plain.html.includes(`/acme/learning-paths/${PATH}/reports`), plain.html.includes("All current steps done")], ["Enrolled learners (7)", true, true, true]);
    const unread = (await seeIndex({ ...small(), failing: ["learning_path_completions"] })).card();
    eq("a failed read: no number, and S9 in place of the list", [unread.heading, unread.html.includes(S9), unread.html.includes("Nobody is enrolled")], ["Enrolled learners", true, false]);
    const cutList = (await seeIndex(large(2500))).card();
    eq("a list that was cut: no number that is too small, and S8 without the CSV, which has no room for them either", [cutList.heading, /Showing the first [\d,]+ learners\.</.test(cutList.html)], ["Enrolled learners", true]);
    const page = async (w: World) => { start(w); return decode(renderToStaticMarkup((await index({ params: Promise.resolve({ org: "acme" }) })) as ReactElement)); };
    const list = (table: string) => (t: string, q: URLSearchParams) => t === table && !!q.get("order");
    const wrong: string[] = [];
    for (const t of ["learning_paths", "learning_path_courses", "learning_path_assignments"]) for (const w of [{ ...small(), failingRead: list(t) }, { ...small(), short: { [t]: t === "learning_paths" ? 0 : 1 } }]) {
      const html = await page(w);
      if (!(html.includes(S9) && html.includes("Learning paths") && !/Onboarding|courses?<|No paths|Nobody|\d+%/.test(html) && asked("profiles").filter((x) => x.query.get("select") === "id,email").length === 0)) wrong.push(`${t} ${JSON.stringify(w.short)}`);
    }
    eq("the paths, the steps or the assignments failed or were cut: S9, no card, no number, no address read", wrong, []);
    for (const w of [{ ...small(), failingRead: list("organization_members") }, { ...small(), short: { organization_members: 3 } }]) {
      const m = await seeIndex(w); const card = m.card();
      eq("the members failed or were cut: the cards are there, S9 over the learners", [m.props.paths.length, m.props.pathCourses.length, card.heading, card.html.includes(S9), card.html.includes("Nobody is enrolled")], [1, 3, "Enrolled learners", true, false]);
    }
    const two = small();
    two.tables.learning_paths.push({ ...two.tables.learning_paths[0], id: uuid("00ab", 3), name: "Newer", reference_code: "PTH0007", created_at: "2026-02-01T00:00:00Z" }, { ...two.tables.learning_paths[0], id: uuid("00ab", 0), name: "Oldest", created_at: "2025-02-01T00:00:00Z" });
    eq("the newest path first, each with its code when it has one", (await seeIndex(two)).props.paths.map((x) => [x.name, x.code]), [["Newer", "PTH0007"], ["Onboarding", null], ["Oldest", null]]);
  }

  console.log("\n5. what cannot be read");
  {
    const READS: Record<string, string[]> = {
      reports: ["learning_path_courses", "learning_path_assignments", "v_path_enrollments_expanded", "learning_path_completions", "v_context_attempt_summary", "v_path_step_status"],
      learners: ["learning_path_courses", "learning_path_assignments", "v_path_enrollments_expanded", "learning_path_completions", "v_context_attempt_summary", "v_path_step_status", "course_attempts", "team_members", "v_group_members_expanded"],
    };
    const ok: string[] = [];
    for (const t of READS.reports) { const r = await seeReports({ ...small(), failing: [t] }); if (!(r.html.includes(S9) && !r.html.includes("<table") && logs.length === 1 && logs[0].includes("path_report_unreadable"))) ok.push(`reports ${t}`); }
    for (const t of READS.learners) { const r = await seeLearners({ ...small(), failing: [t] }); if (!(r.html.includes(S9) && !r.html.includes("<table"))) ok.push(`learners ${t}`); }
    for (const t of READS.learners) { const r = await download({ ...small(), failing: [t] }); if (!(r.status === 503 && JSON.parse(r.text).error === S9)) ok.push(`csv ${t}`); }
    eq("a failed read: the words of S9, no table, no file, one log line", ok, []);
    const dates = await seeReports({ ...small(), failing: ["course_attempts"] });
    eq("only the dates failed: the figures stay, the list of learners says so", [dates.tiles[0], dates.html.includes(S9), rowsOf(dates.html, "Per learner</h2>")], ["7", true, []]);

    const cut: string[] = [];
    for (const t of READS.reports) { const w = { ...small(), short: { [t]: 1 } }; if (!(await seeReports(w)).html.includes(S9)) cut.push(`reports ${t}`); }
    for (const t of READS.learners) { const w = { ...small(), short: { [t]: 1 } }; if ((await download(w)).status !== 503) cut.push(`csv ${t}`); }
    eq("a page of rows the server cut short is an error, never fewer learners", cut, []);
    const thePath = { ...small(), failingRead: (t: string, q: URLSearchParams) => t === "learning_paths" && !q.get("order") };
    eq("the path itself could not be read: the same words, not another page and not 'not found'", [await seeReports(thePath).then((x) => x.html.includes(S9), () => "sent away"), await seeLearners(thePath).then((x) => x.html.includes(S9), () => "sent away"), (await download(thePath)).status], [true, true, 503]);
    eq("…the steps need no count for it", (await seeReports({ ...small(), uncounted: true, short: { v_path_step_status: 20 } })).html.includes(S9), true);

    const old = { ...small(), no0107: true };
    const r = await seeReports(old), l = await seeLearners(old), c = await download(old);
    eq("a database without 0107: the update words on both pages and for the CSV, no number", [r.html.includes(S9_UPDATE), r.html.includes("<table"), l.html.includes(S9_UPDATE), l.html.includes("<table"), c.status, JSON.parse(c.text).error], [true, false, true, false, 503, S9_UPDATE]);
    const i = await seeIndex(old);
    eq("…on the index only the enrolled learners say so; the paths, steps and members are there", [i.table.includes(S9_UPDATE), i.table.includes("Nobody"), i.props.paths.length, i.props.pathCourses.length, i.props.memberOptions.length], [true, false, 1, 3, 7]);
    const f: string[] = [];
    for (const t of ["v_path_enrollments_expanded", "learning_path_completions", "learning_path_step_completions", "v_group_members_expanded", "team_members"]) {
      for (const w of [{ ...small(), failing: [t] }, { ...small(), short: { [t]: 1 } }]) if (!(await seeIndex(w)).table.includes(S9)) f.push(t);
    }
    eq("…and a failed or cut read of any of the five", f, []);
  }

  console.log("\n6. only this organisation's learners of this path");
  {
    const w = small();
    const X = L(90);
    w.tables.profiles.push({ id: X, email: "outsider@example.test", first_name: null, last_name: null });
    // the same path id under another organisation's name, and attempts and completions of somebody who is not enrolled
    for (const [t, row] of [
      ["learning_path_completions", { organization_id: OTHER_ORG, path_id: PATH, user_id: L(4) }], ["learning_path_completions", { organization_id: ORG, path_id: PATH, user_id: X }],
      ["learning_path_step_completions", { organization_id: OTHER_ORG, path_id: PATH, user_id: L(4), course_id: COURSES[0] }], ["learning_path_step_completions", { organization_id: ORG, path_id: PATH, user_id: X, course_id: COURSES[0] }],
      ["v_context_attempt_summary", { context_key: `path:${PATH}`, user_id: X, course_id: COURSES[0], official_status: null, live_attempt_count: 1 }],
      ["v_context_attempt_summary", { context_key: `path:${OTHER_PATH}`, user_id: L(1), course_id: COURSES[0], official_status: null, live_attempt_count: 1 }],
      ["v_path_step_status", { ...w.tables.v_path_step_status[0], organization_id: OTHER_ORG, user_id: X }], ["v_path_step_status", { ...w.tables.v_path_step_status[0], organization_id: OTHER_ORG, user_id: L(4), done: true }],
      ["v_path_enrollments_expanded", { path_id: OTHER_PATH, user_id: X }],
      ["course_attempts", { ...w.tables.course_attempts[0], id: uuid("00bc", 1), organization_id: OTHER_ORG, context_key: `path:${PATH}`, is_revision: false, user_id: L(4), started_at: day(27) }],
      ["organization_members", { organization_id: OTHER_ORG, user_id: L(4), employee_id: "WRONG" }],
      ["team_members", { team_id: TEAM, user_id: L(3), teams: { organization_id: OTHER_ORG } }], ["v_group_members_expanded", { group_id: GROUP, organization_id: OTHER_ORG, user_id: L(3) }],
    ] as Array<[string, Row]>) w.tables[t].push(row);
    const plain = small();
    eq("the Reports page is the same as without them", (await seeReports(w)).html, (await seeReports(plain)).html);
    eq("the Learners page too", (await seeLearners(w)).html, (await seeLearners(plain)).html);
    eq("the CSV too", (await download(w)).text, (await download(plain)).text);
    eq("the index too", (await seeIndex(w)).table, (await seeIndex(plain)).table);
    const strange = small();
    strange.tables.learning_paths[0].organization_id = OTHER_ORG;
    const sentTo = (e: { digest?: string }) => e.digest?.split(";")[2];
    eq("a path of another organisation is not read at all", [await seeReports(strange).catch(sentTo), asked("v_path_step_status").length, await seeLearners(strange).catch(sentTo), asked("v_path_step_status").length, (await download(strange)).status, asked("v_path_step_status").length],
      ["/acme/learning-paths", 0, "/acme/learning-paths", 0, 404, 0]);
  }

  console.log("\n7. the requests, and what does not fit");
  {
    const TOTAL = 4000;
    const r = await seeReports(small());
    const count = { reports: requests.length + BEFORE_A_PAGE };
    void r;
    await seeLearners(small()); const learnersCount = requests.length + BEFORE_A_PAGE;
    await download(small()); const csvCount = requests.length + BEFORE_A_ROUTE;
    await seeIndex(small()); const indexCount = requests.length + BEFORE_A_PAGE;
    console.log(`  requests with seven learners: Reports ${count.reports}, Learners ${learnersCount}, CSV ${csvCount}, index ${indexCount}`);
    const big = await seeReports(large(TOTAL));
    const bigReports = requests.length + BEFORE_A_PAGE;
    const n = Number(big.tiles[0]?.replace(/,/g, ""));
    eq("Reports, 4,000 learners: at most 30 requests, whole learners only, and N in the words", [bigReports <= 30, n > 0 && n < TOTAL, big.html.includes(S8(n.toLocaleString("en-US"))) && !big.html.includes(S8_CSV), big.steps[0][2], big.learners.length > 0], [true, true, true, String(n), true]);
    // everybody is reached in all four ways
    const everyWay = (size: number) => {
      const w = large(size);
      const ids = w.tables.v_path_enrollments_expanded.map((x) => x.user_id);
      w.tables.learning_path_assignments = build([], [{ assignee_type: "org" }, { assignee_type: "team", team_id: TEAM }, { assignee_type: "group", group_id: GROUP }, ...ids.map((user_id) => ({ assignee_type: "user", user_id }))]).learning_path_assignments;
      w.tables.team_members = ids.map((user_id) => ({ team_id: TEAM, user_id, teams: { organization_id: ORG } }));
      w.tables.v_group_members_expanded = ids.map((user_id) => ({ group_id: GROUP, organization_id: ORG, user_id }));
      return w;
    };
    await seeReports(everyWay(300)); const at300 = [requests.length + BEFORE_A_PAGE];
    for (const sp of [{}, { q: "0", via: "org", sort: "email_asc" }] as Array<Record<string, string>>) { await seeLearners(everyWay(300), sp); at300.push(requests.length + BEFORE_A_PAGE); }
    await seeIndex(everyWay(300)); at300.push(requests.length + BEFORE_A_PAGE);
    await download(everyWay(300)); at300.push(requests.length + BEFORE_A_ROUTE);
    eq("300 learners: at most 30 requests a page and 40 for the CSV", [at300.slice(0, 4).filter((x) => x > 30), at300[4] <= 40], [[], true]);
    console.log(`  requests with 300 learners: Reports ${at300[0]}, Learners ${at300[1]} (search, source and address ${at300[2]}), index ${at300[3]}, CSV ${at300[4]}`);
    const totals: Record<string, [number, number]> = {};
    for (const [name, sp] of Object.entries({ "the default": {}, "by address": { sort: "email_asc" }, "by progress": { sort: "progress_desc" }, "a search": { q: "0" }, "a source": { via: "org" }, "a search by address with a source": { q: "0", via: "org", sort: "email_asc" } } as Record<string, Record<string, string>>)) {
      const l = await seeLearners(large(TOTAL), sp);
      const m = Number(/Showing the first ([\d,]+) learners/.exec(l.html)?.[1].replace(/,/g, ""));
      totals[name] = [requests.length + BEFORE_A_PAGE, m];
      if (l.html.includes(S8_CSV)) totals[`${name}, the CSV promised`] = [0, 0];
    }
    eq("Learners, 4,000 learners: at most 30 requests in every view, some learners in each, and the words", Object.entries(totals).filter(([, [q, m]]) => !(q <= 30 && m > 0 && m < TOTAL)), []);
    const silent: string[] = [], broken: string[] = [];
    let secondCut = 0, promised = 0;
    for (const size of [700, 1300]) for (const sp of [{}, { sort: "email_asc" }, { q: "@" }, { via: "org", sort: "email_asc" }, { q: "@", via: "org" }] as Array<Record<string, string>>) {
      const l = await seeLearners(large(size), sp);
      const used = requests.length + BEFORE_A_PAGE;
      const m = Number(/>All<\/span><span[^>]*>(\d+)</.exec(l.html)?.[1]);
      if (m < size) secondCut++;
      if (l.html.includes(S8_CSV)) { promised++; if ((await download(large(size))).status !== 200) broken.push(String(size)); start(world); }
      if (used > 30 || !(m > 0) || (m < size) !== l.html.includes(S8(m.toLocaleString("en-US")))) silent.push(`${size} ${JSON.stringify(sp)}: ${m}`);
    }
    eq("…700 and 1,300 learners: whenever fewer are listed the words say so, and only then", [silent, secondCut > 0], [[], true]);
    eq("…the CSV is promised at 700, and wherever it is promised it holds them all", [promised > 0, broken], [true, []]);
    const most = (steps: number) => { let k = 0; while (csvHolds(k + 1, steps)) k++; return k; };
    console.log(`  the CSV is promised up to: 1 step ${most(1)}, 3 steps ${most(3)}, 5 steps ${most(5)}, 10 steps ${most(10)} learners`);
    // the heaviest path that is promised: everybody started every step twice and is reached in every way
    const heavy = large(most(3));
    const ids = heavy.tables.v_path_enrollments_expanded.map((x) => x.user_id);
    heavy.tables.learning_path_assignments = build([], [{ assignee_type: "org" }, { assignee_type: "team", team_id: TEAM }, { assignee_type: "group", group_id: GROUP }]).learning_path_assignments;
    heavy.tables.team_members = ids.map((user_id) => ({ team_id: TEAM, user_id, teams: { organization_id: ORG } }));
    heavy.tables.v_group_members_expanded = ids.map((user_id) => ({ group_id: GROUP, organization_id: ORG, user_id }));
    heavy.tables.v_context_attempt_summary = ids.flatMap((user_id) => COURSES.map((course_id) => ({ context_key: `path:${PATH}`, user_id, course_id, official_status: null, live_attempt_count: 1 })));
    heavy.tables.course_attempts.push(...heavy.tables.course_attempts.map((a, k) => ({ ...a, id: uuid("00bd", k) })));
    const full = await download(heavy);
    eq("the heaviest path the words promise fits in the CSV; one that is not counted is not promised", [full.status, full.rows.length, csvHolds(null, 3), csvHolds(most(3) + 1, 3)], [200, most(3) + 1, false, false]);
    // an organisation far larger than its path; a direct assignment for everybody
    const crowded = (w: World, others: number) => { for (let k = 0; k < others; k++) w.tables.organization_members.push({ organization_id: ORG, user_id: uuid("00b0", k), role: "user", status: "active", employee_id: null }); return w; };
    const far8 = await download(crowded(heavy, 8000));
    const direct = large(most(1));
    direct.tables.learning_path_courses = direct.tables.learning_path_courses.slice(0, 1);
    for (const t of ["v_path_step_status", "v_context_attempt_summary"]) direct.tables[t] = direct.tables[t].filter((x) => x.course_id === COURSES[0]);
    direct.tables.v_context_attempt_summary = direct.tables.v_path_step_status.map((x) => ({ context_key: `path:${PATH}`, user_id: x.user_id, course_id: COURSES[0], official_status: null, live_attempt_count: 1 }));
    direct.tables.course_attempts = direct.tables.course_attempts.filter((_, k) => k % 3 < 2);
    direct.tables.learning_path_assignments = build([], direct.tables.v_path_enrollments_expanded.map((e) => ({ assignee_type: "user", user_id: e.user_id }))).learning_path_assignments;
    const one = await download(crowded(direct, 8000));
    eq("…also beside 8,000 other members, and with a direct assignment for everybody in a path of one step", [far8.status, far8.rows.length, one.status, one.rows.length], [200, most(3) + 1, 200, most(1) + 1]);
    const lone = crowded(small(), 30000);
    const found = await seeLearners(lone, { q: "e-77" });
    eq("a search in a path of seven, in an organisation of 30,000: found, nothing cut", [found.rows.map((x) => x[0]), found.html.includes("Showing the first"), requests.length + BEFORE_A_PAGE <= 30], [["02@example.test E-77"], false, true]);
    // the requests are used up before one learner could be searched
    const packed = large(1000);
    packed.tables.learning_path_assignments = build([], [...packed.tables.v_path_enrollments_expanded.map((e) => ({ assignee_type: "user", user_id: e.user_id })), { assignee_type: "team", team_id: TEAM }, { assignee_type: "group", group_id: GROUP }]).learning_path_assignments;
    const none = await seeLearners(packed, { q: "zz" });
    eq("a search with no room for one learner: it says so, and never that nobody is enrolled", [none.rows.length, none.html.includes("too many learners for this search or filter"), none.html.includes("No learners are enrolled"), none.html.includes("first 0 learners")], [0, true, false, false]);
    // everybody is in five teams of ours, and one assignment does not count: those teams are read up to a learner, and the list ends there
    const teams = [0, 1, 2, 3, 4].map((k) => uuid("00be", k + 1));
    const many = large(900);
    many.tables.learning_path_assignments = build([], [...teams.map((team_id) => ({ assignee_type: "team", team_id })), { assignee_type: "team", team_id: uuid("00be", 9) }]).learning_path_assignments;
    (many.tables.learning_path_assignments[5] as { teams: unknown }).teams = { organization_id: OTHER_ORG };
    many.tables.team_members = many.tables.v_path_enrollments_expanded.flatMap((e) => teams.map((team_id) => ({ team_id, user_id: e.user_id, teams: { organization_id: ORG } })));
    const ended = await seeReports(many);
    eq("…and the page says that it ends there", /Showing the first [\d,]+/.exec(ended.html)?.[0], "Showing the first 599");
    // 10 steps: one read of the CSV gets two pages, so 200 learners who started every step would be one row too many
    eq("the more steps, the fewer learners it is promised for", [most(1), most(3), most(10)], [1050, 900, 199]);
    const c = await download(large(TOTAL));
    const bigCsv = requests.length + BEFORE_A_ROUTE;
    eq("the CSV, 4,000 learners: at most 40 requests, and an error, never a shorter file", [bigCsv <= 40, c.status, c.text], [true, 503, JSON.stringify({ error: TOO_MANY })]);
    const whole = await download(large(1000));
    const wholeCsv = requests.length + BEFORE_A_ROUTE;
    eq("the CSV, 1,000 learners: all of them", [wholeCsv <= 40, whole.status, whole.rows.length], [true, 200, 1001]);
    const between: string[] = [];
    for (const size of [1300, 1500, 1800, 2000, 2400]) {
      const f = await download(large(size));
      const all = f.status === 200 && f.rows.length === size + 1 && f.rows.slice(1).every((x) => x[1].includes("@") && x[11] === "org");
      if (requests.length + BEFORE_A_ROUTE > 40 || !(all || (f.status === 503 && JSON.parse(f.text).error === TOO_MANY))) between.push(`${size}: ${f.status}`);
      console.log(`  CSV of ${size} learners: ${f.status}`);
    }
    eq("…and in between: every learner with every name, or the error", between, []);
    const i = await seeIndex(large(TOTAL));
    const bigIndex = requests.length + BEFORE_A_PAGE;
    const emails = asked("profiles").filter((x) => x.query.get("select") === "id,email").length;
    const shown = i.props.pathEnrollees.length;
    const more = emails - 1 + asked("organization_members").filter((x) => Number(x.query.get("offset") ?? 0) > 0).length;
    eq("the index, 4,000 learners: at most 30 requests beside the further pages of members and addresses, whole learners, and the words over the table", [bigIndex - more <= 30, shown > 0 && shown < TOTAL, i.table.includes(S8(shown.toLocaleString("en-US"))), i.props.pathEnrollees.every((e) => e.done === 2 && e.completed)], [true, true, true, true]);
    console.log(`  requests with 4,000 learners: Reports ${bigReports} (${n} shown), CSV ${bigCsv}, index ${bigIndex} (${more} of them further pages of members and addresses, ${shown} shown); CSV of 1,000 learners ${wholeCsv}; Learners ${JSON.stringify(totals)}`);
  }

  console.log("\n8. the source rule");
  {
    const root = path.resolve(__dirname, "../..");
    const FILES = ["app/[org]/(admin)/learning-paths/[pathId]/reports/page.tsx", "app/[org]/(admin)/learning-paths/[pathId]/learners/page.tsx", "app/[org]/(admin)/learning-paths/page.tsx", "app/api/learning-paths/[id]/learners/export/route.ts"];
    const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
    const judged = /course_attempts|completion_status|success_status|officialStatuses|courseProgress|pathProgress\b|v_path_progress/;
    eq("the four files read no attempt and judge none", FILES.filter((f) => judged.test(read(f))), []);
    const loader = read("lib/paths/report-read.ts").replace(/\/\*[\s\S]*?\*\//g, "");
    eq("the loader reads the attempts once, without a column that says finished or passed", [loader.split('.from("course_attempts")').length - 1, /completion_status|success_status|\bscore\b/.test(loader)], [1, false]);
    eq("a status and a done step are made in one place, from the step view", [loader.split("pathRollup(").length - 1, /status: "/.test(loader)], [1, false]);
    eq("nobody reads v_path_progress", loader.includes("v_path_progress"), false);
  }

  console.log("\n9. a team or a group of another organisation reaches nobody");
  {
    // ids before, between and after the learners'
    const far = [uuid("00a0", 1), uuid("00a0", 2), `${L(3).slice(0, -1)}a`, uuid("00ff", 90)];
    const readPeople = () => asked("profiles").flatMap((x) => far.filter((id) => (x.query.get("id") ?? "").includes(id)));
    const leaks: string[] = [];
    const same = (name: string, a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) leaks.push(name); if (readPeople().length > 0) leaks.push(`${name}: names read`); };
    const plainReports = (await seeReports(small())).html;
    same("Reports", (await seeReports(invade(small(), far))).html, plainReports);
    for (const sp of [{}, { q: "far" }, { q: "@" }, { sort: "email_asc" }, { via: "team" }, { via: "group" }, { via: "user" }] as Array<Record<string, string>>) {
      const plain = (await seeLearners(small(), sp)).html;
      same(`Learners ${JSON.stringify(sp)}`, (await seeLearners(invade(small(), far), sp)).html, plain);
    }
    const plainCsv = (await download(small())).text;
    same("CSV", (await download(invade(small(), far))).text, plainCsv);
    const plainIndex = (await seeIndex(small())).table;
    const invaded = await seeIndex(invade(small(), far));
    same("index", invaded.table, plainIndex);
    eq("the figures, the lists and the sources are what they are without them, and no name of theirs is read", leaks, []);
    void invaded;
    eq("the paths page still lists our own assignments to their team and group, so they can be taken out", (await seeIndex(invade(small(), far, ["team", "group"]))).props.pathAssignments.length, small().tables.learning_path_assignments.length + 2);
    const alone: string[] = [];
    for (const way of ["team", "group", "user"]) {
      if ((await seeReports(invade(small(), far, [way]))).html !== plainReports || readPeople().length > 0) alone.push(`Reports ${way}`);
      if ((await download(invade(small(), far, [way]))).text !== plainCsv || readPeople().length > 0) alone.push(`CSV ${way}`);
      if ((await seeIndex(invade(small(), far, [way]))).table !== plainIndex || readPeople().length > 0) alone.push(`index ${way}`);
    }
    eq("…each of the three ways alone", alone, []);
    const orgWide = () => { const w = small(); w.tables.learning_path_assignments = build([], [{ assignee_type: "org" }]).learning_path_assignments; w.tables.v_path_enrollments_expanded = w.tables.v_path_enrollments_expanded.filter((e) => e.user_id !== L(7)); return w; };
    const wide = (await seeReports(orgWide())).html;
    eq("…also beside an assignment to everyone", (await seeReports(invade(orgWide(), far))).html === wide, true);
    const many = Array.from({ length: 300 }, (_, i) => uuid("00a0", 100 + i));
    const crowd = await seeReports(invade(large(300), many));
    const crowdRequests = requests.length + BEFORE_A_PAGE;
    await seeLearners(invade(large(300), many), { q: "0", via: "org", sort: "email_asc" });
    eq("300 learners beside 300 of theirs: all of ours, none of theirs, at most 30 requests", [crowd.tiles[0], crowd.html.includes("Showing the first"), crowdRequests <= 30, requests.length + BEFORE_A_PAGE <= 30], ["300", false, true, true]);
    console.log(`  requests with 300 learners beside 300 of another organisation: Reports ${crowdRequests}, Learners ${requests.length + BEFORE_A_PAGE}`);
  }

  eq("every paged read of all of the above came in its stable order", [...orders].map(([t, o]) => [t, [...o].sort()]).sort(), Object.entries(ORDERS).map(([t, o]) => [t, [...o].sort()]).sort());

  console.log("\n10. who may not manage the organisation");
  {
    const REPORT = ["learning_paths", "learning_path_courses", "learning_path_assignments", "v_path_enrollments_expanded", "learning_path_completions", "learning_path_step_completions", "v_context_attempt_summary", "v_path_step_status", "course_attempts", "team_members", "v_group_members_expanded"];
    const sentTo = (e: { digest?: string }) => e.digest?.split(";")[2];
    const got: unknown[] = [];
    for (const role of ["user", "data_analyst"]) {
      const w = () => { const x = small(); x.tables.organization_members[0].role = role; return x; };
      const reads = () => REPORT.filter((t) => asked(t).length > 0).length;
      got.push([await seeReports(w()).catch(sentTo), reads()], [await seeLearners(w()).catch(sentTo), reads()], [await seeIndex(w()).catch(sentTo), reads()], [(await download(w())).status, reads()]);
    }
    const refused = [["/acme/dashboard?denied=1", 0], ["/acme/dashboard?denied=1", 0], ["/acme/dashboard", 0], [403, 0]];
    eq("a learner and a data analyst: sent away from the three pages, 403 for the CSV, and no report read is made", got, [...refused, ...refused]);
  }
}

/** Adds people of another organisation to `w` through a team, a group and an assignment that are not this one's. */
function invade(w: World, far: string[], ways = ["team", "group", "user"]): World {
  const t = w.tables, team = uuid("00ac", 9), group = uuid("00ad", 9);
  const more = build([], [
    { assignee_type: "team", team_id: team, teams: { organization_id: OTHER_ORG } }, { assignee_type: "group", group_id: group, org_groups: { organization_id: OTHER_ORG } },
    { assignee_type: "user", user_id: far[0], organization_id: OTHER_ORG },
  ]).learning_path_assignments.map((a, i) => ({ ...a, id: uuid("00ba", 900 + i) }));
  t.learning_path_assignments.push(...more.filter((a) => ways.includes(String((a as Row).assignee_type))));
  far.forEach((user_id, i) => {
    if (!ways.includes(i % 2 ? "team" : "group") && !(i === 0 && ways.includes("user"))) return;
    t.profiles.push({ id: user_id, email: `far${i}@example.test`, first_name: "Far", last_name: null });
    t.organization_members.push({ organization_id: OTHER_ORG, user_id, role: "user", status: "active", employee_id: "FAR" });
    if (i % 2) t.team_members.push({ team_id: team, user_id, teams: { organization_id: OTHER_ORG } });
    else t.v_group_members_expanded.push({ group_id: group, organization_id: OTHER_ORG, user_id });
    t.v_path_enrollments_expanded.push({ path_id: PATH, user_id });
    COURSES.forEach((course_id, n) => t.v_path_step_status.push({ ...t.v_path_step_status[0], user_id, course_id, step_number: (n + 1) * 10, done: true, latest_result: "passed", latest_score: 1 }));
    t.course_attempts.push({ ...t.course_attempts[0], id: uuid("00be", i), user_id, context_key: `path:${PATH}`, is_revision: false, started_at: day(28) });
  });
  // learner 4 is in that team too, and has a source of their own
  t.team_members.push({ team_id: team, user_id: L(4), teams: { organization_id: OTHER_ORG } });
  return w;
}

const realFetch = globalThis.fetch;
process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
globalThis.fetch = stub as typeof fetch;
main().then(() => {
  globalThis.fetch = realFetch;
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}).catch((e) => { console.error(e); process.exit(1); });
