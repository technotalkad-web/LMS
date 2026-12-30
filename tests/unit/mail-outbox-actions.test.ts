/**
 * The administrators' actions on the tenant mail waiting list
 * (lib/notifications/outbox.ts), over the stubbed world of
 * tests/unit/mail-world.ts with a stubbed next/headers and the auth server's
 * user read:
 *
 *   - which calls put their mail on the list: the seven assignment loops and
 *     the broadcast queue it and send the first group in the request
 *     (deliver "first_group"); the mail to administrators from a learner's
 *     request and from a manager's ticket is only queued (deliver
 *     "queue_only"); no other sendMany call passes deliver;
 *   - POST /api/notifications/broadcast with the list present and no older
 *     mail waiting: a broadcast to 120 queues 120 in one insert, sends four
 *     (one, then three) and answers 4 emailed, 116 waiting and 0 failed,
 *     with the batch named; without the list, as before;
 *   - the loops the assignment tests do not run with the list present (the
 *     course update notice, the two removals, a course added to a path with
 *     its update notice): each queues its event in one insert, sends four
 *     in the request and answers the rest as waiting;
 *   - its size limits, in bytes of UTF-8 after the guard and before any
 *     other read: a text, a subject or a custom button's link over its
 *     limit answers 400 and queues nothing; a Hindi text is measured in
 *     bytes, three to a letter; a text at its limit is let through;
 *   - the mail to administrators (queue_only): queued, none sent, no claim;
 *     without the list, sent as before;
 *   - the words a page shows: "Waiting n: they go out a few at a time.";
 *   - the progress line across answers (batchOfAnswer, batchAfterAnswer): a
 *     later answer with no batch clears a line that has ended and keeps one
 *     still sending; an answer with a batch replaces it;
 *   - the page's loop (MailProgress's followBatch): it calls again after an
 *     answer that made progress, and stops at done, at not_ready, at
 *     progress false, at an answer that is not 200, at ten minutes, or when
 *     the page closes;
 *   - the SMTP tab's words for "Send waiting email now".
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/mail-outbox-actions.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import { createClient } from "@supabase/supabase-js";
import { ORG, SUPABASE, eq, finish, freshWorld, installStub, outboxInserts, claims, removeStub, requests, sends, stub as worldStub, world, type Row } from "./mail-world";
import { BROADCAST_BODY_MAX_BYTES, BROADCAST_LINK_MAX_BYTES, BROADCAST_SUBJECT_MAX_BYTES, utf8ByteLength } from "../../lib/notifications/types";
import { mailOutcomeWords } from "../../lib/actions/types";
import { MAX_RUN_MS, STOPPED_WORDS, batchAfterAnswer, batchOfAnswer, drainNowWords, followBatch, progressWords, type DrainAnswer, type ProgressStage } from "../../app/[org]/(admin)/_components/mail-progress";

const ADMIN = { id: "0c000000-0000-4000-8000-0000000000a0", aud: "authenticated", role: "authenticated", email: "admin@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: ADMIN });

const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }], get: () => undefined, set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  return load.call(this, request, ...rest);
};

/** The session's user read is answered here, and a delete of one row by id; everything else by the world. */
const fetchAll = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname === "/auth/v1/user") return new Response(JSON.stringify(ADMIN), { status: 200, headers: { "content-type": "application/json" } });
  if ((init?.method ?? "GET").toUpperCase() === "DELETE") {
    const table = url.pathname.replace("/rest/v1/", "");
    const id = (url.searchParams.get("id") ?? "").replace(/^eq\./, "");
    const rows = world.tables[table] ?? [];
    world.tables[table] = rows.filter((r) => r.id !== id);
    return new Response(JSON.stringify(rows.filter((r) => r.id === id).map((r) => ({ id: r.id }))), { status: 200, headers: { "content-type": "application/json" } });
  }
  return worldStub(input, init);
};

type Person = { id: string; email: string };
const learners = (n: number): Person[] =>
  Array.from({ length: n }, (_, i) => ({ id: `0b000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, email: `learner-${i + 1}@example.test` }));
const admins = (n: number): Person[] =>
  Array.from({ length: n }, (_, i) => ({ id: `0c100000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, email: `admin-${i + 1}@example.test` }));

/** A world of the administrator who acts, `list` learners and `adminList` more administrators of ORG; the list present unless `outbox` says not. */
function seed(list: Person[], o: { outbox?: "missing" | "present"; adminList?: Person[] } = {}) {
  freshWorld({
    outbox: o.outbox ?? "present",
    members: [
      { organization_id: ORG, user_id: ADMIN.id, role: "admin", status: "active" },
      ...list.map((p) => ({ organization_id: ORG, user_id: p.id, role: "user", status: "active" })),
      ...(o.adminList ?? []).map((p) => ({ organization_id: ORG, user_id: p.id, role: "admin", status: "active" })),
    ],
    profiles: Object.fromEntries([[ADMIN.id, ADMIN.email], ...list.map((p) => [p.id, p.email]), ...(o.adminList ?? []).map((p) => [p.id, p.email])]),
  });
}

/** The order of the sends, the state writes and the finishes: "one, then three" reads send, state, send, send, send, finish. */
const sendOrder = () =>
  requests
    .filter((q) => q.path === "/functions/v1/send-smtp" || (q.table === "tenant_smtp_state" && q.method !== "GET") || q.table === "rpc/mail_outbox_finish")
    .map((q) => (q.path === "/functions/v1/send-smtp" ? "send" : q.table === "tenant_smtp_state" ? "state" : "finish"));
const outboxRowsSent = () => outboxInserts().flatMap((q) => (Array.isArray(q.body) ? (q.body as Row[]) : [q.body as Row]));

/* ------------------------------------------------------------- which calls queue */

function whichCallsQueue() {
  console.log("\nwhich calls put their mail on the waiting list");
  const root = path.resolve(__dirname, "..", "..");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, d.name);
      if (d.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(d.name)) files.push(p);
    }
  };
  walk(path.join(root, "app"));
  walk(path.join(root, "lib"));
  const found: string[] = [];
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    for (const m of src.matchAll(/\}\), \{ deliver: "(first_group|queue_only)" \}\);/g)) found.push(`${m[1]} ${path.relative(root, f).replace(/\\/g, "/")}`);
  }
  eq("the seven assignment loops and the broadcast send their first group; the administrators' mail is only queued; no other call passes deliver", found.sort(), [
    "first_group app/api/assignments/[id]/route.ts",
    "first_group app/api/assignments/route.ts",
    "first_group app/api/learning-path-assignments/[id]/route.ts",
    "first_group app/api/learning-path-assignments/route.ts",
    "first_group app/api/learning-paths/[id]/courses/route.ts",
    "first_group app/api/notifications/broadcast/route.ts",
    "first_group lib/assignments/direct.ts",
    "first_group lib/courses/notify-update.ts",
    "queue_only lib/attempts/requests.ts",
    "queue_only lib/tickets/notify.ts",
  ]);
  const anyDeliver = files.filter((f) => /\bdeliver:\s*"/.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(root, f).replace(/\\/g, "/")).sort();
  eq("…and no file but those ten (and the helper's own) names a deliver mode", anyDeliver, [
    "app/api/assignments/[id]/route.ts",
    "app/api/assignments/route.ts",
    "app/api/learning-path-assignments/[id]/route.ts",
    "app/api/learning-path-assignments/route.ts",
    "app/api/learning-paths/[id]/courses/route.ts",
    "app/api/notifications/broadcast/route.ts",
    "lib/assignments/direct.ts",
    "lib/attempts/requests.ts",
    "lib/courses/notify-update.ts",
    "lib/tickets/notify.ts",
  ]);
}

/* ------------------------------------------------------------- the broadcast */

async function broadcast() {
  const route = await import("../../app/api/notifications/broadcast/route");
  const cast = async (body: Row) => {
    const res = await route.POST(new Request("http://lms.test/api/notifications/broadcast", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orgSlug: "tenant-a", ...body }) }));
    return { status: res.status, body: (await res.json()) as Row };
  };
  const to120 = learners(120);

  console.log("\nPOST /api/notifications/broadcast to 120, the list present, no older mail waiting");
  {
    seed(to120);
    const r = await cast({ subject: "Notice", body_md: "Hello all", audience: "users", user_ids: to120.map((p) => p.id) });
    const email = (r.body.email ?? {}) as Row;
    eq("200: 120 queued in one insert, under one batch", [r.status, outboxInserts().length, outboxRowsSent().length, new Set(outboxRowsSent().map((x) => x.batch_id)).size], [200, 1, 120, 1]);
    eq("…four sent in the request, one then three, and one finish", [sends().length, sendOrder()], [4, ["send", "state", "send", "send", "send", "finish"]]);
    eq("…the answer: 4 emailed, 116 waiting, 0 failed, of 120, with the batch named",
      [r.body.sent, r.body.queued, r.body.failed, r.body.total, typeof r.body.batch_id, r.body.batch_id === email.batch_id],
      [4, 116, 0, 120, "string", true]);
    eq("…its email counts the same: emailed 4, waiting 116, not emailed 0", [email.emailed, email.queued, email.not_emailed, email.not_confirmed], [4, 116, 0, 0]);
    eq("…and 116 wait on the list", world.outboxRows.filter((x) => x.status === "pending").length, 116);
  }
  {
    seed(to120, { outbox: "missing" });
    const r = await cast({ subject: "Notice", body_md: "Hello all", audience: "users", user_ids: to120.map((p) => p.id) });
    const sent = Number(r.body.sent);
    eq("without the list: as before, no queued and no batch in the answer, failed is the rest",
      [r.status, "queued" in r.body, "batch_id" in r.body, Object.keys(r.body.email as Row), r.body.failed, sent > 0], [200, false, false, ["recipients_unreadable", "emailed", "not_emailed", "not_confirmed"], 120 - sent, true]);
  }

  console.log("\nthe broadcast's size limits: a 400 after the guard, before any other read, and nothing queued");
  const over: Array<[string, Row]> = [
    ["a text one byte over its limit", { subject: "Notice", body_md: "x".repeat(BROADCAST_BODY_MAX_BYTES + 1) }],
    ["a subject one byte over its limit", { subject: "s".repeat(BROADCAST_SUBJECT_MAX_BYTES + 1), body_md: "Hello" }],
    ["a custom button's link one byte over its limit", { subject: "Notice", body_md: "Hello", buttons: [{ type: "custom", label: "Open", url: `https://example.test/${"a".repeat(BROADCAST_LINK_MAX_BYTES - "https://example.test/".length + 1)}` }] }],
    // A Hindi letter is three bytes: 2,667 of them are 8,001 bytes.
    ["a Hindi text of 2,667 letters (8,001 bytes)", { subject: "Notice", body_md: "क".repeat(Math.floor(BROADCAST_BODY_MAX_BYTES / 3) + 1) }],
  ];
  for (const [label, body] of over) {
    seed(learners(3));
    const r = await cast({ audience: "all", ...body });
    eq(`${label}: 400 with its sentence; only the guard's two reads made; nothing queued or sent`,
      [r.status, typeof r.body.error, requests.map((q) => q.table), outboxInserts().length, sends().length], [400, "string", ["organizations", "organization_members"], 0, 0]);
  }
  {
    seed(learners(3));
    const r = await cast({ audience: "all", subject: "Notice", body_md: "x".repeat(BROADCAST_BODY_MAX_BYTES + 1) });
    eq("…the sentence names the limit", String(r.body.error).includes(String(BROADCAST_BODY_MAX_BYTES)), true);
  }
  {
    // The same Hindi text one letter shorter (7,998 bytes) is within the limit.
    seed(learners(3));
    const r = await cast({ audience: "all", subject: "Notice", body_md: "क".repeat(Math.floor(BROADCAST_BODY_MAX_BYTES / 3)) });
    eq("a Hindi text of 2,666 letters (7,998 bytes): let through and queued", [r.status, outboxInserts().length], [200, 1]);
  }
  {
    seed(learners(3));
    const link = `https://example.test/${"a".repeat(BROADCAST_LINK_MAX_BYTES - "https://example.test/".length)}`;
    const r = await cast({ audience: "all", subject: "s".repeat(BROADCAST_SUBJECT_MAX_BYTES), body_md: "x".repeat(BROADCAST_BODY_MAX_BYTES), buttons: [{ type: "custom", label: "Open", url: link }] });
    eq("a text, a subject and a link each exactly at its limit: let through and queued", [r.status, utf8ByteLength(link), outboxInserts().length], [200, BROADCAST_LINK_MAX_BYTES, 1]);
  }
  {
    seed(learners(3));
    const r = await cast({ audience: "all", subject: "Notice", body_md: "Hello", buttons: [{ type: "custom", label: "L".repeat(81), url: "https://example.test/" }] });
    eq("the label's own limit of 80 stays", [r.status, String(r.body.error).startsWith("Button label too long (max 80 chars)")], [400, true]);
  }
  {
    // The pause answer is the route's own, unchanged: nothing queued.
    seed(learners(3));
    world.settings = { ...(world.settings as Row), email_paused: true };
    const r = await cast({ audience: "all", subject: "Notice", body_md: "Hello" });
    eq("under the organisation's pause: the route's own answer, nothing queued or sent", [r.status, r.body.paused, "queued" in r.body, outboxInserts().length, sends().length], [200, true, false, 0, 0]);
  }
}

/* ------------------------------------------------------------- the other loops */

async function otherLoops() {
  console.log("\nthe other loops, the list present: an org-wide audience of eleven (ten learners and the administrator), four sent in the request, seven waiting");
  const COURSE = "0d000000-0000-4000-8000-0000000000c1";
  const PATH = "0d000000-0000-4000-8000-0000000000e1";
  const ten = learners(10);
  const seedLoops = () => {
    seed(ten);
    world.tables = {
      courses: [{ id: COURSE, organization_id: ORG, title: "Course K", is_active: true }],
      learning_paths: [{ id: PATH, organization_id: ORG, name: "Path P", is_active: true }],
      learning_path_courses: [],
      course_assignments: [{ id: "ca-org", organization_id: ORG, course_id: COURSE, assignee_type: "org", user_id: null, team_id: null, group_id: null }],
      learning_path_assignments: [{ id: "pa-org", organization_id: ORG, path_id: PATH, assignee_type: "org", user_id: null, team_id: null, group_id: null }],
    };
  };
  /** The audience is the ten learners and the administrator who acts: eleven, so four sent and seven waiting. */
  const want = (event: string) => [[event], 1, 11, 4, 7, [4, 0, 0, 7, "string"]];
  const got = (email: unknown) => [[...new Set(outboxRowsSent().map((x) => x.event_type))], outboxInserts().length, outboxRowsSent().length, sends().length, world.outboxRows.filter((x) => x.status === "pending").length,
    ((o) => [o.emailed, o.not_emailed, o.not_confirmed, o.queued ?? null, typeof o.batch_id])((email ?? {}) as Row)];
  {
    const { notifyCourseUpdate } = await import("../../lib/courses/notify-update");
    seedLoops();
    const out = await notifyCourseUpdate({ org: { id: ORG, slug: "tenant-a", name: "Tenant A" }, courseId: COURSE });
    eq("the course update notice (asset_update): one insert, four sent, the rest waiting, and the outcome says so", got(out), want("asset_update"));
  }
  {
    const route = await import("../../app/api/assignments/[id]/route");
    seedLoops();
    const res = await route.DELETE(new Request("http://lms.test/api/assignments/ca-org", { method: "DELETE" }), { params: Promise.resolve({ id: "ca-org" }) });
    const body = (await res.json()) as Row;
    eq("DELETE /api/assignments/{id} (asset_unassignment): 200, one insert, four sent, the rest waiting, and the answer says so", [res.status, ...got(body.email)], [200, ...want("asset_unassignment")]);
  }
  {
    const route = await import("../../app/api/learning-path-assignments/[id]/route");
    seedLoops();
    const res = await route.DELETE(new Request("http://lms.test/api/learning-path-assignments/pa-org", { method: "DELETE" }), { params: Promise.resolve({ id: "pa-org" }) });
    const body = (await res.json()) as Row;
    eq("DELETE /api/learning-path-assignments/{id} (path_unassignment): 200, one insert, four sent, the rest waiting, and the answer says so", [res.status, ...got(body.email)], [200, ...want("path_unassignment")]);
  }
  {
    const route = await import("../../app/api/learning-paths/[id]/courses/route");
    seedLoops();
    const res = await route.POST(new Request(`http://lms.test/api/learning-paths/${PATH}/courses`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId: COURSE, notify_update: true }) }), { params: Promise.resolve({ id: PATH }) });
    const body = (await res.json()) as Row;
    eq("POST /api/learning-paths/{id}/courses with notify_update (asset_update): 200, one insert, four sent, the rest waiting, and the answer says so", [res.status, ...got(body.email)], [200, ...want("asset_update")]);
  }
}

/* ------------------------------------------------------------- the mail to administrators */

async function adminMail() {
  console.log("\nthe mail to administrators from a learner's request and a manager's ticket: queued only");
  const svc = createClient(SUPABASE, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const { notifyAdminsOfRequest } = await import("../../lib/attempts/requests");
  const { notifyAdminsOfTicket } = await import("../../lib/tickets/notify");
  const list = admins(6);
  const ask = () => notifyAdminsOfRequest(svc, { orgId: ORG, orgName: "Tenant A", orgSlug: "tenant-a", origin: "http://lms.test", courseTitle: "Course K", place: { kind: "individual" }, learnerEmail: "learner@example.test", reason: "One more, please" });
  const raise = () => notifyAdminsOfTicket(svc, { orgId: ORG, orgName: "Tenant A", orgSlug: "tenant-a", origin: "http://lms.test", subject: "Team K", requester: { name: "Manager", email: "manager@example.test" }, categoryLabel: "Grant a retry", lines: ["Learner One"], note: null });
  for (const [label, run] of [["a learner's request for another attempt", ask], ["a manager's ticket", raise]] as const) {
    seed([], { adminList: list });
    await run();
    eq(`${label}: every administrator queued in one insert, none sent, no claim`,
      [outboxInserts().length, world.outboxRows.filter((x) => x.status === "pending").length, sends().length, claims().length], [1, 7, 0, 0]);
    seed([], { adminList: list, outbox: "missing" });
    await run();
    eq(`…without the list: sent in the request as before`, [sends().length > 0, world.outboxRows.length], [true, 0]);
  }
}

/* ------------------------------------------------------------- the words */

function words() {
  console.log("\nthe words a page shows");
  eq("emailed and waiting", mailOutcomeWords({ recipients_unreadable: false, emailed: 4, not_emailed: 0, not_confirmed: 0, queued: 116, batch_id: "b" }), "Emailed 4. Waiting 116: they go out a few at a time.");
  eq("…with not emailed and not confirmed beside them", mailOutcomeWords({ recipients_unreadable: false, emailed: 1, not_emailed: 3, not_confirmed: 1, queued: 2 }),
    "Emailed 1. Waiting 2: they go out a few at a time. Not emailed 3. Not confirmed 1: the mail may still arrive.");
  eq("nothing emailed yet, all waiting: still said", mailOutcomeWords({ recipients_unreadable: false, emailed: 0, not_emailed: 0, not_confirmed: 0, queued: 5 }), "Emailed 0. Waiting 5: they go out a few at a time.");
  eq("an answer with nothing waiting reads as before", mailOutcomeWords({ recipients_unreadable: false, emailed: 3, not_emailed: 1, not_confirmed: 0 }), "Emailed 3. Not emailed 1.");
  eq("…and no mail to speak of is null", mailOutcomeWords({ recipients_unreadable: false, emailed: 0, not_emailed: 0, not_confirmed: 0 }), null);
  eq("the progress: emailed n of m, and what was not emailed", [progressWords({ total: 120, sent: 40, failed: 0, not_confirmed: 0, waiting: 80, not_sent: 0 }), progressWords({ total: 120, sent: 117, failed: 2, not_confirmed: 0, waiting: 0, not_sent: 1 })],
    ["Emailed 40 of 120.", "Emailed 117 of 120. Not emailed 3."]);
  eq("…mail not confirmed apart from mail not emailed, in the action's own words",
    progressWords({ total: 10, sent: 6, failed: 1, not_confirmed: 1, waiting: 0, not_sent: 2 }), "Emailed 6 of 10. Not emailed 3. Not confirmed 1: the mail may still arrive.");
  eq("…and with nothing unsent", progressWords({ total: 10, sent: 10, failed: 0, not_confirmed: 0, waiting: 0, not_sent: 0 }), "Emailed 10 of 10.");
}

/* ------------------------------------------------------------- the progress line across answers */

function batchLine() {
  console.log("\nthe progress line across answers: an ended line clears at the next answer with no batch, a line still sending is kept");
  eq("batchOfAnswer: the answer's batch id; null for no outcome, for recipients that could not be read, and for an answer with no batch",
    [
      batchOfAnswer({ recipients_unreadable: false, emailed: 4, not_emailed: 0, not_confirmed: 0, queued: 116, batch_id: "b1" }),
      batchOfAnswer(null),
      batchOfAnswer(undefined),
      batchOfAnswer({ recipients_unreadable: true }),
      batchOfAnswer({ recipients_unreadable: false, emailed: 1, not_emailed: 0, not_confirmed: 0 }),
    ],
    ["b1", null, null, null, null]);
  eq("batchAfterAnswer: a batch answered is shown, sending", batchAfterAnswer({ id: "b1", ended: true }, "b2"), { id: "b2", ended: false });
  eq("…none answered and nothing shown: nothing", batchAfterAnswer(null, null), null);
  const sending = { id: "b1", ended: false };
  eq("…none answered and a line still sending: kept as it is", batchAfterAnswer(sending, null) === sending, true);
  eq("…none answered and a line that has ended: cleared", batchAfterAnswer({ id: "b1", ended: true }, null), null);
}

/* ------------------------------------------------------------- the page's loop */

async function pageLoop() {
  console.log("\nthe page's loop: again after each answer, until a stop");
  const counts = (sent: number, waiting: number) => ({ total: 20, sent, failed: 0, not_confirmed: 0, waiting, not_sent: 0 });
  const follow = async (answers: Array<DrainAnswer | null>, o: { clock?: number[]; closeAfter?: number } = {}) => {
    let calls = 0;
    const shown: Array<[number | null, ProgressStage]> = [];
    let t = 0;
    const end = await followBatch({
      drain: async () => {
        const a = answers[Math.min(calls, answers.length - 1)];
        calls++;
        if (o.clock) t = o.clock[Math.min(calls - 1, o.clock.length - 1)];
        return a;
      },
      show: (c, stage) => shown.push([c ? c.sent : null, stage]),
      closed: () => o.closeAfter !== undefined && calls >= o.closeAfter,
      now: () => t,
    });
    return { end, calls, shown };
  };
  {
    const r = await follow([{ batch: counts(8, 12), progress: true, done: false, not_ready: null }, { batch: counts(16, 4), progress: true, done: false, not_ready: null }, { batch: counts(20, 0), progress: true, done: true, not_ready: null }]);
    eq("progress, progress, done: three calls, then done with the last numbers", [r.end, r.calls, r.shown], ["done", 3, [[8, "sending"], [16, "sending"], [20, "done"]]]);
  }
  {
    // A call that sent some and then met the daily limit: progress, but not ready.
    const r = await follow([{ batch: counts(4, 16), progress: true, done: false, not_ready: null }, { batch: counts(9, 11), progress: true, done: false, not_ready: "daily_limit" }]);
    eq("not_ready, even with progress: stopped after that answer", [r.end, r.calls, r.shown.at(-1)], ["stopped", 2, [9, "stopped"]]);
  }
  {
    const r = await follow([{ batch: counts(4, 16), progress: false, done: false, not_ready: null }]);
    eq("progress false: stopped at once", [r.end, r.calls], ["stopped", 1]);
  }
  {
    const r = await follow([{ batch: counts(4, 16), progress: true, done: false, not_ready: null }, null]);
    eq("an answer that is not 200: stopped, the last numbers kept by the page", [r.end, r.calls, r.shown], ["stopped", 2, [[4, "sending"], [null, "stopped"]]]);
  }
  {
    const r = await follow([{ batch: counts(4, 16), progress: true, done: false, not_ready: null }], { clock: [1_000, MAX_RUN_MS - 1, MAX_RUN_MS] });
    eq("ten minutes: stopped at the first answer at or past them", [r.end, r.calls, MAX_RUN_MS], ["stopped", 3, 600_000]);
  }
  {
    const r = await follow([{ batch: counts(4, 16), progress: true, done: false, not_ready: null }], { closeAfter: 2 });
    eq("the page closed: no more calls, nothing shown after", [r.end, r.calls, r.shown.length], ["closed", 2, 1]);
  }
  eq("the sentence of every stop but done", STOPPED_WORDS, "The rest go out automatically when the organisation's email is ready.");
}

/* ------------------------------------------------------------- the SMTP tab's button */

function smtpTabWords() {
  console.log("\nthe SMTP tab's \"Send waiting email now\"");
  const tab = fs.readFileSync(path.resolve(__dirname, "..", "..", "app", "[org]", "(admin)", "settings", "settings-client.tsx"), "utf8");
  eq("the tab's button calls the administrator's drain with no batch, and shows drainNowWords",
    [/"Send waiting email now"/.test(tab), /fetch\("\/api\/notifications\/outbox\/drain"[\s\S]{0,200}body: JSON\.stringify\(\{ orgSlug \}\)/.test(tab), /drainNowWords\(j\)/.test(tab)], [true, true, true]);
  const page = fs.readFileSync(path.resolve(__dirname, "..", "..", "app", "[org]", "(admin)", "settings", "page.tsx"), "utf8");
  eq("…and the tab's numbers come from one read of the waiting list's summary", (page.match(/readOutboxSummary\(/g) ?? []).length, 1);
  eq("nothing left", drainNowWords({ sent_now: 3, org_waiting: 0, not_ready: null, progress: true, done: true }), "Sent 3 now. Nothing is waiting.");
  eq("some left", drainNowWords({ sent_now: 14, org_waiting: 6, not_ready: null, progress: true, done: false }),
    "Sent 14 now. Still waiting: 6. The rest go out automatically when the organisation's email is ready.");
  eq("not ready", drainNowWords({ sent_now: 0, org_waiting: 6, not_ready: "failing", progress: false, done: false }),
    "Sent 0 now. Still waiting: 6. Not sent now: the SMTP server is failing. The rest go out automatically when the organisation's email is ready.");
}

async function main() {
  installStub();
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  globalThis.fetch = fetchAll as typeof fetch;
  const realWarn = console.warn;
  console.warn = () => {};
  try {
    whichCallsQueue();
    await broadcast();
    await otherLoops();
    await adminMail();
    words();
    batchLine();
    await pageLoop();
    smtpTabWords();
  } finally {
    console.warn = realWarn;
    removeStub();
  }
  finish();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : "test crashed");
  process.exit(1);
});
