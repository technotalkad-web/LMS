/**
 * The manual delete of Preview data (ADR 0024 steps 81 and 99), on the real
 * route, helpers and page flow over a stubbed fetch.
 *
 *   (a) who: a super owner and an admin of the organisation. A data analyst, a
 *       learner, a person without a membership and a signed-out caller are
 *       refused with no call of the delete function, for their own preview
 *       too. So is a platform owner whose view-only session is on this
 *       organisation, here one who is also an admin of it. When that session
 *       cannot be checked nobody who carries one deletes.
 *   (b) the body: four selections and no other; a delete without the hash of a
 *       summary is a 400 before any call. The person and the organisation come
 *       from the session, whatever the body says.
 *   (c) the two requests: the dry run alone first; then the delete with the
 *       request's own hash, never the one the route read in between. A
 *       selection that changed deletes nothing and answers the new summary.
 *   (d) the answer after a delete is the audit row's: who, when, how many.
 *   (e) a failed call, a lost reply and a database without 0107 each say so.
 *   (f) the page's flow: no delete without a yes; a changed selection asks
 *       again; only `deleted: true` counts as deleted.
 *   (g) who may open the section and who sees Delete.
 *   (h) the request: JSON alone, and none that another site's page sent.
 *
 * What the function selects is the database's own and is proven by the
 * migration rehearsal and lifecycle spec 75. No database, no network.
 *
 * Run:  node scripts/run-unit-tests.mjs preview-purge-route   (or npm run test:unit)
 */
import Module from "node:module";
import { createHmac } from "node:crypto";
import { previewDeleteFlow, type FlowDeps, type Scope, type Summary } from "../../app/[org]/(admin)/preview-reports/delete-flow";
import { countLines, countWords, scopeWords } from "../../app/[org]/(admin)/preview-reports/words";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Who = "anonymous" | "outsider" | "user" | "data_analyst" | "admin" | "super_owner";
const SUPABASE = "http://stub.supabase.test";
const SERVICE_KEY = "stub-service-key";
const SECRET = "stub-impersonation-secret";
const USER = { id: "11111111-1111-4111-8111-111111111111", aud: "authenticated", role: "authenticated", email: "person@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: USER });
const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const ATTEMPT = "44444444-4444-4444-8444-444444444444";
const COURSE = "55555555-5555-4555-8555-555555555555";
const VIEWING = "66666666-6666-4666-8666-666666666666";
const LOG = "77777777-7777-4777-8777-777777777777";
const SHOWN = "a".repeat(64);
const NEWER = "b".repeat(64);
const COUNTS = { attempts: 2, test_runs: 0, total: 18, statements: 9, state: 2, launch_tokens: 3, sessions: 2, outbox: 0 };
const NONE = { attempts: 0, test_runs: 0, total: 0, statements: 0, state: 0, launch_tokens: 0, sessions: 0, outbox: 0 };
/** What the audit row holds: one statement more, written between the two requests. */
const LOGGED = { ...COUNTS, statements: 10, total: 19 };

type How = "clean" | "error" | "throws" | "unreadable" | "40001" | "no function" | "partial counts";
type World = {
  who: Who;
  /** The organisation a view-only session of this person is on; null without one. */
  viewing: string | null;
  viewingEnded?: boolean;
  /** Which check of that session fails: the row's read, or the second check of the person (the first is the role check's). */
  viewingFails?: "row" | "row, no answer" | "person";
  dry: How;
  real: How;
  /** The selection's hash now, and what it holds. */
  hash: string;
  counts: Row;
  kept: string[];
  log: "row" | "fails";
  emails: "ok" | "fails";
};
const base: World = { who: "admin", viewing: null, dry: "clean", real: "clean", hash: SHOWN, counts: COUNTS, kept: [], log: "row", emails: "ok" };
let world = base;
let calls: Row[] = [];
let reads: string[] = [];
let userChecks = 0;

const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    const viewing = () => (world.viewing ? { name: "lms_impersonation", value: `${VIEWING}.${createHmac("sha256", SECRET).update(VIEWING).digest("hex")}` } : undefined);
    return {
      cookies: async () => ({
        getAll: () => (world.who === "anonymous" ? [] : [{ name: "sb-stub-auth-token", value: SESSION }]),
        get: (name: string) => (name === "lms_impersonation" ? viewing() : undefined),
        set() {},
      }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  return load.call(this, request, ...rest);
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? "GET").toUpperCase();
  const service = (new Headers(init?.headers).get("authorization") ?? "").includes(SERVICE_KEY);
  const q = url.searchParams;
  if (url.pathname === "/auth/v1/user") {
    userChecks++;
    return world.viewingFails === "person" && userChecks > 1 ? json({ code: 500, msg: "unexpected failure" }, 500) : json(USER);
  }
  const table = url.pathname.replace("/rest/v1/", "");
  if (table === "organizations") return json([{ id: ORG, slug: "acme", name: "Acme", deleted_at: null }]);
  if (table === "organization_members") return json(world.who === "outsider" ? [] : [{ role: world.who, status: "active", user_id: USER.id }]);
  if (table === "platform_impersonation_sessions") {
    if (world.viewingFails === "row") return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
    if (world.viewingFails === "row, no answer") throw new TypeError("fetch failed");
    const row = { id: VIEWING, actor_user_id: USER.id, target_org_id: world.viewing, target_user_id: null, started_at: "2027-01-01T00:00:00Z", expires_at: "2100-01-01T00:00:00Z", ended_at: world.viewingEnded ? "2027-01-01T00:10:00Z" : null, revoked_at: null };
    return json((new Headers(init?.headers).get("accept") ?? "").includes("vnd.pgrst.object") ? row : [row]);
  }
  if (table === "rpc/purge_preview_data") {
    const args = JSON.parse(String(init?.body)) as Row;
    calls.push({ ...args, service });
    const dry = args.p_dry_run === true;
    const how = dry ? world.dry : world.real;
    if (how === "no function") return json({ code: "PGRST202", message: "Could not find the function public.purge_preview_data in the schema cache" }, 404);
    if (how === "error") return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
    if (how === "40001") return json({ code: "40001", message: "the selection changed since the dry run" }, 409);
    if (how === "throws") throw new TypeError("fetch failed");
    if (how === "unreadable") return json({ ok: true });
    const counts = how === "partial counts" ? { attempts: 2, test_runs: 0, total: 18 } : world.counts;
    return json({
      dry_run: dry, reason: args.p_reason, scope: args.p_scope, counts, excluded: world.kept.length,
      excluded_attempts: world.kept.map((id) => ({ attempt_id: id, tables: ["xp_events"] })), selection_hash: world.hash, ...(dry ? {} : { log_id: LOG }),
    });
  }
  if (table === "preview_purge_log") {
    reads.push(`log ${q.get("organization_id")} ${q.get("id")}`);
    if (world.log === "fails") return json({ code: "57014", message: "timeout" }, 500);
    return json([{ id: LOG, ran_at: "2027-01-01T10:20:30Z", reason: "manual", actor_user_id: USER.id, scope: {}, counts: LOGGED, attempt_ids: [ATTEMPT], run_ids: [], excluded: [] }]);
  }
  if (table === "profiles") return world.emails === "fails" ? json({ code: "57014", message: "timeout" }, 500) : json([{ id: USER.id, email: USER.email }]);
  throw new Error(`unexpected request: ${method} ${url.pathname}`);
};

const ONE = { attempt_id: ATTEMPT };
const ASK = { orgSlug: "acme", dry_run: true, scope: ONE };
const YES = { orgSlug: "acme", dry_run: false, scope: ONE, selection_hash: SHOWN };
const NOT_CHECKED = "Preview data could not be checked. Nothing was deleted. Try again";

(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  process.env.IMPERSONATION_SECRET = SECRET;
  globalThis.fetch = stub as typeof fetch;
  console.warn = () => {};
  console.error = () => {};
  const route = (await import("../../app/api/preview/purge/route")) as Record<string, unknown>;
  const POST = route.POST as (r: Request) => Promise<Response>;
  const JSON_TYPE = { "content-type": "application/json" };
  const send = async (w: Partial<World>, body: unknown, headers: Record<string, string> = JSON_TYPE) => {
    world = { ...base, ...w };
    calls = [];
    reads = [];
    userChecks = 0;
    const res = await POST(new Request("http://lms.test/api/preview/purge", { method: "POST", headers: { host: "lms.test", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as Row, calls: calls.map((c) => (c.p_dry_run ? "dry run" : "delete")), sent: calls };
  };
  const brief = (r: { status: number; calls: string[] }) => [r.status, r.calls];

  console.log("\n(a) who may ask");
  eq("the route answers POST alone", Object.keys(route).filter((k) => /^[A-Z]+$/.test(k)), ["POST"]);
  for (const who of ["admin", "super_owner"] as const) {
    eq(`${who}: the summary`, brief(await send({ who }, ASK)), [200, ["dry run"]]);
    eq(`${who}: the delete`, brief(await send({ who }, YES)), [200, ["dry run", "delete"]]);
  }
  const own = { ...YES, scope: { user_id: USER.id } };
  for (const [who, status] of [["data_analyst", 403], ["user", 403], ["outsider", 404], ["anonymous", 401]] as const) {
    eq(`${who}: refused with ${status}, no call of the function`, [brief(await send({ who }, ASK)), brief(await send({ who }, YES)), brief(await send({ who }, own))], [[status, []], [status, []], [status, []]]);
  }
  const viewing = await send({ viewing: ORG }, YES);
  eq("a platform owner viewing this organisation, an admin of it too: 403, no call", brief(viewing), [403, []]);
  eq("…said in words", viewing.body.error, "You are viewing this organisation as a platform owner. Nothing can be deleted from here");
  eq("…no summary either", brief(await send({ viewing: ORG }, ASK)), [403, []]);
  eq("…as a super owner of it too", brief(await send({ viewing: ORG, who: "super_owner" }, YES)), [403, []]);
  eq("…the same admin once that session has ended", brief(await send({ viewing: ORG, viewingEnded: true }, YES)), [200, ["dry run", "delete"]]);
  eq("…or while it is on another organisation", brief(await send({ viewing: OTHER }, YES)), [200, ["dry run", "delete"]]);
  for (const viewingFails of ["row", "row, no answer", "person"] as const) {
    const [ask, yes] = [await send({ viewing: ORG, viewingFails }, ASK), await send({ viewing: ORG, viewingFails }, YES)];
    eq(`that session cannot be checked (${viewingFails}): 503, no call`, [brief(ask), brief(yes)], [[503, []], [503, []]]);
    eq("…said in words", yes.body, { deleted: false, error: "We could not check this session. Nothing was deleted" });
  }
  eq("…a data analyst is refused for the role first", brief(await send({ who: "data_analyst", viewing: ORG, viewingFails: "row" }, YES)), [403, []]);

  console.log("\n(b) the body");
  const shapes: Array<[string, unknown]> = [
    ["one preview", { attempt_id: ATTEMPT }], ["one tester", { user_id: USER.id }], ["one course", { course_id: COURSE }], ["the organisation", { organization: true }],
  ];
  for (const [name, scope] of shapes) {
    const r = await send({}, { ...YES, scope });
    eq(`${name}: accepted, and sent on as it came`, [r.status, r.sent.map((c) => c.p_scope)], [200, [scope, scope]]);
  }
  const refused: Array<[string, unknown]> = [
    ["none", undefined], ["null", null], ["an empty one", {}], ["a list", [ATTEMPT]], ["a list of ids", { attempt_id: [ATTEMPT] }], ["an id that is no uuid", { attempt_id: "x" }],
    ["a null id", { user_id: null }], ["two keys", { user_id: USER.id, course_id: COURSE }], ["organization: false", { organization: false }], ["an unknown key", { preview_kind: "legacy_role" }],
    ["a test run", { run_id: ATTEMPT }], ["a path", { learning_path_id: ATTEMPT }], ["a journey program", { journey_program_id: ATTEMPT }],
  ];
  for (const [name, scope] of refused) eq(`${name}: 400, no call`, brief(await send({}, { ...YES, scope })), [400, []]);
  for (const [name, selection_hash] of [["no hash", undefined], ["a null hash", null], ["a hash of another form", "abc"], ["a hash that is no text", 5]] as const) {
    eq(`a delete with ${name}: 400, no call`, brief(await send({}, { ...YES, selection_hash })), [400, []]);
  }
  eq("neither a dry run nor a delete said: 400, no call", [brief(await send({}, { ...YES, dry_run: undefined })), brief(await send({}, { ...YES, dry_run: "false" }))], [[400, []], [400, []]]);
  eq("no organisation named, or no JSON: 400, no call", [brief(await send({}, { ...YES, orgSlug: undefined })), brief(await send({}, "not json"))], [[400, []], [400, []]]);
  const claimed = await send({}, { ...YES, p_actor: OTHER, actor: OTHER, actorId: OTHER, actor_user_id: OTHER, user_id: OTHER, p_org: OTHER, orgId: OTHER, organization_id: OTHER, p_reason: "product_delete", reason: "product_delete" });
  eq("the person, the organisation and the reason are never the body's",
    claimed.sent.map((c) => [c.p_actor, c.p_org, c.p_reason, c.service]), [[USER.id, ORG, "manual", true], [USER.id, ORG, "manual", true]]);

  console.log("\n(c) the two requests");
  const summary = await send({ kept: [COURSE] }, ASK);
  eq("the first: the summary, one dry run without a hash", [summary.body, summary.sent.map((c) => [c.p_dry_run, c.p_expect_hash])],
    [{ deleted: false, counts: COUNTS, kept: 1, kept_ids: [COURSE], selection_hash: SHOWN }, [[true, null]]]);
  eq("…a hash beside dry_run: true deletes nothing", brief(await send({}, { ...ASK, selection_hash: SHOWN })), [200, ["dry run"]]);
  eq("the second: the request's hash goes to the delete", (await send({}, YES)).sent.map((c) => c.p_expect_hash), [null, SHOWN]);
  const changed = await send({ hash: NEWER }, YES);
  eq("a selection that changed: 409, the new summary, no delete call", [changed.status, changed.body, changed.calls],
    [409, { deleted: false, changed: true, error: "The selection changed. Nothing was deleted", counts: COUNTS, kept: 0, kept_ids: [], selection_hash: NEWER }, ["dry run"]]);
  const late = await send({ real: "40001" }, YES);
  eq("…that changed after the route's own dry run: the database refuses, 409 without a summary", [late.status, late.body.changed, late.body.deleted, late.body.selection_hash ?? null], [409, true, false, null]);
  const empty = await send({ counts: NONE }, YES);
  eq("nothing in the selection (an earlier staff attempt, another organisation's id): no delete call, nothing deleted", [empty.status, empty.body.deleted, empty.calls], [200, false, ["dry run"]]);

  console.log("\n(d) the answer after a delete");
  const deleted = await send({ kept: [COURSE] }, YES);
  eq("who, when and how many, from the audit row of this organisation", [deleted.body, reads],
    [{ deleted: true, counts: LOGGED, kept: 1, at: "2027-01-01T10:20:30Z", by: USER.email }, [`log eq.${ORG} eq.${LOG}`]]);
  eq("…the audit row cannot be read: still deleted, with the delete's own counts", ((r) => r.body)(await send({ log: "fails" }, YES)), { deleted: true, counts: COUNTS, kept: 0, at: null, by: null });
  eq("…the name cannot be read: still deleted", ((r) => [r.body.deleted, r.body.by])(await send({ emails: "fails" }, YES)), [true, null]);

  console.log("\n(e) calls that do not answer");
  for (const how of ["error", "throws", "unreadable", "partial counts"] as const) {
    eq(`the dry run ${how}: 503, no delete call`, ((r) => [r.status, r.body.error, r.calls])(await send({ dry: how }, YES)), [503, NOT_CHECKED, ["dry run"]]);
  }
  eq("the delete is refused: 503, nothing deleted", ((r) => [r.status, r.body.error, r.body.deleted])(await send({ real: "error" }, YES)), [503, NOT_CHECKED, false]);
  for (const how of ["throws", "unreadable"] as const) {
    const r = await send({ real: how }, YES);
    eq(`the delete's reply is lost (${how}): it does not say that nothing was deleted`, [r.status, r.body], [503, { error: "The server could not confirm the delete. Look at Deletion history before you try again" }]);
  }
  for (const body of [ASK, YES]) {
    eq("a database without 0107: 503 in plain words", ((r) => [r.status, r.body, r.calls])(await send({ dry: "no function" }, body)),
      [503, { deleted: false, available: false, error: "Preview Reports are not available here yet" }, ["dry run"]]);
  }

  console.log("\n(f) the page's flow");
  type Reply = Awaited<ReturnType<FlowDeps["send"]>>;
  const play = async (replies: Reply[], yes: boolean[], scope: Scope = ONE) => {
    const asked: Summary[] = [];
    const sent: Row[] = [];
    const end = await previewDeleteFlow("acme", scope, {
      ask: async (s) => { asked.push(s); return yes.shift() ?? false; },
      send: async (b) => { sent.push(b); return replies.shift() ?? { status: 0, answer: {} }; },
    });
    return { end, asked, sent };
  };
  const first = (hash = SHOWN, counts: Record<string, number> = COUNTS): Reply => ({ status: 200, answer: { deleted: false, counts, kept: 0, kept_ids: [], selection_hash: hash } });
  const gone: Reply = { status: 200, answer: { deleted: true, counts: LOGGED, kept: 0, at: "2027-01-01T10:20:30Z", by: USER.email } };
  const moved = (answer: Row): Reply => ({ status: 409, answer: { deleted: false, changed: true, error: "The selection changed. Nothing was deleted", ...answer } });
  const all = await play([first(), gone], [true]);
  eq("yes: the summary, then the delete with its hash", [all.end.is, all.asked.length, all.sent], ["deleted", 1, [ASK, YES]]);
  eq("no: nothing more is sent", ((r) => [r.end, r.sent])(await play([first()], [false])), [{ is: "cancelled" }, [ASK]]);
  eq("an empty selection: no question, nothing more is sent", ((r) => [r.end, r.asked.length, r.sent.length])(await play([first(SHOWN, NONE)], [true])), [{ is: "nothing", kept: 0, changed: false }, 0, 1]);
  const again = await play([first(), moved({ counts: LOGGED, kept: 0, kept_ids: [], selection_hash: NEWER }), gone], [true, true]);
  eq("a changed selection: the new summary is shown, and only a second yes sends its hash", [again.end.is, again.asked.map((a) => [a.counts.total, a.changed]), again.sent.map((b) => b.selection_hash ?? null)],
    ["deleted", [[18, false], [19, true]], [null, SHOWN, NEWER]]);
  eq("…no to it: cancelled", ((r) => [r.end.is, r.sent.length])(await play([first(), moved({ counts: LOGGED, selection_hash: NEWER })], [true, false])), ["cancelled", 2]);
  eq("…without a new summary in the answer: it is asked for", ((r) => [r.end.is, r.sent.map((b) => b.dry_run)])(await play([first(), moved({}), first(NEWER), gone], [true, true])), ["deleted", [true, false, true, false]]);
  eq("…and nothing is left: nothing is deleted", ((r) => r.end)(await play([first(), moved({ counts: NONE, selection_hash: NEWER })], [true])), { is: "nothing", kept: 0, changed: true });
  eq("a refusal shows the server's words", ((r) => r.end)(await play([{ status: 403, answer: { error: "Forbidden: admins only" } }], [true])), { is: "error", message: "Forbidden: admins only" });
  eq("…on the delete too", ((r) => r.end)(await play([first(), { status: 503, answer: { error: NOT_CHECKED } }], [true])), { is: "error", message: NOT_CHECKED });
  eq("no answer to the delete: the admin is told to look", ((r) => r.end)(await play([first()], [true])), { is: "error", message: "The server did not answer. Look at Deletion history before you try again" });
  eq("an ok without deleted: true is no delete", ((r) => r.end.is)(await play([first(), { status: 200, answer: {} }], [true])), "error");

  console.log("\n(g) who opens the section, who deletes, and the words");
  const { mayDeletePreviews, maySeePreviewReports } = await import("../../app/[org]/(admin)/preview-reports/access");
  const roles = ["super_owner", "admin", "data_analyst", "user"] as const;
  const deleters = async (w: Partial<World>, impersonation: unknown = null) => {
    world = { ...base, ...w };
    userChecks = w.viewingFails === "person" ? 1 : 0;
    const may = [];
    for (const role of roles) if (await mayDeletePreviews({ role, org: { id: ORG }, impersonation })) may.push(role);
    return may;
  };
  eq("Preview Reports opens for", roles.filter(maySeePreviewReports), ["super_owner", "admin", "data_analyst"]);
  eq("Delete shows for", await deleters({}), ["super_owner", "admin"]);
  eq("…and for nobody in a view-only session", [await deleters({}, { actorUserId: USER.id }), await deleters({ viewing: ORG })], [[], []]);
  eq("…one on another organisation does not count", await deleters({ viewing: OTHER }), ["super_owner", "admin"]);
  eq("…and for nobody when that session cannot be checked", [await deleters({ viewing: ORG, viewingFails: "row" }), await deleters({ viewing: ORG, viewingFails: "person" })], [[], []]);
  eq("the counts in words", [countWords(COUNTS), countWords({ attempts: 1, test_runs: 1, total: 2 })], ["2 previews, 18 records in all", "1 preview, 1 test run, 2 records in all"]);
  eq("test runs show only when there are any", [countLines(COUNTS).some((l) => l.label === "Test runs"), countLines({ attempts: 0, test_runs: 1 }).some((l) => l.label === "Test runs")], [false, true]);
  const names = { course: () => "Course A", tester: () => "a person" };
  eq("a history row's selection in words", [
    scopeWords("manual", { attempt_id: ATTEMPT }, names), scopeWords("manual", { user_id: USER.id }, names), scopeWords("manual", { course_id: COURSE }, names),
    scopeWords("manual", { organization: true }, names), scopeWords("product_delete", { course_id: COURSE }, names), scopeWords("product_delete", { learning_path_id: COURSE }, names),
  ], ["One preview", "All previews by a person", "All previews of Course A", "All preview data of this organisation", "Previews of a course, when the course was deleted", "Preview data of a learning path or journey, when it was deleted"]);

  console.log("\n(h) the request");
  const typed = async (type: string | null, body: unknown = YES) => brief(await send({}, body, type === null ? { "content-type": "" } : { "content-type": type }));
  for (const type of [null, "text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "text/plain; application/json", "application/jsonx"]) {
    eq(`content type ${type ?? "none"}: 415, no call`, [await typed(type, ASK), await typed(type)], [[415, []], [415, []]]);
  }
  for (const type of ["application/json; charset=utf-8", "Application/JSON"]) eq(`content type ${type}: accepted`, await typed(type), [200, ["dry run", "delete"]]);
  const from = async (origin: string, host: string) => brief(await send({}, YES, { ...JSON_TYPE, origin, host }));
  for (const [origin, host] of [["https://lms.test", "lms.test"], ["https://learn.example.test", "learn.example.test"], ["http://localhost:3000", "localhost:3000"], ["https://lms.test", "LMS.test:443"]]) {
    eq(`a page of ${origin}, on ${host}: accepted`, await from(origin, host), [200, ["dry run", "delete"]]);
  }
  for (const [origin, host] of [["https://other.test", "lms.test"], ["https://lms.test.other.test", "lms.test"], ["https://sub.lms.test", "lms.test"], ["http://localhost:4000", "localhost:3000"], ["null", "lms.test"], ["", "lms.test"]]) {
    eq(`a page of ${origin || "an empty origin"}, on ${host}: 403, no call`, await from(origin, host), [403, []]);
  }
  eq("…said in words", ((r) => r.body)(await send({}, YES, { ...JSON_TYPE, origin: "https://other.test" })), { deleted: false, error: "The request came from another site. Nothing was deleted" });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
