/**
 * Unit tests for the SCORM commit route's own wiring (ADR 0017 step 22, SCORM): the
 * real POST under a stubbed fetch. The route authenticates through the cookie-bound
 * server client, so next/headers answers with one session cookie at module load.
 * Everything below that is the real code: the verdict, the twin, frozenCommit, the
 * record, the retry, the writer's call, the mail and the webhook. The pure functions have their
 * own cases in scorm-commit-decision.test.ts.
 *
 * ADR 0024 phase 3 (steps 28, 30 and 32): once the row is written every side
 * effect comes from one call of the completion writer (record_learning_activity,
 * answered here by a stub that reads the row as it is stored by then). Held:
 *   - one writer call on every commit, after the write; none on a revision
 *     visit; a Preview's commit ends with it; an answer that fails or cannot be
 *     read gives the same 200 and the same stored row, no mail and no webhook;
 *   - the webhook: a completion fires at once, a pass after a message that said
 *     not passed fires once more, anything else is held, so never a third
 *     message; a row that carries a marker makes none of its requests; a frozen
 *     row calls the writer and fires nothing;
 *   - the mail: only for the notice the writer claimed, before the webhook, on
 *     the waiting list under the notice's key; whatever becomes of it the
 *     answer, the stored row and the webhook are the same, and no log line
 *     names an address;
 *   - the request's calls, counted as made: within 40.
 *
 * ADR 0030 (the membership rule; the record names scorm-commit-runtime.test.ts,
 * which holds the runtime rule's pure functions only, so the route's cases are
 * here): right after the attempt is found to be the caller's, a caller whose
 * membership in the attempt's organisation does not count (inactive,
 * suspended, no row, or a deleted organisation) gets 403 `no_access`, and a
 * check that cannot be read 503 `access_unreadable`. Neither writes the
 * attempt, calls an RPC, reads the package or makes a service-key request,
 * and the refusal comes before the runtime test (a cmi5 attempt gets 403,
 * not 409).
 *
 * No database, no network.
 *
 * Run:  node scripts/run-unit-tests.mjs scorm-commit-route   (or npm run test:unit)
 */
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Req = { method: string; path: string; select: string; body: string; query: URLSearchParams; key: string | null; prefer: string };

const SUPABASE = "http://stub.supabase.test";
const A1 = "2026.10.28";
const OLDER = "2026.10.20";
const FAILED_AT = "2026-11-05T10:00:00.000Z";
const SENT_AT = "2026-11-05T10:00:01.000Z";
const USER = { id: "u1", aud: "authenticated", role: "authenticated", email: "learner@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: USER });
const LAUNCH = fs.readFileSync(path.join(__dirname, "engine-version-fixtures/real-a1-head.html"), "utf8");
const NO_COLUMN = { code: "42703", message: "column course_attempts.ignored_pass does not exist" };
const OUTAGE = { code: "PGRST002", message: "Could not query the database for the schema cache. Retrying." };

/** The step after the writer that throws, in the cases that hold the steps apart. */
let stepThrows: "mail" | "webhook" | null = null;

// The route's only cookie-bound import. Everything below it is the real code.
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }], set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  const real = load.call(this, request, ...rest) as Record<string, unknown>;
  // The mail and the webhook never throw by contract, so a case that needs one
  // to (stepThrows) stands in for it; otherwise the real one is called.
  for (const [module, name, step] of [
    ["@/lib/notifications/completion-notices", "queueCompletionNotices", "mail"],
    ["@/lib/integrations/webhook", "fireCompletionWebhookForAttempt", "webhook"],
  ] as const) {
    if (request === module) {
      const call = real[name] as (...a: unknown[]) => Promise<unknown>;
      return { ...real, [name]: async (...a: unknown[]) => { if (stepThrows === step) throw new TypeError("stub: learner@example.test"); return call(...a); } };
    }
  }
  return real;
};

let requests: Req[] = [];
let logs: string[] = [];
let row: Row = {};
let manifest: Row = {};
let columnMissing = false;
let outages = 0;
let storageDriver: string | null = null;
/** The package the storage serves, for the engine read. */
let launch = LAUNCH;
/**
 * The completion writer, record_learning_activity. By default it answers as
 * the real one does for the row as it is stored at that moment: a Preview's
 * and a revision visit's row is skipped, a complete row is official, and the
 * waiting notice, if a case set one, is claimed once. "says" replaces the
 * answer whole; it may throw, as a request that never got an answer.
 */
let writer: { says?: () => Response; official?: boolean; notice?: Row | null } = {};
const PATH_1 = "0f000000-0000-4000-8000-000000000001";
const COURSE_1 = "0d000000-0000-4000-8000-0000000000c1";
const NOTICE = "0a000000-0000-4000-8000-0000000000a1";
const DONE_AT = "2026-12-01T08:00:00+00:00";
const COURSE_NOTICE: Row = { id: NOTICE, product_kind: "individual", instance_id: COURSE_1, event_type: "asset_completion" };
const PATH_NOTICE: Row = { id: NOTICE, product_kind: "path", instance_id: PATH_1, event_type: "path_completion" };
const ENROLMENT_1 = "0f000000-0000-4000-8000-000000000002";
const JOURNEY_NOTICE: Row = { id: NOTICE, product_kind: "journey", instance_id: ENROLMENT_1, event_type: "journey_completion" };
const isComplete = (r: Row) => r.completion_status === "completed" || r.success_status === "passed";
const writerAnswer = (r: Row): Row => {
  if (r.is_revision === true) return { skipped: "revision" };
  if (r.context_kind === "preview") return { skipped: "preview" };
  const complete = isComplete(r);
  const onPath = r.context_kind === "path";
  const notice = complete ? writer.notice : null;
  if (complete) writer.notice = null;
  return {
    activity: true, official: complete && writer.official !== false, attempt_number: complete ? 2 : null,
    context: { kind: r.context_kind ?? "individual", learning_path_id: onPath ? PATH_1 : null, journey_enrollment_id: null, journey_day: null, journey_day_id: null },
    done: complete, passed_ever: onPath ? true : null, passed_by_rule: onPath ? complete : null, done_recorded_at: onPath && complete ? DONE_AT : null,
    journey_credited: false, journey_completed: false, path_completed: onPath && complete, xp: 0, notices: notice ? [notice] : [],
  };
};
/** ADR 0030: the caller's membership in the attempt's org, and the attempt's runtime. */
let access: { status?: string; deleted?: boolean; noRow?: boolean; fails?: "org" | "member" } = {};
let manifestType = "scorm12";
/**
 * ADR 0029, point (b) of the note "Pull request B scope": the organisation's
 * SMTP settings, what send-smtp answers, the daily limit's numbers, and a
 * configured completion webhook. Empty (the default): no settings (the
 * completion mail is not attempted), no limit and no webhook, as before.
 */
let mailSide: { settings?: boolean | "paused" | "fails"; smtp?: () => Response; dailyLimit?: { limit: number; sent: number }; webhook?: boolean | "all" } = {};
/**
 * The waiting list (migration 0118): "missing" by default, as a database
 * without it answers (PGRST205), so every case that does not turn it on runs
 * the path for such a database. "present": an insert skips a key already in
 * `outboxRows` and answers the id and key of each row it wrote. "fails": the
 * insert answers a server error.
 */
type Outbox = "missing" | "present" | "fails";
let outbox: Outbox = "missing";
let outboxRows: Row[] = [];
/** The learner's address as the session reads it; "" for a learner with none. */
let learnerEmail = USER.email;
const WEBHOOK_HOST = "hooks.example.test";
/** The two writes the webhook function makes on the attempt, apart from the commit's own. */
const ONLY = (patch: Row, column: string) => Object.keys(patch).length === 1 && column in patch;
const MAIL_PATHS = ["/rest/v1/notification_settings", "/rest/v1/rpc/tenant_mail_status", "/rest/v1/notification_templates", "/rest/v1/mail_outbox", "/functions/v1/send-smtp", "/rest/v1/notification_log", "/rest/v1/tenant_smtp_state"];
/** The first columns of the webhook function's read of the attempt. */
const PAYLOAD_READ = "organization_id,user_id,score,";
const unmatched: string[] = [];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const body = typeof init?.body === "string" ? init.body : "";
  const select = url.searchParams.get("select") ?? "";
  const p = url.pathname;
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const key = headers.get("apikey");
  requests.push({ method, path: p, select, body, query: url.searchParams, key, prefer: headers.get("prefer") ?? "" });
  if (p === "/auth/v1/user") return json({ ...USER, email: learnerEmail });
  // ADR 0029 point (b): the completion webhook's own call, send-smtp, and the settings read, when a case turns them on.
  if (url.host === WEBHOOK_HOST && mailSide.webhook) return json({ ok: true });
  if (p === "/functions/v1/send-smtp" && mailSide.smtp) return mailSide.smtp();
  if (p === "/rest/v1/notification_settings" && mailSide.settings === "fails") return json({ code: "XX000", message: "stub read failure" }, 500);
  if (p === "/rest/v1/notification_settings" && mailSide.settings) {
    return json([{ smtp_host: "smtp.tenant.stub", smtp_port: 465, smtp_secure: true, smtp_user: null, smtp_password: null, from_email: "noreply@tenant.stub", from_name: null, reply_to: null, email_paused: mailSide.settings === "paused", event_paused: {}, logo_url: null, brand_color: null, footer_text: null }]);
  }
  if (p === "/rest/v1/mail_outbox") {
    if (outbox === "missing") return json({ code: "PGRST205", message: "Could not find the table 'public.mail_outbox' in the schema cache" }, 404);
    if (outbox === "fails") return json({ code: "XX000", message: "stub insert failure" }, 500);
    // Ignore-duplicates on the organisation and the key: only the rows written come back.
    const fresh = (JSON.parse(body) as Row[]).filter((r) => !outboxRows.some((o) => o.organization_id === r.organization_id && o.dedupe_key === r.dedupe_key));
    const added = fresh.map((r) => {
      const row: Row = { ...r, id: `0c000000-0000-4000-8000-${String(outboxRows.length + 1).padStart(12, "0")}` };
      outboxRows.push(row);
      return row;
    });
    return json(added.map((r) => ({ id: r.id, dedupe_key: r.dedupe_key })), 201);
  }
  if (p === "/rest/v1/org_integration_settings" && mailSide.webhook) return json([{ webhook_url: `https://${WEBHOOK_HOST}/lms-completion`, webhook_secret: null, webhook_contexts: mailSide.webhook === "all" ? "all" : "individual" }]);
  // ADR 0030: the learner's membership in the attempt's org (lib/auth/org-membership.ts); counts unless a case says otherwise.
  if (p === "/rest/v1/organizations" && select === "id,deleted_at") {
    if (access.fails === "org") return json({ code: "XX000", message: "stub read failure" }, 500);
    return json([{ id: "o1", deleted_at: access.deleted ? "2026-11-01T00:00:00Z" : null }]);
  }
  if (p === "/rest/v1/organization_members" && select === "role,status") {
    if (access.fails === "member") return json({ code: "XX000", message: "stub read failure" }, 500);
    return json(access.noRow ? [] : [{ role: "user", status: access.status ?? "active" }]);
  }
  if (p === "/rest/v1/course_attempts") {
    if (method === "PATCH") {
      const patch = JSON.parse(body) as Row;
      if (columnMissing && "ignored_pass" in patch) return json(NO_COLUMN, 400);
      if (outages > 0 && "ignored_pass" in patch) {
        outages--;
        return json(OUTAGE, 503);
      }
      // The row is live: a write whose filters match changes it, and one whose filters do not answers no row.
      for (const column of ["completion_webhook_at", "webhook_skip_reason"]) {
        const f = url.searchParams.get(column);
        if (f === "is.null" ? (row[column] ?? null) !== null : f !== null && f !== `eq.${row[column]}`) return json([]);
      }
      Object.assign(row, patch);
      return json([{ id: "a1" }]);
    }
    if (select.startsWith("*,course_versions(")) {
      return json([{ ...row, course_versions: { id: "v1", manifest_type: manifestType, manifest_data: manifest, launch_url: "index_lms.html", storage_prefix: "p/", storage_driver: storageDriver } }]);
    }
    // The webhook's own read of the row, as it is stored by then.
    if (select.startsWith(PAYLOAD_READ)) {
      return json([{ context_kind: "individual", learning_path_id: null, journey_enrollment_id: null, journey_day_id: null, journey_day: null, webhook_skip_reason: null, ...row, course_versions: { course_id: COURSE_1, courses: { title: "Course one" } } }]);
    }
    return json([]);
  }
  if (p === "/rest/v1/organizations") return json([{ name: "Org", slug: "org", deleted_at: null }]);
  if (p === "/rest/v1/courses") return json([{ id: COURSE_1, title: "Course one", reference_code: "MOD0001" }]);
  if (p === "/rest/v1/journey_enrollments") return json([{ id: ENROLMENT_1, journey_programs: { name: "Journey one" } }]);
  if (p === "/rest/v1/learning_paths") return json([{ id: PATH_1, name: "Path one" }]);
  if (p === "/rest/v1/rpc/record_learning_activity") return writer.says ? writer.says() : json(writerAnswer(row));
  // ADR 0029: every tenant send opens its run with tenant_mail_status
  // (migration 0114): one row for the organisation, with no state row yet.
  if (p === "/rest/v1/rpc/tenant_mail_status") {
    const org = (JSON.parse(body || "{}") as Row).p_org ?? null;
    return json([{ organization_id: org, state: null, state_changed_at: null, last_success_at: null, last_failure_at: null, last_error_code: null, failed_recipients: [], last_alert_at: null, alert_due_at: null, daily_limit: mailSide.dailyLimit?.limit ?? null, sent_24h: mailSide.dailyLimit?.sent ?? 0 }]);
  }
  if (p.startsWith("/rest/v1/rpc/")) return json(null);
  if (p.startsWith("/rest/v1/")) return json([]);
  if (url.searchParams.get("token") === "t") return new Response(launch, { status: 200 });
  if (p.includes("/storage/v1/object/list/")) return json([{ name: "index_lms.html", metadata: { size: LAUNCH.length, mimetype: "text/html" } }]);
  if (p.includes("/storage/v1/object/sign/")) return json({ signedURL: "/object/sign/x?token=t" });
  unmatched.push(`${method} ${p}`);
  return json([]);
};

const failedRow = (extra: Row = {}): Row => ({
  id: "a1", user_id: "u1", organization_id: "o1", status: "failed", completion_status: "completed", success_status: "failed",
  score: 0.5, completed_at: FAILED_AT, course_version_id: "v1", cmi_data: {}, progress_pct: 100, is_revision: false,
  // Its message, "not passed", went out when it failed.
  completion_webhook_at: SENT_AT, webhook_skip_reason: null, ...extra,
});
/** An attempt still open. */
const openRow = (extra: Row = {}): Row => ({
  id: "a1", user_id: "u1", organization_id: "o1", status: "in_progress", completion_status: "in_progress", success_status: "unknown",
  score: null, completed_at: null, course_version_id: "v1", cmi_data: {}, progress_pct: null, is_revision: false,
  context_kind: "individual", completion_webhook_at: null, webhook_skip_reason: null, ...extra,
});
const PASSING = { "cmi.core.lesson_status": "passed", "cmi.core.score.raw": "100", "cmi.suspend_data": "tab-b" };
const ECHO = { ok: true, completion_status: "completed", success_status: "failed", status: "failed", score: 0.5 };

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
  const realFetch = globalThis.fetch;
  globalThis.fetch = stub as typeof fetch;
  const realWarn = console.warn;
  const realError = console.error;
  console.warn = (...a: unknown[]) => { logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")); };
  console.error = () => {};
  try {
    const { MAX_LAUNCH_READ_BYTES } = await import("../../lib/courses/units");
    const route = await import("../../app/api/scorm/[attemptId]/commit/route");
    const { NextRequest } = await import("next/server");

    const run = async (cmi: Row, finished: boolean, r: Row, md: Row, missing = false) => {
      requests = []; logs = []; row = r; manifest = md; columnMissing = missing;
      const res = await route.POST(new NextRequest("http://lms.test/api/scorm/a1/commit", { method: "POST", body: JSON.stringify({ cmi, finished }) }), { params: Promise.resolve({ attemptId: "a1" }) });
      const body = await res.json();
      const writes = requests.filter((q) => q.path === "/rest/v1/course_attempts" && q.method === "PATCH").map((q) => JSON.parse(q.body) as Row);
      const patches = writes.filter((u) => !ONLY(u, "completion_webhook_at") && !ONLY(u, "webhook_skip_reason"));
      return {
        status: res.status,
        body,
        patches,
        keys: patches.map((u) => Object.keys(u).sort()),
        rec: patches[0]?.ignored_pass as (Row & { entries: Row[] }) | undefined,
        rpcs: requests.filter((q) => q.path.startsWith("/rest/v1/rpc/")).map((q) => [q.path.slice("/rest/v1/rpc/".length), (JSON.parse(q.body) as Row).p_attempt_id]),
        /** Every request the webhook function makes, none of which the rest of the route makes: its read of the row, the settings, the latch, the marker and the message. */
        webhook: {
          reads: requests.filter((q) => q.path === "/rest/v1/course_attempts" && q.method === "GET" && q.select.startsWith(PAYLOAD_READ)).length,
          settings: requests.filter((q) => q.path === "/rest/v1/org_integration_settings").length,
          latch: writes.filter((u) => ONLY(u, "completion_webhook_at")).length,
          marker: writes.filter((u) => ONLY(u, "webhook_skip_reason")).length,
        },
        messages: requests.filter((q) => q.path === "/lms-completion" && q.method === "POST").map((q) => JSON.parse(q.body) as Row),
        /** Every request the mail makes: its run's opening, the list, a send, a row. */
        mail: requests.filter((q) => MAIL_PATHS.includes(q.path) || (q.path === "/rest/v1/organizations" && q.select === "name,deleted_at")).length,
        lines: logs.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as Row),
        versionWrites: requests.filter((q) => q.path === "/rest/v1/course_versions" && q.method === "PATCH").map((q) => JSON.parse(q.body) as Row),
        reads: requests.filter((q) => q.path.includes("/storage/v1/object/")).length,
      };
    };
    /** One call of the completion writer, and no other function. */
    const WRITER = [["record_learning_activity", "a1"]];
    const NO_WEBHOOK = { reads: 0, settings: 0, latch: 0, marker: 0 };
    const refired = { attempt_id: "a1", event: "webhook_refired" };
    const writerLine = (code: string) => ({ event: "learning_activity_failed", attempt_id: "a1", code });
    /**
     * The next writer call fails and the ones after it answer. "undone": the
     * database did none of it. "lost": it did all of it, its claim included,
     * and only the answer did not come back.
     */
    const failsOnce = (how: "undone" | "lost", notice: Row | null = null) => {
      let first = true;
      writer = {
        notice,
        says: () => {
          if (!first) return json(writerAnswer(row));
          first = false;
          if (how === "lost") writerAnswer(row);
          throw new TypeError("fetch failed");
        },
      };
    };
    const sorted = (o: Row) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

    console.log("\n(a) final, failed row, a passing commit");
    const a = await run(PASSING, true, failedRow(), { engineVersion: A1 });
    eq("200, the row's values", [a.status, a.body], [200, ECHO]);
    eq("the update is last_activity_at and ignored_pass only", a.keys, [["ignored_pass", "last_activity_at"]]);
    eq("the record", [a.rec?.runtime, a.rec?.course_version_id, a.rec?.engine_version, a.rec?.failed, a.rec?.count], ["scorm12", "v1", A1, { at: FAILED_AT, score: 0.5 }, 1]);
    eq("the entry", a.rec?.entries.map((e) => [e.verb, e.score, e.lesson_status, e.same_session]), [["passed", 1, "passed", null]]);
    eq("same_session is null, not absent", "same_session" in a.rec!.entries[0] && a.rec!.entries[0].same_session === null, true);
    eq("the record's times are the write's", [a.rec?.first_at, a.rec?.last_at], [a.patches[0].last_activity_at, a.patches[0].last_activity_at]);
    eq("…and the write's time is this commit's, not the row's", a.patches[0].last_activity_at !== FAILED_AT, true);
    eq("the completion writer is still called, once", a.rpcs, WRITER);
    eq("no webhook and no mail: not one request of either", [a.webhook, a.messages.length, a.mail], [NO_WEBHOOK, 0, 0]);
    eq("pass_ignored, whole", a.lines.map(sorted), [{ attempt_id: "a1", engine_version: A1, event: "pass_ignored", runtime: "scorm12", statement_id: null }]);

    console.log("\n(a') the same dictionary again");
    const a2 = await run(PASSING, false, failedRow({ ignored_pass: a.rec }), { engineVersion: A1 });
    eq("repeats 2, count 1, one entry, last_at unchanged", [a2.rec?.entries[0].repeats, a2.rec?.count, a2.rec?.entries.length, a2.rec?.last_at], [2, 1, 1, a.rec?.last_at]);

    console.log("\n(b) older, a passing commit");
    const b = await run(PASSING, true, failedRow(), { engineVersion: OLDER });
    eq("passed as today", [b.body.success_status, b.body.status, b.body.score], ["passed", "passed", 1]);
    eq("today's update, no record", [b.keys[0].includes("cmi_data"), b.patches[0].success_status, b.patches[0].status, b.patches[0].score, "ignored_pass" in b.patches[0]], [true, "passed", "passed", 1, false]);
    eq("the writer is called once, and the pass is the message's one re-fire", [b.rpcs, b.webhook], [WRITER, { reads: 1, settings: 1, latch: 1, marker: 0 }]);
    eq("pass_upgraded, whole, then the re-fire's line", b.lines.map(sorted), [{ attempt_id: "a1", engine_version: OLDER, event: "pass_upgraded", reason: "older", runtime: "scorm12", statement_id: null }, refired]);

    console.log("\n(c) cached unknown");
    const c = await run(PASSING, true, failedRow(), { engineVersion: "unknown" });
    eq("passed, an applied entry", [c.body.success_status, c.rec?.count, c.rec?.engine_version, c.rec?.course_version_id, c.rec?.entries.map((e) => [e.verb, e.applied, e.reason, e.lesson_status, e.score])], ["passed", 0, "unknown", "v1", [["passed", true, "unknown", "passed", 1]]]);
    eq("the line, then the re-fire's", c.lines.map(sorted), [{ attempt_id: "a1", engine_version: "unknown", event: "pass_upgraded", reason: "unknown", runtime: "scorm12", statement_id: null }, refired]);
    eq("the record's times are the write's", c.rec?.first_at, c.patches[0].last_activity_at);
    const c2 = await run({ ...PASSING, "cmi.core.score.raw": "90" }, true, failedRow({ ignored_pass: c.rec }), { engineVersion: "unknown" });
    eq("…on a row that holds a record: merged, not replaced", c2.rec?.entries.length, 2);

    console.log("\n(c') and (f) cached null: non-KIVO");
    const f = await run(PASSING, true, failedRow(), { engineVersion: null });
    eq("passed, no entry", [f.body.success_status, "ignored_pass" in f.patches[0]], ["passed", false]);
    eq("the line only, then the re-fire's", f.lines.map(sorted), [{ attempt_id: "a1", engine_version: null, event: "pass_upgraded", reason: "non_kivo", runtime: "scorm12", statement_id: null }, refired]);

    console.log("\nunreadable: never reads as non_kivo");
    const u = await run(PASSING, true, failedRow(), { engineVersionRead: { too_large: true, cap: MAX_LAUNCH_READ_BYTES } });
    eq("passed, an applied entry naming the read error", [u.body.success_status, u.rec?.entries.map((e) => [e.reason, e.error, e.applied]), u.rec?.engine_version], ["passed", [["unreadable", "too_large", true]], null]);
    eq("the line carries the reason and the error", u.lines.map(sorted), [{ attempt_id: "a1", engine_version: null, error: "too_large", event: "pass_upgraded", reason: "unreadable", runtime: "scorm12", statement_id: null }, refired]);

    console.log("\n(d) final, an incomplete beacon");
    const d = await run({ "cmi.core.lesson_status": "incomplete", "cmi.suspend_data": "tab-b" }, false, failedRow(), { engineVersion: A1 });
    eq("last_activity_at only, the row's values, nothing logged", [d.keys, d.body, d.lines], [[["last_activity_at"]], ECHO, []]);
    eq("the writer is still called", d.rpcs, WRITER);

    console.log("\n(d') older, an incomplete beacon");
    const d2 = await run({ "cmi.core.lesson_status": "incomplete", "cmi.suspend_data": "tab-b" }, false, failedRow(), { engineVersion: OLDER });
    eq("today's path: cmi_data written, failed held, no line", [d2.keys[0].includes("cmi_data"), d2.body.success_status, d2.lines], [true, "failed", []]);

    console.log("\n(e) final, a later failed commit with another score");
    const e = await run({ "cmi.core.lesson_status": "failed", "cmi.core.score.raw": "70" }, true, failedRow(), { engineVersion: A1 });
    eq("score and cmi_data unchanged, a failed entry, count 0", [e.keys, e.body.score, e.rec?.entries.map((x) => [x.verb, x.score]), e.rec?.count], [[["ignored_pass", "last_activity_at"]], 0.5, [["failed", 0.7]], 0]);
    eq("result_ignored", e.lines.map(sorted), [{ attempt_id: "a1", engine_version: A1, event: "result_ignored", runtime: "scorm12", statement_id: null, verb: "failed" }]);

    console.log("\n(g) is_revision comes first");
    const g = await run(PASSING, true, failedRow({ is_revision: true }), { engineVersion: A1 });
    eq("cmi_data and last_activity_at, no writer call, the row's values", [g.keys, g.rpcs, g.body], [[["cmi_data", "last_activity_at"]], [], ECHO]);
    writer = { notice: COURSE_NOTICE };
    const g2 = await run(PASSING, true, openRow({ is_revision: true }), {});
    eq("…a revision visit that passes, on a row with no message yet: the commit ends after the write (no writer call, no webhook, no mail)",
      [g2.status, g2.rpcs, g2.webhook, g2.messages.length, g2.mail, requests[requests.length - 1].method], [200, [], NO_WEBHOOK, 0, 0, "PATCH"]);
    writer = {};

    console.log("\n(h) the column missing");
    const h = await run(PASSING, true, failedRow(), { engineVersion: A1 }, true);
    eq("two writes, the second without the record", h.keys, [["ignored_pass", "last_activity_at"], ["last_activity_at"]]);
    eq("the route answers ok with the row's values", [h.status, h.body], [200, ECHO]);
    eq("held, dropped, logged", h.lines.map((l) => l.event), ["pass_ignored", "ignored_pass_unrecorded"]);
    eq("the writer is still called", h.rpcs, WRITER);

    console.log("\n(j) key absent on a failed row, a trailing exit commit: the lazy read runs once and caches");
    storageDriver = "supabase";
    const j = await run({ "cmi.core.lesson_status": "failed", "cmi.core.score.raw": "50" }, false, failedRow(), {});
    eq("frozen: last_activity_at only, the row's values", [j.keys, j.body], [[["last_activity_at"]], ECHO]);
    eq("the version row caches the stamp", j.versionWrites.map((w) => (w.manifest_data as Row).engineVersion), [A1]);
    eq("the head and the signed URL were asked for", j.reads >= 2, true);
    eq("engine_version_cached, then nothing else", j.lines.map((l) => l.event), ["engine_version_cached"]);
    const j2 = await run({ "cmi.core.lesson_status": "failed", "cmi.core.score.raw": "50" }, false, failedRow(), j.versionWrites[0].manifest_data as Row);
    eq("the next commit, on the cached row: no read, no version write", [j2.reads, j2.versionWrites.length, j2.keys], [0, 0, [["last_activity_at"]]]);
    storageDriver = null;

    console.log("\na transient outage on the record's write is not a missing column");
    {
      outages = 1;
      const flip = await run(PASSING, true, failedRow(), { engineVersion: A1 });
      eq("one write, with the record, and the route's existing refusal", [flip.keys, flip.status], [[["ignored_pass", "last_activity_at"]], 400]);
      eq("…held, logged, nothing fired", [flip.lines.map((l) => l.event), flip.rpcs, flip.webhook], [["pass_ignored", "ignored_pass_unrecorded"], [], NO_WEBHOOK]);
      const next = await run(PASSING, true, failedRow(), { engineVersion: A1 });
      eq("the next commit records it", [next.status, next.rec?.count], [200, 1]);
    }

    console.log("\nthe cap: the record does not change, the held pass is still logged");
    {
      const full = {
        v: 1, runtime: "scorm12", course_version_id: "v1", engine_version: A1, floor: A1, failed: { at: FAILED_AT, score: 0.5 },
        count: 0, first_at: "t0", last_at: "t19",
        entries: Array.from({ length: 20 }, (_, n) => ({ verb: "failed", received_at: `t${n}`, score: n / 100, lesson_status: "failed" })),
      };
      const capped = await run(PASSING, true, failedRow({ ignored_pass: full }), { engineVersion: A1 });
      eq("the row's values, last_activity_at only", [capped.body, capped.keys], [ECHO, [["last_activity_at"]]]);
      eq("pass_ignored, with the flag", capped.lines.map(sorted), [{ attempt_id: "a1", capped: true, engine_version: A1, event: "pass_ignored", runtime: "scorm12", statement_id: null }]);
    }

    const DONE = { ok: true, completion_status: "completed", success_status: "passed", status: "passed", score: 1 };
    const at = (pred: (q: Req) => boolean) => requests.findIndex(pred);
    const patchAt = () => at((q) => q.path === "/rest/v1/course_attempts" && q.method === "PATCH");
    const writerAt = () => at((q) => q.path === "/rest/v1/rpc/record_learning_activity");
    const isWebhook = (q: Req) => q.select.startsWith(PAYLOAD_READ) || q.path === "/rest/v1/org_integration_settings" || q.path === "/lms-completion";
    /** What a commit leaves: its answer, and what it stored (each write's keys and result columns). */
    const kept = (r: Awaited<ReturnType<typeof run>>) => [r.status, r.body, r.patches.map((u) => [Object.keys(u).sort(), u.status, u.completion_status, u.success_status, u.score])];
    const INCOMPLETE = { "cmi.core.lesson_status": "incomplete" };
    const FAILING = { "cmi.core.lesson_status": "failed", "cmi.core.score.raw": "40" };
    const SMTP_OK = () => json({ ok: true });
    const FIRED = { reads: 1, settings: 1, latch: 1, marker: 0 };

    console.log("\n(k) the completion writer: one call for each commit, after the write");
    {
      mailSide = { webhook: true };
      const mid = await run(INCOMPLETE, false, openRow(), {});
      const midCall = requests[writerAt()];
      eq("a mid-course commit calls the writer once (the day's points are paid there), after the row is written",
        [mid.status, mid.rpcs, patchAt() >= 0 && patchAt() < writerAt()], [200, WRITER, true]);
      eq("…with the service key, naming the attempt only: the form that pays the day's activity", [midCall?.key, midCall?.body], ["stub-service-key", JSON.stringify({ p_attempt_id: "a1" })]);
      eq("…and no mail and no webhook: the call is the request's last", [mid.mail, mid.webhook, requests.length - 1 - writerAt()], [0, NO_WEBHOOK, 0]);
      const done = await run(PASSING, true, openRow(), {});
      eq("a completing commit calls it once too, and no other function (no notice, so no mail)", [done.body, done.rpcs, done.messages.length], [DONE, WRITER, 1]);

      // The writer says "preview" for these rows; a notice waits, and a webhook is set, to show neither is reached.
      writer = { notice: COURSE_NOTICE };
      const pv = await run(PASSING, true, openRow({ context_kind: "preview" }), {});
      eq("a Preview's passing commit: 200, written as any learner's (status, completion, success, score, completed_at)",
        [pv.status, pv.body, pv.patches[0]?.status, pv.patches[0]?.completion_status, pv.patches[0]?.score, typeof pv.patches[0]?.completed_at], [200, DONE, "passed", "completed", 1, "string"]);
      eq("…the writer is called and skips it, and the commit ends there: no mail, no webhook, no request after the call",
        [pv.rpcs, pv.mail, pv.webhook, requests.length - 1 - writerAt(), pv.lines], [WRITER, 0, NO_WEBHOOK, 0, []]);

      const good = await run(PASSING, true, openRow(), {});
      const row1 = (extra: Row): Row => ({ ...writerAnswer({ ...openRow(), completion_status: "completed", success_status: "passed" }), ...extra });
      for (const [what, says, code] of [
        ["a server error", () => json({ code: "XX000", message: "stub" }, 500), "XX000"],
        ["a database without 0107", () => json({ code: "PGRST202", message: "Could not find the function" }, 404), "PGRST202"],
        ["no answer at all", () => { throw new TypeError("fetch failed"); }, "unknown"],
        ["a null answer", () => json(null), "unreadable"],
        ["official as a word", () => json(row1({ official: "true", notices: [COURSE_NOTICE] })), "unreadable"],
        ["a notice it cannot read, on an official answer", () => json(row1({ notices: [{ id: "n1" }] })), "unreadable"],
        ["a skip with an unknown reason", () => json({ skipped: "other" }), "unreadable"],
      ] as Array<[string, () => Response, string]>) {
        writer = { says };
        const r = await run(PASSING, true, openRow(), {});
        eq(`the writer fails (${what}): the same 200 and the same stored row as when it answers`, kept(r), kept(good));
        eq(`…${what}: one call and one more, no mail, not one webhook request, and a line for each with the attempt's id and the code`,
          [r.rpcs, r.mail, r.webhook, r.messages.length, r.lines], [[...WRITER, ...WRITER], 0, NO_WEBHOOK, 0, [writerLine(code), writerLine(code)]]);
      }
      // The commit after a failed call, on the same row.
      const r = openRow();
      writer = { says: () => json(null, 500) };
      await run(PASSING, true, r, {});
      writer = { notice: COURSE_NOTICE };
      outbox = "present"; outboxRows = [];
      mailSide = { settings: true, smtp: SMTP_OK, webhook: true };
      const next = await run(PASSING, true, r, {});
      eq("the next commit calls it again: the notice it claims then is mailed, and the message, with no change to tell, is held for the sweep",
        [next.rpcs[0], outboxRows.map((o) => o.dedupe_key), next.webhook, next.lines], [WRITER[0], [`notice:${NOTICE}`], NO_WEBHOOK, [{ event: "webhook_held", attempt_id: "a1" }]]);
      outbox = "missing"; outboxRows = []; mailSide = {}; writer = {};
    }

    console.log("\n(l) the webhook: fire, one re-fire, hold; never a third message");
    {
      mailSide = { webhook: true };
      const r = openRow();
      const older = { engineVersion: OLDER };
      const T9 = "2026-12-01T09:00:00.000Z";
      for (const [how, mailed] of [["undone", 1], ["lost", 0]] as const) {
        outbox = "present"; outboxRows = [];
        mailSide = { settings: true, smtp: SMTP_OK, webhook: true };
        const sent = { ...openRow(), completion_status: "completed", success_status: "failed", status: "failed", score: 40, completed_at: T9, completion_webhook_at: T9 };
        failsOnce(how, COURSE_NOTICE);
        const x = await run(PASSING, true, sent, older);
        eq(`the writer fails once, ${how}, on the pass after a message that said not passed: called again, and the second message goes`,
          [x.rpcs.filter(([name]) => name === WRITER[0][0]), x.messages.map((m) => [m.passed, m.score]), x.lines.filter((l) => l.event !== "pass_upgraded"), sent.completion_webhook_at !== T9], [[...WRITER, ...WRITER], [[true, 100]], [writerLine("unknown"), { event: "webhook_refired", attempt_id: "a1" }], true]);
        eq(`…${how}: ${mailed} mail on the waiting list`, outboxRows.length, mailed);
      }
      {
        // The limit that remains: with both calls failed the change is over, and no later commit sees it.
        const sent = { ...openRow(), completion_status: "completed", success_status: "failed", status: "failed", score: 40, completed_at: T9, completion_webhook_at: T9 };
        writer = { says: () => json(null, 500) };
        const both = await run(PASSING, true, sent, older);
        writer = {};
        const after = await run(PASSING, true, sent, older);
        eq("both calls fail there: no second message, then or on the next commit", [both.rpcs.length, both.webhook, after.rpcs, after.webhook, sent.success_status, sent.completion_webhook_at], [2, NO_WEBHOOK, WRITER, NO_WEBHOOK, "passed", T9]);
      }
      outbox = "missing"; outboxRows = []; writer = {};
      mailSide = { webhook: true };
      const failedOnce = await run(FAILING, true, r, older);
      eq("a commit that completes and fails: one message at once, passed false, with the writer's attempt number and its context",
        [failedOnce.body.success_status, failedOnce.webhook, failedOnce.messages.map((m) => [m.event, m.passed, m.score, m.attempt_number, m.official, (m.context as Row | undefined)?.kind])],
        ["failed", FIRED, [["course_completed", false, 40, 2, true, "individual"]]]);
      eq("…and the latch is taken", typeof r.completion_webhook_at, "string");
      const latch1 = r.completion_webhook_at = "2026-12-01T09:00:00.000Z";
      const again = await run(FAILING, true, r, older);
      eq("the same result committed again: the writer is called, no webhook request", [again.rpcs, again.webhook, again.lines], [WRITER, NO_WEBHOOK, []]);
      const passed = await run(PASSING, true, r, older);
      eq("a later pass: one second message, passed true, with the row's new values", [passed.webhook, passed.messages.map((m) => [m.passed, m.score, m.attempt_number])], [FIRED, [[true, 100, 2]]]);
      const cas = requests.find((q) => q.method === "PATCH" && q.query.has("completion_webhook_at"));
      eq("…through a compare-and-set on the time the route read, which moves", [cas?.query.get("completion_webhook_at"), r.completion_webhook_at !== latch1], [`eq.${latch1}`, true]);
      const third = [await run(PASSING, true, r, older), await run(FAILING, true, r, older), await run(INCOMPLETE, false, r, older)];
      eq("never a third: a pass, a fail and a beacon after it make no webhook request at all", third.map((x) => [x.body.success_status, x.webhook, x.messages.length]),
        [["passed", NO_WEBHOOK, 0], ["passed", NO_WEBHOOK, 0], ["passed", NO_WEBHOOK, 0]]);

      const unscored = await run({ "cmi.core.lesson_status": "completed" }, true, openRow(), {});
      eq("a completion with no result fires at once too: a SCORM commit has nothing more to wait for", [unscored.body.success_status, unscored.webhook, unscored.messages.map((m) => m.passed)], ["unknown", FIRED, [false]]);

      const PASSED_ROW = { status: "passed", completion_status: "completed", success_status: "passed", score: 1, completed_at: FAILED_AT };
      const held = await run(PASSING, true, openRow(PASSED_ROW), {});
      eq("a complete row with no message and no change: held for the sweep, one line, no webhook request", [held.webhook, held.lines], [NO_WEBHOOK, [{ event: "webhook_held", attempt_id: "a1" }]]);
      const frozenHeld = await run(PASSING, true, failedRow({ completion_webhook_at: null }), { engineVersion: A1 });
      eq("a frozen row, even one with no message yet: the writer is called, nothing fires and nothing is mailed",
        [frozenHeld.body, frozenHeld.rpcs, frozenHeld.webhook, frozenHeld.messages.length, frozenHeld.mail, frozenHeld.lines.map((x) => x.event)], [ECHO, WRITER, NO_WEBHOOK, 0, 0, ["pass_ignored", "webhook_held"]]);

      for (const reason of ["out_of_scope", "not_official"]) {
        const marked = await run(PASSING, true, openRow({ webhook_skip_reason: reason }), {});
        eq(`a row marked ${reason} that completes: the writer is called, and not one webhook request is made`, [marked.body, marked.rpcs, marked.webhook, marked.lines], [DONE, WRITER, NO_WEBHOOK, []]);
      }
      writer = { official: false };
      const retake = await run(PASSING, true, openRow(), {});
      eq("a completion the writer calls not official: stored, no webhook request", [retake.body, retake.rpcs, retake.webhook, retake.lines], [DONE, WRITER, NO_WEBHOOK, []]);
      writer = {};

      const onPath = openRow({ context_kind: "path", learning_path_id: PATH_1 });
      const out = await run(PASSING, true, onPath, {});
      eq("a path step under the default scope: the webhook's part is three requests (the row, the settings, the marker), no message, no latch",
        [out.webhook, out.messages.length, onPath.webhook_skip_reason, onPath.completion_webhook_at], [{ reads: 1, settings: 1, latch: 0, marker: 1 }, 0, "out_of_scope", null]);
      eq("…and nothing else is read after the writer for it", requests.length - 1 - writerAt(), 3);
      const outAgain = await run(PASSING, true, onPath, {});
      eq("…its next commit makes no webhook request", [outAgain.rpcs, outAgain.webhook], [WRITER, NO_WEBHOOK]);
      mailSide = { webhook: "all" };
      const all = await run(PASSING, true, openRow({ context_kind: "path", learning_path_id: PATH_1 }), {});
      eq("a path step under the scope 'all': one message with the step's facts from the writer's answer, not read again",
        [all.messages.map((m) => [m.attempt_number, m.context_attempt_number, m.passed_ever, m.passed_by_rule, m.done_recorded_at]), requests.some((q) => q.path === "/rest/v1/v_path_step_status")],
        [[[null, 2, true, true, DONE_AT]], false]);
      mailSide = {};
      const noUrl = openRow();
      const quiet = await run(PASSING, true, noUrl, {});
      eq("an organisation with no webhook: no message, and the latch is taken all the same", [quiet.messages.length, quiet.webhook, typeof noUrl.completion_webhook_at], [0, FIRED, "string"]);
    }

    console.log("\n(m) the mail: the notice the writer claimed, before the webhook, and its fate alters nothing else");
    {
      const sendCalls = () => requests.filter((q) => q.path === "/functions/v1/send-smtp").length;
      const inserts = () => requests.filter((q) => q.path === "/rest/v1/mail_outbox");
      const logWrites = () => requests.filter((q) => q.path === "/rest/v1/notification_log" && q.method === "POST").flatMap((q) => [JSON.parse(q.body)].flat() as Row[]);
      const lastMail = () => requests.reduce((last, q, i) => (MAIL_PATHS.includes(q.path) || q.path === "/rest/v1/completion_notices" ? i : last), -1);
      const LISTED = { settings: true, smtp: SMTP_OK, webhook: true } as const;
      const claim = (notice: Row = COURSE_NOTICE) => { writer = { notice }; };
      const context = (o: Row) => (o.payload as { context: Row }).context;

      outbox = "present"; outboxRows = []; mailSide = LISTED; claim();
      const r = openRow();
      const q = await run(PASSING, true, r, {});
      eq("a completing commit whose notice is claimed: 200 with its values, one insert, nothing sent, no row of the log", [q.body, inserts().length, sendCalls(), logWrites().length], [DONE, 1, 0, 0]);
      eq("…the order: the stored row, the writer, the mail, then the webhook's first request",
        [patchAt() < writerAt(), writerAt() < at((x) => x.path === "/rest/v1/mail_outbox"), lastMail() < at(isWebhook), q.messages.length], [true, true, true, 1]);
      eq("…keyed by the notice, to the learner, with the course's name, the score and the dashboard link",
        outboxRows.map((o) => [o.event_type, o.dedupe_key, o.to_user_id, o.to_address, context(o).course_name, context(o).score, String(context(o).portal_url).endsWith("lms.test/org/dashboard")]),
        [["asset_completion", `notice:${NOTICE}`, "u1", "learner@example.test", "Course one", "Final score: 100%.", true]]);
      eq("…the list stamps the notice when it is sent, not the route", requests.some((x) => x.path === "/rest/v1/completion_notices"), false);
      const again = await run(PASSING, true, r, {});
      eq("the next commit claims nothing: not one mail request", [again.body, again.mail, outboxRows.length], [DONE, 0, 1]);

      outboxRows = []; claim();
      await run({ "cmi.core.lesson_status": "completed" }, true, openRow({ score: 0.8 }), {});
      eq("a completing commit that carries no score: the mail tells the row's", outboxRows.map((o) => context(o).score), ["Final score: 80%."]);
      outboxRows = []; claim(PATH_NOTICE);
      await run(PASSING, true, openRow({ context_kind: "path", learning_path_id: PATH_1 }), {});
      eq("a commit that completes a path: the path's mail only, none for the step's course", outboxRows.map((o) => [o.event_type, o.dedupe_key, context(o).path_name]), [["path_completion", `notice:${NOTICE}`, "Path one"]]);
      outboxRows = []; claim(JOURNEY_NOTICE);
      await run(PASSING, true, openRow({ context_kind: "journey", journey_enrollment_id: ENROLMENT_1 }), {});
      eq("a commit that completes a journey: the journey's mail only, none for the day's course", outboxRows.map((o) => [o.event_type, o.dedupe_key, context(o).journey_name]), [["journey_completion", `notice:${NOTICE}`, "Journey one"]]);
      outboxRows = []; writer = { notice: null };
      await run(PASSING, true, openRow({ context_kind: "journey", journey_enrollment_id: ENROLMENT_1 }), {});
      eq("…a day that completes no journey, or one that a publish has completed: no notice, no mail", outboxRows, []);
      outboxRows = []; claim();
      const frozenClaim = await run(PASSING, true, failedRow(), { engineVersion: A1 });
      eq("a frozen row whose earlier writer call failed: the claim decides, so its mail goes with the row's own score, and still no message",
        [frozenClaim.body, outboxRows.map((o) => [o.dedupe_key, context(o).score]), frozenClaim.webhook], [ECHO, [[`notice:${NOTICE}`, "Final score: 50%."]], NO_WEBHOOK]);

      // What becomes of the mail.
      const fates: Array<[string, Outbox, typeof mailSide, string, unknown]> = [
        ["already waiting", "present", LISTED, USER.email, [1, 0, []]],
        ["the list does not take it", "fails", LISTED, USER.email, [1, 0, [["asset_completion", "failed", "queue_unwritable"]]]],
        ["no waiting list, and the send goes out", "missing", LISTED, USER.email, [1, 1, [["asset_completion", "sent", null]]]],
        ["no waiting list, and the send is refused", "missing", { ...LISTED, smtp: () => json({ ok: false, error: "550 5.1.1 user unknown" }) }, USER.email, null],
        ["no waiting list, and the daily limit is reached", "missing", { ...LISTED, dailyLimit: { limit: 30, sent: 30 } }, USER.email, [1, 0, [["asset_completion", "failed", "daily_limit"]]]],
        ["no SMTP is set up", "present", { webhook: true }, USER.email, null],
        ["the organisation's email is paused", "present", { ...LISTED, settings: "paused" }, USER.email, null],
        ["the settings cannot be read", "present", { ...LISTED, settings: "fails" }, USER.email, null],
        ["the learner has no address", "present", { ...LISTED, smtp: () => json({ ok: false, error: "no recipient" }) }, "", null],
      ];
      for (const [what, list, side, address, want] of fates) {
        outbox = list; mailSide = side; learnerEmail = address; claim();
        if (what !== "already waiting") outboxRows = [];
        const f = await run(PASSING, true, openRow(), {});
        eq(`${what}: the answer, the stored row, the writer's call and the message are those of the queued mail`,
          [kept(f), f.rpcs[0], f.messages.length, lastMail() < at(isWebhook)], [kept(q), WRITER[0], 1, true]);
        const did = [inserts().length, sendCalls(), logWrites().map((x) => [x.event_type, x.status, x.error ?? null])];
        if (want) eq(`…${what}: the list, the send and the log's rows`, did, want);
        else eq(`…${what}: one failed or skipped row, nothing queued`, [logWrites().length, logWrites()[0]?.status !== "sent", outboxRows.length], [1, true, 0]);
        eq(`…${what}: no log line names an address`, logs.some((x) => x.includes("learner@example.test")), false);
        if (list === "missing" && sendCalls() === 1 && f.lines.length === 0 && logWrites()[0]?.status === "sent") {
          eq("…sent here, so the notice is stamped here", requests.filter((x) => x.path === "/rest/v1/completion_notices" && x.method === "PATCH").length, 1);
        }
      }

      // The two steps stand apart: neither can fail the save or stop the other.
      outbox = "present"; mailSide = LISTED; learnerEmail = USER.email;
      for (const step of ["mail", "webhook"] as const) {
        stepThrows = step; outboxRows = []; claim();
        const x = await run(PASSING, true, openRow(), {});
        eq(`the ${step} step throws: the same 200 and stored row, the other step still ran`,
          [kept(x), outboxRows.length, x.messages.length], [kept(q), step === "mail" ? 0 : 1, step === "mail" ? 1 : 0]);
        eq("…one line with the attempt's id, the step and the error's name, never its text",
          [x.lines, logs.some((l) => l.includes("learner@example.test"))], [[{ event: "completion_step_failed", attempt_id: "a1", step, error: "TypeError" }], false]);
      }
      stepThrows = null;
      outbox = "missing"; outboxRows = []; learnerEmail = USER.email; mailSide = {}; writer = {};
    }

    console.log("\n(n) the request's calls, counted as made, the middleware's one session call included (target 40)");
    {
      outbox = "present"; outboxRows = []; mailSide = { settings: true, smtp: SMTP_OK, webhook: true };
      const MIDDLEWARE = 1;
      const count = async (cmi: Row, r: Row, md: Row, notice: Row | null) => {
        writer = { notice }; outboxRows = [];
        await run(cmi, true, r, md);
        return MIDDLEWARE + requests.length;
      };
      const individual = await count(PASSING, openRow(), {}, COURSE_NOTICE);
      const step = await count(PASSING, openRow({ context_kind: "path", learning_path_id: PATH_1 }), {}, PATH_NOTICE);
      storageDriver = "supabase";
      launch = LAUNCH.replaceAll(A1, OLDER);
      const refiredRow = failedRow();
      const refire = await count(PASSING, refiredRow, {}, COURSE_NOTICE);
      const [mails, messages] = [outboxRows.length, requests.filter((q) => q.path === "/lms-completion").length];
      storageDriver = null;
      launch = LAUNCH;
      const plain = await count(INCOMPLETE, openRow(), {}, null);
      console.log(`  (an Individual completion with mail and message ${individual}, a path's last step ${step}, a re-fire with the engine read and a mail ${refire}, a mid-course commit ${plain})`);
      eq("an Individual completion, a path's last step and a mid-course commit", [individual, step, plain], [21, 16, 7]);
      eq("…the re-fire's case is what it says: one mail, one message, the row passed", [mails, messages, refiredRow.success_status], [1, 1, "passed"]);
      eq("…every one within 40, the longest (a failed row whose engine is read for the first time, a mail and a re-fire) included", [individual, step, refire, plain].every((n) => n <= 40), true);
      outbox = "missing"; outboxRows = []; mailSide = {}; writer = {};
    }

    console.log("\n(o) nothing of the former side effects is left in the route");
    {
      const src = fs.readFileSync(path.join(__dirname, "../../app/api/scorm/[attemptId]/commit/route.ts"), "utf8");
      eq("no name of the two functions, the unlatched webhook call, the path read, the classification or the old key",
        ["gamification_record_activity", "journey_record_completion", "fireCompletionWebhook(", "finishedPathsOf", "classifyAttempt", "attemptKey", "sendNotification", "learning_path_courses"].filter((x) => src.includes(x)), []);
      eq("…and one call site each of the writer, the notices' mail and the webhook decision",
        ["recordLearningActivityInRequest(svc", "queueCompletionNotices(svc", "decideCompletionWebhook({"].map((x) => src.split(x).length - 1), [1, 1, 1]);
    }

    console.log("\nADR 0030: a caller whose membership in the attempt's org does not count writes nothing");
    {
      const nothingDone = (r: Awaited<ReturnType<typeof run>>) => ({
        patches: r.patches.length,
        rpcs: r.rpcs.length,
        storage: r.reads,
        serviceKey: requests.filter((q) => q.key === "stub-service-key").length,
        writes: requests.filter((q) => q.method !== "GET" && q.method !== "HEAD").length,
      });
      const NOTHING = { patches: 0, rpcs: 0, storage: 0, serviceKey: 0, writes: 0 };
      for (const [label, world] of [
        ["an inactive row", { status: "inactive" }],
        ["a suspended row", { status: "suspended" }],
        ["no row", { noRow: true }],
        ["an active row in an organisation that is deleted", { deleted: true }],
      ] as Array<[string, typeof access]>) {
        access = world;
        const r = await run(PASSING, true, failedRow(), { engineVersion: A1 });
        eq(`${label}: 403 { error: "no_access" }`, [r.status, r.body], [403, { error: "no_access" }]);
        eq(`…${label}: no attempt write, no RPC, no package read, no service-key request, no write of any kind`, nothingDone(r), NOTHING);
      }
      for (const [label, world] of [
        ["the organisation read fails", { fails: "org" }],
        ["the member read fails", { fails: "member" }],
      ] as Array<[string, typeof access]>) {
        access = world;
        const r = await run(PASSING, true, failedRow(), { engineVersion: A1 });
        eq(`${label}: 503 { error: "access_unreadable" }, never the 403`, [r.status, r.body], [503, { error: "access_unreadable" }]);
        eq(`…${label}: nothing written, nothing read with the service key`, nothingDone(r), NOTHING);
      }
      // The order: the membership refusal comes before ADR 0010's runtime test.
      manifestType = "cmi5";
      access = { status: "inactive" };
      const before = await run(PASSING, true, failedRow(), { engineVersion: A1 });
      access = {};
      const control = await run(PASSING, true, failedRow(), { engineVersion: A1 });
      manifestType = "scorm12";
      eq("a cmi5 attempt of an inactive member: 403 no_access (the membership is tested first); an active member's: 409 wrong_runtime, as before",
        [before.status, before.body.error, control.status, control.body.error], [403, "no_access", 409, "wrong_runtime"]);
      const ok = await run(PASSING, true, failedRow(), { engineVersion: A1 });
      eq("the control: an active member's SCORM commit is written as before (200, one update)", [ok.status, ok.patches.length], [200, 1]);
    }

    eq("no request left the stub", unmatched, []);
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
    console.error = realError;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
