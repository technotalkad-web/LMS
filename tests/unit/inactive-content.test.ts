/**
 * Unit tests for ADR 0024 O5-d and O5-f (2) on three learner surfaces: what an
 * admin makes inactive is closed to every learner, completed or in progress,
 * and comes back when it is made active again. The real pages and the real
 * route under a stubbed fetch that filters its rows as the server would.
 * Each surface runs a completed and an in-progress learner, with the course
 * inactive and then the path inactive, beside the same world all active.
 *
 *   (a) an attempt's own page: the learner is sent to the dashboard before
 *       any of its answers are read; the rule is read from the attempt's own
 *       course, whatever course the address names; a path that cannot be read
 *       is not taken for active; an admin still opens the record; the reads
 *       are one more for an attempt with a path, none for one without;
 *   (b) the course list at /courses, its Completed filter included: no card
 *       for an inactive course; none for a course held only through an
 *       inactive path; a course assigned directly stays, without the path's
 *       name;
 *   (c) the reminders job: an inactive course reminds nobody, reads nothing
 *       of its organisation and writes no reminder state, while another
 *       course's reminders go on; a path's activity changes nothing, because
 *       only a course's own assignments remind; no call is added.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/inactive-content.test.ts   (or npm run test:unit)
 */
import Module from "node:module";
import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { bucketOf, type GridCard } from "../../app/[org]/(learner)/dashboard/dashboard-grid";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Req = { method: string; table: string; select: string; query: URLSearchParams; body: unknown };

const SUPABASE = "http://stub.supabase.test";
const SECRET = "stub-cron-secret";
const ORG = "o1";
const PATH = "11111111-1111-4111-8111-111111111111";
const C1 = "22222222-2222-4222-8222-222222222222";
const C2 = "33333333-3333-4333-8333-333333333333";
const LEARNER = { id: "55555555-5555-4555-8555-555555555555", aud: "authenticated", role: "authenticated", email: "learner@example.test" };
const ADMIN = { id: "66666666-6666-4666-8666-666666666666", aud: "authenticated", role: "authenticated", email: "admin@example.test" };

// tsx compiles the pages' JSX to React.createElement.
(globalThis as { React?: unknown }).React = React;

let viewer = LEARNER;
const session = () => JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: viewer });
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ get: () => undefined, getAll: () => [{ name: "sb-stub-auth-token", value: session() }], set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  return load.call(this, request, ...rest);
};

type World = {
  courseActive: boolean;
  pathActive: boolean;
  /** The rows of course_attempts, every learner's. */
  attempts: Row[];
  /** course_assignments and learning_path_assignments. */
  direct: Row[];
  onPath: Row[];
  settings: string[];
  /** Tables whose read answers an error, and rows the caller may not read. */
  failing: string[];
  noPathRow: boolean;
};
const fresh = (): World => ({ courseActive: true, pathActive: true, attempts: [], direct: [], onPath: [], settings: [C1], failing: [], noPathRow: false });
let world: World = fresh();
let requests: Req[] = [];
const unmatched: string[] = [];

const courseRows = (): Row[] => [
  { id: C1, title: "Alpha Module", organization_id: ORG, is_active: world.courseActive, visibility: "private", description: null, current_version_id: `v-${C1}`, updated_at: "2026-01-01T00:00:00Z", show_attempts_history: true },
  { id: C2, title: "Bravo Module", organization_id: ORG, is_active: true, visibility: "private", description: null, current_version_id: `v-${C2}`, updated_at: "2026-01-01T00:00:00Z", show_attempts_history: true },
];
const pathRow = (): Row => ({ id: PATH, name: "Onboarding Path", organization_id: ORG, is_active: world.pathActive });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const NOT_FILTERS = ["select", "order", "limit", "offset", "or", "on_conflict", "columns"];
/** eq and in on the row's own columns, as the server filters; a filter on an embed is left to the row. */
const filtered = (rows: Row[], q: URLSearchParams): Row[] =>
  rows.filter((r) =>
    [...q.entries()].every(([col, v]) => {
      if (NOT_FILTERS.includes(col) || col.includes(".")) return true;
      if (v.startsWith("eq.")) return String(r[col]) === v.slice(3);
      if (v.startsWith("in.(")) return v.slice(4, -1).split(",").map((x) => x.replace(/^"|"$/g, "")).includes(String(r[col]));
      return true;
    })
  );

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const q = url.searchParams;
  let body: unknown = null;
  if (typeof init?.body === "string") { try { body = JSON.parse(init.body); } catch { body = init.body; } }
  const table = url.pathname.replace("/rest/v1/", "");
  const select = q.get("select") ?? "";
  requests.push({ method, table, select, query: q, body });
  if (world.failing.includes(table)) return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
  const answer = (rows: Row[]) => json(filtered(rows, q));
  switch (table) {
    case "/auth/v1/user": return json(viewer);
    case `/auth/v1/admin/users/${LEARNER.id}`: return json(LEARNER);
    case "/functions/v1/send-smtp": return json({ ok: true });
    case "profiles": return json(q.has("id") && select.includes("email") ? (q.get("id") ?? "").replace(/^in\.\(|\)$/g, "").split(",").map((id) => ({ id, email: `${id}@example.test` })) : [{ must_change_password: false }]);
    case "organizations": return json([{ id: ORG, name: "Org", slug: "org", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null }]);
    case "organization_members":
      return json(q.has("user_id") ? [{ role: viewer === ADMIN ? "admin" : "user", status: "active" }] : ["u-done", "u-open", "u-path-only"].map((user_id) => ({ user_id, role: "user", status: "active" })));
    case "courses": return answer(courseRows());
    case "learning_paths": return answer(world.noPathRow ? [] : [pathRow()]);
    case "course_versions": return answer([C1, C2].map((c) => ({ id: `v-${c}`, course_id: c, manifest_type: "cmi5", version_number: 1 })));
    case "course_attempts":
      // The reminders job's finished pairs, by their course's embed.
      if (select.includes("course_versions!inner")) {
        const ids = (q.get("course_versions.course_id") ?? "").replace(/^in\.\(|\)$/g, "").split(",");
        return json(world.attempts.map((a) => ({ ...a, course_versions: { course_id: String(a.course_version_id).slice(2) } })).filter((a) => ids.includes(a.course_versions.course_id) && ((a as Row).completion_status === "completed" || (a as Row).success_status === "passed")));
      }
      return answer(world.attempts);
    case "xapi_statements": return json([{ raw: { id: "s1", verb: { id: "http://example.test/verbs/answered" } }, stored: "2026-02-01T09:10:00Z" }]);
    case "course_assignments": return answer(world.direct);
    case "learning_path_assignments": return answer(world.onPath);
    case "learning_path_courses": return answer([{ path_id: PATH, course_id: C1, release_at: null, learning_paths: { name: "Onboarding Path", is_active: world.pathActive } }]);
    case "course_reminder_settings": {
      const org = { name: "Org", slug: "org", deleted_at: null };
      return json(world.settings.map((id) => {
        const c = courseRows().find((x) => x.id === id)!;
        // A column the select does not name is not answered.
        const courses: Row = { id, title: c.title, organization_id: ORG, organizations: org, ...(select.includes("is_active") ? { is_active: c.is_active } : {}) };
        return { course_id: id, enabled: true, cadence_days: 1, cap_days: 30, courses };
      }));
    }
    case "reminder_state": return json([], method === "GET" ? 200 : 201);
    case "notification_settings": return json([{ smtp_host: "smtp.tenant.stub", smtp_port: 465, smtp_secure: true, from_email: "noreply@tenant.stub", email_paused: false, event_paused: {} }]);
    case "rpc/tenant_mail_status": return json([{ organization_id: ORG, state: null, state_changed_at: null, last_success_at: null, last_failure_at: null, last_error_code: null, failed_recipients: [], last_alert_at: null, alert_due_at: null, daily_limit: null, sent_24h: 0 }]);
    case "tenant_smtp_state": return json(method === "GET" ? [] : [{ organization_id: ORG }], method === "GET" ? 200 : 201);
    case "notification_log": return json([], 201);
    case "rpc/effective_attempt_policies":
    case "attempt_requests":
    case "team_members":
    case "notification_templates":
    case "ops_heartbeats":
      return json([]);
  }
  unmatched.push(`${method} ${table}`);
  return json([]);
};

const attempt = (id: string, user: string, course: string, outcome: "passed" | "open", path: boolean, o: Row = {}): Row => ({
  id, user_id: user, organization_id: ORG, course_version_id: `v-${course}`, status: outcome === "open" ? "in_progress" : "passed",
  completion_status: outcome === "open" ? "in_progress" : "completed", success_status: outcome === "open" ? "unknown" : "passed", score: outcome === "open" ? null : 0.9,
  started_at: "2026-02-01T09:00:00Z", completed_at: outcome === "open" ? null : "2026-02-01T09:30:00Z", cmi_data: {}, is_revision: false, progress_pct: outcome === "open" ? 40 : null,
  learning_path_id: path ? PATH : null, context_kind: path ? "path" : "individual", context_key: path ? `path:${PATH}` : "individual", ...o,
});
const without0107 = (r: Row): Row => Object.fromEntries(Object.entries(r).filter(([k]) => k !== "context_kind" && k !== "context_key"));
const direct = (user: string, course = C1): Row => ({ id: `a-${user}-${course}`, course_id: course, organization_id: ORG, assignee_type: "user", user_id: user, team_id: null, group_id: null, due_at: null, release_at: null, assigned_at: "2026-01-01T00:00:00Z" });
const onPath = (user: string): Row => ({ id: `p-${user}`, path_id: PATH, organization_id: ORG, assignee_type: "user", user_id: user, team_id: null, group_id: null });

type El = { type: unknown; props: Record<string, unknown> };
const isEl = (x: unknown): x is El => typeof x === "object" && x !== null && "type" in x && "props" in x;
function elements(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) { for (const n of node) elements(n, out); return out; }
  if (!isEl(node)) return out;
  out.push(node);
  elements(node.props.children, out);
  return out;
}

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
  process.env.CRON_SECRET = SECRET;
  (process.env as Record<string, string>).NODE_ENV = "test";
  const realFetch = globalThis.fetch;
  const realError = console.error;
  globalThis.fetch = stub as typeof fetch;
  console.error = () => {};
  try {
    const attemptPage = (await import("../../app/[org]/(learner)/courses/[courseId]/attempts/[attemptId]/page")).default;
    const coursesPage = (await import("../../app/[org]/(learner)/courses/page")).default;
    const reminders = await import("../../app/api/cron/reminders/route");
    const redirectOf = (e: unknown): string => {
      const digest = (e as { digest?: unknown }).digest;
      if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT;")) throw e;
      return digest.split(";").slice(2, -2).join(";");
    };
    const DASHBOARD = "/org/dashboard";

    console.log("\n(a) an attempt's own page");
    const openAttempt = async (w: Partial<World>, i: { as?: typeof LEARNER; course?: string } = {}) => {
      world = { ...fresh(), ...w };
      requests = [];
      viewer = i.as ?? LEARNER;
      const read = (t: string) => requests.filter((q) => q.table === t).length;
      const id = String(world.attempts[0].id);
      try {
        const tree = await attemptPage({ params: Promise.resolve({ org: "org", courseId: i.course ?? C1, attemptId: id }) });
        const html = renderToStaticMarkup(tree as ReactElement);
        return { shown: html.includes("Attempt detail") && html.includes("Alpha Module"), to: null as string | null, statements: read("xapi_statements"), paths: read("learning_paths"), all: requests.length, back: /<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/.exec(html)?.slice(1) ?? null };
      } catch (e) {
        return { shown: false, to: redirectOf(e), statements: read("xapi_statements"), paths: read("learning_paths"), all: requests.length, back: null };
      } finally {
        viewer = LEARNER;
      }
    };
    for (const [who, outcome] of [["a completed learner", "passed"], ["an in-progress learner", "open"]] as Array<[string, "passed" | "open"]>) {
      const individual = [attempt("a1", LEARNER.id, C1, outcome, false)];
      const inPath = [attempt("a1", LEARNER.id, C1, outcome, true)];
      const active = [await openAttempt({ attempts: individual }), await openAttempt({ attempts: inPath })];
      eq(`${who}, all active: both attempts open`, active.map((r) => [r.shown, r.to]), [[true, null], [true, null]]);
      eq("…the path's attempt costs one read more, the Individual one none", [active[0].paths, active[1].paths, active[1].all - active[0].all], [0, 1, 1]);
      console.log(`  budget: ${active[0].all} requests for an Individual attempt, ${active[1].all} for a path's`);
      const courseOff = [await openAttempt({ courseActive: false, attempts: individual }), await openAttempt({ courseActive: false, attempts: inPath })];
      eq(`${who}, the course inactive: to the dashboard, no answers read, both attempts`, courseOff.map((r) => [r.shown, r.to, r.statements]), [[false, DASHBOARD, 0], [false, DASHBOARD, 0]]);
      const pathOff = await openAttempt({ pathActive: false, attempts: inPath });
      eq(`${who}, the path inactive: the path's attempt closed, no answers read`, [pathOff.shown, pathOff.to, pathOff.statements], [false, DASHBOARD, 0]);
      eq("…back to the path from the path's attempt, to the course from the Individual one", [active[1].back, active[0].back], [[`/org/paths/${PATH}`, "Back to path"], [`/org/courses/${C1}`, "Alpha Module"]]);
      const other = await openAttempt({ pathActive: false, attempts: individual });
      eq("…the Individual attempt on the same course stays open", [other.shown, other.to], [true, null]);
      const old = [await openAttempt({ pathActive: true, attempts: inPath.map(without0107) }), await openAttempt({ pathActive: false, attempts: inPath.map(without0107) })];
      eq("…a database without 0107 reads the path from the same tag", old.map((r) => [r.shown, r.to]), [[true, null], [false, DASHBOARD]]);
      const admin = [await openAttempt({ courseActive: false, attempts: inPath }, { as: ADMIN }), await openAttempt({ pathActive: false, attempts: inPath }, { as: ADMIN })];
      eq("…an admin still opens the record of either, with no path read", admin.map((r) => [r.shown, r.to, r.paths]), [[true, null, 0], [true, null, 0]]);
      eq("…and goes back to the course, not to a path that is not theirs", admin.map((r) => r.back?.[0]), [`/org/courses/${C1}`, `/org/courses/${C1}`]);
    }
    {
      const inPath = [attempt("a1", LEARNER.id, C1, "passed", true)];
      const forged = await openAttempt({ courseActive: false, attempts: inPath }, { course: C2 });
      eq("an address that names another, active course: still the attempt's own course, still closed", [forged.shown, forged.to, forged.statements], [false, DASHBOARD, 0]);
      const failed = await openAttempt({ attempts: inPath, failing: ["learning_paths"] });
      eq("the path's read fails: not taken for active", [failed.shown, failed.to, failed.statements], [false, DASHBOARD, 0]);
      const gone = await openAttempt({ attempts: inPath, noPathRow: true });
      eq("the path cannot be read by the learner: the same", [gone.shown, gone.to, gone.statements], [false, DASHBOARD, 0]);
      await openAttempt({ attempts: inPath });
      eq("the path is asked for by the attempt's id and the organisation", requests.filter((q) => q.table === "learning_paths").map((q) => [q.query.get("id"), q.query.get("organization_id")]), [[`eq.${PATH}`, `eq.${ORG}`]]);
      eq("…the course by the attempt's version and the organisation", requests.filter((q) => q.table === "courses").map((q) => [q.query.get("id"), q.query.get("organization_id")]), [[`eq.${C1}`, `eq.${ORG}`]]);
    }

    console.log("\n(b) the course list and its Completed filter");
    const openCourses = async (w: Partial<World>) => {
      world = { ...fresh(), ...w };
      requests = [];
      const tree = await coursesPage({ params: Promise.resolve({ org: "org" }) });
      const grid = elements(tree).find((el) => typeof el.type === "function" && (el.type as { name?: string }).name === "DashboardGrid");
      const cards = (grid?.props.cards ?? []) as GridCard[];
      const html = renderToStaticMarkup(tree as ReactElement);
      return {
        all: cards.map((c) => c.course_id).sort(),
        completed: cards.filter((c) => bucketOf(c.status) === "completed").map((c) => c.course_id),
        inProgress: cards.filter((c) => bucketOf(c.status) === "in_progress").map((c) => c.course_id),
        pathName: cards.find((c) => c.course_id === C1)?.pathName ?? null,
        named: [html.includes("Alpha Module"), html.includes("Onboarding Path")],
        empty: html.includes("No courses yet"),
        notice: html.includes("learning-unreadable"),
        statuses: cards.map((c) => c.status),
        text: html,
      };
    };
    {
      const held = { direct: [direct(LEARNER.id)], attempts: [attempt("a1", LEARNER.id, C1, "passed", false)] };
      for (const t of ["course_attempts", "course_versions", "attempt_requests"]) {
        const r = await openCourses({ ...held, failing: [t] });
        eq(`${t} unreadable: the card names no status and is in no filter, the page says so`, [r.statuses, r.completed, r.inProgress, r.notice], [["unreadable"], [], [], true]);
      }
      const none = await openCourses({ ...held, failing: ["course_assignments"] });
      eq("the assignments unreadable: never \"No courses yet\"", [none.empty, none.notice], [false, true]);
    }
    for (const [who, outcome] of [["a completed learner", "passed"], ["an in-progress learner", "open"]] as Array<[string, "passed" | "open"]>) {
      const bucket = outcome === "passed" ? "completed" : "inProgress";
      const held = { direct: [direct(LEARNER.id), direct(LEARNER.id, C2)], attempts: [attempt("a1", LEARNER.id, C1, outcome, false)] };
      const viaPath = { direct: [direct(LEARNER.id, C2)], onPath: [onPath(LEARNER.id)], attempts: [attempt("a1", LEARNER.id, C1, outcome, true)] };
      const on = [await openCourses(held), await openCourses(viaPath)];
      eq(`${who}, all active: the course is listed, in its filter, when held directly; held only through the path it has no card of its own`, on.map((r) => [r.all, r[bucket]]), [[[C1, C2], [C1]], [[C2], []]]);
      const courseOff = [await openCourses({ ...held, courseActive: false }), await openCourses({ ...viaPath, courseActive: false })];
      eq(`${who}, the course inactive: no card in any filter, no name on the page`, courseOff.map((r) => [r.all, r.completed, r.inProgress, r.named[0]]), [[[C2], [], [], false], [[C2], [], [], false]]);
      const pathOff = await openCourses({ ...viaPath, pathActive: false });
      eq(`${who}, the path inactive, the course held only through it: the same`, [pathOff.all, pathOff.completed, pathOff.inProgress, pathOff.named], [[C2], [], [], [false, false]]);
      const both = { ...held, onPath: [onPath(LEARNER.id)] };
      const named = await openCourses(both);
      const unnamed = await openCourses({ ...both, pathActive: false });
      eq("…held directly as well: the card stays in its filter and loses the path's name", [[named[bucket], named.pathName], [unnamed[bucket], unnamed.pathName, unnamed.named[1]]], [[[C1], "Onboarding Path"], [[C1], null, false]]);
      const mixed = { direct: [direct(LEARNER.id), direct(LEARNER.id, C2)], onPath: [onPath(LEARNER.id)], attempts: [attempt("a1", LEARNER.id, C1, outcome, true)] };
      const pathResult = [await openCourses(mixed), await openCourses({ ...mixed, pathActive: false })];
      eq("…started only inside the path, held directly as well: listed, and in neither filter (Not started), the path active or inactive", pathResult.map((r) => [r.all, r.completed, r.inProgress]), [[[C1, C2], [], []], [[C1, C2], [], []]]);
      const undivided = await openCourses({ ...mixed, attempts: mixed.attempts.map(without0107) });
      eq("…a database without 0107 does not divide the rows: in its filter, as today", undivided[bucket], [C1]);
      const only = await openCourses({ onPath: [onPath(LEARNER.id)], attempts: mixed.attempts });
      eq("…with path courses only: the empty page, which says where they open", [only.all, only.empty, only.text.includes("Courses in a learning path open from the path.")], [[], true, true]);
    }

    console.log("\n(c) the reminders job");
    const run = async (w: Partial<World>) => {
      world = { ...fresh(), ...w };
      requests = [];
      const res = await reminders.POST(new Request("http://lms.test/api/cron/reminders", { method: "POST", headers: { "x-cron-secret": SECRET } }));
      const writes = requests.filter((q) => q.table === "reminder_state" && q.method === "POST").flatMap((q) => q.body as Row[]);
      return {
        status: res.status,
        reminded: writes.map((r) => [r.user_id, r.course_id]).sort(),
        mails: requests.filter((q) => q.table === "/functions/v1/send-smtp").length,
        tables: [...new Set(requests.map((q) => q.table))],
        calls: requests.length,
        asked: requests.filter((q) => q.table === "course_assignments").map((q) => q.query.get("course_id")),
        scanned: ((await res.json()) as Row).scanned,
      };
    };
    const attempts = [attempt("a1", "u-done", C1, "passed", false), attempt("a2", "u-open", C1, "open", false)];
    const assigned = { attempts, direct: [direct("u-done"), direct("u-open")] };
    const on = await run(assigned);
    eq("all active: the in-progress learner is reminded, the completed one is not", [on.status, on.reminded, on.mails], [200, [["u-open", C1]], 1]);
    const off = await run({ ...assigned, courseActive: false });
    eq("the course inactive: neither is reminded, no reminder state is written, a clean run", [off.status, off.reminded, off.mails, off.scanned], [200, [], 0, 0]);
    eq("…nothing of the organisation is read", off.tables.filter((t) => t !== "ops_heartbeats"), ["course_reminder_settings"]);
    const two = { attempts, direct: [direct("u-open"), direct("u-open", C2)], settings: [C1, C2] };
    eq("two courses, both active: both remind", (await run(two)).reminded, [["u-open", C1], ["u-open", C2]]);
    const oneOff = await run({ ...two, courseActive: false });
    eq("…one inactive: only the other reminds, and only the other's rows are asked for", [oneOff.reminded, oneOff.asked, oneOff.scanned], [[["u-open", C2]], [`in.(${C2})`], 1]);
    eq("made active again: the learner is reminded as before", (await run(assigned)).reminded, [["u-open", C1]]);
    {
      const pathAttempts = [attempt("a1", "u-done", C1, "passed", true), attempt("a2", "u-open", C1, "open", true), attempt("a3", "u-path-only", C1, "open", true)];
      const w = { attempts: pathAttempts, direct: [direct("u-done"), direct("u-open")], onPath: [onPath("u-done"), onPath("u-open"), onPath("u-path-only")] };
      const pathRuns = [await run(w), await run({ ...w, pathActive: false })];
      eq("a learner on the path only is never reminded, the path active or inactive; a direct assignment reminds in both", pathRuns.map((r) => r.reminded), [[["u-open", C1]], [["u-open", C1]]]);
      eq("…because no path is read", pathRuns.map((r) => r.tables.filter((t) => t.startsWith("learning_path"))), [[], []]);
    }
    console.log(`  budget: ${on.calls} requests for one course and two assigned learners, one of them due; ${off.calls} when the course is inactive`);
    eq("the budget of a run is what it was before the course's activity was read", on.calls, CALLS_ALL_ACTIVE);

    eq("no unmatched request", unmatched, []);
  } finally {
    globalThis.fetch = realFetch;
    console.error = realError;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

/** The requests of the all-active run of (c), counted before O5-f (2) was built into the route. */
const CALLS_ALL_ACTIVE = 16;

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
