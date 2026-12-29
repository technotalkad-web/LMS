/**
 * Unit test for ADR 0024 phase 3, slice 5: what the xAPI statements route does
 * after a batch is stored. The real POST runs over a stubbed fetch: the real
 * processStatement, the real client of the completion writer, the real mail
 * from a notice (over mail-world.ts), the real webhook decision and message,
 * and the real mirror. The stub plays the SQL writer (record_learning_activity,
 * migration 0107) by its rules: a skip for a Preview, a revision visit and an
 * abandoned row; `official` only for a complete row; the completion branch once
 * for each result; and a notice only in the answer of the call that claimed it.
 *
 * Held here:
 *   - one writer call per request with a batch, in the routes' form
 *     (p_attempt_id alone), and none on a revision visit's row;
 *   - the order: the statements, the writer, the mail, the webhook, the
 *     mirror, the result note;
 *   - a writer call that fails or cannot be read: 200 with every id, the
 *     result saved, no mail, no webhook, no marker, no LMS.OfficialResult; the
 *     next request of the attempt pays it;
 *   - `completed` then `passed` in two requests: one claim, one mail, and one
 *     message unless the first said not passed;
 *   - a Preview, a revision visit and an attempt that is not the official one:
 *     nothing;
 *   - a row that carries a webhook marker: no webhook step, the rest as usual;
 *   - a step that fails never stops the next one;
 *   - LMS.OfficialResult on a fail, a pass and a new score, and on no other
 *     request;
 *   - the calls of a completing batch (ADR 0024's budget): the figures below.
 *
 * No database, no network.
 *
 * Run:  node scripts/run-unit-tests.mjs statements-writer   (or npm run test:unit)
 */
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import { COMPLETION_NOT_QUEUED_EVENT } from "../../lib/notifications/completion-notices";
import { ORG, SUPABASE, captureLogs, eq, finish, freshWorld, installStub, removeStub, stub as worldStub, world, type Row, type World } from "./mail-world";
import { isComplete, writerAnswer } from "./writer-answer";

// The route's only request-bound import below the mail step. Everything else is the real code, but for a step that stepThrows names.
let headersThrow = false;
/** The step after the batch that throws. By contract none does, so the stub stands in for it. */
let stepThrows: "mail" | "webhook" | "mirror" | null = null;
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      headers: async () => {
        if (headersThrow) throw new Error("headers was called outside a request scope");
        return new Headers({ host: "lms.example.test", "x-forwarded-proto": "https" });
      },
    };
  }
  const real = load.call(this, request, ...rest) as Record<string, unknown>;
  for (const [module, name, step] of [
    ["@/lib/notifications/completion-notices", "queueCompletionNotices", "mail"],
    ["@/lib/integrations/webhook", "fireCompletionWebhookForAttempt", "webhook"],
    ["@/lib/lrs/enqueue", "mirrorToExternalLrs", "mirror"],
  ] as const) {
    if (request === module) {
      const call = real[name] as (...a: unknown[]) => Promise<unknown>;
      return { ...real, [name]: async (...a: unknown[]) => { if (stepThrows === step) throw new TypeError(`stub: ${EMAIL}`); return call(...a); } };
    }
  }
  return real;
};

/* ---------------- the world behind the stub ---------------- */
const uuid = (n: number) => `0f000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const BOUND = uuid(1), LEARNER = uuid(2), COURSE = uuid(3), PATH = uuid(4), ENROLMENT = uuid(5), DAY = uuid(6), SIBLING = uuid(7);
const AU = "https://publisher.example/au/1";
const HOOK = "https://crm.example.test/hook";
const EMAIL = "learner@example.test";
const LATCHED = "2026-12-01T10:00:00.000Z";
const AFTER_SELECT = "completion_status,success_status,score,completed_at,course_version_id";
// engineVersion null: a third-party AU, so a pass after a fail keeps its one upgrade (ADR 0017 step 3).
const VERSION_EMBED = { id: "v1", manifest_data: { raw: { auId: AU }, unitCount: 4, engineVersion: null as string | null }, package_id: null };
const SERVER_ERROR = { code: "57014", message: "canceling statement due to statement timeout" };

type Call = { method: string; host: string; path: string; table: string; select: string; body: string; query: URLSearchParams };
let calls: Call[] = [];
let row: Row = {};
/** How the writer's call goes: as the SQL function answers, or one of the failures. */
let writerMode: "ok" | "error" | "absent" | "throw" | "null" | "officialText" = "ok";
/**
 * The next writer call fails, whatever writerMode says, and the ones after it
 * go by writerMode. "undone": the database did none of it. "lost": it did all
 * of it, its claim included, and only the answer did not come back.
 */
let writerOnce: "undone" | "lost" | null = null;
let passRequired = false;
/** The context's official attempt, and the place of the bound one in the completion order. */
let officialId: string = BOUND;
let attemptNumber = 1;
/** The path's last step: its completion comes with this attempt's result. */
let pathCompletes = false;
/** The enrolment's last required day: its completion comes with this attempt's result. */
let journeyCompletes = true;
let claims: Array<{ id: string; product_kind: string; instance_id: string }> = [];
let settled: string | null = null;
let contexts: "individual" | "all" = "individual";
let lrs = false;
let afterFails = false;
let payloadFails = false;
let hookFails = false;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** record_learning_activity(uuid) of migration 0107, as far as the route can see it (writer-answer.ts), with its claims. */
function writerCall(): Row {
  const official = officialId === BOUND;
  const notices: Row[] = [];
  const claim = (product_kind: string, instance_id: string, event_type: string) => {
    if (claims.some((c) => c.product_kind === product_kind && c.instance_id === instance_id)) return;
    const id = uuid(900 + claims.length);
    claims.push({ id, product_kind, instance_id });
    notices.push({ id, product_kind, instance_id, event_type });
  };
  const signature = JSON.stringify([row.completion_status, row.success_status, row.score]);
  if (isComplete(row) && !("skipped" in writerAnswer(row)) && settled !== signature) {
    if (official && row.context_kind === "individual" && (!passRequired || row.success_status === "passed")) claim("individual", COURSE, "asset_completion");
    if (official && row.context_kind === "path" && pathCompletes) claim("path", PATH, "path_completion");
    if (official && row.context_kind === "journey" && journeyCompletes) claim("journey", ENROLMENT, "journey_completion");
    if (!official) row.webhook_skip_reason ??= "not_official";
    settled = signature;
  }
  const pathFacts = row.context_kind === "path" ? { passed_ever: true, passed_by_rule: false, done_recorded_at: LATCHED } : undefined;
  return writerAnswer(row, { official, attemptNumber, notices, pathFacts });
}

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const body = typeof init?.body === "string" ? init.body : "";
  const query = url.searchParams;
  const select = query.get("select") ?? "";
  const table = url.pathname.replace("/rest/v1/", "");
  calls.push({ method, host: url.host, path: url.pathname, table, select, body, query });

  if (url.host === "crm.example.test") {
    if (hookFails) throw new TypeError("fetch failed");
    return new Response("ok", { status: 200 });
  }
  if (url.host === "lrs.example.test") return json([]);
  switch (table) {
    case "cmi5_launch_tokens":
      return json([{ attempt_id: BOUND, expires_at: "2999-01-01T00:00:00Z", course_attempts: { status: "in_progress" } }]);
    case "rpc/record_learning_activity":
      if (writerOnce) {
        const how = writerOnce;
        writerOnce = null;
        if (how === "lost") writerCall();
        throw new TypeError("fetch failed");
      }
      if (writerMode === "error") return json(SERVER_ERROR, 500);
      if (writerMode === "absent") return json({ code: "PGRST202", message: "Could not find the function in the schema cache" }, 404);
      if (writerMode === "throw") throw new TypeError("fetch failed");
      if (writerMode === "null") return json(null);
      if (writerMode === "officialText") return json({ ...writerCall(), official: "true" });
      return json(writerCall());
    case "xapi_statements":
      if (method === "POST") return json([{ statement_id: (JSON.parse(body) as Row).statement_id }], 201);
      return json([]); // the failing-statement lookup (ADR 0017)
    case "xapi_state":
    case "lrs_forward_outbox":
      return json([], method === "POST" ? 201 : 200);
    case "course_versions":
      return json([{ id: "v1", course_id: COURSE }]);
    case "tenant_lrs_config":
      return json([{ organization_id: ORG, enabled: lrs, endpoint: "http://lrs.example.test/xapi", auth_key: "k", auth_secret: "s", xapi_version: "1.0.3", statement_profile: "raw" }]);
    case "org_integration_settings":
      return json([{ webhook_url: HOOK, webhook_secret: null, webhook_contexts: contexts }]);
    // Not what the writer answers: a message with these values did not take them from it.
    case "v_path_step_status":
      return json([{ passed_ever: false, passed_by_rule: true, done_recorded_at: null }]);
    case "journey_enrollments":
      // The mail's read of the name, or the webhook's of the program.
      return json(select.includes("journey_programs") ? [{ id: ENROLMENT, journey_programs: { name: "First 30 days" } }] : [{ program_id: uuid(8) }]);
    case "profiles":
      // The webhook's read of one address; the mail's read by a list is mail-world's.
      if ((query.get("id") ?? "").startsWith("eq.")) return json([{ email: EMAIL }]);
      break;
    case "course_attempts": {
      if (method === "PATCH") {
        const patch = JSON.parse(body) as Row;
        for (const column of ["completion_webhook_at", "webhook_skip_reason"]) {
          const want = query.get(column);
          const current = (row[column] ?? null) as string | null;
          if (want !== null && want !== (current === null ? "is.null" : `eq.${current}`)) return json([]);
        }
        Object.assign(row, patch);
        return json([{ id: BOUND }]);
      }
      if (select === "*") return json([{ ...row }]);
      if (select.startsWith("*,course_versions(")) return json([{ ...row, course_versions: VERSION_EMBED }]);
      if (select === AFTER_SELECT) return afterFails ? json(SERVER_ERROR, 500) : json([{ ...row }]);
      if (select === "organization_id") return json(query.has("context_kind") && row.context_kind === "preview" ? [] : [{ organization_id: ORG }]);
      if (select.startsWith("organization_id,user_id,score")) {
        return payloadFails ? json(SERVER_ERROR, 500) : json([{ webhook_skip_reason: null, ...row, course_versions: { course_id: COURSE, courses: { title: "Home loans" } } }]);
      }
      if (select === "id") return json([{ id: BOUND }, { id: SIBLING }]); // R-3's list
      break;
    }
  }
  return worldStub(input, init);
};

/** A fresh attempt of an Individual course, with nothing recorded yet. */
const attempt = (extra: Row = {}): Row => ({
  id: BOUND, user_id: LEARNER, organization_id: ORG, status: "in_progress", completion_status: "in_progress", success_status: "unknown",
  started_at: "2026-12-01T09:00:00.000Z", completed_at: null, score: null, course_version_id: "v1", cmi_data: {}, progress_pct: null,
  completion_webhook_at: null, webhook_skip_reason: null, is_revision: false,
  context_kind: "individual", learning_path_id: null, journey_enrollment_id: null, journey_day: null, journey_day_id: null, ...extra,
});
const pathAttempt = (extra: Row = {}) => attempt({ context_kind: "path", learning_path_id: PATH, ...extra });
const FAILED: Row = { status: "failed", completion_status: "completed", success_status: "failed", score: 0.4, completed_at: "2026-12-01T09:59:00.000Z", completion_webhook_at: LATCHED };

const reset = (r: Row, over: Partial<World> = {}) => {
  freshWorld({
    outbox: "present",
    members: [{ organization_id: ORG, user_id: LEARNER, role: "user", status: "active" }],
    profiles: { [LEARNER]: EMAIL },
    tables: {
      courses: [{ id: COURSE, title: "Home loans", reference_code: "MOD0001" }],
      learning_paths: [{ id: PATH, name: "Lending basics" }],
    },
    ...over,
  });
  row = r;
  calls = [];
  writerMode = "ok";
  writerOnce = null;
  passRequired = false;
  officialId = BOUND;
  attemptNumber = 1;
  pathCompletes = false;
  journeyCompletes = true;
  claims = [];
  settled = null;
  contexts = "individual";
  lrs = false;
  afterFails = false;
  payloadFails = false;
  hookFails = false;
  headersThrow = false;
  stepThrows = null;
};

let nextId = 1;
const stmt = (verb: string, extra: Row = {}) => ({
  id: `50000000-0000-4000-8000-${String(nextId++).padStart(12, "0")}`,
  actor: { objectType: "Agent", account: { homePage: "x", name: LEARNER } },
  verb: { id: `http://adlnet.gov/expapi/verbs/${verb}` },
  object: { objectType: "Activity", id: AU },
  ...extra,
});
const passed = (scaled = 0.93) => stmt("passed", { result: { success: true, score: { scaled } } });
const failed = (scaled = 0.4) => stmt("failed", { result: { success: false, score: { scaled } } });

/** The place of each call that writes or sends something, by name; a statement's own writes are "store" once each. */
const NAMES: Array<[string, (c: Call) => boolean]> = [
  ["store", (c) => c.table === "xapi_statements" && c.method === "POST"],
  ["writer", (c) => c.table === "rpc/record_learning_activity"],
  ["mail", (c) => c.table === "mail_outbox" && c.method === "POST"],
  ["latch", (c) => c.table === "course_attempts" && c.method === "PATCH" && c.body.includes("completion_webhook_at")],
  ["marker", (c) => c.table === "course_attempts" && c.method === "PATCH" && c.body.includes("webhook_skip_reason")],
  ["webhook", (c) => c.host === "crm.example.test"],
  ["mirror", (c) => c.table === "lrs_forward_outbox" && c.method === "POST"],
  ["note", (c) => c.table === "xapi_state" && c.method === "POST"],
];
const nameOf = (c: Call) => NAMES.find(([, is]) => is(c))?.[0] ?? null;

type Result = { status: number; ids: unknown; made: number; order: string[]; calls: Call[]; events: Row[]; lines: string[] };
let route: { POST: (r: Request) => Promise<Response> };
async function post(statements: unknown[]): Promise<Result> {
  calls = [];
  const { value, lines } = await captureLogs(async () => {
    const res = await route.POST(new Request("https://lms.example.test/api/xapi/statements", {
      method: "POST",
      headers: { authorization: `Bearer ${"b".repeat(64)}`, "content-type": "application/json" },
      body: JSON.stringify(statements),
    }));
    // The mirror's forward goes on after the answer: what counts is what was made before it.
    const made = [...calls];
    const ids = (await res.json()) as unknown;
    await new Promise((r) => setTimeout(r, lrs ? 20 : 0));
    return { status: res.status, ids, made };
  });
  return {
    status: value.status, ids: value.ids, made: value.made.length, calls: value.made,
    order: value.made.map(nameOf).filter((n): n is string => n !== null),
    events: lines.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as Row),
    lines,
  };
}
const idsOf = (statements: Array<{ id: string }>) => statements.map((s) => s.id);
const afterStore = (r: Result) => r.order.filter((n) => n !== "store");
const messages = (r: Result) => r.calls.filter((c) => c.host === "crm.example.test").map((c) => JSON.parse(c.body) as Row);
const notes = (r: Result) => r.calls.filter((c) => nameOf(c) === "note").map((c) => (JSON.parse(c.body) as { content: Row }).content);
const mails = () => world.outboxRows.map((m) => [m.event_type, m.to_address, m.dedupe_key]);
const event = (r: Result, name: string) => r.events.filter((e) => e.event === name);

const COURSE_MAIL = ["asset_completion", EMAIL, `notice:${uuid(900)}`];
const PATH_MAIL = ["path_completion", EMAIL, `notice:${uuid(900)}`];

async function completing() {
  console.log("\na completing batch of an Individual attempt");
  reset(attempt());
  lrs = true;
  attemptNumber = 2;
  const batch = [stmt("completed"), passed(), stmt("terminated")];
  const r = await post(batch);
  eq("200 with every id, in order", [r.status, r.ids], [200, idsOf(batch)]);
  eq("the statements, one writer call, the mail, the webhook, the mirror, the result note", r.order, ["store", "store", "store", "writer", "mail", "latch", "webhook", "mirror", "note"]);
  eq("the writer's call names the attempt alone: the routes' form", r.calls.filter((c) => nameOf(c) === "writer").map((c) => JSON.parse(c.body)), [{ p_attempt_id: BOUND }]);
  eq("one mail on the waiting list, under the notice's key, to the address read there", mails(), [COURSE_MAIL]);
  eq("…with the attempt's score and the learner's own link", [((world.outboxRows[0].payload as Row).context as Row).score, ((world.outboxRows[0].payload as Row).context as Row).portal_url, ((world.outboxRows[0].payload as Row).context as Row).course_name], ["Final score: 93%.", "https://lms.example.test/tenant-a/dashboard", "Home loans"]);
  eq("one message: passed, the score and the writer's number", messages(r).map((m) => [m.passed, m.score, m.official, m.attempt_number, m.context_attempt_number]), [[true, 93, true, 2, 2]]);
  eq("…with no path field", messages(r).map((m) => ["passed_ever", "passed_by_rule", "done_recorded_at"].filter((k) => k in m)), [[]]);
  eq("the mirror carries the three statements", r.calls.filter((c) => nameOf(c) === "mirror").map((c) => (JSON.parse(c.body) as Row[]).map((x) => x.statement_id)), [idsOf(batch)]);
  eq("no log line names the address", r.lines.filter((l) => l.includes(EMAIL)), []);

  console.log("\nthe same batch sent again, and two copies of one request at once");
  const again = await post(batch);
  eq("again: the writer is called, and nothing is sent twice", [again.status, afterStore(again), mails().length], [200, ["writer", "mirror"], 1]);
  reset(attempt());
  const both = [passed()];
  calls = [];
  const send = () => route.POST(new Request("https://lms.example.test/api/xapi/statements", { method: "POST", headers: { authorization: `Bearer ${"b".repeat(64)}` }, body: JSON.stringify(both) }));
  const { value: pair } = await captureLogs(() => Promise.all([send(), send()]));
  eq("at once: one claim, one mail, one message", [pair.map((x) => x.status), claims.length, mails().length, calls.filter((c) => nameOf(c) === "webhook").length], [[200, 200], 1, 1, 1]);
}

async function oneCallEach() {
  console.log("\none writer call for a request, whatever its batch held");
  reset(attempt());
  let r = await post([stmt("initialized"), stmt("experienced")]);
  eq("two statements of an attempt in progress: one call and nothing else", [r.status, r.order], [200, ["store", "store", "writer"]]);
  reset(attempt());
  r = await post([stmt("passed", { context: { registration: SIBLING } })]);
  eq("a batch dropped whole (another attempt's registration): the day's activity, as before the writer", [r.status, r.order], [200, ["writer"]]);

  console.log("\na revision visit's row: no call at all");
  reset(attempt({ is_revision: true }));
  lrs = true;
  r = await post([stmt("initialized"), passed(), stmt("terminated")]);
  eq("its two bookends are stored and mirrored", [r.status, r.order], [200, ["store", "store", "mirror"]]);
  reset(attempt({ is_revision: true, ...FAILED, completion_webhook_at: null }));
  r = await post([stmt("terminated")]);
  eq("…a row that reads complete too", [r.order, r.events, mails()], [["store"], [], []]);

  console.log("\na Preview: the writer says so, and the request ends");
  const batch = [stmt("completed"), passed(), stmt("terminated")];
  reset(attempt({ context_kind: "preview" }));
  lrs = true;
  r = await post(batch);
  eq("200 with every id, the row's own result saved", [r.status, r.ids, row.completion_status, row.success_status], [200, idsOf(batch), "completed", "passed"]);
  eq("the writer's call is the request's last", [r.order, r.calls.at(-1)?.table], [["store", "store", "store", "writer"], "rpc/record_learning_activity"]);
  reset(attempt({ context_kind: "preview" }));
  lrs = true;
  writerMode = "error";
  r = await post(batch);
  eq("…and when both calls fail: no mail, no message, no mirror, no result note", [r.status, afterStore(r), mails()], [200, ["writer", "writer"], []]);
}

const writerLine = (code: string) => ({ event: "learning_activity_failed", attempt_id: BOUND, code });
/** A completed attempt whose message has gone and said not passed; a pass is then its one second message. */
const toldNotPassed = () => attempt(FAILED);

async function failsOnce() {
  console.log("\na writer call that fails once, then answers");
  for (const [how, mailed] of [["undone", 1], ["lost", 0]] as const) {
    reset(toldNotPassed());
    writerOnce = how;
    let r = await post([passed()]);
    eq(`${how}, on the pass after a message that said not passed: the second message and the result note go`,
      [afterStore(r).filter((n) => n !== "mail"), messages(r).map((m) => [m.passed, m.score]), event(r, "webhook_refired").length, notes(r).map((c) => c.status)],
      [["writer", "writer", "latch", "webhook", "note"], [[true, 93]], 1, ["passed"]]);
    eq(`…${how}: one claim, ${mailed} mail, one log line`, [claims.length, mails().length, event(r, "learning_activity_failed")], [1, mailed, [writerLine("unknown")]]);
    r = await post([stmt("terminated")]);
    eq("…and the next request sends nothing more, no late mail either", [afterStore(r), mails().length], [["writer"], mailed]);
  }
  reset(attempt());
  writerOnce = "lost";
  let r = await post([stmt("completed"), passed()]);
  eq("a first completion whose answer was lost: its message goes at once, its mail never", [afterStore(r), messages(r).map((m) => m.passed), claims.length, mails()], [["writer", "writer", "latch", "webhook", "note"], [true], 1, []]);
  reset(attempt({ context_kind: "preview" }));
  writerOnce = "undone";
  r = await post([passed()]);
  eq("a Preview: the second answer is its skip, and the request ends", afterStore(r), ["writer", "writer"]);

  // The limit that remains: with both calls failed the change is over, and no later request sees it.
  reset(toldNotPassed());
  writerMode = "error";
  r = await post([passed()]);
  writerMode = "ok";
  const next = await post([stmt("terminated")]);
  eq("both calls fail on that pass: no second message and no note, then or later", [afterStore(r), afterStore(next), row.success_status, row.completion_webhook_at], [["writer", "writer"], ["writer", "mail"], "passed", LATCHED]);
}

async function failedWriter() {
  console.log("\na writer call that fails, or whose answer cannot be read");
  for (const [name, mode, code] of [
    ["a server error", "error", "57014"], ["a database without the writer", "absent", "PGRST202"], ["a rejected fetch", "throw", "unknown"],
    ["an empty answer", "null", "unreadable"], ["official as a text", "officialText", "unreadable"],
  ] as const) {
    reset(attempt());
    lrs = true;
    writerMode = mode;
    const batch = [stmt("completed"), passed(), stmt("terminated")];
    let r = await post(batch);
    eq(`${name}: 200 with every id and the result saved`, [r.status, r.ids, row.completion_status, row.success_status, row.score], [200, idsOf(batch), "completed", "passed", 0.93]);
    eq("…no mail, no webhook, no marker, no result note; the mirror still goes", [afterStore(r), mails(), row.completion_webhook_at, row.webhook_skip_reason], [["writer", "writer", "mirror"], [], null, null]);
    eq("…no payload read, and one log line for each of the two calls, with the code", [r.calls.filter((c) => c.select.startsWith("organization_id,user_id,score")).length, r.events], [0, [writerLine(code), writerLine(code)]]);
    if (mode === "officialText") continue; // that call claimed its mail: the limit ADR 0024 step 32 records
    writerMode = "ok";
    r = await post([stmt("terminated")]);
    eq("…the next request pays it: the mail and the message, once each", [afterStore(r), mails(), messages(r).map((m) => m.passed)], [["writer", "mail", "latch", "webhook", "mirror"], [COURSE_MAIL], [true]]);
  }
}

async function twoRequests() {
  console.log("\ncompleted, then passed, in two requests");
  for (const [name, rule, mailAt] of [["the course asks for no pass", false, 1], ["the course asks for a pass", true, 2]] as const) {
    reset(attempt());
    passRequired = rule;
    let r = await post([stmt("completed")]);
    eq(`${name}: the first request holds the message`, [event(r, "webhook_held").length, messages(r).length, mails().length], [1, 0, mailAt === 1 ? 1 : 0]);
    r = await post([passed()]);
    eq("…the second sends it: passed", [messages(r).map((m) => [m.passed, m.score]), event(r, "webhook_refired").length], [[[true, 93]], 0]);
    eq("…one claim and one mail in all", [claims.length, mails()], [1, [COURSE_MAIL]]);
    r = await post([stmt("terminated")]);
    eq("…and a later request sends nothing", [afterStore(r), mails().length], [["writer"], 1]);
  }
  reset(attempt());
  let r = await post([stmt("completed"), stmt("terminated")]);
  eq("a first message that said not passed", messages(r).map((m) => m.passed), [false]);
  r = await post([passed()]);
  eq("…is followed by one that says passed, and by no second mail", [messages(r).map((m) => m.passed), event(r, "webhook_refired").length, claims.length, mails().length], [[true], 1, 1, 1]);
  r = await post([passed()]);
  eq("…and by no third message", [afterStore(r), mails().length], [["writer"], 1]);
}

async function notOfficial() {
  console.log("\na completed attempt that is not the official one: nothing");
  reset(attempt());
  officialId = SIBLING;
  attemptNumber = 2;
  let r = await post([stmt("completed"), passed()]);
  eq("one writer call, no mail, no webhook, no result note", [r.status, afterStore(r), mails(), r.events], [200, ["writer"], [], []]);
  r = await post([stmt("terminated")]);
  eq("…nor on a later request", [afterStore(r), r.events], [["writer"], []]);
}

async function marked() {
  console.log("\na row that carries a webhook marker");
  reset(pathAttempt());
  let r = await post([stmt("completed"), stmt("terminated")]);
  eq("a path's step under the individual scope: the marker, no message", [afterStore(r), row.webhook_skip_reason], [["writer", "marker"], "out_of_scope"]);
  pathCompletes = true;
  r = await post([passed()]);
  eq("…then its pass: the mail and the result note, no webhook step", [afterStore(r), mails(), r.events], [["writer", "mail", "note"], [PATH_MAIL], []]);
  eq("…not one read of the webhook's", r.calls.filter((c) => c.select.startsWith("organization_id,user_id,score") || c.table === "org_integration_settings").length, 0);
  reset(attempt({ ...FAILED, success_status: "unknown", completion_webhook_at: null, webhook_skip_reason: "not_official" }));
  r = await post([stmt("terminated")]);
  eq("…nor is such a row held or sent by a terminated", [afterStore(r), r.events], [["writer", "mail"], []]);
}

async function contextFacts() {
  console.log("\na path's step under the scope all: the writer's own facts");
  reset(pathAttempt());
  contexts = "all";
  attemptNumber = 2;
  const facts = (r: Result) => messages(r).map((m) => [m.passed, m.passed_ever, m.passed_by_rule, m.done_recorded_at, m.attempt_number, m.context_attempt_number, (m.context as Row).kind]);
  let r = await post([failed()]);
  eq("the first message", facts(r), [[false, true, false, LATCHED, null, 2, "path"]]);
  eq("…the step's view is not read again", r.calls.filter((c) => c.table === "v_path_step_status").length, 0);
  r = await post([passed()]);
  eq("the second, after a pass", [facts(r), event(r, "webhook_refired").length, r.calls.filter((c) => c.table === "v_path_step_status").length], [[[true, true, false, LATCHED, null, 2, "path"]], 1, 0]);

  console.log("\na journey's day: its message is not a path's, and only the last day's completion has a mail");
  const day = () => attempt({ context_kind: "journey", journey_enrollment_id: ENROLMENT, journey_day: 3, journey_day_id: DAY });
  reset(day());
  contexts = "all";
  journeyCompletes = false;
  r = await post([passed()]);
  eq("a day before the last, or the last of a journey a publish has completed: one message with the day, no path field, no mail", [messages(r).map((m) => [(m.context as Row).journey_day, "passed_ever" in m]), mails(), claims.length], [[[3, false]], [], 0]);
  reset(day());
  r = await post([stmt("completed"), passed()]);
  eq("the last day: the journey's one mail, with its name", [mails(), ((world.outboxRows[0].payload as Row).context as Row).journey_name], [[["journey_completion", EMAIL, `notice:${uuid(900)}`]], "First 30 days"]);
  console.log(`  measured: a journey's last day under the individual scope, N = 2: ${r.made}`);
  r = await post([stmt("terminated")]);
  eq("…and none from a later request", [claims.length, mails().length], [1, 1]);
}

async function steps() {
  console.log("\na step that fails never stops the next one");
  const batch = () => [stmt("completed"), passed()];
  reset(attempt(), { outboxFails: () => true });
  lrs = true;
  let r = await post(batch());
  eq("the waiting list refuses the mail: one log line, the rest goes", [r.status, afterStore(r), event(r, COMPLETION_NOT_QUEUED_EVENT).length, mails().length], [200, ["writer", "mail", "latch", "webhook", "mirror", "note"], 1, 0]);
  reset(attempt());
  headersThrow = true;
  r = await post(batch());
  eq("the site's address cannot be read: the mail goes all the same", [r.status, mails()], [200, [COURSE_MAIL]]);
  reset(attempt());
  lrs = true;
  payloadFails = true;
  r = await post(batch());
  eq("the webhook's read fails: the mail, the mirror and the note stand, and the latch is left for the sweep", [r.status, afterStore(r), row.completion_webhook_at], [200, ["writer", "mail", "mirror", "note"], null]);
  reset(attempt());
  lrs = true;
  hookFails = true;
  r = await post(batch());
  eq("the receiver does not answer: the mirror and the note", [r.status, afterStore(r)], [200, ["writer", "mail", "latch", "webhook", "mirror", "note"]]);
  reset(attempt());
  afterFails = true;
  r = await post(batch());
  eq("the row cannot be read back: the claimed mail goes, with no score; no webhook, no note", [r.status, afterStore(r), mails(), ((world.outboxRows[0].payload as Row).context as Row).score], [200, ["writer", "mail"], [COURSE_MAIL], " "]);

  const rest = { mail: ["writer", "latch", "webhook", "mirror", "note"], webhook: ["writer", "mail", "mirror", "note"], mirror: ["writer", "mail", "latch", "webhook", "note"] };
  for (const step of ["mail", "webhook", "mirror"] as const) {
    reset(attempt());
    lrs = true;
    stepThrows = step;
    const sent = batch();
    r = await post(sent);
    eq(`the ${step} step throws: 200 with every id, the result saved, every other step made`, [r.status, r.ids, row.success_status, afterStore(r)], [200, idsOf(sent), "passed", rest[step]]);
    eq("…one line with the attempt's id and the step, never the error's text", [event(r, "after_batch_step_failed"), r.lines.some((l) => l.includes(EMAIL))], [[{ event: "after_batch_step_failed", attempt_id: BOUND, step }], false]);
  }
}

async function resultNote() {
  console.log("\nLMS.OfficialResult: a fail, a pass, a new score, and nothing else");
  const result = (r: Result) => notes(r).map((c) => [c.status, c.score, c.completed_at === row.completed_at, c.course_version_id, c.attempt_id]);
  const want = (status: string, score: number) => [[status, score, true, "v1", BOUND]];
  reset(attempt());
  let r = await post([failed(0.4)]);
  eq("a fail", [result(r), r.calls.filter((c) => nameOf(c) === "note").map((c) => [(JSON.parse(c.body) as Row).attempt_id, (JSON.parse(c.body) as Row).state_id])], [want("failed", 40), [[BOUND, "LMS.OfficialResult"]]]);
  r = await post([failed(0.6)]);
  eq("a new score", result(r), want("failed", 60));
  r = await post([failed(0.5)]);
  eq("a lower score, which the row does not take: none", result(r), []);
  r = await post([passed(0.9)]);
  eq("a pass", result(r), want("passed", 90));
  r = await post([stmt("terminated")]);
  eq("nothing moved: none", result(r), []);
  reset(attempt());
  r = await post([stmt("completed")]);
  eq("a completion with no result: none", result(r), []);
  reset(attempt(FAILED));
  writerMode = "error";
  r = await post([passed()]);
  eq("a pass whose writer call fails: none", [row.success_status, result(r)], ["passed", []]);
}

/* ---------------- the calls of a completing batch ---------------- */
/** Before the writer, measured with this same stub on the route as it was: 21 and 3 for each statement, with no mail. */
const BEFORE = (n: number) => 21 + 3 * n;
async function budget() {
  console.log("\nthe calls of a completing batch, its mail and its message included");
  for (const batch of [[passed()], [stmt("completed"), passed(), stmt("terminated")]]) {
    const n = batch.length;
    const made: number[] = [];
    for (const scope of ["individual", "all"] as const) {
      reset(scope === "all" ? pathAttempt() : attempt());
      pathCompletes = true;
      contexts = scope;
      const r = await post([...batch]);
      eq(`N = ${n}, scope ${scope}: one mail and one message`, [mails().length, messages(r).length], [1, 1]);
      made.push(r.made);
    }
    console.log(`  measured: N = ${n}: ${made[0]} (individual), ${made[1]} (a path under all); before the writer ${BEFORE(n)}`);
    eq(`N = ${n}: 22 and 3 for each statement in both scopes, one above the route before it`, [made, made[0] - BEFORE(n)], [[22 + 3 * n, 22 + 3 * n], 1]);
    eq("…within the target of 40", made.every((m) => m <= 40), true);
  }
  reset(attempt());
  writerOnce = "undone";
  const twice = await post([passed()]);
  console.log(`  measured: N = 1, the writer called twice: ${twice.made}`);
  eq("a failed writer call costs one call more, and nothing when it answers", [mails().length, messages(twice).length, twice.made], [1, 1, 26]);
  await kivoLastBatch();
}

/**
 * The last scored batch of a KIVO Release A.1 module. Its shape is what
 * tests/bot/lifecycle/56-kivo-release-a-cmi5.spec.ts checks on the wire (case
 * 13 and checkPair): one POST of exactly two statements, the AU's completed
 * and its outcome; the terminated goes in a POST of its own. The two bodies
 * are the engine's own statements of alds-fixtures/base.json, bound to this
 * attempt. No captured request of the real module is in the repository.
 */
async function kivoLastBatch() {
  const base = JSON.parse(fs.readFileSync(path.join(__dirname, "alds-fixtures/base.json"), "utf8")) as { statements: Record<string, Row & { context: Row }> };
  const own = (name: string, id: number): Row => {
    const s = base.statements[name];
    return { ...s, id: uuid(id), object: { objectType: "Activity", id: AU }, context: { ...s.context, registration: BOUND } };
  };
  const batchOf = (outcome: string) => [own("completed", 801), own(outcome, 802)];
  VERSION_EMBED.manifest_data.engineVersion = "2026.11.02.1";
  try {
    for (const outcome of ["passed", "failed"]) {
      reset(attempt());
      const r = await post(batchOf(outcome));
      console.log(`  measured: KIVO A.1's last batch, ${outcome}: ${r.made}; before the writer ${BEFORE(2)}`);
      eq(`KIVO A.1's last batch, ${outcome}: one mail, one message, one call above the route before it`, [mails().length, messages(r).length, r.made], [1, 1, BEFORE(2) + 1]);
      eq("…within the target of 40", r.made <= 40, true);
    }
    const end = await post([own("terminated", 803)]);
    eq("…its terminated, in the next POST: no second mail and no message", [mails().length, messages(end).length, end.made <= 40], [1, 0, true]);
  } finally {
    VERSION_EMBED.manifest_data.engineVersion = null;
  }
}

function source() {
  console.log("\nthe old rule is gone from the route (source)");
  const src = fs.readFileSync(path.join(__dirname, "../../app/api/xapi/statements/route.ts"), "utf8");
  eq("no classification, no reward or journey call, one call of the writer",
    [["classifyAttempt", "gamification_record_activity", "journey_record_completion"].filter((x) => src.includes(x)), src.split("recordLearningActivityInRequest(").length - 1, src.includes("recordLearningActivity(")], [[], 1, false]);
}

async function main() {
  installStub();
  globalThis.fetch = stub as typeof fetch;
  try {
    route = await import("../../app/api/xapi/statements/route");
    await completing();
    await oneCallEach();
    await failedWriter();
    await failsOnce();
    await twoRequests();
    await notOfficial();
    await marked();
    await contextFacts();
    await steps();
    await resultNote();
    await budget();
    source();
  } finally {
    removeStub();
  }
  finish();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
