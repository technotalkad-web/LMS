/**
 * Unit test for ADR 0024 P2-5 (one person can hold a Preview row and a real
 * row of a course) on the three grant routes, run for real under a stubbed
 * fetch: POST /api/attempt-requests (the learner's request), PATCH
 * /api/attempt-requests/{id} (the approval) and POST
 * /api/attempt-requests/bulk (the bulk grant). next/headers is stubbed (the
 * cookie jar and the request headers); everything below it is the real code:
 * the session check, the strict reads, computeScoring, requestDecision,
 * approvalDecision, bulkEligibility, the inserts and the updates.
 *
 * The request and the approval read one product context's rows by its key
 * (ADR 0024 step 37, readRecordsInContext), so a Preview is another
 * context's row; the bulk grant pages one context's rows (individualContextOnly
 * for the Individual course, the key for a path):
 *   (a) the request: a member whose only completed row is a Preview has no
 *       official result (409, nothing inserted); a real official attempt
 *       beside a completed Preview is the one scored;
 *   (b) the approval: an earlier passed Preview beside a later failed real
 *       attempt is a plain approve (no override); the reverse needs the
 *       override; a Preview alone is no official result;
 *   (c) the bulk grant: a staff member whose only failed row is a Preview is
 *       not granted, one who passed for real beside a failed Preview is not
 *       granted, one who failed for real beside a passed Preview is;
 *   (d) each on a database without 0107 (the stub answers the filter with the
 *       missing-column error naming context_kind): one failed read, then
 *       today's read once without the filter, and today's outcome;
 *   (e) any other error on the filtered read fails closed as the route does
 *       today (503), after one attempts read, with nothing written;
 *   (f) ADR 0030 rule 10: the bulk grant mails only the granted learners
 *       whose membership counts, from one read of the org's members that
 *       count; when that read fails the grants stand and nothing is sent;
 *   (g) step 37, the request on a learning path's step: what it inserts, the
 *       forged path ids, the contexts refused before any read, one product's
 *       result never deciding another's request, a database without 0107;
 *   (h) step 37, the approval in the stored row's context: the step's rule,
 *       a context in the body ignored, a path or step gone, the roles,
 *       another organisation's row, two approvals of one request;
 *   (i) step 37, the bulk grant in one context: who is granted, the open
 *       rows, the forged path ids, a database without 0107.
 *       The calls of a path request and a path approval are pinned;
 *   (j) a grant that lapsed unused never blocks a new request or a bulk
 *       grant: it is closed in its own context first, and only it; a close
 *       that fails, and two requests at once.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/attempt-requests-routes.test.ts   (or npm run test:unit)
 */
import Module from "node:module";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Req = { method: string; path: string; select: string; query: URLSearchParams; body: unknown };

const SUPABASE = "http://stub.supabase.test";
const ORG = "o1";
const COURSE = "c1";
const VERSION = "v1";
const ME = { id: "u-me", aud: "authenticated", role: "authenticated", email: "caller@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: ME });
const missingColumn = (column: string) => ({ code: "42703", message: `column ${column} does not exist` });
const NO_CONTEXT = missingColumn("course_attempts.context_kind");
const PATH = "20000000-0000-4000-8000-00000000000a";
const OTHER_PATH = "20000000-0000-4000-8000-00000000000b";
const ENROL = "40000000-0000-4000-8000-000000000001";
const DAY = "50000000-0000-4000-8000-000000000001";
/** The middleware's one call on every request, which the stub does not run. */
const MIDDLEWARE = 1;
const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" };

// The routes' only cookie-bound import. Everything below it is the real code.
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }], set() {} }),
      headers: async () => new Headers({ host: "lms.test", "x-forwarded-proto": "https" }),
    };
  }
  return load.call(this, request, ...rest);
};

/* ---------------- the world behind the stub ---------------- */
let requests: Req[] = [];
let attempts: Row[] = [];
let callerRole = "user";
let no0107 = false;
let filteredError: { code: string; message: string } | null = null;
let pendingRequest: Row | null = null;
/** The approval's read of its own row fails with this. */
let rowError: { code: string; message: string } | null = null;
/** (g), (h): the course as a step of PATH. `org`: whose path it is; `step`: the course is on it; `rule`: the step's own pass rule. */
type PathWorld = { org: string; active: boolean; step: boolean; enrolled: boolean; rule: boolean | null; /** The step's own read, after launch_context's answer. */ late?: "gone" | "unreadable" };
let pathWorld: PathWorld | null = null;
/** The approved grants of the learner, and an insert refused by the one-open index. */
let grants: Row[] = [];
let openTaken = false;
/** (i), (j): the learners' open requests and unused grants, any context; an insert adds its rows. */
let openRequests: Row[] = [];
/** (j): the close of a lapsed grant fails with this. */
let closeError: { code: string; message: string } | null = null;
/**
 * (f) only: the learners' member rows (ADR 0030 rule 10) and their emails.
 * Null elsewhere: no member row but the caller's, and no email, as before.
 */
let mailWorld: { statuses: Record<string, string>; countingFails: boolean } | null = null;
const unmatched: string[] = [];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
/** PostgREST's eq / neq / in / lt / is, enough for the routes' reads and the close of a lapsed grant. */
const NO_0107_COLUMNS = /\b(context_kind|context_key|learning_path_id|journey_enrollment_id|journey_day)\b/;
const matches = (r: Row, q: URLSearchParams) =>
  [...q.entries()].every(([k, v]) => {
    if (RESERVED.has(k)) return true;
    const dot = v.indexOf(".");
    const op = v.slice(0, dot);
    const val = v.slice(dot + 1);
    const cell = r[k] === null || r[k] === undefined ? "null" : String(r[k]);
    if (op === "eq") return cell === val;
    if (op === "neq") return cell !== val;
    if (op === "in") return val.replace(/^\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")).includes(cell);
    if (op === "lt") return r[k] != null && Date.parse(cell) < Date.parse(val);
    if (op === "is") return cell === val;
    return true;
  });
/** 0107's one-open index over `openRequests` (0083's where there is no context). */
const isOpen = (r: Row) => r.status === "pending" || (r.status === "approved" && (r.used_at ?? null) === null);
const slotOf = (r: Row) => [r.user_id, r.course_id, r.learning_path_id ? `path:${r.learning_path_id}` : "individual"].join("|");

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const accept = new Headers(init?.headers).get("accept") ?? "";
  const select = url.searchParams.get("select") ?? "";
  const p = url.pathname;
  let body: unknown = null;
  if (typeof init?.body === "string") { try { body = JSON.parse(init.body); } catch { body = init.body; } }
  requests.push({ method, path: p, select, query: url.searchParams, body });
  const one = (row: Row | null) => (accept.includes("vnd.pgrst.object") ? json(row) : json(row ? [row] : []));

  if (p === "/auth/v1/user") return json(ME);
  if (p === "/rest/v1/organizations") return json([{ id: ORG, name: "Org", slug: "org", deleted_at: null }]);
  // The caller's own row, read by lib/auth/org-membership.ts (role and status).
  if (p === "/rest/v1/organization_members" && mailWorld && select === "user_id,role,status") {
    // countingMemberIds: the org's active rows (one read for the whole run).
    if (mailWorld.countingFails) return json({ code: "XX000", message: "stub read failure" }, 500);
    const rows = Object.entries(mailWorld.statuses).map(([user_id, status]) => ({ user_id, organization_id: ORG, role: "user", status }));
    return json(rows.filter((r) => matches(r, url.searchParams)));
  }
  if (p === "/rest/v1/organization_members") return json(select === "role,status" ? [{ role: callerRole, status: "active" }] : []);
  if (p === "/rest/v1/courses") return json([{ id: COURSE, title: "Home loans", pass_required: false }]);
  if (p === "/rest/v1/course_versions") return json([{ id: VERSION }]);
  if (p === "/rest/v1/course_attempts" && method === "GET") {
    if (url.searchParams.has("context_kind") || url.searchParams.has("context_key")) {
      if (no0107) return json(NO_CONTEXT, 400);
      if (filteredError) return json(filteredError, 500);
    }
    return json(attempts.filter((r) => matches(r, url.searchParams)));
  }
  if (p === "/rest/v1/learning_paths") {
    return json((pathWorld ? [{ id: PATH, organization_id: pathWorld.org, is_active: pathWorld.active }] : []).filter((r) => matches(r, url.searchParams)));
  }
  if (p === "/rest/v1/learning_path_courses") {
    if (no0107 && select.includes("pass_required")) return json(missingColumn("learning_path_courses.pass_required"), 400);
    if (pathWorld?.late) return pathWorld.late === "gone" ? json([]) : json(TIMEOUT, 500);
    return json((pathWorld?.step ? [{ path_id: PATH, course_id: COURSE, pass_required: pathWorld.rule }] : []).filter((r) => matches(r, url.searchParams)));
  }
  if (p === "/rest/v1/rpc/launch_context") {
    if (no0107) return json({ code: "PGRST202", message: "Could not find the function public.launch_context in the schema cache" }, 404);
    // The facts for the user, organisation, course and path the route names; only the caller holds the path.
    const a = body as Row;
    const w = pathWorld && a.p_path === PATH && a.p_org === pathWorld.org ? pathWorld : null;
    return json({
      v: 1, member: { active: true },
      course: { found: a.p_course === COURSE, is_active: true, visibility: "private", individual: { enrolled: true, upcoming_at: null } },
      path: w
        ? { found: true, is_active: w.active, visibility: "private", sequence_mode: null, enrolled: w.enrolled && a.p_user === ME.id, self_row: false,
            course_step: w.step ? 1 : null, steps: w.step ? [{ course_id: COURSE, step_number: 1, release_at: null, done: false }] : [] }
        : { found: false },
      journey: null, holders: { paths: [], journey_days: [] }, run: null,
    });
  }
  if (p === "/rest/v1/attempt_requests") {
    if (no0107 && (NO_0107_COLUMNS.test(select) || NO_0107_COLUMNS.test(JSON.stringify(body ?? null)))) return json(missingColumn("attempt_requests.context_kind"), 400);
    if (no0107 && [...url.searchParams.keys()].some((k) => NO_0107_COLUMNS.test(k))) return json(missingColumn("attempt_requests.context_kind"), 400);
    if (method === "POST") {
      const rows = Array.isArray(body) ? (body as Row[]) : [body as Row];
      const taken = new Set(openRequests.filter(isOpen).map(slotOf));
      if (openTaken || rows.some((r) => taken.has(slotOf(r)))) return json({ code: "23505", message: "duplicate key value violates unique constraint" }, 409);
      openRequests.push(...rows.map((r) => ({ used_at: null, ...r })));
      return accept.includes("vnd.pgrst.object") ? json({ id: "req-new" }) : json(rows.map((r) => ({ user_id: r.user_id, id: "req-new" })), 201);
    }
    if (method === "PATCH" && (body as Row).status === "expired") {
      if (closeError) return json(closeError, 500);
      const rows = openRequests.filter((r) => matches(r, url.searchParams));
      for (const r of rows) r.status = "expired";
      return json(rows.map((r) => ({ id: r.id })));
    }
    if (method === "PATCH") {
      // A decision names the status it decides from: the row is decided once.
      if (url.searchParams.get("status") === "eq.pending") {
        if (!pendingRequest || !matches(pendingRequest, url.searchParams)) return one(null);
        Object.assign(pendingRequest, body as Row);
      }
      return one({ id: String(url.searchParams.get("id") ?? "").replace(/^eq\./, "") });
    }
    // The approval's own row by its id; the approved grants; the open rows, by the read's filters.
    if (select.startsWith("id,organization_id,course_id,user_id,status") && rowError) return json(rowError, rowError.code === "22P02" ? 400 : 500);
    if (select.startsWith("id,organization_id,course_id,user_id,status")) return json(pendingRequest ? [{ ...pendingRequest }] : []);
    if (select.includes("used_attempt_id")) return json(grants);
    return json(openRequests.filter((r) => matches(r, url.searchParams)));
  }
  if (p === "/rest/v1/profiles" && mailWorld) {
    const ids = (url.searchParams.get("id") ?? "").replace(/^in\.\(|\)$/g, "").split(",").filter(Boolean);
    return json(ids.map((id) => ({ id, email: `${id}@example.test` })));
  }
  if (p === "/rest/v1/profiles") return json([]);
  if (p.startsWith("/rest/v1/rpc/")) return json([]);
  if (p === "/rest/v1/mail_outbox") return json({ code: "PGRST205", message: "Could not find the table 'public.mail_outbox' in the schema cache" }, 404); // no waiting list here: the mail goes as it does without one
  if (p.startsWith("/rest/v1/")) return json([]);
  unmatched.push(`${method} ${p}`);
  return json([]);
};

/* ---------------- rows ---------------- */
const at = (d: number, h = 9) => `2026-11-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:00:00Z`;
/** The context columns of a row: a kind, or a path's key; undefined on a database without 0107. */
const contextOf = (kind?: string): Row =>
  kind === undefined ? {} : { context_kind: kind.split(":")[0], context_key: kind, learning_path_id: kind.startsWith("path:") ? kind.slice(5) : null };
/** A completed attempt of `user` on the course, its outcome, its day, its context (undefined: a database without 0107). */
const done = (id: string, user: string, ss: "passed" | "failed", d: number, kind?: string): Row => ({
  id, user_id: user, organization_id: ORG, course_version_id: VERSION, score: ss === "passed" ? 0.9 : 0.4,
  started_at: at(d), completed_at: at(d, 10), completion_status: "completed", success_status: ss, status: ss, is_revision: false,
  ...contextOf(kind),
});
const open = (id: string, user: string, d: number, kind?: string): Row => ({
  id, user_id: user, organization_id: ORG, course_version_id: VERSION, score: null,
  started_at: at(d), completed_at: null, completion_status: "in_progress", success_status: "unknown", status: "in_progress", is_revision: false,
  ...contextOf(kind),
});
/** Drops the key, as a row read from a database without 0107. */
const bare = (rows: Row[]) => rows.map(({ context_kind: _k, context_key: _c, learning_path_id: _p, ...r }) => (void _k, void _c, void _p, r));

const attemptReads = () => requests.filter((r) => r.path === "/rest/v1/course_attempts" && r.method === "GET");
const contextFilters = () => attemptReads().map((r) => r.query.get("context_key") ?? r.query.get("context_kind"));
const isClose = (r: Req) => r.path === "/rest/v1/attempt_requests" && r.method === "PATCH" && (r.body as Row).status === "expired";
const closes = () => requests.filter(isClose);
const requestWrites = () => requests.filter((r) => r.path === "/rest/v1/attempt_requests" && (r.method === "POST" || r.method === "PATCH") && !isClose(r));

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  const realError = console.error;
  globalThis.fetch = stub as typeof fetch;
  console.warn = () => {};
  console.error = () => {};
  try {
    const requestRoute = await import("../../app/api/attempt-requests/route");
    const approveRoute = await import("../../app/api/attempt-requests/[id]/route");
    const bulkRoute = await import("../../app/api/attempt-requests/bulk/route");
    const { REQUEST_MESSAGES } = await import("../../lib/attempts/request-decision");

    const world = (o: {
      rows: Row[]; role?: string; no0107?: boolean; filteredError?: { code: string; message: string } | null;
      mail?: { statuses: Record<string, string>; countingFails?: boolean };
      path?: Partial<PathWorld> | null; grants?: Row[]; openTaken?: boolean; openRequests?: Row[];
      rowError?: { code: string; message: string }; closeError?: { code: string; message: string };
    }) => {
      requests = [];
      attempts = o.rows.map((r) => ({ ...r }));
      callerRole = o.role ?? "user";
      no0107 = o.no0107 ?? false;
      filteredError = o.filteredError ?? null;
      pathWorld = o.path === undefined || o.path === null ? null : { org: ORG, active: true, step: true, enrolled: true, rule: null, ...o.path };
      grants = o.grants ?? [];
      openTaken = o.openTaken ?? false;
      openRequests = (o.openRequests ?? []).map((r) => ({ ...r }));
      closeError = o.closeError ?? null;
      rowError = o.rowError ?? null;
      mailWorld = o.mail ? { statuses: o.mail.statuses, countingFails: o.mail.countingFails ?? false } : null;
    };
    const ask = async (o: Parameters<typeof world>[0] & { body?: Row }) => {
      world(o);
      const res = await requestRoute.POST(
        new Request("http://lms.test/api/attempt-requests", { method: "POST", body: JSON.stringify({ orgSlug: "org", courseId: COURSE, reason: "Please, one more", ...o.body }) })
      );
      return { status: res.status, body: (await res.json()) as Row };
    };
    /** The approval of the row the world holds: `row` its context columns (none: Individual) and any other column. */
    const decide = async (o: { override?: boolean; body?: Row }) => {
      const res = await approveRoute.PATCH(
        new Request("http://lms.test/api/attempt-requests/req-1?orgSlug=org", {
          method: "PATCH",
          body: JSON.stringify({ action: "approve", note: o.override ? "A reason given" : "", ...(o.override ? { override_passed: true } : {}), ...o.body }),
        }),
        { params: Promise.resolve({ id: "req-1" }) }
      );
      return { status: res.status, body: (await res.json()) as Row };
    };
    const approve = async (o: Parameters<typeof world>[0] & { override?: boolean; row?: Row; body?: Row }) => {
      world({ ...o, role: o.role ?? "admin" });
      pendingRequest = {
        id: "req-1", organization_id: ORG, course_id: COURSE, user_id: ME.id, status: "pending",
        ...(o.no0107 ? {} : { context_kind: "individual", learning_path_id: null, journey_enrollment_id: null, journey_day: null, journey_day_id: null }), ...o.row,
      };
      return decide(o);
    };
    const bulk = async (o: Parameters<typeof world>[0] & { body?: Row }) => {
      world({ ...o, role: o.role ?? "admin" });
      const res = await bulkRoute.POST(
        new Request("http://lms.test/api/attempt-requests/bulk?orgSlug=org", { method: "POST", body: JSON.stringify({ courseId: COURSE, expires_in_days: 30, ...o.body }) })
      );
      return { status: res.status, body: (await res.json()) as Row };
    };
    const inserted = () => requestWrites().filter((r) => r.method === "POST").flatMap((r) => (Array.isArray(r.body) ? (r.body as Row[]) : [r.body as Row]));
    const approvals = () => requestWrites().filter((r) => r.method === "PATCH" && (r.body as Row).status === "approved").map((r) => r.body as Row);

    /* ---------------- (a) the request ---------------- */
    console.log("\n(a) POST /api/attempt-requests: a Preview is never the official result");
    {
      const r = await ask({ rows: [done("pv", ME.id, "failed", 1, "preview")] });
      eq("a member whose only completed row is a failed Preview: 409, no official result", [r.status, r.body.error], [409, REQUEST_MESSAGES.no_official_result]);
      eq("…nothing inserted", inserted().length, 0);
      eq("…one attempts read, the Individual course's rows by their key", contextFilters(), ["eq.individual"]);
      const r2 = await ask({ rows: [done("pv", ME.id, "passed", 1, "preview"), open("real", ME.id, 2, "individual")] });
      eq("a completed Preview beside a real attempt still in progress: 409, no official result yet (the Preview is not it)",
        [r2.status, r2.body.error, inserted().length], [409, REQUEST_MESSAGES.no_official_result, 0]);
      const r3 = await ask({ rows: [done("pv", ME.id, "passed", 1, "preview"), done("real", ME.id, "failed", 2, "individual")] });
      eq("a real failed attempt beside an earlier passed Preview: the request is made", [r3.status, r3.body.ok], [200, true]);
      eq("…one request inserted, then attempts_used from the real attempt (1)",
        [inserted().length, requestWrites().filter((q) => q.method === "PATCH").map((q) => (q.body as Row).attempts_used)], [1, [1]]);
    }
    console.log("\n(a') the request on a database without 0107");
    {
      const r = await ask({ rows: bare([done("pv", ME.id, "failed", 1, "preview")]), no0107: true });
      eq("the filter's 42703, then today's read once without it", contextFilters(), ["eq.individual", null]);
      eq("…the insert names no context column", Object.keys(inserted()[0] ?? {}).filter((k) => NO_0107_COLUMNS.test(k)), []);
      eq("…today's outcome: the row (no context column) counts, the request is made", [r.status, inserted().length], [200, 1]);
      const r2 = await ask({ rows: bare([done("pv", ME.id, "passed", 1, "preview"), open("real", ME.id, 2, "individual")]), no0107: true });
      eq("…the in-progress case reads as today too (the earlier completed row is the official result)", [r2.status, contextFilters()], [200, ["eq.individual", null]]);
    }
    console.log("\n(a'') the request fails closed on any other error of the filtered read");
    {
      const r = await ask({ rows: [done("real", ME.id, "failed", 1, "individual")], filteredError: TIMEOUT });
      eq("a timeout on the filtered read: 503 records_unreadable, one attempts read, nothing inserted",
        [r.status, r.body.error, attemptReads().length, inserted().length], [503, "records_unreadable", 1, 0]);
    }

    /* ---------------- (b) the approval ---------------- */
    console.log("\n(b) PATCH /api/attempt-requests/{id}: the approval rule reads the real attempts only");
    {
      const r = await approve({ rows: [done("pv", ME.id, "passed", 1, "preview"), done("real", ME.id, "failed", 2, "individual")] });
      eq("an earlier passed Preview, a later failed real attempt: a plain approve (200), no override marker",
        [r.status, approvals().length, approvals().map((a) => "override_confirmed" in a)], [200, 1, [false]]);
      eq("…one attempts read, the Individual course's rows by their key", contextFilters(), ["eq.individual"]);
      const r2 = await approve({ rows: [done("pv", ME.id, "failed", 1, "preview"), done("real", ME.id, "passed", 2, "individual")] });
      eq("an earlier failed Preview, a later passed real attempt: the result stands, 409 needs the override",
        [r2.status, r2.body.error, approvals().length], [409, REQUEST_MESSAGES.needs_override_passed, 0]);
      const r3 = await approve({ rows: [done("pv", ME.id, "failed", 1, "preview"), done("real", ME.id, "passed", 2, "individual")], override: true });
      eq("…with the confirmation and a reason, a passed real result is approved with the marker", [r3.status, approvals().map((a) => a.override_confirmed)], [200, [true]]);
      const r4 = await approve({ rows: [done("pv", ME.id, "failed", 1, "preview")] });
      eq("a Preview alone: 409, no official result, nothing approved", [r4.status, r4.body.error, approvals().length], [409, REQUEST_MESSAGES.no_official_result, 0]);
    }
    console.log("\n(b') the approval on a database without 0107");
    {
      const r = await approve({ rows: bare([done("pv", ME.id, "passed", 1, "preview"), done("real", ME.id, "failed", 2, "individual")]), no0107: true });
      eq("the filter's 42703, then today's read once without it", contextFilters(), ["eq.individual", null]);
      eq("…today's outcome: the earlier passed row is the official result, so the override is asked for",
        [r.status, r.body.error, approvals().length], [409, REQUEST_MESSAGES.needs_override_passed, 0]);
    }
    console.log("\n(b'') the approval fails closed on any other error of the filtered read");
    {
      const r = await approve({ rows: [done("real", ME.id, "failed", 1, "individual")], filteredError: TIMEOUT });
      eq("a timeout on the filtered read: 503 records_unreadable, one attempts read, nothing approved",
        [r.status, r.body.error, attemptReads().length, approvals().length], [503, "records_unreadable", 1, 0]);
    }

    /* ---------------- (g) the request on a path's step ---------------- */
    const { CONTEXT_MESSAGES } = await import("../../lib/attempts/request-context");
    const KEY = `path:${PATH}`;
    const onPath = { context: { kind: "path", path_id: PATH } };
    const pathRow = { context_kind: "path", learning_path_id: PATH };
    console.log("\n(g) POST /api/attempt-requests on a learning path's step");
    {
      const FAILED_IN_PATH = [done("p1", ME.id, "failed", 1, KEY)];
      const r = await ask({ rows: FAILED_IN_PATH, path: {}, body: onPath });
      eq("a step failed in the path: the request is made with the path's tags, for the session's learner",
        [r.status, inserted().map((x) => [x.user_id, x.organization_id, x.course_id, x.status, x.context_kind, x.learning_path_id])], [200, [[ME.id, ORG, COURSE, "pending", "path", PATH]]]);
      eq("…the generated key is never written", inserted().some((x) => "context_key" in x), false);
      eq("…the answer says the context decided, in the body's own form", r.body.context, onPath.context);
      eq("…one launch_context call, for the session's learner, the organisation, the course and the path",
        requests.filter((q) => q.path === "/rest/v1/rpc/launch_context").map((q) => q.body), [{ p_user: ME.id, p_org: ORG, p_course: COURSE, p_path: PATH, p_enrollment: null, p_day_id: null, p_day: null }]);
      eq("…the path's rows by their key, and attempts_used from them (1)",
        [contextFilters(), requestWrites().filter((q) => q.method === "PATCH").map((q) => (q.body as Row).attempts_used)], [[`eq.${KEY}`], [1]]);
      eq("the calls of a path request before the administrators' mail finds nobody: 18 with the middleware's, within 40", requests.length + MIDDLEWARE, 18);
      const own = await ask({ rows: [done("i1", ME.id, "failed", 1, "individual")] });
      eq("the Individual insert names no context column (0107 labels the row)", [own.status, Object.keys(inserted()[0] ?? {}).filter((k) => NO_0107_COLUMNS.test(k))], [200, []]);
      eq("…the calls of an Individual request, the same way: 14", requests.length + MIDDLEWARE, 14);
      const misnamed = await ask({ rows: [done("i1", ME.id, "failed", 1, "individual")], path: {}, body: { path_id: PATH, Context: onPath.context } });
      eq("…the answer says Individual, so a body that misnames its context is seen", [own.body.context, misnamed.body.context], [{ kind: "individual" }, { kind: "individual" }]);
      const named = await ask({ rows: FAILED_IN_PATH, path: {}, body: { ...onPath, userId: "u-other", user_id: "u-other", organization_id: "o2" } });
      eq("a learner or an organisation named in the body is not read", [named.status, inserted().map((x) => [x.user_id, x.organization_id])], [200, [[ME.id, ORG]]]);

      for (const [what, path, id] of [
        ["another organisation's path", { org: "o2" }, PATH],
        ["a path that does not exist", {}, OTHER_PATH],
        ["a path the learner is not enrolled on", { enrolled: false }, PATH],
        ["a path the course is not a step of", { step: false }, PATH],
        ["an inactive path", { active: false }, PATH],
      ] as Array<[string, Partial<PathWorld>, string]>) {
        const f = await ask({ rows: FAILED_IN_PATH, path, body: { context: { kind: "path", path_id: id } } });
        eq(`${what}: 400, nothing inserted, no attempt read`, [f.status, f.body.error, requestWrites().length, attemptReads().length], [400, CONTEXT_MESSAGES.not_enrolled, 0, 0]);
      }
      for (const [late, status, error] of [["gone", 400, CONTEXT_MESSAGES.not_enrolled], ["unreadable", 503, "records_unreadable"]] as const) {
        const f = await ask({ rows: FAILED_IN_PATH, path: { late }, body: onPath });
        eq(`the step's own read ${late} after the entitlement held: ${status}, nothing inserted`, [f.status, f.body.error, requestWrites().length], [status, error, 0]);
      }
      for (const [what, context, error] of [
        ["a journey day", { kind: "journey", journey_enrollment_id: ENROL, day_id: DAY }, CONTEXT_MESSAGES.journey],
        ["a Preview", { kind: "preview" }, CONTEXT_MESSAGES.preview],
        ["a path id that is not an id", { kind: "path", path_id: "p1" }, CONTEXT_MESSAGES.malformed],
      ] as Array<[string, Row, string]>) {
        const f = await ask({ rows: FAILED_IN_PATH, path: {}, body: { context } });
        eq(`${what}: 400 before any call`, [f.status, f.body.error, requests.length], [400, error, 0]);
      }

      const a = await ask({ rows: FAILED_IN_PATH });
      eq("a step failed in the path never opens an Individual request: 409, no official result there", [a.status, a.body.error, inserted().length], [409, REQUEST_MESSAGES.no_official_result, 0]);
      const b = await ask({ rows: [done("i1", ME.id, "failed", 1, "individual")], path: {}, body: onPath });
      eq("…and a failed Library course never opens a request on the path", [b.status, b.body.error, inserted().length], [409, REQUEST_MESSAGES.no_official_result, 0]);
      const c = await ask({ rows: [...FAILED_IN_PATH, open("p2", ME.id, 2, KEY)], path: {}, body: onPath, grants: [{ id: "g1", context_key: "individual", used_attempt_id: "p2", used_at: at(2), expires_at: null, created_at: at(1) }] });
      eq("a granted retake in progress in the path, whatever its grant's own context: 409", [c.status, c.body.error, inserted().length], [409, REQUEST_MESSAGES.retake_live, 0]);
      const d = await ask({ rows: [...FAILED_IN_PATH, open("i2", ME.id, 2, "individual")], path: {}, body: onPath, grants: [{ id: "g1", context_key: "individual", used_attempt_id: "i2", used_at: at(2), expires_at: null, created_at: at(1) }] });
      eq("…one in progress in the Library does not hold the path's request", [d.status, inserted().length], [200, 1]);
      const e = await ask({ rows: FAILED_IN_PATH, path: {}, body: onPath, openTaken: true });
      eq("an open request in the same path: 409 with the path's words", [e.status, e.body.error], [409, CONTEXT_MESSAGES.open_request_in_path]);
      const e2 = await ask({ rows: [done("i1", ME.id, "failed", 1, "individual")], openTaken: true });
      eq("…an open Individual request keeps today's words", [e2.status, e2.body.error], [409, "You already have an open attempt request for this course."]);
      const n = await ask({ rows: bare(FAILED_IN_PATH), path: {}, body: onPath, no0107: true });
      eq("without 0107: 503, nothing read past launch_context, nothing written", [n.status, n.body.error, attemptReads().length, requestWrites().length], [503, CONTEXT_MESSAGES.not_available_yet, 0, 0]);
      const t = await ask({ rows: FAILED_IN_PATH, path: {}, body: onPath, filteredError: TIMEOUT });
      eq("the path's rows unreadable: 503, nothing written", [t.status, t.body.error, requestWrites().length], [503, "records_unreadable", 0]);
    }

    /* ---------------- (h) the approval in the row's context ---------------- */
    console.log("\n(h) PATCH /api/attempt-requests/{id}: the stored row's context decides");
    {
      const LIB_PASS_PATH_FAIL = [done("i1", ME.id, "passed", 1, "individual"), done("p1", ME.id, "failed", 2, KEY)];
      const r = await approve({ rows: LIB_PASS_PATH_FAIL, path: {}, row: pathRow });
      eq("a path request, the step failed there and the Library passed: a plain approve", [r.status, approvals().length, approvals().map((a) => "override_confirmed" in a), contextFilters()], [200, 1, [false], [`eq.${KEY}`]]);
      eq("…the update names the row and its pending status, and rewrites no context",
        requestWrites().map((q) => [q.query.get("id"), q.query.get("status"), Object.keys(q.body as Row).filter((k) => NO_0107_COLUMNS.test(k))]), [["eq.req-1", "eq.pending", []]]);
      eq("…the calls of the approval, the learner's mail not set up here: 14 with the middleware's, within 40", requests.length + MIDDLEWARE, 14);
      const i = await approve({ rows: LIB_PASS_PATH_FAIL, path: {} });
      eq("the Individual request of the same learner: the Library's pass stands, 409", [i.status, i.body.error, approvals().length], [409, REQUEST_MESSAGES.needs_override_passed, 0]);
      const f = await approve({ rows: LIB_PASS_PATH_FAIL, path: {}, body: { context: { kind: "path", path_id: PATH }, context_kind: "path", learning_path_id: PATH } });
      eq("…a path named in the approval's body changes nothing", [f.status, f.body.error, approvals().length, contextFilters()], [409, REQUEST_MESSAGES.needs_override_passed, 0, ["eq.individual"]]);

      const DONE_NOT_PASSED = [{ ...done("p1", ME.id, "failed", 1, KEY), success_status: "unknown", status: "completed" }];
      const lax = await approve({ rows: DONE_NOT_PASSED, path: { rule: false }, row: pathRow });
      eq("completed without a pass, a step that needs none: the result stands, the override is asked for", [lax.status, lax.body.error], [409, REQUEST_MESSAGES.needs_override_completed]);
      const strict = await approve({ rows: DONE_NOT_PASSED, path: { rule: true }, row: pathRow });
      eq("…a step that needs a pass, on a course that does not: it does not stand, a plain approve", [strict.status, approvals().length], [200, 1]);

      for (const [what, path] of [["an inactive path", { active: false }], ["a course that left the path", { step: false }], ["another organisation's path", { org: "o2" }]] as Array<[string, Partial<PathWorld>]>) {
        const g = await approve({ rows: LIB_PASS_PATH_FAIL, path, row: pathRow });
        eq(`${what}: 409, nothing approved`, [g.status, g.body.error, requestWrites().length], [409, CONTEXT_MESSAGES.path_closed, 0]);
        const j = await approve({ rows: LIB_PASS_PATH_FAIL, path, row: pathRow, body: { action: "reject" } });
        eq("…it can still be rejected", [j.status, requestWrites().map((q) => (q.body as Row).status)], [200, ["rejected"]]);
      }
      const jr = await approve({ rows: LIB_PASS_PATH_FAIL, row: { context_kind: "journey", journey_enrollment_id: ENROL, journey_day: 2, journey_day_id: DAY } });
      eq("a journey day's row is not approved", [jr.status, jr.body.error, requestWrites().length], [409, CONTEXT_MESSAGES.journey, 0]);
      const broken = await approve({ rows: LIB_PASS_PATH_FAIL, row: { context_kind: "path", learning_path_id: null } });
      eq("a row whose context cannot be read: 503, nothing approved", [broken.status, broken.body.error, requestWrites().length], [503, "records_unreadable", 0]);

      for (const role of ["data_analyst", "user"]) {
        const x = await approve({ rows: LIB_PASS_PATH_FAIL, path: {}, row: pathRow, role });
        eq(`${role}: 403, the request is not read`, [x.status, requests.some((q) => q.path === "/rest/v1/attempt_requests")], [403, false]);
      }
      const o = await approve({ rows: LIB_PASS_PATH_FAIL, path: {}, row: { ...pathRow, organization_id: "o2" } });
      eq("another organisation's row: 404, nothing written", [o.status, requestWrites().length], [404, 0]);

      for (const action of ["approve", "reject"]) {
        const u = await approve({ rows: LIB_PASS_PATH_FAIL, path: {}, row: pathRow, body: { action }, rowError: TIMEOUT });
        eq(`${action}: the request's row cannot be read: 503, nothing written`, [u.status, requestWrites().length], [503, 0]);
      }
      const z = await approve({ rows: LIB_PASS_PATH_FAIL, path: {}, row: pathRow, rowError: { code: "22P02", message: "invalid input syntax for type uuid" } });
      eq("an id that is no uuid: 404 as before", [z.status, requestWrites().length], [404, 0]);

      // Two administrators approve the same row at the same time: both read it pending, one update finds it so.
      world({ rows: LIB_PASS_PATH_FAIL, path: {}, role: "admin" });
      pendingRequest = { id: "req-1", organization_id: ORG, course_id: COURSE, user_id: ME.id, status: "pending", ...pathRow };
      const both = await Promise.all([decide({}), decide({})]);
      eq("two approvals of one request: one is saved, the other answers 409", both.map((b) => b.status).sort(), [200, 409]);

      const n = await approve({ rows: bare([done("i1", ME.id, "failed", 1, "individual")]), no0107: true });
      const rowReads = requests.filter((q) => q.path === "/rest/v1/attempt_requests" && q.select.startsWith("id,organization_id"));
      eq("without 0107: the row is read once with its context, once without, and approved as Individual",
        [n.status, rowReads.map((q) => NO_0107_COLUMNS.test(q.select)), approvals().length], [200, [true, false], 1]);
    }

    /* ---------------- (i) the bulk grant in one context ---------------- */
    console.log("\n(i) POST /api/attempt-requests/bulk: one product context");
    {
      const ROWS = [
        done("a-p", "u-path-only", "failed", 1, KEY),
        done("b-i", "u-both", "failed", 1, "individual"),
        done("b-p", "u-both", "failed", 2, KEY),
        done("c-i", "u-lib-fail", "failed", 1, "individual"),
        done("c-p", "u-lib-fail", "passed", 2, KEY),
        done("d-p", "u-other-path", "failed", 1, `path:${OTHER_PATH}`),
      ];
      const tagged = () => inserted().map((x) => [x.user_id, x.context_kind ?? null, x.learning_path_id ?? null]);
      const openReads = () => requests.filter((q) => q.path === "/rest/v1/attempt_requests" && q.select === "user_id,status,used_at");
      const lib = await bulk({ rows: ROWS, path: {} });
      eq("the Library: a learner whose only fail is in a path is not granted, and no insert names a context column",
        [lib.status, tagged().sort()], [200, [["u-both", null, null], ["u-lib-fail", null, null]]]);
      eq("…its open rows are the Individual ones", openReads().map((q) => q.query.get("context_kind")), ["eq.individual"]);
      const onP = await bulk({ rows: ROWS, path: {}, body: onPath });
      eq("a path: only the learners who failed the step in that path, with the path's tags",
        [onP.status, onP.body.granted, tagged().sort()], [200, 2, [["u-both", "path", PATH], ["u-path-only", "path", PATH]]]);
      eq("…the attempts and the open rows by the path's key; the generated key is never written",
        [contextFilters(), openReads().map((q) => q.query.get("context_key")), inserted().some((x) => "context_key" in x)], [[`eq.${KEY}`], [`eq.${KEY}`], false]);
      eq("…no launch_context call per learner", requests.filter((q) => q.path === "/rest/v1/rpc/launch_context").length, 0);
      const OPEN = (kind: string): Row => ({ user_id: "u-both", course_id: COURSE, status: "pending", used_at: null, ...contextOf(kind) });
      const held = await bulk({ rows: ROWS, path: {}, openRequests: [OPEN(KEY)] });
      eq("an open request in the path does not hold back the Library's grant", [held.body.granted, held.body.skipped], [2, 0]);
      const held2 = await bulk({ rows: ROWS, path: {}, body: onPath, openRequests: [OPEN("individual")] });
      eq("…nor one in the Library the path's", [held2.body.granted, held2.body.skipped], [2, 0]);
      const held3 = await bulk({ rows: ROWS, path: {}, body: onPath, openRequests: [OPEN(KEY)] });
      eq("…one in the same path does", [held3.body.granted, held3.body.skipped, tagged()], [1, 1, [["u-path-only", "path", PATH]]]);
      const DONE = [{ ...done("x", "u-x", "failed", 1, KEY), success_status: "unknown", status: "completed" }];
      const must = await bulk({ rows: DONE, path: { rule: true }, body: onPath });
      const need = await bulk({ rows: DONE, path: { rule: false }, body: onPath });
      eq("the step's rule decides who did not pass, not the course's", [must.body.granted, need.body.granted], [1, 0]);
      const nobody = await bulk({ rows: [], path: {}, body: onPath });
      const allOpen = await bulk({ rows: ROWS.slice(0, 1), path: {}, body: onPath, openRequests: [{ ...OPEN(KEY), user_id: "u-path-only" }] });
      eq("every 200 says the context decided: granted, no attempt at all, nobody failed, everybody open already; and the Library's",
        [onP, nobody, need, allOpen, lib].map((x) => [x.status, x.body.granted, x.body.context]),
        [[200, 2, onPath.context], [200, 0, onPath.context], [200, 0, onPath.context], [200, 0, onPath.context], [200, 2, { kind: "individual" }]]);
      for (const [what, path] of [["another organisation's path", { org: "o2" }], ["an inactive path", { active: false }], ["a path the course is not a step of", { step: false }]] as Array<[string, Partial<PathWorld>]>) {
        const f = await bulk({ rows: ROWS, path, body: onPath });
        eq(`${what}: 404, no attempt read, nothing inserted`, [f.status, f.body.error, attemptReads().length, inserted().length], [404, CONTEXT_MESSAGES.not_a_step, 0, 0]);
      }
      for (const context of [{ kind: "journey", journey_enrollment_id: ENROL, day_id: DAY }, { kind: "preview" }, { kind: "path" }]) {
        const f = await bulk({ rows: ROWS, path: {}, body: { context } });
        eq(`${context.kind}${"journey_enrollment_id" in context || context.kind === "preview" ? "" : " with no id"}: 400 before any call`, [f.status, requests.length], [400, 0]);
      }
      const n = await bulk({ rows: bare(ROWS), path: { rule: null }, body: onPath, no0107: true });
      eq("a path without 0107: 503, no attempt read, nothing inserted", [n.status, n.body.error, attemptReads().length, inserted().length], [503, CONTEXT_MESSAGES.not_available_yet, 0, 0]);
      const an = await bulk({ rows: ROWS, path: {}, body: onPath, role: "data_analyst" });
      eq("a data analyst: 403, nothing inserted", [an.status, inserted().length], [403, 0]);
    }

    /* ---------------- (j) a grant that lapsed unused ---------------- */
    console.log("\n(j) a grant that lapsed unused is closed where its place is needed, and only it");
    {
      const PAST = "2026-11-02T00:00:00Z";
      const FUTURE = "2099-01-01T00:00:00Z";
      const grant = (id: string, user: string, kind: string | undefined, over: Row = {}): Row => ({
        id, organization_id: ORG, course_id: COURSE, user_id: user, status: "approved", used_at: null, expires_at: PAST, ...contextOf(kind), ...over,
      });
      const left = () => Object.fromEntries(openRequests.filter((r) => r.id !== undefined).map((r) => [String(r.id), r.status]));
      for (const [where, kind, other, body, taken] of [
        ["the Library", "individual", KEY, {}, "You already have an open attempt request for this course."],
        ["a path's step", KEY, "individual", onPath, CONTEXT_MESSAGES.open_request_in_path],
      ] as Array<[string, string, string, Row, string]>) {
        const o = { rows: [done("x1", ME.id, "failed", 1, kind)], path: {}, body };
        const r = await ask({ ...o, openRequests: [grant("lapsed", ME.id, kind)] });
        eq(`${where}: the learner whose grant lapsed asks again: 200, the grant closed, one request there`,
          [r.status, left(), inserted().map((x) => [x.status, x.learning_path_id ?? null])], [200, { lapsed: "expired" }, [["pending", kind === KEY ? PATH : null]]]);
        // Rows the close must leave: beside the lapsed one, each out of reach by one filter.
        await ask({ ...o, openRequests: [
          grant("lapsed", ME.id, kind),
          grant("used", ME.id, kind, { used_at: PAST }),
          grant("declined", ME.id, kind, { status: "rejected" }),
          grant("other-context", ME.id, other),
          grant("other-path", ME.id, `path:${OTHER_PATH}`),
          grant("other-course", ME.id, kind, { course_id: "c2" }),
          grant("other-learner", "u-other", kind),
        ] });
        eq("…never a used or declined one, nor one in another context or course, or another learner's", left(), {
          lapsed: "expired", used: "approved", declined: "rejected", "other-context": "approved", "other-path": "approved",
          "other-course": "approved", "other-learner": "approved",
        });
        eq("…the close names the organisation, the course and the learner", closes().map((q) => [q.query.get("organization_id"), q.query.get("course_id"), q.query.get("user_id")]), [[`eq.${ORG}`, `eq.${COURSE}`, `in.(${ME.id})`]]);
        for (const [what, over] of [["a live grant", { expires_at: FUTURE }], ["a grant with no end date", { expires_at: null }], ["a pending request", { status: "pending", expires_at: null }]] as Array<[string, Row]>) {
          const k = await ask({ ...o, openRequests: [grant("held", ME.id, kind, over)] });
          eq(`…${what} still holds the place: 409, untouched, nothing inserted`, [k.status, k.body.error, left(), openRequests.length], [409, taken, { held: over.status ?? "approved" }, 1]);
        }
        const f = await ask({ ...o, openRequests: [grant("lapsed", ME.id, kind)], closeError: TIMEOUT });
        eq("…the close fails: 409, never a second open row", [f.status, f.body.error, left(), openRequests.length], [409, taken, { lapsed: "approved" }, 1]);
        world({ ...o, openRequests: [grant("lapsed", ME.id, kind)] });
        const send = () => requestRoute.POST(new Request("http://lms.test/api/attempt-requests", { method: "POST", body: JSON.stringify({ orgSlug: "org", courseId: COURSE, reason: "Please", ...body }) }));
        const both = await Promise.all([send(), send()]);
        eq("…two requests at once: one is saved, the other answers 409", [both.map((b) => b.status).sort(), openRequests.filter(isOpen).length], [[200, 409], 1]);
      }
      const early = await ask({ rows: [], openRequests: [grant("lapsed", ME.id, "individual")] });
      eq("a request that is refused anyway closes nothing", [early.status, closes().length], [409, 0]);
      const old = await ask({ rows: bare([done("x1", ME.id, "failed", 1)]), openRequests: [grant("lapsed", ME.id, undefined)], no0107: true });
      eq("without 0107: the column is missed once, then closed without it, and the request is made",
        [old.status, left(), closes().map((q) => q.query.get("context_kind"))], [200, { lapsed: "expired" }, ["eq.individual", null]]);

      const ROWS = [done("b1", "u-1", "failed", 1, KEY), done("b2", "u-2", "failed", 1, KEY), done("b3", "u-3", "failed", 1, KEY)];
      const HELD = [grant("one", "u-1", KEY), grant("one-lib", "u-1", "individual"), grant("two", "u-2", KEY, { expires_at: FUTURE }), grant("four", "u-4", KEY)];
      const b = await bulk({ rows: ROWS, path: {}, body: onPath, openRequests: HELD });
      eq("the bulk grant: the lapsed one's learner is granted, the live one's skipped; no grant elsewhere, nor of a learner who is not in it, is closed",
        [b.body.granted, b.body.skipped, inserted().map((x) => x.user_id).sort(), left()],
        [2, 1, ["u-1", "u-3"], { one: "expired", "one-lib": "approved", two: "approved", four: "approved" }]);
      eq("…one close for all of them", closes().length, 1);
      const bf = await bulk({ rows: ROWS, path: {}, body: onPath, openRequests: HELD, closeError: TIMEOUT });
      eq("…the close fails: that learner is skipped, never granted", [bf.status, bf.body.granted, bf.body.skipped, inserted().map((x) => x.user_id)], [200, 1, 2, ["u-3"]]);
      const bl = await bulk({ rows: [done("l1", "u-1", "failed", 1, "individual")], openRequests: HELD });
      eq("…the Library's bulk grant closes the Library's", [bl.body.granted, left()], [1, { one: "approved", "one-lib": "expired", two: "approved", four: "approved" }]);
      const bo = await bulk({ rows: bare([done("l1", "u-1", "failed", 1)]), openRequests: [grant("one", "u-1", undefined)], no0107: true });
      eq("…without 0107 too, in one call", [bo.body.granted, left(), closes().length], [1, { one: "expired" }, 1]);
      world({ rows: ROWS, path: {}, role: "admin", openRequests: HELD });
      const give = () => bulkRoute.POST(new Request("http://lms.test/api/attempt-requests/bulk?orgSlug=org", { method: "POST", body: JSON.stringify({ courseId: COURSE, expires_in_days: 30, ...onPath }) }));
      const two = await Promise.all([give(), give()]);
      const answers = (await Promise.all(two.map((x) => x.json()))) as Row[];
      eq("…two bulk grants at once: one open grant a learner, and only one of them says granted",
        [["u-1", "u-3"].map((u) => openRequests.filter((r) => isOpen(r) && r.user_id === u && r.context_key === undefined).length), answers.filter((x) => Number(x.granted ?? 0) > 0).length], [[1, 1], 1]);
    }

    /* ---------------- (c) the bulk grant ---------------- */
    console.log("\n(c) POST /api/attempt-requests/bulk: a Preview never makes a learner failed");
    const BULK_ROWS = [
      done("a-pv", "u-only-preview", "failed", 1, "preview"),
      done("b-pv", "u-passed-real", "failed", 1, "preview"),
      done("b-real", "u-passed-real", "passed", 2, "individual"),
      done("c-pv", "u-failed-real", "passed", 1, "preview"),
      done("c-real", "u-failed-real", "failed", 2, "individual"),
    ];
    {
      const r = await bulk({ rows: BULK_ROWS });
      eq("only the learner who failed for real is granted", [r.status, r.body.granted, r.body.failed_total, inserted().map((x) => x.user_id)], [200, 1, 1, ["u-failed-real"]]);
      eq("…attempts_used from the real attempt (1)", inserted().map((x) => x.attempts_used), [1]);
      eq("…the paged read names the Individual course's rows", contextFilters(), ["eq.individual"]);
    }
    console.log("\n(c') the bulk grant on a database without 0107");
    {
      const r = await bulk({ rows: bare(BULK_ROWS), no0107: true });
      eq("the filter's 42703, then today's read once without it (one decision for the pages)", contextFilters(), ["eq.individual", null]);
      eq("…the open requests are then read once, without it, and the insert names no context column",
        [requests.filter((q) => q.path === "/rest/v1/attempt_requests" && q.select === "user_id,status,used_at").map((q) => q.query.get("context_kind")), inserted().some((x) => Object.keys(x).some((k) => NO_0107_COLUMNS.test(k)))], [[null], false]);
      eq("…today's outcome: the earliest completed row of each learner is the official result",
        [r.status, inserted().map((x) => x.user_id).sort()], [200, ["u-only-preview", "u-passed-real"]]);
    }
    console.log("\n(c'') the bulk grant fails closed on any other error of the filtered read");
    {
      const r = await bulk({ rows: BULK_ROWS, filteredError: TIMEOUT });
      eq("a timeout on the filtered read: 503 records_unreadable, one attempts read, nothing inserted",
        [r.status, r.body.error, attemptReads().length, inserted().length], [503, "records_unreadable", 1, 0]);
    }

    /* ---------------- (f) ADR 0030 rule 10 on the bulk grant's mail ---------------- */
    console.log("\n(f) the bulk grant mails only the granted learners whose membership counts");
    {
      const ROWS = [
        done("f-act", "u-act", "failed", 1, "individual"),
        done("f-ina", "u-ina", "failed", 1, "individual"),
        done("f-sus", "u-sus", "failed", 1, "individual"),
      ];
      const statuses = { "u-act": "active", "u-ina": "inactive", "u-sus": "suspended" };
      const mailed = () => requests.filter((r) => r.path === "/rest/v1/notification_log" && r.method === "POST").map((r) => String((r.body as Row).to_user_id));
      const memberReads = () => requests.filter((r) => r.path === "/rest/v1/organization_members" && r.select !== "role,status");
      {
        const r = await bulk({ rows: ROWS, mail: { statuses } });
        eq("three failed learners, one active, one inactive, one suspended: all three granted, only the active one mailed",
          [r.status, r.body.granted, inserted().map((x) => x.user_id).sort(), mailed()], [200, 3, ["u-act", "u-ina", "u-sus"], ["u-act"]]);
        eq("…from one read of the members that count, not one per learner", memberReads().map((q) => q.select), ["user_id,role,status"]);
      }
      {
        const r = await bulk({ rows: ROWS, mail: { statuses, countingFails: true } });
        eq("that read fails: the grants stand, nothing is mailed, the sender is not entered",
          [r.status, r.body.granted, mailed(), requests.some((q) => q.path === "/rest/v1/notification_settings")], [200, 3, [], false]);
        // ADR 0029 rule T4 (hand-over note of 2026-11-19, point 1): the answer says so, and the queue page shows it.
        eq("…and the answer's email says nobody was emailed because the recipients could not be read", r.body.email, { recipients_unreadable: true });
      }
      {
        // The organisation's SMTP is not set up here, so the active learner's mail is not sent: one not emailed.
        const r = await bulk({ rows: ROWS, mail: { statuses } });
        eq("the answer's email counts the mails of the learners who count: none emailed, one not emailed",
          r.body.email, { recipients_unreadable: false, emailed: 0, not_emailed: 1, not_confirmed: 0 });
      }
    }

    eq("no request left the stub", unmatched, []);
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
    console.error = realError;
    (Module as unknown as { _load: (...a: unknown[]) => unknown })._load = load;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
