/**
 * The learner's course page as the course on its own (ADR 0024 step 42, phase
 * 6): the real page, requireOrgAccess and access check included, under a
 * stubbed fetch and rendered to text.
 *
 *   (a) the accepted words for each state, from Individual rows and grants;
 *   (b) a path's rows, grants and requests change nothing here;
 *   (c) the lines and the chooser, from launch_context: who sees which, the
 *       links, the names, the step number the path's page shows;
 *   (d) access: the call's arguments are the session's and the organisation's
 *       whatever the address says; a forged ?choose=1 adds nothing; an
 *       impersonating or not-enrolled viewer gets no Start and no call;
 *   (e) not released yet: the date and no Start;
 *   (f) failed reads, and a database without 0107: no line, no chooser, no
 *       throw, and no link to an attempt the attempt page would close;
 *   (g) the number of requests.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/course-page-products.test.ts   (or npm run test:unit)
 */
import Module from "node:module";
import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
const SUPABASE = "http://stub.supabase.test";
const SERVICE_KEY = "stub-service-key";
const ORG = "0a000000-0000-4000-8000-000000000001";
const COURSE = "0c000000-0000-4000-8000-000000000001";
const OTHER = "0c000000-0000-4000-8000-000000000002";
const P1 = "0d000000-0000-4000-8000-000000000001";
const P2 = "0d000000-0000-4000-8000-000000000002";
const ENR = "0e000000-0000-4000-8000-000000000001";
const DAY = "0f000000-0000-4000-8000-000000000001";
const DAY1 = "0f000000-0000-4000-8000-000000000002";
const USER = { id: "02000000-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated", email: "learner@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: USER });
const FUTURE = "2999-01-01T00:00:00Z";
const CONTEXT = ["context_kind", "context_key"];

(globalThis as { React?: unknown }).React = React;
type World = {
  role: "user" | "admin" | "data_analyst";
  impersonating: boolean;
  visibility: "private" | "org_public";
  /** The learner's own direct assignment: its release date, or none. */
  direct: { releaseAt: string | null } | null;
  /** Paths the learner is on that hold the course, with the course's step number. */
  onPaths: Array<{ id: string; step: number; releaseAt?: string | null }>;
  /** launch_context's other holders. */
  days: Array<{ enrollment_id: string; day_id: string | null; day_number: number; credited: boolean }>;
  pathNames: Record<string, string>;
  /** Paths the names read does not answer: not active, or not readable. */
  hiddenPaths: string[];
  /** Step numbers of P1 whose course is inactive. */
  inactiveSteps: number[];
  attempts: Row[];
  requests: Row[];
  languages: number;
  /** Held only through a journey day, with a course assignment of a Custom Group the learner is not in. */
  viaJourney: boolean;
  no0107: boolean;
  failing: string[];
};
const fresh = (): World => ({
  role: "user", impersonating: false, visibility: "private", direct: { releaseAt: null }, onPaths: [], days: [], pathNames: { [P1]: "Onboarding", [P2]: "Safety" },
  hiddenPaths: [], inactiveSteps: [], attempts: [], requests: [], languages: 1, viaJourney: false, no0107: false, failing: [],
});
let world = fresh();
type Req = { method: string; table: string; query: URLSearchParams; body: Row | null; service: boolean };
let requests: Req[] = [];
const unmatched: string[] = [];

const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }], get: () => undefined, set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  const real = load.call(this, request, ...rest);
  if (request === "next/navigation") return { ...(real as Row), useRouter: () => ({ push() {}, replace() {}, refresh() {} }) };
  if (request === "@/lib/auth/require-org-access") {
    const gate = real as { requireOrgAccess: (slug: string) => Promise<Row> };
    return { ...gate, requireOrgAccess: async (slug: string) => ({ ...(await gate.requireOrgAccess(slug)), ...(world.impersonating ? { impersonation: { reason: "stub" } } : {}) }) };
  }
  return real;
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const strip = (r: Row) => Object.fromEntries(Object.entries(r).filter(([k]) => !CONTEXT.includes(k)));
const missingColumn = (c: string) => json({ code: "42703", message: `column ${c} does not exist` }, 400);
const facts = () => ({
  v: 1,
  member: { active: true },
  course: {
    found: true, is_active: true, visibility: world.visibility,
    individual: { enrolled: world.direct !== null && world.direct.releaseAt === null, upcoming_at: world.direct?.releaseAt ?? null },
  },
  path: null, journey: null, run: null,
  holders: { paths: world.onPaths.map((p) => ({ path_id: p.id, step_number: p.step })), journey_days: world.days },
});

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const q = url.searchParams;
  const select = q.get("select") ?? "";
  const table = url.pathname.replace("/rest/v1/", "");
  const key = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get("apikey");
  requests.push({ method, table, query: q, body: typeof init?.body === "string" ? (JSON.parse(init.body) as Row) : null, service: key === SERVICE_KEY });
  if (world.failing.includes(table)) return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
  switch (table) {
    case "/auth/v1/user": return json(USER);
    case "profiles": return json([{ must_change_password: false }]);
    case "organizations": return json([{ id: ORG, name: "Acme", slug: "acme", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null }]);
    case "organization_members": return json([{ role: world.role, status: "active" }]);
    case "courses":
      if (q.get("pass_required") === "eq.true") return json([]);
      return json([{ id: COURSE, organization_id: ORG, title: "Alpha Module", description: "", is_active: true, visibility: world.visibility, current_version_id: "v1", show_attempts_history: true, thumbnail_url: null }]);
    case "course_versions": return json([{ id: "v1", course_id: COURSE, version_number: 1, manifest_type: "cmi5", launch_url: "index.html", manifest_data: {}, uploaded_at: "2026-01-01T00:00:00Z", package_id: "k0" }]);
    case "course_packages": return json(Array.from({ length: world.languages }, (_, i) => ({ id: `k${i}`, language: ["en", "hi"][i], display_name: ["English", "Hindi"][i], is_active: true, current_version_id: i === 0 ? "v1" : null })));
    case "course_language_preferences": return json([]);
    case "team_members": return json([]);
    case "org_groups": return json([{ id: "g1", organization_id: ORG, group_type: "static", rules: {}, is_active: true }, { id: "g2", organization_id: ORG, group_type: "dynamic", rules: { cities: ["Elsewhere"] }, is_active: true }]);
    case "org_group_members": return json([]);
    case "gamification_settings": return json([{ timezone: "Asia/Kolkata" }]);
    case "journey_day_progress": return json([{ enrollment_id: ENR, day_number: 1, course_id: OTHER, day_id: DAY1 }]);
    // The course's day is not the open one: the learner's started attempt grants it, the last thing the access check asks.
    case "journey_versions": return json([{ id: "jv1", day_ids: { "1": DAY1, "3": DAY }, days_total: 3, count_sundays: true, unlock_mode: "progress", days: [{ day: 1, course_id: OTHER }, { day: 2, course_id: OTHER }, { day: 3, course_id: COURSE }] }]);
    case "course_assignments":
      if (world.viaJourney) return json([{ assignee_type: "group", user_id: null, team_id: null, group_id: "g1", release_at: null }]);
      return json(world.direct ? [{ assignee_type: "user", user_id: USER.id, team_id: null, group_id: null, release_at: world.direct.releaseAt }] : []);
    case "learning_path_courses":
      return json(world.onPaths.map((p) => ({ path_id: p.id, step_number: p.step, release_at: p.releaseAt ?? null, learning_paths: { id: p.id, is_active: true, visibility: "private", organization_id: ORG, sequence_mode: "strict" } })));
    case "learning_path_assignments": return json(world.onPaths.map((p) => ({ path_id: p.id, assignee_type: "user", user_id: USER.id, team_id: null, group_id: null })));
    case "learning_paths": {
      const ids = (q.get("id") ?? "").replace(/^in\.\(|\)$/g, "").split(",");
      return json(ids.filter((id) => !world.hiddenPaths.includes(id) && world.pathNames[id]).map((id) => ({
        id, name: world.pathNames[id],
        learning_path_courses: [1, 2, 3, 4].map((n) => ({ step_number: n, courses: { is_active: !(id === P1 && world.inactiveSteps.includes(n)) } })),
      })));
    }
    case "journey_enrollments": return json(world.viaJourney ? [{ id: ENR, version_id: "jv1", start_date: "2026-01-05", status: "active", journey_programs: { is_active: true } }] : []);
    case "course_attempts":
      if (q.has("journey_enrollment_id")) return json(world.viaJourney ? [{ id: "j1" }] : []);
      if (world.no0107 && q.has("context_kind")) return missingColumn("course_attempts.context_kind");
      return json([...(world.no0107 ? world.attempts.map(strip) : world.attempts)].sort((a, b) => (String(a.started_at) < String(b.started_at) ? 1 : -1)));
    case "attempt_requests":
      if (world.no0107 && select.includes("context_key")) return missingColumn("attempt_requests.context_key");
      // As PostgREST answers: a column nobody asked for is not in the rows.
      return json((world.no0107 || !/^\*|context_key/.test(select) ? world.requests.map(strip) : world.requests).filter((r) => !q.has("status") || q.get("status") === `eq.${r.status}`));
    case "revision_visits": return method === "HEAD" ? new Response(null, { status: 200, headers: { "content-range": "*/0" } }) : json([]);
    case "rpc/launch_context":
      return world.no0107 ? json({ code: "PGRST202", message: "Could not find the function public.launch_context in the schema cache" }, 404) : json(facts());
  }
  unmatched.push(`${method} ${table}`);
  return json([]);
};

type Outcome = "passed" | "failed" | "completed" | "open";
const attempt = (id: string, outcome: Outcome, day: number, path: string | null = null, o: Row = {}): Row => ({
  id, user_id: USER.id, course_version_id: "v1", status: outcome === "open" ? "in_progress" : outcome,
  completion_status: outcome === "open" ? "in_progress" : "completed", success_status: outcome === "passed" || outcome === "failed" ? outcome : "unknown",
  score: { passed: 0.9, failed: 0.4, completed: 0.7, open: null }[outcome], started_at: `2026-02-0${day}T09:00:00Z`, completed_at: outcome === "open" ? null : `2026-02-0${day}T09:30:00Z`,
  is_revision: false, progress_pct: null, learning_path_id: path, context_kind: path ? "path" : "individual", context_key: path ? `path:${path}` : "individual", ...o,
});
const request = (id: string, o: Row = {}): Row => ({
  id, status: "approved", used_attempt_id: null, used_at: null, expires_at: null, created_at: "2026-02-02T08:00:00Z", decided_by: null, decided_at: "2026-02-02T08:00:00Z",
  decision_note: null, reason: null, reissued_from: null, context_kind: "individual", context_key: "individual", ...o,
});

const decode = (h: string) => h.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  (process.env as Record<string, string>).NODE_ENV = "test";
  const real = { fetch: globalThis.fetch, warn: console.warn, error: console.error };
  let events: string[] = [];
  globalThis.fetch = stub as typeof fetch;
  console.warn = (...a: unknown[]) => { events.push(String(a[0])); };
  console.error = () => {};
  try {
    const page = (await import("../../app/[org]/(learner)/courses/[courseId]/page")).default;
    const open = async (w: Partial<World>, sp: Record<string, string> = {}) => {
      world = { ...fresh(), ...w };
      requests = []; events = [];
      try {
        const html = decode(renderToStaticMarkup((await page({ params: Promise.resolve({ org: "acme", courseId: COURSE }), searchParams: Promise.resolve(sp) })) as ReactElement));
        const part = (id: string) => {
          const at = html.indexOf(`data-testid="${id}"`);
          if (at < 0) return null;
          const tag = /<(\w+)[^>]*$/.exec(html.slice(0, at))![1];
          let depth = 1, i = at;
          const re = new RegExp(`<(/?)${tag}\\b`, "g");
          re.lastIndex = at;
          for (let m = re.exec(html); m && depth > 0; m = re.exec(html)) { depth += m[1] ? -1 : 1; i = m.index; }
          return html.slice(at, i);
        };
        const text = (h: string | null) => (h === null ? null : h.slice(h.indexOf(">") + 1).replace(/<[^>]+>/g, "|").split("|").map((s) => s.trim()).filter(Boolean));
        const links = [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/g)].map((m) => [m[1], m[2].replace(/<[^>]+>/g, "").trim()]);
        return {
          to: null as string | null, html,
          starts: links.filter(([h]) => h.includes("/launch") && !h.includes("mode=preview")),
          previews: links.filter(([h]) => h.includes("mode=preview")).length,
          attemptLinks: links.filter(([h]) => h.includes("/attempts/")).map(([h]) => h.split("/").at(-1)),
          lines: text(part("course-holders")), chooser: text(part("course-chooser")), notReleased: text(part("course-not-released")),
          lineLinks: links.filter(([h]) => /\/(paths|journey)\b/.test(h)).map(([h]) => h),
          has: (...s: string[]) => s.map((x) => html.includes(x)),
          calls: requests.filter((r) => r.table === "rpc/launch_context"), all: requests.length, events: events.map((e) => { try { return (JSON.parse(e) as Row).event; } catch { return e; } }),
        };
      } catch (e) {
        const digest = (e as { digest?: unknown }).digest;
        if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT;")) throw e;
        return { to: digest.split(";").slice(2, -2).join(";"), html: "", starts: [], previews: 0, attemptLinks: [], lines: null, chooser: null, notReleased: null, lineLinks: [], has: (...s: string[]) => s.map(() => false), calls: requests.filter((r) => r.table === "rpc/launch_context"), all: requests.length, events: [] };
      }
    };
    const START = `/acme/courses/${COURSE}/launch`;
    const REVIEW = "Review only. Your result does not change.";
    const onP1 = { onPaths: [{ id: P1, step: 2 }] };
    const onBoth = { onPaths: [{ id: P1, step: 2 }, { id: P2, step: 1 }] };

    console.log("\n(a) the accepted words");
    {
      const words = ["Official score", ">Passed<", ">Completed<", ">Not passed<", REVIEW, "Request another attempt", ">Official retake<", "Official retake in progress"];
      const say = async (w: Partial<World>) => { const r = await open(w); return [r.starts, r.has(...words).map((x, i) => (x ? words[i] : "")).filter(Boolean)]; };
      eq("not started", await say({}), [[[START, "Launch course"]], []]);
      eq("in progress", await say({ attempts: [attempt("a1", "open", 1)] }), [[[START, "Resume course"]], []]);
      eq("passed", (await open({ attempts: [attempt("a1", "passed", 1)] })).has("Official score", "90%", ">Passed<", REVIEW, "Relaunch", ">Revision<"), [true, true, true, true, false, false]);
      eq("…its button", (await open({ attempts: [attempt("a1", "passed", 1)] })).starts, [[START, "Review course"]]);
      eq("completed, no pass mark", await say({ attempts: [attempt("a1", "completed", 1)] }), [[[START, "Review course"]], ["Official score", ">Completed<", REVIEW, "Request another attempt"]]);
      const failed = await open({ attempts: [attempt("a1", "failed", 1)] });
      eq("not passed: the request button and a review", [failed.starts, failed.has(">Not passed<", "Request another attempt", REVIEW)], [[[START, "Review course"]], [true, true, true]]);
      const granted = await open({ attempts: [attempt("a1", "failed", 1)], requests: [request("g1", { expires_at: "2998-05-05T12:00:00Z" })] });
      eq("an extra attempt granted: its button, its pill, the use-before date, and never \"Review only\"",
        [granted.starts, granted.has(">Official retake<", "Use it before", "2998", REVIEW, "Request another attempt")], [[[START, "Start granted attempt"]], [true, true, true, false, false]]);
      const retake = await open({ attempts: [attempt("a1", "passed", 1), attempt("a2", "open", 3)], requests: [request("g1", { used_attempt_id: "a2", used_at: "2026-02-03T08:00:00Z" })] });
      eq("a granted retake running: resume, the earlier result in the history", [retake.starts, retake.has("Official retake in progress", "stays in your history until you finish", REVIEW)], [[[START, "Resume course"]], [true, true, false]]);
      const bettered = await open({ attempts: [attempt("a1", "failed", 1), attempt("a2", "passed", 3)], requests: [request("g1", { used_attempt_id: "a2", used_at: "2026-02-03T08:00:00Z" })] });
      eq("a granted retake passed: the retake is the result (its grant is known to be this context's)", bettered.has(">Passed<", ">Not passed<", REVIEW), [true, false, true]);
      const visit = await open({ attempts: [attempt("a1", "passed", 1), attempt("r1", "open", 3, null, { is_revision: true })] });
      eq("a revision visit open: the result does not move", [visit.starts, visit.has(">Passed<", REVIEW), visit.attemptLinks], [[[START, "Review course"]], [true, true], ["a1"]]);
    }

    console.log("\n(b) a path's rows, grants and requests are not this page's");
    {
      const done = await open({ ...onP1, attempts: [attempt("p1", "passed", 1, P1)] });
      eq("passed inside the path, held on its own too: not started here, no result, no history row",
        [done.starts, done.has("Official score", REVIEW, "Request another attempt", "No attempts yet"), done.attemptLinks], [[[START, "Launch course"]], [false, false, false, true], []]);
      const running = await open({ ...onP1, attempts: [attempt("a1", "passed", 1), attempt("p1", "open", 3, P1)] });
      eq("passed on its own, open in the path: the own pass, reviewed, one history row", [running.starts, running.has(">Passed<", REVIEW), running.attemptLinks], [[[START, "Review course"]], [true, true], ["a1"]]);
      const ctx = { context_kind: "path", context_key: `path:${P1}` };
      const grant = await open({ ...onP1, attempts: [attempt("a1", "failed", 1)], requests: [request("g1", ctx)] });
      const pending = await open({ ...onP1, attempts: [attempt("a1", "failed", 1)], requests: [request("g1", { ...ctx, status: "pending" })] });
      eq("a path's granted or pending request: neither granted nor under review here", [grant.starts, grant.has("Official retake"), pending.has("under review", "Request another attempt")], [[[START, "Review course"]], [false], [false, true]]);
      const reset = await open({ ...onP1, attempts: [attempt("a1", "passed", 1), attempt("p1", "open", 3, P1, { status: "abandoned" })], requests: [request("g1", { ...ctx, used_attempt_id: "p1", used_at: "2026-02-03T08:00:00Z" })] });
      eq("a path's reset retake raises no notice here", reset.has("Your retake was reset", "Your earlier progress was reset"), [false, false]);
    }

    console.log("\n(c) the lines and the chooser");
    {
      const own = await open(onP1);
      eq("held on its own and in a path: Start as before, and the line", [own.starts, own.lines, own.lineLinks, own.has("Individual Course"), own.chooser],
        [[[START, "Launch course"]], ["Also in Learning Path: Onboarding · Step 2", "Open path"], [`/acme/paths/${P1}`], [true], null]);
      const several = await open({ ...onBoth, days: [{ enrollment_id: ENR, day_id: DAY, day_number: 3, credited: false }] });
      eq("…in several products: one line each, still the plain Start",
        [several.starts.length, several.lines], [1, ["Also in Learning Path: Onboarding · Step 2", "Open path", "Also in Learning Path: Safety · Step 1", "Open path", "Also in your journey: Day 3", "Open journey"]]);
      const one = await open({ ...onP1, direct: null, attempts: [attempt("p1", "passed", 1, P1)] });
      eq("only in one path: Start as before (the launch goes into the path), the line, no \"Individual Course\", no empty attempts list",
        [one.starts, one.lines, one.has("Individual Course", "My attempts")], [[[START, "Launch course"]], ["In Learning Path: Onboarding · Step 2", "Open path"], [false, false]]);
      const leftover = await open({ ...onP1, direct: null, attempts: [attempt("a1", "passed", 1)], requests: [request("g1")] });
      eq("…with an own result from before: kept in view, but Start goes into the path, so it promises neither a review nor the granted attempt",
        [leftover.starts, leftover.has("Official score", REVIEW, "granted another attempt")], [[[START, "Launch course"]], [true, false, false]]);
      const choose = await open({ ...onBoth, direct: null, days: [{ enrollment_id: ENR, day_id: DAY, day_number: 3, credited: false }] });
      eq("only in several products: no plain Start; one button per holder, into that holder",
        [choose.chooser, choose.starts, choose.lines], [
          ["Open this course in:", "Learning Path: Onboarding · Step 2", "Learning Path: Safety · Step 1", "Your journey: Day 3"],
          [[`${START}?lp=${P1}`, "Learning Path: Onboarding · Step 2"], [`${START}?lp=${P2}`, "Learning Path: Safety · Step 1"], [`${START}?journey=${ENR}&day=${DAY}`, "Your journey: Day 3"]], null]);
      const inJourney = { ...onP1, days: [{ enrollment_id: ENR, day_id: DAY, day_number: 3, credited: false }] };
      const switchOn = process.env.PRODUCT_JOURNEYS;
      process.env.PRODUCT_JOURNEYS = "on";
      const on = await open(inJourney);
      process.env.PRODUCT_JOURNEYS = "off";
      const off = await open(inJourney);
      const offChooser = await open({ ...inJourney, direct: null });
      if (switchOn === undefined) delete process.env.PRODUCT_JOURNEYS; else process.env.PRODUCT_JOURNEYS = switchOn;
      eq("Journeys switched off: no line to a page that is not found; the path's line and the chooser's buttons stay",
        [on.lineLinks, off.lineLinks, offChooser.starts.length], [[`/acme/paths/${P1}`, "/acme/journey"], [`/acme/paths/${P1}`], 2]);
      const button = /<a class="([^"]*)" href="[^"]*lp=/.exec(choose.html) ?? /<a [^>]*class="([^"]*)"[^>]*href="[^"]*lp=/.exec(choose.html) ?? /<a [^>]*href="[^"]*lp=[^>]*class="([^"]*)"/.exec(choose.html);
      eq("…on a phone each is full width and at least 44 px high", ["w-full", "sm:w-auto", "min-h-11", "min-w-0"].map((k) => (button?.[1] ?? "").split(" ").includes(k)), [true, true, true, true]);
      const MENU = 'aria-haspopup="menu"';
      eq("…no language menu beside it (a switch would need a holder too); beside a plain Start it is there",
        [(await open({ ...onBoth, direct: null, languages: 2 })).has(MENU), (await open({ ...onBoth, languages: 2 })).has(MENU)], [[false], [true]]);
      const hiddenStep = await open({ ...onP1, inactiveSteps: [1] });
      eq("a step before it whose course is inactive: the number the path's page shows", hiddenStep.lines?.[0], "Also in Learning Path: Onboarding · Step 1");
      const unnamed = await open({ ...onBoth, hiddenPaths: [P1] });
      const failedNames = await open({ ...onBoth, failing: ["learning_paths"] });
      eq("a name that cannot be read omits its line", [unnamed.lines, failedNames.lines, failedNames.starts.length], [["Also in Learning Path: Safety · Step 1", "Open path"], null, 1]);
      const noNames = await open({ ...onBoth, direct: null, failing: ["learning_paths"] });
      eq("…and in the chooser its button; with none left, a retry line and still no plain Start", [noNames.chooser, noNames.starts], [["This course could not be shown right now. Refresh the page to try again."], []]);
      const names = (await open(onBoth), requests.filter((r) => r.table === "learning_paths"));
      eq("the names: one read, on the learner's session, in the organisation, active paths only",
        names.map((r) => [r.service, r.query.get("organization_id"), r.query.get("is_active"), r.query.get("id")]), [[false, `eq.${ORG}`, "eq.true", `in.(${P1},${P2})`]]);
    }

    console.log("\n(d) access");
    {
      const forgedAddress = await open(onP1, { choose: "1", p_user: "x", user: "x", org: "x", lp: P2, journey: ENR, day: DAY });
      eq("launch_context: one POST with the service key; the session's user, the organisation, this course and nothing else, whatever the address says",
        forgedAddress.calls.map((r) => [r.method, r.service, r.body]), [["POST", true, { p_user: USER.id, p_org: ORG, p_course: COURSE, p_path: null, p_enrollment: null, p_day_id: null, p_day: null }]]);
      eq("…it is the only read on the service key beside the revisit count and the gate's own profile check",
        [...new Set(requests.filter((r) => r.service).map((r) => r.table))].sort(), ["profiles", "revision_visits", "rpc/launch_context"]);
      const same = async (w: Partial<World>) => { const a = await open(w), b = await open(w, { choose: "1" }); return a.html === b.html; };
      eq("a forged ?choose=1 changes nothing for a learner who holds the course on its own, alone or beside paths, or on nothing else",
        [await same({}), await same(onP1), await same(onBoth), await same({ visibility: "org_public", direct: null })], [true, true, true, true]);
      const single = await open({ ...onP1, direct: null }, { choose: "1" });
      eq("…with one holder it names that holder and no other", [single.chooser, single.starts.map(([h]) => h)], [["Open this course in:", "Learning Path: Onboarding · Step 2"], [`${START}?lp=${P1}`]]);
      for (const choose of [undefined, "1"] as const) {
        const sp: Record<string, string> = choose ? { choose } : {};
        const none = await open({ direct: null }, sp);
        eq(`not enrolled, a learner${choose ? ", ?choose=1" : ""}: sent away, no call`, [none.to, none.calls.length], ["/acme/dashboard?denied=course", 0]);
        const staff = await open({ role: "admin", direct: null }, sp);
        eq(`…an administrator${choose ? ", ?choose=1" : ""}: the preview card, no Start, no line, no call`, [staff.has('data-testid="not-enrolled"'), staff.starts, staff.lines, staff.chooser, staff.previews, staff.calls.length], [[true], [], null, null, 1, 0]);
        const imp = await open({ role: "admin", impersonating: true, ...onBoth }, sp);
        eq(`impersonating a learner who holds it${choose ? ", ?choose=1" : ""}: the preview card, no Start, no line, no call`, [imp.has('data-testid="impersonation-preview-only"'), imp.starts, imp.lines, imp.chooser, imp.calls.length], [[true], [], null, null, 0]);
      }
      const impUser = await open({ impersonating: true, direct: { releaseAt: FUTURE } });
      eq("impersonating without the right to preview: sent away as before, not to the \"not released\" card", impUser.to, `/acme/dashboard?upcoming=${COURSE}`);
    }

    console.log("\n(e) not released yet");
    {
      const priv = await open({ direct: { releaseAt: FUTURE } });
      eq("a private course: the page says so with the date, no Start, no preview, no call", [priv.to, priv.has("Not released to you yet.", "Unlocks", "2999", "Alpha Module"), priv.starts, priv.previews, priv.calls.length], [null, [true, true, true, true], [], 0, 0]);
      const staff = await open({ role: "admin", direct: { releaseAt: FUTURE } });
      eq("…a report-viewing role keeps its preview", [staff.has("Not released to you yet."), staff.starts, staff.previews], [[true], [], 1]);
      const pathDate = await open({ direct: null, onPaths: [{ id: P1, step: 2, releaseAt: FUTURE }] });
      eq("…held back by the path's step date: the same card", [pathDate.has("Not released to you yet.", "2999"), pathDate.starts], [[true, true], []]);
      const everyone = await open({ visibility: "org_public", direct: { releaseAt: FUTURE } });
      eq("P2-Q2, an \"Everyone\" course and the learner's own future date: the date and no Start", [everyone.notReleased?.[0], everyone.has("2999"), everyone.starts, everyone.chooser], ["Not released to you yet.", [true], [], null]);
      const alsoPath = await open({ ...onP1, visibility: "org_public", direct: { releaseAt: FUTURE } });
      eq("…held in a path as well: that path can still be opened, the course on its own cannot", [alsoPath.notReleased?.[0], alsoPath.starts.map(([h]) => h)], ["Not released to you yet.", [`${START}?lp=${P1}`]]);
      const openToAll = await open({ visibility: "org_public", direct: null });
      eq("…no date of their own: the Start", [openToAll.notReleased, openToAll.starts, openToAll.has("Individual Course")], [null, [[START, "Launch course"]], [true]]);
      const inPathOnly = await open({ ...onP1, direct: { releaseAt: FUTURE } });
      eq("a private course dated for later but open in a path: Start goes into the path", [inPathOnly.starts, inPathOnly.lines?.[0]], [[[START, "Launch course"]], "In Learning Path: Onboarding · Step 2"]);
    }

    console.log("\n(f) failed reads, and a database without 0107");
    {
      for (const t of ["course_attempts", "course_versions"]) {
        const r = await open({ attempts: [attempt("a1", "passed", 1)], failing: [t] });
        eq(`${t} unreadable: the page says so, never "Launch course"`, [r.has('data-testid="course-result-unreadable"', "Launch course", "No attempts yet"), r.starts, r.events.includes("course_results_unreadable")], [[true, false, false], [], true]);
      }
      const noFacts = await open({ ...onP1, failing: ["rpc/launch_context"] });
      eq("launch_context fails: no line, the plain Start, one log line", [noFacts.lines, noFacts.chooser, noFacts.starts, noFacts.events], [null, null, [[START, "Launch course"]], ["course_holders_unreadable"]]);
      const grants = await open({ attempts: [attempt("a1", "passed", 1)], failing: ["attempt_requests"] });
      eq("the grants unreadable: the history says so, no request button", grants.has("History unavailable. Please reload.", "Request another attempt"), [true, false]);
      const old = { no0107: true, ...onP1, attempts: [attempt("a1", "failed", 1), attempt("p1", "passed", 2, P1)] };
      const before = await open(old);
      eq("without 0107: no line, no chooser, no throw, nothing logged; the rows undivided (the first attempt is the official one), both listed and linked",
        [before.lines, before.chooser, before.starts, before.has(">Not passed<"), before.attemptLinks, before.events], [null, null, [[START, "Review course"]], [true], ["p1", "a1"], []]);
      const chosen = await open({ ...old, direct: null, onPaths: onBoth.onPaths }, { choose: "1" });
      eq("…?choose=1 and several paths: still today's Start", [chosen.chooser, chosen.starts.length], [null, 1]);
      const closed = await open({ ...old, onPaths: [], hiddenPaths: [P1] });
      eq("…an attempt of a path that is inactive: listed, without a link to the page that would send the learner away", [closed.attemptLinks, closed.has("#2")], [["a1"], [true]]);
      const unread = await open({ ...old, failing: ["learning_paths"] });
      eq("…whose activity cannot be read: the same", unread.attemptLinks, ["a1"]);
      const everyone = await open({ no0107: true, visibility: "org_public", direct: { releaseAt: FUTURE } });
      eq("…P2-Q2 holds there too", [everyone.notReleased?.[0], everyone.starts], ["Not released to you yet.", []]);
      const divided = await open({ ...onP1, hiddenPaths: [P1], attempts: old.attempts });
      eq("with 0107 the path's attempt is not listed at all", divided.attemptLinks, ["a1"]);
    }

    console.log("\n(g) the number of requests (in the page; requireOrgAccess included, no layout, no middleware)");
    {
      const heavy: Partial<World> = { languages: 2, attempts: [attempt("a1", "open", 1, null, { status: "abandoned" })] };
      const n = {
        own: (await open(heavy)).all, ownAndPaths: (await open({ ...heavy, ...onBoth })).all, pathOnly: (await open({ ...heavy, ...onBoth, direct: null })).all,
        everyone: (await open({ ...heavy, visibility: "org_public", direct: null })).all, no0107: (await open({ ...heavy, no0107: true })).all,
      };
      const byJourney = await open({ ...heavy, direct: null, viaJourney: true, days: [{ enrollment_id: ENR, day_id: DAY, day_number: 3, credited: false }] });
      const asked = (t: string) => requests.filter((r) => r.table === t).length;
      eq("a journey-only learner and a Custom Group's assignment row: the group's members are resolved, the journey grants, the Start and the line",
        [["org_groups", "org_group_members", "journey_versions"].map(asked), byJourney.starts, byJourney.lines?.[0]], [[1, 1, 2], [[START, "Launch course"]], "In your journey: Day 3"]);
      Object.assign(n, { journeyOnly: byJourney.all });
      console.log(`  budget: ${JSON.stringify(n)}`);
      eq("measured, with two languages and a reset attempt (the most reads the page makes)", n, COUNTS);
      eq("…at most 32 in the page, 40 with the 8 of the layout and the middleware", Math.max(...Object.values(n)) <= 32, true);
      const packages = (await open(heavy), requests.filter((r) => r.table === "course_packages").length);
      eq("…the packages are read once, and the course's visibility never a second time", [packages, requests.filter((r) => r.table === "courses" && r.query.get("select") === "visibility").length], [1, 0]);
    }
    eq("the stub answered every request the page made", unmatched, []);
  } finally {
    globalThis.fetch = real.fetch;
    console.warn = real.warn;
    console.error = real.error;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

const COUNTS = { own: 17, ownAndPaths: 18, pathOnly: 20, everyone: 16, no0107: 18, journeyOnly: 28 };

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
