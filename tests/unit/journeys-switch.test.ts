/**
 * Journeys switched off and on (ADR 0033 step 2), on the real code over a
 * stubbed fetch: the two journey routes (every method), the three journey
 * pages, both layouts and the dashboard, for an anonymous caller, a learner
 * and an administrator.
 *
 *   - Off, a caller the route or page refuses gets the same answer, over the
 *     same requests, as with the switch on.
 *   - Off, a caller it lets in: 404 journeys_off from the routes, Next's
 *     not-found from the pages, and no journey table read or written.
 *   - Off, the menu items, the dashboard's banner and its focus mode are not
 *     drawn, and their reads are not made; the rest of the page is the same.
 *   - On: the same calls reach what they reached before the switch.
 *
 * notFound() is asserted by what it throws, never by a status: in the
 * installed Next (15.5) a not-found thrown below a loading.tsx is sent with
 * status 200, because the answer has begun; the browser then shows "This page
 * could not be found." in place of the whole page, menu included. That text is
 * also in the HTML of every ordinary page (the fallback travels with it), so a
 * test over HTTP looks at the text on the screen, not at the source.
 *
 * The hourly job is held by journey-nudges-switch.test.ts and the manager's
 * reminder by manager-remind-calls.test.ts. No database, no network.
 *
 * Run:  node scripts/run-unit-tests.mjs journeys-switch   (or npm run test:unit)
 */
import Module from "node:module";
import React from "react";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Who = "anonymous" | "learner" | "admin";
const SWITCH = "PRODUCT_JOURNEYS";
const SUPABASE = "http://stub.supabase.test";
const USER = { id: "u1", aud: "authenticated", role: "authenticated", email: "person@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: USER });
const PROGRAM = "11111111-1111-4111-8111-111111111111";
const VERSION = "22222222-2222-4222-8222-222222222222";
const ENROLMENT = "33333333-3333-4333-8333-333333333333";
const COURSE = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";

(globalThis as { React?: unknown }).React = React;
let who: Who = "admin";
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => (who === "anonymous" ? [] : [{ name: "sb-stub-auth-token", value: SESSION }]), get: () => undefined, set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  return load.call(this, request, ...rest);
};

/** One running journey the person is on, with focus mode, and two assigned courses, one of them pinned by it. */
const VERSION_ROW = { id: VERSION, name: "Journey J", icon: "", days_total: 10, count_sundays: true, days: [{ day: 1, course_id: COURSE, mission_title: "Mission 1" }], day_ids: {}, unlock_mode: "calendar", milestones: null, completion_title: "Done", version_number: 1, published_at: "2026-12-01T00:00:00Z" };
const PROGRAM_ROW = { id: PROGRAM, organization_id: "o1", name: "Journey J", is_active: true, focus_enabled: true, is_mandatory: true, focus_pinned: [COURSE], current_version_id: VERSION, priority: 1 };
const course = (id: string, title: string): Row => ({ id, title, description: null, organization_id: "o1", current_version_id: `v-${title}`, updated_at: "2026-01-01T00:00:00Z", is_active: true, visibility: "private", pass_required: false });
const TABLES: Record<string, Row[]> = {
  courses: [course(COURSE, "Pinned"), course(OTHER, "Other")],
  course_versions: [{ id: "v-Pinned", course_id: COURSE, version_number: 1, manifest_type: "cmi5" }, { id: "v-Other", course_id: OTHER, version_number: 1, manifest_type: "cmi5" }],
  course_assignments: [COURSE, OTHER].map((course_id, i) => ({ id: `a${i}`, organization_id: "o1", course_id, assignee_type: "user", user_id: USER.id, team_id: null, group_id: null, due_at: null, release_at: null, assigned_at: "2026-12-01T00:00:00Z" })),
  organizations: [{ id: "o1", name: "Acme", slug: "acme", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null }],
  profiles: [{ id: USER.id, must_change_password: false, first_name: "Pat", last_name: "Person", email: USER.email }],
  journey_programs: [PROGRAM_ROW],
  journey_versions: [VERSION_ROW],
  journey_enrollments: [{ id: ENROLMENT, program_id: PROGRAM, version_id: VERSION, user_id: USER.id, start_date: "2026-12-01", status: "active", completed_at: null, created_at: "2026-12-01T00:00:00Z", journey_versions: VERSION_ROW, journey_programs: PROGRAM_ROW }],
};

let requests: string[] = [];
const isJourney = (r: string) => /\/(?:rpc\/)?journey_/.test(r);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  requests.push(`${method} ${url.pathname}`);
  if (url.pathname === "/auth/v1/user") return json(USER);
  const table = url.pathname.replace("/rest/v1/", "");
  if (table === "organization_members") return json([{ role: who === "admin" ? "admin" : "user", status: "active", user_id: USER.id }]);
  return json(TABLES[table] ?? []);
};

/** A thrown redirect or not-found as a word; anything else is thrown on. */
function thrown(e: unknown): string {
  const digest = String((e as { digest?: unknown } | null)?.digest ?? "");
  if (digest === "NEXT_HTTP_ERROR_FALLBACK;404") return "not found";
  if (digest.startsWith("NEXT_REDIRECT;")) return `redirect ${digest.split(";")[2]}`;
  throw e;
}
/** Every element of a tree of React elements, without calling a component. */
function elements(node: unknown, out: React.ReactElement<Row>[] = []): React.ReactElement<Row>[] {
  if (Array.isArray(node)) node.forEach((n) => elements(n, out));
  else if (React.isValidElement<Row>(node)) {
    out.push(node);
    Object.values(node.props).forEach((v) => elements(v, out));
  }
  return out;
}
const nameOf = (e: React.ReactElement) => (typeof e.type === "function" ? e.type.name : String(e.type));

/** One call with the switch as given: its answer and the requests it made. */
async function call<T>(as: Who, value: string | undefined, run: () => Promise<T>): Promise<{ answer: T; made: string[] }> {
  who = as;
  if (value === undefined) delete process.env[SWITCH]; else process.env[SWITCH] = value;
  requests = [];
  const answer = await run();
  return { answer, made: requests };
}

type Route = Record<string, (r: Request) => Promise<Response>>;
const send = (route: Route, method: string, body: Row) => async () => {
  const res = await route[method](new Request("http://lms.test/api/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ orgSlug: "acme", ...body }) }));
  return [res.status, ((await res.json()) as Row).error ?? null];
};

async function routes() {
  const program = (await import("../../app/api/journey/program/route")) as unknown as Route;
  const enrolments = (await import("../../app/api/journey/enrollments/route")) as unknown as Route;
  // Bodies that would go through: with the switch on an administrator's call reaches the journey tables.
  const CASES: Array<[string, Route, string, Row]> = [
    ["program: create", program, "POST", {}],
    ["program: publish", program, "POST", { action: "publish", program_id: PROGRAM, apply_to: "all" }],
    ["program: the publish's dry run", program, "POST", { action: "dry_run", program_id: PROGRAM }],
    ["program: sync the audience", program, "POST", { action: "sync_audience", program_id: PROGRAM }],
    ["program: settings", program, "PATCH", { program_id: PROGRAM, name: "New name" }],
    ["program: save the days", program, "PUT", { program_id: PROGRAM, days: [{ id: null, day_number: 1, course_id: COURSE, mission_title: "M", pass_required: null }] }],
    ["program: delete", program, "DELETE", { program_id: PROGRAM, confirm_name: "Journey J" }],
    ["enrolments: enrol", enrolments, "POST", { program_id: PROGRAM, user_ids: [USER.id], start_date: "2026-12-29" }],
    ["enrolments: reset", enrolments, "PATCH", { enrollment_id: ENROLMENT, action: "reset" }],
  ];
  const methods = (r: Route) => Object.keys(r).filter((k) => ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(k)).sort();
  eq("every method of the two routes is called below",
    [methods(program), methods(enrolments)].map((m, i) => m.filter((x) => !CASES.some((c) => c[1] === [program, enrolments][i] && c[2] === x))), [[], []]);
  for (const [name, route, method, body] of CASES) {
    console.log(`\n${method} ${name}`);
    const run = send(route, method, body);
    for (const [as, status] of [["anonymous", 401], ["learner", 403]] as const) {
      const off = await call(as, undefined, run), on = await call(as, "on", run);
      eq(`${as}: ${status}, the same answer and the same requests off and on`, [off.answer[0], off.answer, off.made], [status, on.answer, on.made]);
    }
    const off = await call("admin", undefined, run), on = await call("admin", "on", run);
    eq("an administrator, off: 404 journeys_off, no journey table read or written", [off.answer, off.made.filter(isJourney)], [[404, "journeys_off"], []]);
    eq("…only the access check's reads are made", off.made, on.made.slice(0, off.made.length));
    eq("…on: the call goes on to the journey tables", [on.answer[1] === "journeys_off", on.made.some(isJourney)], [false, true]);
  }
  const bad = await call("admin", undefined, send(program, "POST", { orgSlug: "" }));
  eq("a call that names no organisation is still a 400, off", bad.answer, [400, "orgSlug required"]);
}

type Page = { default: (p: { params: Promise<Row>; searchParams?: Promise<Row>; children?: unknown }) => Promise<unknown> };
const open = (page: Page) => async () => {
  try {
    return elements(await page.default({ params: Promise.resolve({ org: "acme" }), searchParams: Promise.resolve({}), children: null }));
  } catch (e) { return thrown(e); }
};
const shown = (a: string | unknown[]) => (typeof a === "string" ? a : "shown");

async function pages() {
  const journey = (await import("../../app/[org]/(learner)/journey/page")) as unknown as Page;
  const certificate = (await import("../../app/[org]/(learner)/journey/certificate/page")) as unknown as Page;
  const admin = (await import("../../app/[org]/(admin)/journey-admin/page")) as unknown as Page;
  const CASES: Array<[string, Page, Record<Who, string>, Record<Who, string>]> = [
    ["/journey", journey, { anonymous: "redirect /login", learner: "not found", admin: "not found" }, { anonymous: "redirect /login", learner: "shown", admin: "shown" }],
    // The stub's completed run: the enrolment read answers one, so the certificate is drawn.
    ["/journey/certificate", certificate, { anonymous: "redirect /login", learner: "not found", admin: "not found" }, { anonymous: "redirect /login", learner: "shown", admin: "shown" }],
    ["/journey-admin", admin, { anonymous: "redirect /login", learner: "redirect /acme/dashboard?denied=1", admin: "not found" }, { anonymous: "redirect /login", learner: "redirect /acme/dashboard?denied=1", admin: "shown" }],
  ];
  for (const [name, page, wantOff, wantOn] of CASES) {
    console.log(`\nthe page ${name}`);
    for (const as of ["anonymous", "learner", "admin"] as const) {
      const off = await call(as, undefined, open(page)), on = await call(as, "on", open(page));
      eq(`${as}: off ${wantOff[as]}, on ${wantOn[as]}`, [shown(off.answer), shown(on.answer)], [wantOff[as], wantOn[as]]);
      eq("…off reads no journey table; on does where the page is shown", [off.made.some(isJourney), on.made.some(isJourney)], [false, wantOn[as] === "shown"]);
    }
  }
}

async function menusAndDashboard() {
  const learnerLayout = (await import("../../app/[org]/(learner)/layout")) as unknown as Page;
  const adminLayout = (await import("../../app/[org]/(admin)/layout")) as unknown as Page;
  const dashboard = (await import("../../app/[org]/(learner)/dashboard/page")) as unknown as Page;
  const tree = (a: string | React.ReactElement<Row>[]) => { if (typeof a === "string") throw new Error(`not drawn: ${a}`); return a; };
  /** A page's own requests without the journey ones, in order. */
  const others = (made: string[]) => made.filter((r) => !isJourney(r)).sort();

  console.log("\nthe learner menu");
  for (const as of ["learner", "admin"] as const) {
    const off = await call(as, undefined, open(learnerLayout)), on = await call(as, "on", open(learnerLayout));
    const item = (a: string | React.ReactElement<Row>[]) => tree(a).filter((e) => "showJourney" in e.props).map((e) => e.props.showJourney);
    eq(`${as} on a journey: "My Journey" shown on, not off`, [item(off.answer), item(on.answer)], [[false], [true]]);
    eq("…off makes one request less, the enrolment's, and no other", [on.made.filter(isJourney), others(on.made), off.made.filter(isJourney), others(off.made)], [["GET /rest/v1/journey_enrollments"], others(off.made), [], others(on.made)]);
    const theRest = (a: string | React.ReactElement<Row>[]) => tree(a).map((e) => [nameOf(e), Object.keys(e.props).filter((k) => k !== "children").sort()]);
    eq("…the rest of the frame is the same", theRest(off.answer), theRest(on.answer));
  }

  console.log("\nthe admin menu");
  {
    const off = await call("admin", undefined, open(adminLayout)), on = await call("admin", "on", open(adminLayout));
    const items = (a: string | React.ReactElement<Row>[]) => tree(a).filter((e) => nameOf(e) === "NavItem").map((e) => String(e.props.label));
    eq("\"Yoddha Journey\" shown on, not off; every other item stays, in its order",
      [items(on.answer).includes("Yoddha Journey"), items(off.answer).length >= 10, items(off.answer)], [true, true, items(on.answer).filter((l) => l !== "Yoddha Journey")]);
    const l = [await call("learner", undefined, open(adminLayout)), await call("learner", "on", open(adminLayout))].map((r) => r.answer);
    eq("a learner is sent away as before", l, ["redirect /acme/dashboard?denied=1", "redirect /acme/dashboard?denied=1"]);
  }

  console.log("\nthe dashboard");
  {
    const off = await call("learner", undefined, open(dashboard)), on = await call("learner", "on", open(dashboard));
    const parts = (a: string | React.ReactElement<Row>[]) => ({
      banner: tree(a).some((e) => nameOf(e) === "JourneyBanner"),
      grids: tree(a).filter((e) => nameOf(e) === "DashboardGrid").map((e) => (e.props.cards as Row[]).map((c) => c.title).sort()),
    });
    eq("on: the banner, and focus mode's two grids (the pinned course, then the rest)", parts(on.answer), { banner: true, grids: [["Pinned"], ["Other"]] });
    eq("off: no banner, and the ordinary grid with both courses", parts(off.answer), { banner: false, grids: [["Other", "Pinned"]] });
    eq("…off reads no journey table and makes the same other requests", [off.made.filter(isJourney), on.made.some(isJourney), others(off.made)], [[], true, others(on.made)]);
    const away = [await call("anonymous", undefined, open(dashboard)), await call("anonymous", "on", open(dashboard))].map((r) => r.answer);
    eq("an anonymous visitor is sent to sign in, off and on", away, ["redirect /login", "redirect /login"]);
  }
}

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
  const saved = process.env[SWITCH], realFetch = globalThis.fetch;
  globalThis.fetch = stub as typeof fetch;
  try {
    await routes();
    await pages();
    await menusAndDashboard();
  } finally {
    globalThis.fetch = realFetch;
    if (saved === undefined) delete process.env[SWITCH]; else process.env[SWITCH] = saved;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
