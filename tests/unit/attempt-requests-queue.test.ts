/**
 * The administrator's Attempt Requests queue, each row in its own product
 * context (ADR 0024 step 37): the real page under a stubbed fetch (the
 * precedent of path-surfaces.test.ts) and the real queue rendered with
 * renderToStaticMarkup.
 *
 *   (a) one learner, one course, passed in the Library and failed in a path:
 *       two rows, two figures, each row's confirmation box from its own
 *       result, by its own pass rule (a path step's before the course's), and
 *       a chip that names the path;
 *   (b) a retake is known by the grant that opened it, whatever that grant's
 *       own context (note N9);
 *   (c) a failed read of the paths, and a path or a step that is gone;
 *   (d) a database without 0107: today's figures, no chip, no path to choose;
 *   (e) the paths a bulk grant can be made in, per course; the panel always
 *       sends the product it grants in, and its answer names the one decided;
 *   (f) the page's request count, which does not grow with the rows.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/attempt-requests-queue.test.ts   (or npm run test:unit)
 */
import { readFileSync } from "node:fs";
import Module from "node:module";
import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { wireContextFor } from "../../lib/attempts/request-decision";
import { parseRequestContext, wireContext } from "../../lib/attempts/request-context";
import type { AttemptRequestRow, BulkCourse } from "../../app/[org]/(admin)/attempt-requests/attempt-requests-queue";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Req = { path: string; select: string; query: URLSearchParams; apikey: string | null };

const SUPABASE = "http://stub.supabase.test";
const SERVICE_KEY = "stub-service-key";
const ADMIN = { id: "u-admin", aud: "authenticated", role: "authenticated", email: "admin@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: ADMIN });
const PATH = "11111111-1111-4111-8111-111111111111";
const PATH2 = "11111111-1111-4111-8111-222222222222";
const COURSE = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const LEARNER = "u-learner";
const CONTEXT_FIELDS = ["context_kind", "context_key", "learning_path_id", "journey_enrollment_id", "journey_day", "journey_day_id"];
const BOOM = { code: "XX000", message: "the read failed" };

// tsx compiles the page's JSX to React.createElement.
(globalThis as { React?: unknown }).React = React;
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }], get: () => undefined, set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  // The queue is a browser component: its router is never used while rendering.
  if (request === "next/navigation") {
    return { ...(load.call(this, request, ...rest) as object), useRouter: () => ({ refresh() {}, push() {} }), usePathname: () => "/acme/attempt-requests" };
  }
  return load.call(this, request, ...rest);
};

type PathCfg = { id: string; name: string; active?: boolean; steps: Array<{ course: string; rule?: boolean | null }> };
type World = { role: string; rows: Row[]; attempts: Row[]; paths: PathCfg[]; courseRule: boolean; no0107: boolean; no0103: boolean; failing: string[] };
const ONBOARDING: PathCfg = { id: PATH, name: "Onboarding", steps: [{ course: COURSE, rule: null }] };
const fresh = (): World => ({ role: "admin", rows: [], attempts: [], paths: [ONBOARDING], courseRule: false, no0107: false, no0103: false, failing: [] });
let world = fresh();
let requests: Req[] = [];
const unmatched: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const bare = (r: Row) => Object.fromEntries(Object.entries(r).filter(([k]) => !CONTEXT_FIELDS.includes(k)));
const missing = (column: string) => json({ code: "42703", message: `column ${column} does not exist` }, 400);

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const select = url.searchParams.get("select") ?? "";
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const q = url.searchParams;
  requests.push({ path: url.pathname, select, query: q, apikey: headers.get("apikey") });
  const table = url.pathname.replace("/rest/v1/", "");
  if (world.failing.includes(table)) return json(BOOM, 500);
  switch (url.pathname) {
    case "/auth/v1/user":
      return json(ADMIN);
    case "/rest/v1/profiles":
      return json(select.includes("must_change_password") ? [{ must_change_password: false }] : [{ id: LEARNER, first_name: "Pat", last_name: "Learner" }]);
    case "/rest/v1/organizations":
      return json([{ id: "o1", name: "Acme", slug: "acme", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null }]);
    case "/rest/v1/organization_members":
      return json([{ role: world.role, status: "active" }]);
    case "/rest/v1/attempt_requests": {
      // The queue's own read is select=*; the grant links name their columns.
      const rows = select === "*" ? world.rows : world.rows.filter((r) => r.status === "approved");
      return json(world.no0107 ? rows.map(bare) : rows);
    }
    case "/rest/v1/courses":
      if (q.get("pass_required") === "eq.true") return json(world.courseRule ? [{ id: COURSE }] : []);
      if (select.includes("ref_code") || select.includes("code")) return json([]);
      return json([{ id: COURSE, title: "Alpha Module" }, { id: OTHER, title: "Bravo Module" }]);
    case "/rest/v1/course_versions":
      return json([{ id: "v1", course_id: COURSE }]);
    case "/rest/v1/course_attempts": {
      // As Postgres does it: the select's columns are resolved first, in order, then the filter's.
      for (const c of select.split(",")) {
        if (world.no0103 && c === "is_revision") return missing("course_attempts.is_revision");
        if (world.no0107 && CONTEXT_FIELDS.includes(c)) return missing(`course_attempts.${c}`);
      }
      if (world.no0107 && q.has("context_kind")) return missing("course_attempts.context_kind");
      let rows = world.attempts;
      if (q.get("context_kind") === "neq.preview") rows = rows.filter((r) => r.context_kind !== "preview");
      const named = select.split(",");
      return json(rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => named.includes(k)))));
    }
    case "/rest/v1/learning_paths":
      if (world.no0107 && select.includes("pass_required")) return missing("learning_path_courses_1.pass_required");
      return json(world.paths.map((p) => ({ id: p.id, name: p.name, is_active: p.active !== false, learning_path_courses: p.steps.map((s) => ({ course_id: s.course, pass_required: s.rule ?? null })) })));
    case "/rest/v1/rpc/get_scoring_policies":
      return json([]);
  }
  if (url.pathname.startsWith("/auth/v1/admin/users")) return json({ users: [{ id: LEARNER, email: "pat@example.test" }] });
  if (url.pathname.startsWith("/rest/v1/rpc/")) return json([]);
  unmatched.push(url.pathname);
  return json([]);
};

const inPath = (path = PATH): Row => ({ context_kind: "path", context_key: `path:${path}`, learning_path_id: path });
const LIBRARY: Row = { context_kind: "individual", context_key: "individual", learning_path_id: null };
const attempt = (id: string, outcome: "passed" | "failed" | "completed" | "open", day: number, o: Row): Row => ({
  id, user_id: LEARNER, course_version_id: "v1", status: outcome === "open" ? "in_progress" : outcome,
  completion_status: outcome === "open" ? "in_progress" : "completed", success_status: outcome === "passed" ? "passed" : outcome === "failed" ? "failed" : "unknown",
  score: outcome === "passed" ? 0.9 : outcome === "failed" ? 0.4 : outcome === "completed" ? 0.7 : null,
  started_at: `2026-02-0${day}T09:00:00Z`, completed_at: outcome === "open" ? null : `2026-02-0${day}T09:30:00Z`, is_revision: false, ...o,
});
const request = (id: string, o: Row): Row => ({
  id, organization_id: "o1", user_id: LEARNER, course_id: COURSE, status: "pending", source: "request", reason: "please", decision_note: null, decided_by: null,
  decided_at: null, expires_at: null, used_at: null, used_attempt_id: null, created_at: "2026-02-05T00:00:00Z", attempts_used: null, reissued_from: null, ...o,
});

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  (process.env as Record<string, string>).NODE_ENV = "test";
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  globalThis.fetch = stub as typeof fetch;
  let logs: string[] = [];
  console.warn = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); };
  try {
    const page = (await import("../../app/[org]/(admin)/attempt-requests/page")).default;
    const open = async (w: Partial<World>) => {
      world = { ...fresh(), ...w };
      requests = []; logs = [];
      const tree = (await page({ params: Promise.resolve({ org: "acme" }) })) as ReactElement<{ rows: AttemptRequestRow[]; courses: BulkCourse[] }>;
      const html = renderToStaticMarkup(tree).replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/<!-- -->/g, "");
      const cards = html.split("<article").slice(1);
      const row = (id: string) => tree.props.rows.find((r) => r.id === id)!;
      return { row, courses: tree.props.courses, html, cards, calls: requests.length, events: logs.filter((l) => l.startsWith("{")).map((l) => (JSON.parse(l) as Row).event) };
    };
    const figures = (r: AttemptRequestRow) => [r.current_status, r.current_score, r.attempts_used, r.result_stands, r.history_unavailable];
    const BOX = "I confirm: grant another official attempt";

    const BOTH = [attempt("a-lib", "passed", 1, LIBRARY), attempt("a-path", "failed", 2, inPath())];
    const TWO = [request("r-lib", LIBRARY), request("r-path", inPath())];
    console.log("\n(a) one learner, one course, two products");
    {
      const r = await open({ rows: TWO, attempts: BOTH });
      eq("passed in the Library, failed in the path: two rows, two figures; only the Library's result stands",
        [figures(r.row("r-lib")), figures(r.row("r-path"))], [["passed", 90, 1, true, false], ["failed", 40, 1, false, false]]);
      const lib = r.cards.find((c) => c.includes("90%")) ?? "";
      const path = r.cards.find((c) => c.includes("40%")) ?? "";
      eq("…the chips name each row's product", [r.cards.length, lib.includes(">Library<"), path.includes(">Learning Path: Onboarding<"), lib.includes("Learning Path")], [2, true, true, false]);
      eq("…the confirmation box is on the Library row only, the \"only inside\" line on the path row only",
        [lib.includes(BOX), path.includes(BOX), lib.includes("can be used only inside"), path.includes("This attempt can be used only inside Onboarding.")], [true, false, false, true]);
      const reverse = await open({ rows: TWO, attempts: [attempt("a-lib", "failed", 1, LIBRARY), attempt("a-path", "passed", 2, inPath())] });
      eq("…and the other way round", [figures(reverse.row("r-lib")), figures(reverse.row("r-path"))], [["failed", 40, 1, false, false], ["passed", 90, 1, true, false]]);
      const twoPaths = await open({
        rows: [request("p1", inPath()), request("p2", inPath(PATH2))], attempts: [attempt("a1", "failed", 1, inPath()), attempt("a2", "passed", 2, inPath(PATH2))],
        paths: [ONBOARDING, { ...ONBOARDING, id: PATH2, name: "Refresher" }],
      });
      eq("two paths hold the course: each row its own path's figures and name",
        ["p1", "p2"].map((id) => [twoPaths.row(id).current_status, twoPaths.row(id).place?.path_name]), [["failed", "Onboarding"], ["passed", "Refresher"]]);
      const COMPLETED = [attempt("a1", "completed", 1, inPath()), attempt("a2", "completed", 1, LIBRARY)];
      const rule = async (step: boolean | null, courseRule: boolean) => {
        const x = await open({ rows: TWO, attempts: COMPLETED, courseRule, paths: [{ ...ONBOARDING, steps: [{ course: COURSE, rule: step }] }] });
        return [x.row("r-path").result_stands, x.row("r-lib").result_stands];
      };
      eq("completed without a verdict, [path stands, Library stands]: the step's own rule decides the path row, the course's the Library row, and a step with no rule of its own takes the course's",
        [await rule(true, false), await rule(false, true), await rule(null, true), await rule(null, false)], [[false, true], [true, false], [false, false], [true, true]]);
      const decided = await open({ rows: [request("d-path", { ...inPath(), status: "approved", decided_at: "2026-02-06T00:00:00Z" }), request("d-lib", { ...LIBRARY, status: "rejected", decided_at: "2026-02-06T00:00:00Z" })], attempts: BOTH });
      eq("a decided row's request-time result is its own product's", [decided.row("d-path").request_time_result, decided.row("d-lib").request_time_result],
        [{ score: 40, status: "failed" }, { score: 90, status: "passed" }]);
      const preview = await open({ rows: [request("r-lib", LIBRARY)], attempts: [attempt("a-prev", "passed", 1, { context_kind: "preview", context_key: "preview" })] });
      eq("a Preview counts in no row", figures(preview.row("r-lib")), [null, null, 0, false, false]);
      const journey = await open({ rows: [request("j", { context_kind: "journey", context_key: "journey:e:d", status: "approved", source: "restart" })], attempts: BOTH });
      eq("a grant re-issued on a journey day: its own chip, no other product's figures", [journey.row("j").place, journey.row("j").current_status], [{ kind: "journey", path_name: null }, null]);
    }

    console.log("\n(b) a retake is known by the grant that opened it (N9)");
    {
      const r = await open({
        rows: [request("g", { ...LIBRARY, status: "approved", used_at: "2026-02-03T00:00:00Z", used_attempt_id: "a2", created_at: "2026-02-02T00:00:00Z" }), request("r-path", inPath())],
        attempts: [attempt("a1", "failed", 1, inPath()), attempt("a2", "passed", 4, inPath())],
      });
      eq("a retake in the path opened by a grant with another context: the path row reads the retake's result", figures(r.row("r-path")), ["passed", 90, 2, true, false]);
      eq("…and the grant's own row still finds the retake it opened", r.row("g").opened_retake, { attempt_id: "a2", status: "passed", score: 90 });
    }

    console.log("\n(c) the paths cannot be read, or the path or the step is gone");
    {
      const r = await open({ rows: TWO, attempts: BOTH, failing: ["learning_paths"] });
      eq("the paths unreadable: the pending path row reads unavailable, the Library row as before; one log line",
        [r.row("r-path").history_unavailable, r.row("r-path").result_stands, figures(r.row("r-lib")), r.events], [true, false, ["passed", 90, 1, true, false], ["attempt_requests_paths_unreadable"]]);
      eq("…its chip names no path, and no path is offered for a bulk grant", [r.html.includes(">Learning Path<"), r.courses.map((c) => c.paths)], [true, [null, null]]);
      const gone = await open({ rows: TWO, attempts: [attempt("a1", "passed", 1, inPath())], paths: [{ ...ONBOARDING, steps: [] }] });
      eq("the course no longer a step: nothing stands to confirm (the approval refuses it by name), the chip still names the path",
        [figures(gone.row("r-path")), gone.row("r-path").place], [["passed", 90, 1, false, false], { kind: "path", path_name: "Onboarding" }]);
    }

    console.log("\n(d) a database without 0107");
    {
      for (const no0103 of [false, true]) {
        const r = await open({ no0107: true, no0103, rows: TWO.slice(0, 1), attempts: BOTH });
        eq(`today's figures over every row of the course, no chip, no path to choose, nothing unavailable${no0103 ? " (nor 0103)" : ""}`,
          [figures(r.row("r-lib")), r.row("r-lib").place, r.html.includes(">Library<"), r.html.includes("Grant in:"), r.courses.map((c) => c.paths), r.events], [["passed", 90, 1, true, false], null, false, false, [null, null], []]);
      }
    }

    console.log("\n(e) the paths a bulk grant can be made in");
    {
      const r = await open({ paths: [ONBOARDING, { id: PATH2, name: "Closed", active: false, steps: [{ course: COURSE }] }] });
      eq("per course: the active paths that hold it", r.courses.map((c) => [c.id, c.paths]), [[COURSE, [{ id: PATH, name: "Onboarding" }]], [OTHER, []]]);
      eq("…the panel says where it grants, the Library first", [r.html.includes('data-testid="bulk-grant-in"'), r.html.includes(">Grant in: Library</option>")], [true, true]);
      eq("…read for this organisation, on the service client, after the role check",
        requests.filter((q) => q.path === "/rest/v1/learning_paths").map((q) => [q.query.get("organization_id"), q.apikey]), [["eq.o1", SERVICE_KEY]]);
      let denied = "";
      try { await open({ role: "user", rows: TWO, attempts: BOTH }); } catch (e) { denied = String((e as { digest?: string }).digest ?? ""); }
      eq("a learner is sent away before any request, path or name is read",
        [denied.includes("/acme/dashboard?denied=1"), requests.some((q) => ["/rest/v1/attempt_requests", "/rest/v1/learning_paths"].includes(q.path))], [true, false]);
    }

    console.log("\n(f) the request count (in the page; requireOrgAccess included, no layout, no middleware)");
    {
      const two = await open({ rows: TWO, attempts: BOTH });
      const many = await open({
        rows: Array.from({ length: 60 }, (_, i) => request(`m${i}`, { ...(i % 2 ? inPath() : LIBRARY), user_id: `u${i}` })),
        attempts: Array.from({ length: 60 }, (_, i) => ({ ...attempt(`m${i}`, "failed", 1, i % 2 ? inPath() : LIBRARY), user_id: `u${i}` })),
      });
      eq("the same for 2 rows and for 60", [two.calls, many.calls], [16, 16]);
      const old = await open({ no0107: true, rows: TWO, attempts: BOTH });
      eq("…without 0107: one more (the attempts read falls back once)", old.calls, 17);
    }
    {
      // The panel's own steps run in a browser; what it sends and says is read from the source.
      const src = readFileSync("app/[org]/(admin)/attempt-requests/attempt-requests-queue.tsx", "utf8").replace(/\r\n/g, "\n");
      const panel = src.slice(src.indexOf("function BulkGrantPanel("), src.indexOf("function RequestCard("));
      eq("the wire form: a path's id under path_id, none is the Library, by name", [wireContextFor(PATH), wireContextFor(null)], [{ kind: "path", path_id: PATH }, { kind: "individual" }]);
      eq("…the route's reader takes both back as they were sent", [PATH, null].map((id) => { const p = parseRequestContext(wireContextFor(id)); return p.ok ? wireContext(p.context) : null; }), [wireContextFor(PATH), wireContextFor(null)]);
      eq("the panel sends it on every grant, drops a path when the module changes, and names the product the answer carries",
        [/context: wireContextFor\(pathId \|\| null\),/.test(panel), /setCourseId\(e\.target\.value\);\s*setPathId\(""\);/.test(panel), /const done = j\.context;/.test(panel), (panel.match(/\$\{where\}/g) ?? []).length], [true, true, true, 2]);
      const inbox = readFileSync("app/[org]/(admin)/tickets/tickets-inbox.tsx", "utf8");
      eq("a manager's ticket says its retry is for the Library course only, on the grant action only",
        /\{primary === "grant_retry" && <p [^>]*>Retry for the Library course only\.<\/p>\}/.test(inbox), true);
    }
    eq("the stub answered every request the page made", [...new Set(unmatched)], []);
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
