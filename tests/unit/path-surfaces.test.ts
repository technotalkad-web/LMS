/**
 * The learner's path page and the dashboard path tile on the path rule (ADR
 * 0024 phase 2, P2-7 items 2, 3, 6 and 7): the real pages under a stubbed
 * fetch (the precedent of attempt-page-official-sentence.test.ts: next/headers
 * stubbed through Module._load, redirect() caught by its digest), the path
 * page rendered with renderToStaticMarkup and the dashboard's element tree
 * read for the DashboardGrid's cards.
 *
 *   (a) the path page: the steps' states from pathProgress() over the path
 *       rows, the grants, the facts, the completion and the terms; the shown
 *       steps numbered among themselves; the hint only when a shown earlier
 *       step is not done; pathStepLabel's words beside a done step's result
 *       (O4); the end banner and the celebration from the stored completion
 *       only (P2-Q1); the due date from the terms, read on a service client
 *       naming the organisation and the learner (ruling (a));
 *   (b) O5-d and the owner's P2-Q1 answer on the path page: a step whose
 *       course is inactive is not rendered, for a completed and an
 *       in-progress learner; an inactive path redirects, for both;
 *   (c) the dashboard tile: done of total over the shown steps, completed
 *       from the stored completion only, the terms' due date; O5-d with the
 *       course and then the path inactive, for a completed and an
 *       in-progress learner; a path with no shown step is left off; the
 *       ?locked= notice names nothing when only a hidden step is in the way;
 *   (c2) phase 6, step 42: a course card is the course on its own. A course
 *       held only inside a path has none; one held both ways reads its own
 *       result, grants, deadline and release date; an "Everyone" course keeps
 *       its card; a result that cannot be read names no status;
 *   (d) a failed read shows a notice (the path page) or leaves the tile out
 *       (the dashboard), never a step locked or not done on a guess; a
 *       database without 0107 reads the facts as none, and the completion
 *       and the terms as none (the Gate line);
 *   (e) the request counts of each page (in the page; no layout, no
 *       middleware), which do not grow with the number of steps;
 *   (f) ADR 0024 P2-9 (step 27 (c)): a step the learner can launch whose
 *       course has two or more active languages offers "Change language",
 *       the launch's own picker in the path's context (?lp= and
 *       ?switch=choose); no other step does; one packages read, only when a
 *       step can be launched; a failed read shows no link and nothing else
 *       changes.
 *   (g) phase 6, step 42: "View your answers" under a step with a stored
 *       official result, to that attempt's own page: a done step and one not
 *       passed; never for an open attempt alone, another context's or a
 *       revision visit's row, a step done by its fact only, a course that
 *       hides its attempts, or an unreadable page. No read more: (e);
 *   (h) step 37: another attempt on a step, asked for in this path only: the
 *       six states with the course page's words, the banner that follows
 *       them, no button in a view-only entry, on an unreadable page, beside
 *       an open request or a live retake, or without 0107; one read more,
 *       only when a step can ask.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/path-surfaces.test.ts   (or npm run test:unit)
 */
import { readFileSync } from "node:fs";
import Module from "node:module";
import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PATH_STEP_LABEL_TEXT } from "../../lib/paths/progress";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Req = { method: string; path: string; select: string; query: URLSearchParams; apikey: string | null };

const SUPABASE = "http://stub.supabase.test";
const USER = { id: "u1", aud: "authenticated", role: "authenticated", email: "learner@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: USER });
const SERVICE_KEY = "stub-service-key";
const PATH = "11111111-1111-4111-8111-111111111111";
const PKEY = `path:${PATH}`;
const C1 = "22222222-2222-4222-8222-222222222222";
const C2 = "33333333-3333-4333-8333-333333333333";
const C3 = "44444444-4444-4444-8444-444444444444";
const TITLES: Record<string, string> = { [C1]: "Alpha Module", [C2]: "Bravo Module", [C3]: "Charlie Module" };
const BOOM = { code: "XX000", message: "the read failed" };
const CONTEXT_FIELDS = ["context_kind", "context_key", "journey_day_id", "journey_version_id"];

// tsx compiles the pages' JSX to React.createElement.
(globalThis as { React?: unknown }).React = React;

const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }], get: () => undefined, set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  const real = load.call(this, request, ...rest);
  // The request button is a browser component: its router is never used while rendering.
  if (request === "next/navigation") return { ...(real as Row), useRouter: () => ({ push() {}, replace() {}, refresh() {} }) };
  // The real button, inside a mark of the product it is given: what it sends is not in its markup.
  if (typeof request === "string" && request.endsWith("/request-attempt-button")) {
    const button = (real as { RequestAttemptButton: React.ComponentType<Row> }).RequestAttemptButton;
    return { RequestAttemptButton: (p: Row) => React.createElement("span", { "data-asks": `${p.courseId} in ${p.pathId ?? "the course on its own"}` }, React.createElement(button, p)) };
  }
  if (request === "@/lib/auth/require-org-access") {
    const gate = real as { requireOrgAccess: (slug: string) => Promise<Row> };
    return { ...gate, requireOrgAccess: async (slug: string) => ({ ...(await gate.requireOrgAccess(slug)), ...(world.viewOnly ? { impersonation: { reason: "stub" } } : {}) }) };
  }
  return real;
};

type StepCfg = { course: string; n: number; active?: boolean; stepRule?: boolean | null; courseRule?: boolean; hidesAttempts?: boolean; releaseAt?: string | null };
type World = {
  pathActive: boolean;
  sequence: "strict" | "random";
  steps: StepCfg[];
  /** The learner's rows, every context, as a database with 0107 holds them. */
  attempts: Row[];
  grants: Row[];
  facts: Row[];
  completion: Row | null;
  terms: Row | null;
  assignmentDue: string | null;
  no0107: boolean;
  /** Tables whose read answers an error. */
  failing: string[];
  /** Active language packages per course (1 when not named). */
  languages: Record<string, number>;
  /** The learner's own direct course assignments. */
  direct: Array<{ course: string; releaseAt?: string | null; dueAt?: string | null }>;
  /** "Everyone" (org_public) courses. */
  everyone: string[];
  /** The learner's requests for another attempt, any context and any status, newest first. */
  asked: Row[];
  /** The read of those requests (by context_key) answers an error. */
  askedFails: boolean;
  viewOnly: boolean;
};
const STEPS: StepCfg[] = [{ course: C1, n: 1 }, { course: C2, n: 2 }, { course: C3, n: 3 }];
const fresh = (): World => ({
  pathActive: true, sequence: "strict", steps: STEPS, attempts: [], grants: [], facts: [], completion: null, terms: null,
  assignmentDue: null, no0107: false, failing: [], languages: {}, direct: [], everyone: [],
  asked: [], askedFails: false, viewOnly: false,
});
let world: World = fresh();
let requests: Req[] = [];
const unmatched: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const strip = (r: Row) => Object.fromEntries(Object.entries(r).filter(([k]) => !CONTEXT_FIELDS.includes(k)));
const missingRelation = (t: string) => json({ code: "PGRST205", message: `Could not find the table 'public.${t}' in the schema cache` }, 404);
const inList = (q: URLSearchParams, col: string) => (q.get(col) ?? "").replace(/^in\.\(|\)$/g, "").split(",").filter(Boolean);

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const select = url.searchParams.get("select") ?? "";
  const p = url.pathname;
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  requests.push({ method, path: p, select, query: url.searchParams, apikey: headers.get("apikey") });
  const table = p.replace("/rest/v1/", "");
  if (world.failing.includes(table)) return json(BOOM, 500);
  const q = url.searchParams;
  switch (p) {
    case "/auth/v1/user":
      return json(USER);
    case "/rest/v1/profiles":
      return json([{ must_change_password: false, first_name: "Pat", last_name: "Learner" }]);
    case "/rest/v1/organizations":
      return json([{ id: "o1", name: "Acme", slug: "acme", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null }]);
    case "/rest/v1/organization_members":
      return json([{ role: "member", status: "active" }]);
    case "/rest/v1/learning_paths": {
      if (q.has("visibility")) return json([]);
      const row = { id: PATH, name: "Onboarding Path", description: null, organization_id: "o1", is_active: world.pathActive, thumbnail_url: null, visibility: "private", sequence_mode: world.sequence };
      if (q.get("is_active") === "eq.true" && !world.pathActive) return json([]);
      return json([row]);
    }
    case "/rest/v1/learning_path_assignments":
      return json([{ id: "pa1", organization_id: "o1", path_id: PATH, assignee_type: "user", user_id: USER.id, team_id: null, group_id: null, due_at: world.assignmentDue }]);
    case "/rest/v1/learning_path_courses": {
      const stepRule = /,pass_required$/.test(select);
      if (stepRule && world.no0107) return json({ code: "42703", message: "column learning_path_courses.pass_required does not exist" }, 400);
      return json(world.steps.map((s) => ({
        path_id: PATH,
        course_id: s.course,
        step_number: s.n,
        release_at: s.releaseAt ?? null,
        courses: { id: s.course, title: TITLES[s.course], description: null, current_version_id: `v-${s.course}`, is_active: s.active !== false, pass_required: s.courseRule === true, ...(/courses\([^)]*\bshow_attempts_history\b/.test(select) ? { show_attempts_history: s.hidesAttempts !== true } : {}) },
        ...(stepRule ? { pass_required: s.stepRule ?? null } : {}),
      })));
    }
    case "/rest/v1/course_packages":
      return json(inList(q, "course_id").flatMap((id) => Array.from({ length: world.languages[id] ?? 1 }, () => ({ course_id: id }))));
    case "/rest/v1/course_versions":
      return json(world.steps.map((s) => ({ id: `v-${s.course}`, course_id: s.course, version_number: 1, manifest_type: "cmi5" })));
    case "/rest/v1/courses": {
      if (q.has("visibility")) return json(world.everyone.map((id) => ({ id })));
      const ids = inList(q, "id");
      const cfg = world.steps.filter((s) => ids.includes(s.course));
      if (q.get("pass_required") === "eq.true") return json(cfg.filter((s) => s.courseRule === true).map((s) => ({ id: s.course, pass_required: true })));
      const active = q.get("is_active") === "eq.true" ? cfg.filter((s) => s.active !== false) : cfg;
      return json(active.map((s) => ({ id: s.course, title: TITLES[s.course], description: null, current_version_id: `v-${s.course}`, updated_at: "2026-01-01T00:00:00Z", thumbnail_url: null, thumbnail_fit: null, thumbnail_pos_x: null, thumbnail_pos_y: null })));
    }
    case "/rest/v1/course_attempts": {
      const filtered = q.get("context_kind") === "neq.preview";
      if (world.no0107 && filtered) return json({ code: "42703", message: "column course_attempts.context_kind does not exist" }, 400);
      let rows = world.attempts;
      if (q.has("learning_path_id")) rows = rows.filter((r) => inList(q, "learning_path_id").includes(String(r.learning_path_id)));
      if (filtered) rows = rows.filter((r) => r.context_kind !== "preview");
      return json(world.no0107 ? rows.map(strip) : rows);
    }
    case "/rest/v1/attempt_requests":
      if (q.has("context_key")) {
        if (world.no0107) return json({ code: "42703", message: "column attempt_requests.context_key does not exist" }, 400);
        if (world.askedFails) return json(BOOM, 500);
        return json(world.asked.filter((r) => `eq.${r.context_key}` === q.get("context_key") && q.get("user_id") === `eq.${USER.id}`));
      }
      if (world.no0107 && select.includes("context_key")) return json({ code: "42703", message: "column attempt_requests.context_key does not exist" }, 400);
      return json(world.no0107 ? world.grants.map(strip) : world.grants);
    case "/rest/v1/learning_path_step_completions":
      return world.no0107 ? missingRelation("learning_path_step_completions") : json(world.facts);
    case "/rest/v1/learning_path_completions":
      return world.no0107 ? missingRelation("learning_path_completions") : json(world.completion ? [world.completion] : []);
    case "/rest/v1/v_path_enrollment_terms":
      return world.no0107 ? missingRelation("v_path_enrollment_terms") : json(world.terms ? [world.terms] : []);
    case "/rest/v1/course_assignments":
      return json(world.direct.map((d, i) => ({ id: `d${i}`, course_id: d.course, assignee_type: "user", user_id: USER.id, team_id: null, group_id: null, due_at: d.dueAt ?? null, release_at: d.releaseAt ?? null, assigned_at: "2026-01-01T00:00:00Z" })));
    case "/rest/v1/rpc/get_my_gamification":
      return json(null);
    case "/rest/v1/gamification_settings":
    case "/rest/v1/journey_enrollments":
    case "/rest/v1/team_members":
    case "/rest/v1/org_announcements":
    case "/rest/v1/dashboard_backgrounds":
      return json([]);
  }
  unmatched.push(`${method} ${p}`);
  return json([]);
};

const row = (id: string, course: string, outcome: "passed" | "failed" | "completed" | "open", day: number, o: Row = {}): Row => {
  const d = String(day).padStart(2, "0");
  const done = outcome !== "open";
  return {
    id, user_id: USER.id, course_version_id: `v-${course}`, status: outcome === "open" ? "in_progress" : outcome,
    completion_status: done ? "completed" : "in_progress", success_status: outcome === "passed" ? "passed" : outcome === "failed" ? "failed" : "unknown",
    score: outcome === "passed" ? 0.9 : outcome === "failed" ? 0.4 : outcome === "completed" ? 0.7 : null,
    started_at: `2026-02-${d}T09:00:00Z`, completed_at: done ? `2026-02-${d}T09:30:00Z` : null, is_revision: false,
    context_kind: "path", context_key: PKEY, learning_path_id: PATH, journey_enrollment_id: null, journey_day: null, journey_day_id: null, journey_version_id: null,
    progress_pct: null, ...o,
  };
};
const COMPLETED = [row("a1", C1, "passed", 1), row("a2", C2, "passed", 2), row("a3", C3, "passed", 3)];
const COMPLETION = { path_id: PATH, completed_at: "2026-02-04T00:00:00Z", path_score: 0.9 };
const IN_PROGRESS = [row("a1", C1, "passed", 1), row("a2", C2, "open", 2)];
const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/<!-- -->/g, "");

type El = { type: unknown; props: Record<string, unknown> };
const isEl = (x: unknown): x is El => typeof x === "object" && x !== null && "type" in x && "props" in x;
function elements(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) { for (const n of node) elements(n, out); return out; }
  if (!isEl(node)) return out;
  out.push(node);
  elements(node.props.children, out);
  return out;
}
function texts(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string" || typeof node === "number") { out.push(String(node)); return out; }
  if (Array.isArray(node)) { for (const n of node) texts(n, out); return out; }
  if (isEl(node)) texts(node.props.children, out);
  return out;
}

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  (process.env as Record<string, string>).NODE_ENV = "test";
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  const realError = console.error;
  globalThis.fetch = stub as typeof fetch;
  let logs: string[] = [];
  console.warn = (...a: unknown[]) => { logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")); };
  console.error = () => {};
  try {
    const pathPage = (await import("../../app/[org]/(learner)/paths/[pathId]/page")).default;
    const dashboard = (await import("../../app/[org]/(learner)/dashboard/page")).default;
    const redirectOf = (e: unknown): string => {
      const digest = (e as { digest?: unknown }).digest;
      if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT;")) throw e;
      return digest.split(";").slice(2, -2).join(";");
    };
    const openPath = async (w: Partial<World>, sp: Record<string, string> = {}) => {
      world = { ...fresh(), ...w };
      requests = []; logs = [];
      try {
        const tree = await pathPage({ params: Promise.resolve({ org: "acme", pathId: PATH }), searchParams: Promise.resolve(sp) });
        return { html: decode(renderToStaticMarkup(tree as ReactElement)), redirect: null as string | null, all: requests.length, events: logs.filter((l) => l.startsWith("{")).map((l) => (JSON.parse(l) as Row).event) };
      } catch (e) {
        return { html: "", redirect: redirectOf(e), all: requests.length, events: [] as unknown[] };
      }
    };
    const openDashboard = async (w: Partial<World>, sp: Record<string, string> = {}) => {
      world = { ...fresh(), ...w };
      requests = []; logs = [];
      const tree = await dashboard({ params: Promise.resolve({ org: "acme" }), searchParams: Promise.resolve(sp) });
      const grid = elements(tree).find((el) => typeof el.type === "function" && (el.type as { name?: string }).name === "DashboardGrid");
      const cards = ((grid?.props.cards ?? []) as Array<Record<string, unknown>>);
      return {
        tile: cards.find((c) => c.kind === "path") ?? null,
        courseCards: cards.filter((c) => c.kind !== "path").map((c) => c.course_id),
        card: (id: string) => cards.find((c) => c.kind !== "path" && c.course_id === id) ?? null,
        notice: elements(tree).some((el) => typeof el.type === "function" && (el.type as { name?: string }).name === "UnreadableNotice"),
        empty: elements(tree).some((el) => typeof el.type === "function" && (el.type as { name?: string }).name === "EmptyDashboard"),
        avg: elements(tree).find((el) => typeof el.type === "function" && (el.type as { name?: string }).name === "MotivationStrip")?.props.avgScore ?? null,
        text: texts(tree).join(" "),
        all: requests.length,
        events: logs.filter((l) => l.startsWith("{")).map((l) => (JSON.parse(l) as Row).event),
      };
    };
    const stepNumbers = (html: string) => [...html.matchAll(/Step (\d+)/g)].map((m) => Number(m[1]));
    const shownTitles = (html: string) => [C1, C2, C3].filter((c) => html.includes(TITLES[c])).map((c) => TITLES[c]);
    const HINT = "Finish the previous step to unlock";
    const CELEBRATION = "You finished this path";

    console.log("\n(a) the path page on the path rule");
    {
      const r = await openPath({ attempts: IN_PROGRESS });
      eq("in progress: every step shown, numbered 1 to 3, 1 / 3 done", [shownTitles(r.html), stepNumbers(r.html), r.html.includes("33% completed")], [[TITLES[C1], TITLES[C2], TITLES[C3]], [1, 2, 3], true]);
      eq("…step 2 resumes (its official row is open), step 3 is locked by it with the hint", [r.html.includes("Resume"), r.html.includes(`title="${HINT}"`)], [true, true]);
      eq("…no celebration, no end banner without a completion", [r.html.includes(CELEBRATION), r.html.includes("continue-end-banner")], [false, false]);
      const individual = await openPath({ attempts: [row("i1", C1, "passed", 1, { context_kind: "individual", context_key: "individual", learning_path_id: null })] });
      eq("an Individual completion of step 1 does not advance the path (only the path's own rows count)", individual.html.includes("0% completed"), true);
      const revision = await openPath({ attempts: [row("a1", C1, "passed", 1), row("r2", C2, "open", 2, { is_revision: true })] });
      eq("an open revision visit's row never marks a step in progress (step 2 reads Launch, not Resume)", [revision.html.includes("Resume"), revision.html.includes("Launch")], [false, true]);
      const d14 = await openPath({
        steps: [{ course: C1, n: 1, courseRule: true }, { course: C2, n: 2 }, { course: C3, n: 3 }],
        attempts: [row("a1", C1, "passed", 1), row("a2", C1, "failed", 3)],
        grants: [{ id: "g1", course_id: C1, used_attempt_id: "a2", used_at: "2026-02-02T10:00:00Z", expires_at: null, created_at: "2026-02-02T08:00:00Z", context_key: PKEY }],
      });
      eq("D14: passed, then a failed granted retake: done, with the label beside the latest result, and step 2 open",
        [d14.html.includes(PATH_STEP_LABEL_TEXT.passed_earlier), d14.html.includes("Score: 40%"), d14.html.includes(`/courses/${C2}/launch?lp=${PATH}`)], [true, true, true]);
      const fact = await openPath({
        steps: [{ course: C1, n: 1, stepRule: true }, { course: C2, n: 2 }, { course: C3, n: 3 }],
        attempts: [row("a1", C1, "completed", 1)],
        facts: [{ path_id: PATH, course_id: C1, done_at: "2026-02-01T10:00:00Z", rule_pass_required: false }],
      });
      eq("a step done by its stored fact under a rule tightened later: done, labelled, and step 2 open",
        [fact.html.includes(PATH_STEP_LABEL_TEXT.completed_under_earlier_rule), fact.html.includes(`/courses/${C2}/launch?lp=${PATH}`), fact.html.includes(HINT)], [true, true, true]);
      const noFact = await openPath({ steps: [{ course: C1, n: 1, stepRule: true }, { course: C2, n: 2 }, { course: C3, n: 3 }], attempts: [row("a1", C1, "completed", 1)] });
      eq("…the same rows without the fact: not done, no label, step 2 locked", [noFact.html.includes("Completed Under"), noFact.html.includes(`/courses/${C2}/launch?lp=${PATH}`)], [false, false]);
      const done = await openPath({ attempts: COMPLETED, completion: COMPLETION }, { end: "1" });
      eq("a completed path: the end banner and the celebration (the stored completion)", [done.html.includes("continue-end-banner"), done.html.includes(CELEBRATION)], [true, true]);
      const noRow = await openPath({ attempts: COMPLETED }, { end: "1" });
      eq("every step done but no completion row: 3 / 3, no end banner, no celebration (P2-Q1)",
        [noRow.html.includes("100% completed"), noRow.html.includes("continue-end-banner"), noRow.html.includes(CELEBRATION)], [true, false, false]);
      // Far-future dates, so the page's own clock never turns "Due" into "Overdue".
      const due = await openPath({ attempts: IN_PROGRESS, terms: { path_id: PATH, due_at: "2099-12-01T00:00:00Z", enrolled_at: "2026-01-01T00:00:00Z" }, assignmentDue: "2098-06-01T00:00:00Z" });
      eq("the due date is the terms' (decision A9), not the assignment row's", [due.html.includes("Due 2099-12-01"), due.html.includes("2098-06-01")], [true, false]);
      const terms = requests.filter((q) => q.path === "/rest/v1/v_path_enrollment_terms");
      eq("…read once on a service client, naming the organisation and the learner (ruling (a))",
        terms.map((q) => [q.apikey, q.query.get("organization_id"), q.query.get("user_id")]), [[SERVICE_KEY, "eq.o1", `eq.${USER.id}`]]);
      // requireOrgAccess's own profile check reads on its own service client (lib/auth/require-org-access.ts).
      eq("…every other read of the page on the learner's session",
        requests.filter((q) => q.path.startsWith("/rest/v1/") && !["/rest/v1/v_path_enrollment_terms", "/rest/v1/profiles"].includes(q.path) && q.apikey === SERVICE_KEY).map((q) => q.path), []);
      const random = await openPath({ sequence: "random" });
      eq("a random path: no step locked", [random.html.includes("Locked"), (random.html.match(/>Launch</g) ?? []).length], [false, 3]);
    }

    console.log("\n(g) \"View your answers\"");
    {
      const answers = (html: string) => [...html.matchAll(/<a [^>]*data-testid="step-answers"[^>]*>.*?<\/a>/g)].map(([a]) => [/href="([^"]+)"/.exec(a)?.[1], a.replace(/<[^>]+>/g, "").trim()]);
      const link = (course: string, id: string) => [`/acme/courses/${course}/attempts/${id}`, "View your answers"];
      const mustPass: StepCfg[] = [{ course: C1, n: 1 }, { course: C2, n: 2, courseRule: true }, { course: C3, n: 3 }];
      const failedStep = [row("a1", C1, "passed", 1), row("a2", C2, "failed", 2)];
      for (const no0107 of [false, true]) {
        const r = await openPath({ steps: mustPass, attempts: failedStep, no0107 });
        eq(`a done step and a must-pass step not passed: each its own attempt; none for the step not started${no0107 ? ", without 0107 too" : ""}`, answers(r.html), [link(C1, "a1"), link(C2, "a2")]);
      }
      const open = await openPath({ attempts: IN_PROGRESS });
      eq("a step in progress only: none", answers(open.html), [link(C1, "a1")]);
      const others = await openPath({ attempts: [
        row("a1", C1, "passed", 2), row("r1", C1, "completed", 4, { is_revision: true }),
        row("i1", C1, "passed", 1, { context_kind: "individual", context_key: "individual", learning_path_id: null }),
        row("i2", C2, "passed", 3, { context_kind: "individual", context_key: "individual", learning_path_id: null }),
      ] });
      eq("the attempt the path's result stands on, never a revision visit's or the Individual one", answers(others.html), [link(C1, "a1")]);
      const retake = await openPath({
        steps: mustPass, attempts: [...failedStep, row("a4", C2, "open", 5)],
        grants: [{ id: "g1", course_id: C2, used_attempt_id: "a4", used_at: "2026-02-04T10:00:00Z", expires_at: null, created_at: "2026-02-04T08:00:00Z", context_key: PKEY }],
      });
      eq("a granted retake running: still the finished one", answers(retake.html), [link(C1, "a1"), link(C2, "a2")]);
      const factOnly = await openPath({ facts: [{ path_id: PATH, course_id: C1, done_at: "2026-02-01T10:00:00Z", rule_pass_required: false }] });
      eq("a step done by its stored fact with no attempt: none", [factOnly.html.includes("33% completed"), answers(factOnly.html)], [true, []]);
      const hidden = await openPath({ steps: [{ ...mustPass[0], hidesAttempts: true }, mustPass[1], mustPass[2]], attempts: failedStep });
      eq("a course that hides its attempts: none on its step", answers(hidden.html), [link(C2, "a2")]);
      const unread = await openPath({ attempts: failedStep, failing: ["course_attempts"] });
      eq("an unreadable page: none", [unread.html.includes("path-progress-unreadable"), answers(unread.html)], [true, []]);
      const banner = await openPath({ steps: mustPass, attempts: failedStep }, { failed: "1" });
      eq("the banner after a step not passed points to the button below, not to the course page",
        [banner.html.includes("This module needs a pass to complete this step. You can ask for another attempt below."), banner.html.includes("from the course page")], [true, false]);
    }

    console.log("\n(h) another attempt on a step, in this path only (step 37)");
    {
      const mustPass: StepCfg[] = [{ course: C1, n: 1 }, { course: C2, n: 2, courseRule: true }, { course: C3, n: 3 }];
      const FAILED = [row("a1", C1, "passed", 1), row("a2", C2, "failed", 2)];
      const START = `/courses/${C2}/launch?lp=${PATH}`;
      const BUTTON = "Request another attempt", UNDER = "Your request for another attempt is under review.", GRANTED = "You've been granted another attempt. Launch the course to start fresh";
      const DECLINED = "A previous attempt request was declined.", RUNNING = "Official retake in progress", GO = "Start granted attempt";
      const LEAD = "This module needs a pass to complete this step.", ASK = " You can ask for another attempt below.", ADMIN = " To try again, contact your administrator.";
      const count = (html: string, s: string) => html.split(s).length - 1;
      /** What the page says about another attempt; the banner's second sentence. */
      const says = (html: string) => [BUTTON, UNDER, GRANTED, DECLINED, RUNNING, GO, "Not passed"].filter((s) => html.includes(s));
      const banner = (html: string) => (!html.includes(LEAD) ? "no banner" : html.includes(LEAD + ASK) ? "ask" : html.includes(LEAD + ADMIN) ? "administrator" : "lead only");
      const asked = (status: string, o: Row = {}): Row => ({ course_id: C2, status, decision_note: null, context_key: PKEY, ...o });
      const grant = (o: Row = {}): Row => ({ id: "g1", course_id: C2, used_attempt_id: null, used_at: null, expires_at: null, created_at: "2026-02-04T08:00:00Z", context_key: PKEY, ...o });
      const see = async (w: Partial<World>) => {
        const r = await openPath({ steps: mustPass, attempts: FAILED, ...w }, { failed: "1" });
        return { says: says(r.html), banner: banner(r.html), html: r.html, events: r.events, all: r.all, reads: requests.filter((q) => q.path === "/rest/v1/attempt_requests" && q.query.has("context_key")) };
      };

      const ask = await see({});
      eq("not passed, nothing asked: the button, once, and the banner points to it", [ask.says, count(ask.html, BUTTON), ask.banner], [[BUTTON, "Not passed"], 1, "ask"]);
      eq("…for this step's course, in this path", [...ask.html.matchAll(/data-asks="([^"]+)"/g)].map((m) => m[1]), [`${C2} in ${PATH}`]);
      eq("…from one read of the learner's own requests in this path, on their session, no fallback",
        ask.reads.map((q) => [q.query.get("user_id"), q.query.get("context_key"), q.apikey === SERVICE_KEY]), [[`eq.${USER.id}`, `eq.${PKEY}`, false]]);
      const pending = await see({ asked: [asked("rejected"), asked("pending")] });
      eq("a request under review: its line, no button; the banner sends the learner nowhere else", [pending.says, pending.banner], [[UNDER, "Not passed"], "lead only"]);
      const declined = await see({ asked: [asked("rejected", { decision_note: "Read chapter 2 first" }), asked("approved")] });
      eq("the newest request declined: its line and note, and the button again", [declined.says, declined.html.includes("Note: Read chapter 2 first"), declined.banner], [[BUTTON, DECLINED, "Not passed"], true, "ask"]);
      const older = await see({ asked: [asked("approved"), asked("rejected")] });
      eq("…an older declined one says nothing", older.says, [BUTTON, "Not passed"]);
      const elsewhere = await see({ asked: [asked("pending", { context_key: "individual" }), asked("pending", { context_key: "path:other" })] });
      eq("a request under review for the course on its own or in another path is not this step's", elsewhere.says, [BUTTON, "Not passed"]);
      const other = await see({ asked: [asked("pending", { course_id: C1 })] });
      eq("…nor one on another step", other.says, [BUTTON, "Not passed"]);

      const granted = await see({ grants: [grant({ expires_at: "2099-12-01T12:00:00Z" })] });
      eq("granted: the course page's line with its date, the step starts the granted attempt in the path, no button, no read more",
        [granted.says, granted.html.includes(`Use it before <strong>${new Date("2099-12-01T12:00:00Z").toLocaleDateString()}</strong>`), new RegExp(`href="[^"]*${START.replace("?", "\\?")}"[^>]*>(?:(?!</a>).)*${GO}`).test(granted.html), granted.banner, granted.reads.length],
        [[GRANTED, GO, "Not passed"], true, true, "lead only", 0]);
      const wrong = await see({ grants: [grant({ context_key: "individual" })] });
      eq("a grant for the course on its own is not this step's: the learner may ask here", wrong.says, [BUTTON, "Not passed"]);
      const expired = await see({ grants: [grant({ expires_at: "2026-02-05T00:00:00Z" })] });
      eq("an expired grant: the learner may ask again", expired.says, [BUTTON, "Not passed"]);
      const running = await see({ attempts: [...FAILED, row("a4", C2, "open", 5)], grants: [grant({ used_attempt_id: "a4", used_at: "2026-02-05T09:00:00Z" })] });
      eq("a granted retake running: resumed in the path, no button, no read more", [running.says, running.html.includes("Resume"), running.html.includes(START), running.banner, running.reads.length], [[RUNNING], true, true, "lead only", 0]);

      // D14: passed, then a failed granted retake. The step stays done.
      const D14 = { attempts: [row("a1", C1, "passed", 1), row("a2", C2, "passed", 2), row("a3", C2, "failed", 4)], grants: [grant({ used_attempt_id: "a3", used_at: "2026-02-04T09:00:00Z" })] };
      const d14 = await see(D14);
      eq("a done step whose granted retake failed: done, and the learner may ask; the banner does not point to a step that needs no pass",
        [d14.says, d14.html.includes("67% completed"), d14.html.includes("View details"), d14.banner], [[BUTTON], true, true, "administrator"]);
      const again = await see({ ...D14, grants: [...D14.grants, grant({ id: "g2" })] });
      eq("…granted again: started from the path, not from the course page", [again.says, again.html.includes(START), again.html.includes("67% completed")], [[GRANTED, GO], true, true]);
      const live = await see({ attempts: [...D14.attempts, row("a5", C2, "open", 6)], grants: [...D14.grants, grant({ id: "g2", used_attempt_id: "a5", used_at: "2026-02-06T09:00:00Z" })] });
      eq("…running: resumed from the path", [live.says, live.html.includes(START), live.html.includes("Resume")], [[RUNNING], true, true]);

      const passed = await see({ attempts: IN_PROGRESS });
      eq("a step passed or in progress: nothing to ask", [passed.says, passed.reads.length], [[], 0]);
      const noVerdict = await see({ attempts: [row("a1", C1, "passed", 1), row("a2", C2, "completed", 2)] });
      eq("a must-pass step completed with no verdict: no button (only after a failed result), the banner names the administrator", [noVerdict.says, noVerdict.banner], [[], "administrator"]);
      const locked = await see({ attempts: [row("a2", C2, "failed", 2)] });
      eq("a failed step behind a locked one: nothing until it can be started, and no read of requests", [locked.says, locked.reads.length], [[], 0]);

      const viewOnly = await see({ viewOnly: true });
      eq("a view-only entry: no button and no read of requests; the banner as before", [viewOnly.says, viewOnly.banner, viewOnly.reads.length], [["Not passed"], "administrator", 0]);
      const viewGranted = await see({ viewOnly: true, grants: [grant()] });
      eq("…nor a granted attempt to start", viewGranted.says, ["Not passed"]);
      const unread = await see({ failing: ["course_attempts"] });
      eq("an unreadable page: no button, and no read of requests", [unread.says, unread.html.includes("path-progress-unreadable"), unread.reads.length], [[], true, 0]);
      const askedFails = await see({ askedFails: true });
      eq("the requests unreadable: no button, the page as before, one log line", [askedFails.says, askedFails.banner, askedFails.html.includes("33% completed"), askedFails.events], [["Not passed"], "administrator", true, ["path_requests_unreadable"]]);
      const old = await see({ no0107: true });
      eq("a database without 0107: no button (its route answers that it is not available yet), and no log line: a known state", [old.says, old.banner, old.events], [["Not passed"], "administrator", []]);

      // The dialog opens in a browser: what it sends and says is read from the source.
      const button = readFileSync("app/[org]/(learner)/courses/[courseId]/request-attempt-button.tsx", "utf8");
      const course = readFileSync("app/[org]/(learner)/courses/[courseId]/page.tsx", "utf8");
      eq("the button sends its product on every request; the dialog says a path's request is for the path only; the course page's button is the course on its own", [
        /body: JSON\.stringify\(\{ orgSlug, courseId, reason: trimmed, context: wireContextFor\(pathId\) \}\)/.test(button),
        /\{pathId && <p [^>]*>This request is for this Learning Path only\.<\/p>\}/.test(button),
        /<RequestAttemptButton [^>]*pathId/.test(course),
      ], [true, true, false]);

      const noneFailed = await openPath({ steps: mustPass, attempts: IN_PROGRESS });
      const twoFailed = await see({ sequence: "random", steps: mustPass.map((s) => ({ ...s, courseRule: true })), attempts: [row("a1", C1, "failed", 1), row("a2", C2, "failed", 2), row("a3", C3, "failed", 3)] });
      eq("one read more when a step can ask, the same for one and for three; without 0107: 19", [noneFailed.all, ask.all, twoFailed.all, count(twoFailed.html, BUTTON), old.all], [15, 16, 16, 3, 19]);
    }

    console.log("\n(b) O5-d and P2-Q1 on the path page");
    {
      const hidden = [{ course: C1, n: 1 }, { course: C2, n: 2, active: false }, { course: C3, n: 3 }];
      const completedHidden = await openPath({ steps: hidden, attempts: COMPLETED, completion: COMPLETION });
      eq("the course inactive, a completed learner: the step left out (no row, no name, no link), the rest numbered 1 and 2, 2 / 2, still completed",
        [shownTitles(completedHidden.html), stepNumbers(completedHidden.html), completedHidden.html.includes(`/courses/${C2}`), completedHidden.html.includes("100% completed"), completedHidden.html.includes(CELEBRATION)],
        [[TITLES[C1], TITLES[C3]], [1, 2], false, true, true]);
      const progressHidden = await openPath({ steps: hidden, attempts: IN_PROGRESS });
      eq("the course inactive, an in-progress learner: the step left out; the next shown step reads Locked with no reason; 1 / 2",
        [shownTitles(progressHidden.html), progressHidden.html.includes("Locked"), progressHidden.html.includes(HINT), progressHidden.html.includes("50% completed"), progressHidden.html.includes(`/courses/${C2}`)],
        [[TITLES[C1], TITLES[C3]], true, false, true, false]);
      const lastHidden = await openPath({ steps: [{ course: C1, n: 1 }, { course: C2, n: 2 }, { course: C3, n: 3, active: false }], attempts: [row("a1", C1, "passed", 1), row("a2", C2, "passed", 2)] }, { end: "1" });
      eq("a hidden last step, every shown step done: 2 / 2 and not completed (no end banner, no celebration, nothing to press)",
        [lastHidden.html.includes("100% completed"), lastHidden.html.includes(CELEBRATION), lastHidden.html.includes("continue-end-banner"), lastHidden.html.includes("/launch?lp=")], [true, false, false, false]);
      const reactivated = await openPath({ steps: STEPS, attempts: [row("a1", C1, "passed", 1), row("a2", C2, "passed", 2)] });
      eq("reactivated: the step back in its place with its saved state, numbered 1 to 3", [shownTitles(reactivated.html), stepNumbers(reactivated.html), reactivated.html.includes("67% completed")],
        [[TITLES[C1], TITLES[C2], TITLES[C3]], [1, 2, 3], true]);
      for (const [who, rows, completion] of [["a completed learner", COMPLETED, COMPLETION], ["an in-progress learner", IN_PROGRESS, null]] as Array<[string, Row[], Row | null]>) {
        const inactive = await openPath({ pathActive: false, attempts: rows, completion });
        eq(`the path inactive, ${who}: the dashboard, and no step or progress read`,
          [inactive.redirect, requests.some((q) => q.path === "/rest/v1/learning_path_courses" || q.path === "/rest/v1/course_attempts")], ["/acme/dashboard", false]);
      }
      const allHidden = await openPath({ steps: STEPS.map((s) => ({ ...s, active: false })), attempts: COMPLETED });
      eq("every step hidden: the path's name and no steps", [allHidden.html.includes("Onboarding Path"), shownTitles(allHidden.html), allHidden.html.includes("Step 1")], [true, [], false]);
    }

    console.log("\n(c) the dashboard tile");
    {
      const all = await openDashboard({ attempts: IN_PROGRESS, terms: { path_id: PATH, due_at: "2026-12-01T00:00:00Z", enrolled_at: null } });
      eq("in progress: 1 of 3, in progress, the terms' due date", [all.tile?.progressDone, all.tile?.progressTotal, all.tile?.status, all.tile?.dueAt], [1, 3, "in_progress", "2026-12-01T00:00:00Z"]);
      const hidden = [{ course: C1, n: 1 }, { course: C2, n: 2, active: false }, { course: C3, n: 3 }];
      for (const [who, rows, completion, want] of [
        ["a completed learner", COMPLETED, COMPLETION, [2, 2, "completed"]],
        ["an in-progress learner", IN_PROGRESS, null, [1, 2, "in_progress"]],
      ] as Array<[string, Row[], Row | null, unknown[]]>) {
        const d = await openDashboard({ steps: hidden, attempts: rows, completion });
        eq(`the course inactive, ${who}: the tile counts the shown steps only`, [d.tile?.progressDone, d.tile?.progressTotal, d.tile?.status], want);
        eq(`…no card for the inactive course (${who})`, d.courseCards.includes(C2), false);
        const off = await openDashboard({ pathActive: false, attempts: rows, completion });
        eq(`the path inactive, ${who}: no tile, and no card from that path`, [off.tile, off.courseCards], [null, []]);
      }
      const noRow = await openDashboard({ steps: [{ course: C1, n: 1 }, { course: C2, n: 2 }, { course: C3, n: 3, active: false }], attempts: [row("a1", C1, "passed", 1), row("a2", C2, "passed", 2)] });
      eq("every shown step done, a hidden step, no completion row: 2 of 2 and still in progress (P2-Q1)", [noRow.tile?.progressDone, noRow.tile?.progressTotal, noRow.tile?.status], [2, 2, "in_progress"]);
      const allHidden = await openDashboard({ steps: STEPS.map((s) => ({ ...s, active: false })), attempts: COMPLETED, completion: COMPLETION });
      eq("every step hidden: the path is left off the dashboard", allHidden.tile, null);
      const fresh0 = await openDashboard({});
      eq("not started: 0 of 3, not started", [fresh0.tile?.progressDone, fresh0.tile?.status], [0, "not_started"]);
      const lockedHidden = await openDashboard({ steps: hidden, attempts: [row("a1", C1, "passed", 1)] }, { locked: C3 });
      eq("?locked= on a step held back only by a hidden step: a line that names nothing",
        [lockedHidden.text.includes("That course is not open yet."), lockedHidden.text.includes("Finish the earlier steps first.")], [true, false]);
      const lockedShown = await openDashboard({ attempts: [row("a1", C1, "passed", 1)] }, { locked: C3 });
      eq("…held back by a shown step that is not done: \"Finish the earlier steps first.\"",
        [lockedShown.text.includes("Finish the earlier steps first."), lockedShown.text.includes("That course is not open yet.")], [true, false]);
    }

    console.log("\n(c2) the dashboard's course cards: the course on its own only (ADR 0024 step 42)");
    {
      const own = (id: string, course: string, outcome: "passed" | "failed" | "completed" | "open", day: number, o: Row = {}) =>
        row(id, course, outcome, day, { context_kind: "individual", context_key: "individual", learning_path_id: null, ...o });
      const states = (d: Awaited<ReturnType<typeof openDashboard>>, id: string) => [d.card(id)?.status ?? "no card", d.card(id)?.bestScore ?? null];
      const pathOnly = await openDashboard({ attempts: COMPLETED });
      eq("held only inside the path: the path's tile and no course card", [pathOnly.tile?.progressDone, pathOnly.courseCards, pathOnly.notice], [3, [], false]);
      const both = await openDashboard({ attempts: COMPLETED, direct: [{ course: C1 }] });
      eq("passed in the path and held on its own too: the own card reads \"Not started\", with the path's name", [both.courseCards, states(both, C1), both.card(C1)?.pathName], [[C1], ["not_started", null], "Onboarding Path"]);
      eq("…and the average score takes no path score", both.avg, null);
      const reverse = await openDashboard({ attempts: [own("i1", C1, "passed", 5)], direct: [{ course: C1 }] });
      eq("passed on its own: the card reads passed with its score, the path's tile 0 of 3", [states(reverse, C1), reverse.tile?.progressDone, reverse.avg], [["passed", 0.9], 0, 0.9]);
      for (const [who, rows, completion] of [["completed", COMPLETED, COMPLETION], ["in progress", IN_PROGRESS, null]] as Array<[string, Row[], Row | null]>) {
        const off = await openDashboard({ pathActive: false, attempts: rows, completion, direct: [{ course: C1 }] });
        eq(`${who} only inside a path that is now inactive, held on its own too: no tile, and the card reads "Not started"`, [off.tile, off.courseCards, states(off, C1)], [null, [C1], ["not_started", null]]);
      }
      const undivided = await openDashboard({ no0107: true, pathActive: false, attempts: COMPLETED, direct: [{ course: C1 }] });
      eq("…without 0107 the rows are not divided: the card reads passed, as today", states(undivided, C1), ["passed", 0.9]);
      const everyone = await openDashboard({ everyone: [C1], attempts: COMPLETED, steps: [{ course: C1, n: 1, releaseAt: "2999-01-01T00:00:00Z" }, { course: C2, n: 2 }] });
      eq("an \"Everyone\" course in the path: its own card (every member holds it), Individual status, not held back by the step's date",
        [everyone.courseCards, states(everyone, C1), everyone.card(C1)?.releaseAt], [[C1], ["not_started", null], null]);
      const grant = { id: "g1", course_id: C1, used_attempt_id: null, used_at: null, expires_at: null, created_at: "2026-02-02T08:00:00Z" };
      const granted = await openDashboard({ attempts: [own("i1", C1, "failed", 1)], direct: [{ course: C1 }], grants: [{ ...grant, context_key: "individual" }] });
      const pathGrant = await openDashboard({ attempts: [own("i1", C1, "failed", 1)], direct: [{ course: C1 }], grants: [{ ...grant, context_key: PKEY }] });
      eq("an extra attempt granted for the course shows on the card; one granted inside the path does not", [granted.card(C1)?.attemptGranted, pathGrant.card(C1)?.attemptGranted], [true, false]);
      const retake = await openDashboard({
        attempts: [own("i1", C1, "passed", 1), own("i2", C1, "open", 3, { progress_pct: 40 })], direct: [{ course: C1 }],
        grants: [{ ...grant, used_attempt_id: "i2", used_at: "2026-02-03T08:00:00Z", context_key: "individual" }],
      });
      eq("while a granted retake runs the card reads in progress with the retake's percent, never review only",
        [retake.card(C1)?.status, retake.card(C1)?.progressPct, retake.card(C1)?.retakeRunning, retake.card(C1)?.attemptGranted], ["in_progress", 40, true, false]);
      const late = { course: C1, dueAt: "2026-01-05T00:00:00Z" };
      const overdue = await openDashboard({ attempts: COMPLETED, direct: [late] });
      const ontime = await openDashboard({ attempts: [own("i1", C1, "passed", 1)], direct: [late] });
      eq("a direct deadline is met by the course's own result, not by the path's", [overdue.text.includes("Urgent: Course Overdue"), ontime.text.includes("Urgent: Course Overdue")], [true, false]);
      const FUTURE = "2999-05-01T00:00:00Z";
      const held = await openDashboard({ everyone: [C1], direct: [{ course: C1, releaseAt: FUTURE }] }, { upcoming: C1 });
      eq("P2-Q2: the learner's own future date holds an \"Everyone\" course back, and the notice can name it", [held.card(C1)?.status, held.card(C1)?.releaseAt, held.text.includes("it unlocks")], ["upcoming", FUTURE, true]);
      for (const t of ["course_attempts", "course_versions", "attempt_requests"]) {
        const f = await openDashboard({ attempts: [own("i1", C1, "passed", 1)], direct: [late], failing: [t] });
        eq(`${t} unreadable: the card names no status, nothing is called late, the page says so`,
          [f.card(C1)?.status, f.text.includes("Urgent"), f.notice, f.events.includes("course_results_unreadable")], ["unreadable", false, true, true]);
      }
    }

    console.log("\n(d) failed reads and a database without 0107");
    {
      for (const t of ["learning_path_step_completions", "learning_path_completions", "v_path_enrollment_terms", "attempt_requests", "learning_path_courses"]) {
        const r = await openPath({ attempts: IN_PROGRESS, failing: [t] });
        eq(`the path page, ${t} unreadable: the notice, no step shown, one log line`,
          [r.html.includes("path-progress-unreadable"), shownTitles(r.html), r.html.includes("Locked"), r.events], [true, [], false, ["path_progress_unreadable"]]);
      }
      const rowsFail = await openPath({ attempts: IN_PROGRESS, failing: ["course_attempts"] });
      eq("…the path rows unreadable: the notice", rowsFail.html.includes("path-progress-unreadable"), true);
      for (const t of ["learning_path_step_completions", "learning_path_completions", "v_path_enrollment_terms", "attempt_requests"]) {
        const d = await openDashboard({ attempts: IN_PROGRESS, failing: [t] });
        eq(`the dashboard, ${t} unreadable: the tile left out, the page says something is missing, the path logged`,
          [d.tile, d.courseCards, d.notice, d.empty, d.events.filter((e) => e === "path_progress_unreadable").length], [null, [], true, false, 1]);
      }
      for (const t of ["learning_path_courses", "learning_path_assignments", "learning_paths", "course_assignments", "courses"]) {
        const d = await openDashboard({ attempts: IN_PROGRESS, failing: [t] });
        eq(`the dashboard, ${t} unreadable: never "nothing assigned"`, [d.notice, d.empty], [true, false]);
      }
      const nothing = await openDashboard({ steps: [] });
      eq("…every read good and nothing held: the empty page, no notice", [nothing.notice, nothing.empty], [false, true]);
      const old = await openPath({ no0107: true, attempts: COMPLETED, assignmentDue: "2099-12-01T00:00:00Z" }, { end: "1" });
      eq("the path page without 0107: today's path-tagged rows read every step done; the completion and the terms read as none (never completed, no due date)",
        [old.html.includes("100% completed"), old.html.includes(CELEBRATION), old.html.includes("continue-end-banner"), old.html.includes("Due "), old.html.includes("path-progress-unreadable")],
        [true, false, false, false, false]);
      const oldProgress = await openPath({ no0107: true, attempts: [...IN_PROGRESS, row("i3", C3, "passed", 4, { context_kind: "individual", context_key: "individual", learning_path_id: null })] });
      eq("…a row without a path tag counts for no step there", oldProgress.html.includes("33% completed"), true);
      const oldDash = await openDashboard({ no0107: true, attempts: COMPLETED });
      eq("the dashboard without 0107: 3 of 3 and in progress (no completion row can be read)", [oldDash.tile?.progressDone, oldDash.tile?.status, oldDash.tile?.dueAt], [3, "in_progress", null]);
    }

    console.log("\n(e) the request counts (in the page; requireOrgAccess included, no layout, no middleware)");
    {
      const three = await openPath({ attempts: IN_PROGRESS });
      const six = await openPath({ steps: [...STEPS, { course: "55555555-5555-4555-8555-555555555555", n: 4 }, { course: "66666666-6666-4666-8666-666666666666", n: 5 }, { course: "77777777-7777-4777-8777-777777777777", n: 6 }], attempts: IN_PROGRESS });
      // P2-9 adds one read of the launchable steps' active packages ("Change language").
      eq("the path page with 0107: 15, the same for 3 and for 6 steps (14 before P2-9, 13 before P2-7, measured on 8e9c966 with this stub)", [three.all, six.all], [15, 15]);
      const old = await openPath({ no0107: true, attempts: IN_PROGRESS });
      eq("…without 0107: 18 (the step read, the rows read and the grants read fall back once each)", old.all, 18);
      const none = await openPath({ attempts: COMPLETED, completion: COMPLETION });
      eq("…a path with no step to launch makes no packages read: 14", [none.all, requests.filter((r) => r.path === "/rest/v1/course_packages").length], [14, 0]);
      const dash = await openDashboard({ attempts: IN_PROGRESS });
      // Phase 6: the scoring-rule call is gone (one rule for every course since ADR 0014 step 9).
      // P2-7 adds the facts, the completion and the terms reads (3); the grants read replaces the course
      // cards' fail-soft one and the path rows come from the attempts the page already reads (0 more).
      eq("the dashboard with one path: 25 with 0107 (26 before phase 6, 23 before P2-7, measured on 8e9c966 with this stub)", dash.all, 25);
      const dashOld = await openDashboard({ no0107: true, attempts: IN_PROGRESS });
      eq("…without 0107: 27 (the step read and the grants read fall back once each)", dashOld.all, 27);
    }
    console.log("\n(f) P2-9: \"Change language\" on a step the learner can launch, in the path's context");
    {
      const LINK = `/acme/courses/${C2}/launch?lp=${PATH}&switch=choose`;
      const two = await openPath({ attempts: IN_PROGRESS, languages: { [C1]: 2, [C2]: 2, [C3]: 2 } });
      eq("step 2 (in progress) offers it, linked to the launch's picker in the path's context; step 1 (done) and step 3 (locked) do not",
        [two.html.includes(LINK), (two.html.match(/data-testid="step-change-language"/g) ?? []).length, two.html.includes(`/courses/${C1}/launch?lp=${PATH}&switch=`), two.html.includes(`/courses/${C3}/launch?lp=${PATH}&switch=`)],
        [true, 1, false, false]);
      const pk = requests.filter((r) => r.path === "/rest/v1/course_packages");
      eq("…one packages read, for the launchable step's course, active packages only, on the learner's session",
        [pk.length, inList(pk[0]?.query ?? new URLSearchParams(), "course_id"), pk[0]?.query.get("is_active"), pk[0]?.apikey === SERVICE_KEY], [1, [C2], "eq.true", false]);
      const one = await openPath({ attempts: IN_PROGRESS });
      eq("one active language: no link", one.html.includes('data-testid="step-change-language"'), false);
      const random = await openPath({ sequence: "random", attempts: IN_PROGRESS, languages: { [C2]: 2, [C3]: 3 } });
      eq("random order: every step not done offers it (steps 2 and 3)", (random.html.match(/data-testid="step-change-language"/g) ?? []).length, 2);
      const failed = await openPath({ attempts: IN_PROGRESS, languages: { [C2]: 2 }, failing: ["course_packages"] });
      eq("a failed packages read: no link, the steps shown as before, one log line",
        [failed.html.includes('data-testid="step-change-language"'), failed.html.includes("Bravo Module"), failed.html.includes("path-progress-unreadable"), failed.events], [false, true, false, ["path_languages_unreadable"]]);
    }
    eq("the stub answered every request the pages made", unmatched, []);
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
    console.error = realError;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
