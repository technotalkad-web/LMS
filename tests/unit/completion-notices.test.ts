/**
 * Unit test for lib/notifications/completion-notices.ts (ADR 0024 step 32,
 * phase 3 slice 2): the completion mail made from the completion writer's
 * notices, over the stubbed world of mail-world.ts (the real queueMail, run,
 * send and supabase-js client; every request the module makes is recorded,
 * and one the world does not know throws).
 *
 * Held here: one insert on the waiting list with the key `notice:<id>` in
 * the form migration 0118's finishing call reads; the same notice again is
 * one mail; a mail the run's gate refuses gets its row and no send; without
 * the list the mail is sent here and its notice stamped once, and only when
 * it was sent; a mail the list did not take is one log line and one failed
 * row; an unreadable address is not "no address"; a notice with another
 * product's event makes no request at all; no log line names an address; and the calls: 6 when the
 * caller gives the address, 7 when it is read here.
 *
 * The list form (many learners of one organisation, no attempt): the same 7
 * calls for 1, 2 and 60 learners of a path or of a journey; each learner's own outcome among others'
 * (a duplicate, no address, an address read that failed); what is past a
 * cap or a budget is counted and recorded, never dropped; and a database
 * without the list keeps the whole request within 40 calls.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/completion-notices.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ADDRESS_CHUNK, COMPLETION_NOT_QUEUED_EVENT, NOTICE_LIST_MAX, NOTICE_UNSTAMPED_EVENT, NO_ADDRESS, queueCompletionNoticeList, queueCompletionNotices, type CompletionNoticeListArgs, type CompletionNoticesArgs, type LearnerNotice } from "../../lib/notifications/completion-notices";
import { DEFAULT_CTAS, DEFAULT_TEMPLATES } from "../../lib/notifications/templates";
import { ADMIN_REQUEST_OWN_CALLS, CALL_SUM_LIMIT, requestBudget } from "../../lib/notifications/smtp-state";
import type { WriterNotice } from "../../lib/attempts/learning-activity";
import { ORG, captureLogs, eq, finish, freshWorld, installStub, removeStub, requests, world, type Row, type World } from "./mail-world";

const uuid = (n: number) => `0e000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LEARNER = uuid(1), ATTEMPT = uuid(2), COURSE = uuid(3), PATH = uuid(4), ENROLMENT = uuid(5);
const EMAIL = "learner@example.test";
const COURSE_NOTICE: WriterNotice = { id: uuid(11), productKind: "individual", instanceId: COURSE, eventType: "asset_completion" };
const PATH_NOTICE: WriterNotice = { id: uuid(12), productKind: "path", instanceId: PATH, eventType: "path_completion" };
const JOURNEY_NOTICE: WriterNotice = { id: uuid(13), productKind: "journey", instanceId: ENROLMENT, eventType: "journey_completion" };
/** The writer never pairs a product with another's event; the parser refuses it too. */
const ODD_NOTICE: WriterNotice = { ...JOURNEY_NOTICE, eventType: "path_completion" };
const PORTAL = "https://lms.example.test/tenant-a/dashboard";

const noticeRow = (n: WriterNotice): Row => ({ id: n.id, sent_at: null });
const fresh = (over: Partial<World> = {}) => freshWorld({
  outbox: "present",
  profiles: { [LEARNER]: EMAIL },
  tables: {
    courses: [{ id: COURSE, title: "Home loans" }],
    learning_paths: [{ id: PATH, name: "Lending basics" }],
    journey_enrollments: [{ id: ENROLMENT, journey_programs: { name: "First 30 days" } }],
    completion_notices: [COURSE_NOTICE, PATH_NOTICE, JOURNEY_NOTICE].map(noticeRow),
  },
  ...over,
});
const svc = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

/** One call, with the requests it made and every line it logged. */
async function run(notices: WriterNotice[], over: Partial<CompletionNoticesArgs> = {}, client: SupabaseClient = svc()) {
  requests.splice(0);
  const { value, lines } = await captureLogs(() =>
    queueCompletionNotices(client, { attemptId: ATTEMPT, organizationId: ORG, userId: LEARNER, learnerEmail: EMAIL, score: 0.856, notices, portalBase: "https://lms.example.test", ...over }));
  return { value, lines, json: lines.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as Row), calls: requests.map((r) => `${r.method} ${r.table}`).sort(), made: requests.length };
}
const inserts = () => requests.filter((r) => r.table === "mail_outbox");
const sends = () => requests.filter((r) => r.path === "/functions/v1/send-smtp");
const logged = () => world.log.map((r) => [r.event_type, r.to_user_id, r.status, r.error]);
const stampOf = (n: WriterNotice) => (world.tables.completion_notices.find((r) => r.id === n.id) as Row).sent_at;
const stamped = () => world.tables.completion_notices.filter((r) => r.sent_at !== null).map((r) => r.id);
const RUN_READS = ["GET notification_settings", "GET organizations", "POST rpc/tenant_mail_status"];
const line = (code: string, count = 1) => ({ event: COMPLETION_NOT_QUEUED_EVENT, attempt_id: ATTEMPT, code, count });

async function queued() {
  console.log("\na course's notice: one mail on the waiting list");
  fresh();
  const c = await run([COURSE_NOTICE]);
  eq("queued, nothing sent, nothing logged, the notice not stamped here (the drain stamps it)", [c.value, sends().length, c.lines, stamped()], [["queued"], 0, [], []]);
  eq("6 calls: the organisation, the course's title, the run's three reads, one insert", [c.made, c.calls], [6, ["GET courses", "GET organizations", ...RUN_READS, "POST mail_outbox"].sort()]);
  const row = world.outboxRows[0];
  eq("the row: the event, the learner and the key of the notice", [world.outboxRows.length, row.event_type, row.organization_id, row.to_user_id, row.to_address, row.dedupe_key], [1, "asset_completion", ORG, LEARNER, EMAIL, `notice:${COURSE_NOTICE.id}`]);
  eq("the values its mail is rendered from", (row.payload as Row).context, {
    learner_name: EMAIL, learner_email: EMAIL, course_name: "Home loans", org_name: "Tenant A", score: "Final score: 86%.", portal_url: PORTAL,
  });
  const sql = fs.readFileSync(path.resolve(__dirname, "../../supabase/migrations/0118_mail_outbox.sql"), "utf8");
  const form = /v_row\.dedupe_key ~\* '([^']+)'/.exec(sql)?.[1] ?? "(not found)";
  eq("the key is the form 0118's finishing call stamps the notice by", new RegExp(form, "i").test(String(row.dedupe_key)), true);

  const again = await run([COURSE_NOTICE]);
  eq("the same notice again: duplicate, one row still, nothing sent or logged", [again.value, world.outboxRows.length, sends().length, again.lines, logged()], [["duplicate"], 1, 0, [], []]);

  fresh();
  const args: CompletionNoticesArgs = { attemptId: ATTEMPT, organizationId: ORG, userId: LEARNER, learnerEmail: EMAIL, score: 1, notices: [COURSE_NOTICE], portalBase: "https://lms.example.test" };
  const pair = await Promise.all([queueCompletionNotices(svc(), args), queueCompletionNotices(svc(), args)]);
  eq("the same notice from two requests at once: one mail", [pair.flat().sort(), world.outboxRows.length, sends().length], [["duplicate", "queued"], 1, 0]);

  console.log("\na path's notice");
  fresh();
  const p = await run([PATH_NOTICE]);
  eq("queued with the path's event and key, 6 calls", [p.value, p.made, p.calls.includes("GET learning_paths"), p.calls.includes("GET courses"), world.outboxRows.map((r) => [r.event_type, r.dedupe_key])], [["queued"], 6, true, false, [["path_completion", `notice:${PATH_NOTICE.id}`]]]);
  eq("the values its mail is rendered from", (world.outboxRows[0].payload as Row).context, {
    learner_name: EMAIL, learner_email: EMAIL, org_name: "Tenant A", portal_url: PORTAL, direct_link: PORTAL, path_name: "Lending basics", path_id: PATH,
  });

  console.log("\na journey's notice");
  fresh();
  const j = await run([JOURNEY_NOTICE]);
  eq("queued with the journey's event and key, 6 calls, one of them the enrolment", [j.value, j.made, j.calls, world.outboxRows.map((r) => [r.event_type, r.to_address, r.dedupe_key]), sends().length, j.lines, stamped()],
    [["queued"], 6, ["GET journey_enrollments", "GET organizations", ...RUN_READS, "POST mail_outbox"].sort(), [["journey_completion", EMAIL, `notice:${JOURNEY_NOTICE.id}`]], 0, [], []]);
  eq("the enrolment is read by its id, for its program's name alone", requests.filter((r) => r.table === "journey_enrollments").map((r) => [r.query.get("id"), r.query.get("select")]), [[`in.(${ENROLMENT})`, "id,journey_programs(name)"]]);
  eq("the values its mail is rendered from: no score", (world.outboxRows[0].payload as Row).context, {
    learner_name: EMAIL, learner_email: EMAIL, org_name: "Tenant A", portal_url: PORTAL, direct_link: PORTAL, journey_name: "First 30 days",
  });
  const j2 = await run([JOURNEY_NOTICE]);
  eq("the same notice again: duplicate, one row still", [j2.value, world.outboxRows.length], [["duplicate"], 1]);

  console.log("\nthe address read here");
  fresh();
  const r = await run([COURSE_NOTICE], { learnerEmail: undefined });
  eq("7 calls, one of them the profile, and the mail is to it", [r.value, r.made, r.calls.filter((x) => x === "GET profiles").length, world.outboxRows[0]?.to_address], [["queued"], 7, 1, EMAIL]);

  console.log("\nan organisation whose SMTP is failing, or at its daily limit: the mail waits");
  fresh({ state: { organization_id: ORG, state: "failing", state_changed_at: "2026-12-01T00:00:00+00:00", failed_recipients: [], daily_limit: null } });
  eq("failing", [(await run([COURSE_NOTICE])).value, sends().length], [["queued"], 0]);
  fresh({ state: { organization_id: ORG, state: "ready", state_changed_at: "2026-12-01T00:00:00+00:00", failed_recipients: [], daily_limit: 5 }, sent24h: 5 });
  eq("at the limit", [(await run([COURSE_NOTICE])).value, sends().length], [["queued"], 0]);
}

async function nothingToMail() {
  console.log("\nnothing to mail: no request");
  fresh();
  const none = await run([]);
  eq("no notice", [none.value, none.made, none.lines], [[], 0, []]);
  const odd = await run([ODD_NOTICE]);
  eq("a product with another's event is never mailed: unsupported, not a failure, its claim unsent", [odd.value, odd.made, odd.lines, stamped()], [["unsupported"], 0, [], []]);
  const both = await run([ODD_NOTICE, COURSE_NOTICE]);
  eq("…and does not stop the next notice; the outcomes keep the notices' order", [both.value, world.outboxRows.map((r) => r.dedupe_key)], [["unsupported", "queued"], [`notice:${COURSE_NOTICE.id}`]]);
}

async function refused() {
  console.log("\na mail the run's gate refuses: its row, no send, no insert, no stamp");
  for (const [what, over] of [
    ["no SMTP set up", { settings: null }],
    ["email paused", { settings: { ...freshWorld().settings as Row, email_paused: true } }],
    ["settings that cannot be read", { settings: "fail" }],
  ] as Array<[string, Partial<World>]>) {
    fresh(over);
    const r = await run([COURSE_NOTICE]);
    eq(what, [r.value, inserts().length, sends().length, world.log.map((x) => [x.event_type, x.to_user_id, x.status]), stamped()], [["not_sent"], 0, 0, [["asset_completion", LEARNER, "failed"]], []]);
  }
}

async function noList() {
  console.log("\na database without the waiting list: sent here, then stamped once");
  fresh({ outbox: "missing" });
  const c = await run([COURSE_NOTICE]);
  eq("sent once, its row written, its notice stamped and no other", [c.value, inserts().length, sends().map((r) => (r.body as Row).to), logged(), stamped()], [["sent"], 1, [EMAIL], [["asset_completion", LEARNER, "sent", null]], [COURSE_NOTICE.id]]);
  const patch = requests.find((r) => r.table === "completion_notices")!;
  eq("the stamp is a conditional update of sent_at alone", [patch.method, patch.query.get("id"), patch.query.get("sent_at"), Object.keys(patch.body as Row)], ["PATCH", `in.(${COURSE_NOTICE.id})`, "is.null", ["sent_at"]]);
  eq("the stamp is the last request, after the send", requests.indexOf(patch) > requests.indexOf(sends()[0]), true);
  const p = await run([PATH_NOTICE]);
  eq("a path's mail the same way", [p.value, (sends()[0].body as Row).subject, stampOf(PATH_NOTICE) !== null], [["sent"], "You finished Lending basics! 🎉", true]);
  const j = await run([JOURNEY_NOTICE]);
  const mail = sends()[0].body as Row;
  eq("a journey's mail the same way", [j.value, mail.subject, stampOf(JOURNEY_NOTICE) !== null, logged().at(-1)], [["sent"], "You finished First 30 days! 🎉", true, ["journey_completion", LEARNER, "sent", null]]);
  eq("…its text names the journey and the organisation, holds no token and speaks of no score",
    [/\{[A-Za-z_]+\}/.test(String(mail.text)), String(mail.text).includes("First 30 days") && String(mail.text).includes("Tenant A"), /score/i.test(String(mail.text)), String(mail.html).includes("See your progress"), String(mail.html).includes(PORTAL)], [false, true, false, true, true]);

  fresh({ outbox: "missing" });
  const EARLIER = "2026-12-01T00:00:00.000Z";
  (world.tables.completion_notices[0] as Row).sent_at = EARLIER;
  await run([COURSE_NOTICE]);
  eq("a stamp already there is never moved", stampOf(COURSE_NOTICE), EARLIER);

  fresh({ outbox: "missing", smtp: () => ({ ok: false, error: "550 5.1.1 user unknown" }) });
  const f = await run([COURSE_NOTICE]);
  eq("a send that fails: its failed row, the claim stays unsent", [f.value, sends().length, world.log.map((x) => x.status), stamped()], [["not_sent"], 1, ["failed"], []]);

  fresh({ outbox: "missing", writeFails: ["completion_notices"] });
  const u = await run([COURSE_NOTICE]);
  eq("a stamp that fails: the mail was sent, and one line names the notice", [u.value, u.json], [["sent"], [{ event: NOTICE_UNSTAMPED_EVENT, notice_id: COURSE_NOTICE.id, code: "XX000" }]]);
}

async function notTaken() {
  console.log("\na mail the list did not take: one line, one failed row, nothing sent");
  fresh({ outboxFails: (what) => what === "insert" });
  const c = await run([COURSE_NOTICE]);
  eq("not queued", [c.value, sends().length, stamped()], [["not_queued"], 0, []]);
  eq("the line carries the attempt's id, a code and a count", c.json.filter((l) => l.event === COMPLETION_NOT_QUEUED_EVENT), [line("queue_unwritable")]);
  eq("the failed row", logged(), [["asset_completion", LEARNER, "failed", "queue_unwritable"]]);
  eq("no line names the address", c.lines.some((l) => l.includes(EMAIL)), false);
  fresh({ outboxFails: (what) => what === "insert" });
  await run([PATH_NOTICE]);
  eq("a path's failed row is a path's", logged(), [["path_completion", LEARNER, "failed", "queue_unwritable"]]);
  fresh({ outboxFails: (what) => what === "insert" });
  await run([JOURNEY_NOTICE]);
  eq("a journey's is a journey's", logged(), [["journey_completion", LEARNER, "failed", "queue_unwritable"]]);
}

async function addresses() {
  console.log("\na learner with no address, and an address that cannot be read");
  for (const [what, over, args] of [
    ["the session has none (\"\")", {}, { learnerEmail: "" }],
    ["the session has none (null)", {}, { learnerEmail: null }],
    ["the profile has none", { profiles: {} }, { learnerEmail: undefined }],
  ] as Array<[string, Partial<World>, Partial<CompletionNoticesArgs>]>) {
    fresh({ ...over, smtp: () => ({ ok: false, error: "No recipients defined" }) });
    const r = await run([COURSE_NOTICE], args);
    eq(`${what}: nothing can wait, so no insert; the run records it`, [r.value, inserts().length, logged().map((x) => x.slice(0, 3)), stamped()], [["not_sent"], 0, [["asset_completion", LEARNER, "failed"]], []]);
  }
  fresh({ profilesFail: true });
  const bad = await run([COURSE_NOTICE], { learnerEmail: undefined });
  eq("a failed read is not \"no address\": nobody is mailed, no run is opened", [bad.value, inserts().length, sends().length, logged(), bad.calls.includes("GET notification_settings")], [["not_queued"], 0, 0, [], false]);
  eq("…one line of this sender's and the senders' common skip line, and the skip's heartbeat", [bad.json, requests.filter((r) => r.table === "ops_heartbeats" && r.method === "POST").length],
    [[line("address_unreadable"), { event: "mail_recipients_unreadable", site: "completion-notices", org_id: ORG }], 1]);
}

async function wording() {
  console.log("\nthe mail's text when a value is missing");
  fresh({ outbox: "missing" });
  await run([COURSE_NOTICE], { score: null });
  const text = String((sends()[0].body as Row).text);
  eq("no score: the mail holds no token and no score line", [/\{[A-Za-z_]+\}/.test(text), /score/i.test(text)], [false, false]);
  fresh({ outbox: "missing" });
  await run([COURSE_NOTICE], { score: 0 });
  eq("a score of 0 is a score", String((sends()[0].body as Row).text).includes("Final score: 0%."), true);
  fresh({ tables: { courses: [], learning_paths: [], journey_enrollments: [], completion_notices: [] } });
  await run([COURSE_NOTICE]);
  await run([PATH_NOTICE]);
  await run([JOURNEY_NOTICE]);
  eq("a name that cannot be read: a plain word, and the mail still goes", world.outboxRows.map((r) => { const c = (r.payload as Row).context as Row; return c.course_name ?? c.path_name ?? c.journey_name; }), ["the course", "your learning path", "your journey"]);
  fresh({ org: { id: ORG, name: "Tenant A", slug: null, deleted_at: null } });
  await run([COURSE_NOTICE]);
  eq("no slug: the link is the site, never a broken one", ((world.outboxRows[0].payload as Row).context as Row).portal_url, "https://lms.example.test");
}

function listedForAdmins() {
  console.log("\nan administrator can edit and pause each completion mail (source)");
  const read = (f: string) => fs.readFileSync(path.resolve(__dirname, "../..", f), "utf8");
  const listOf = (f: string, from: string) => { const src = read(f); const i = src.indexOf(from); return i < 0 ? "" : src.slice(i, src.indexOf("]", src.indexOf("= [", i))); };
  for (const [f, from] of [
    ["app/api/notifications/templates/route.ts", "const VALID"],
    ["app/[org]/(admin)/settings/page.tsx", "const EVENTS"],
    ["app/[org]/(admin)/settings/settings-client.tsx", "const PAUSE_EVENTS"],
  ]) {
    eq(`${f}: ${from.slice(6)}`, ["asset_completion", "path_completion", "journey_completion"].map((e) => listOf(f, from).includes(`"${e}"`)), [true, true, true]);
  }
  // The template preview: a token without a sample value would show as itself.
  const client = read("app/[org]/(admin)/settings/settings-client.tsx");
  const from = client.indexOf("const sampleCtx");
  const samples = new Set([...client.slice(from, client.indexOf("[orgName]", from)).matchAll(/^\s+([a-z_]+):/gm)].map((m) => m[1]));
  for (const e of ["asset_completion", "path_completion", "journey_completion"] as const) {
    const t = DEFAULT_TEMPLATES[e];
    const tokens = [...`${t.subject} ${t.body_md} ${DEFAULT_CTAS[e] ?? ""}`.matchAll(/\{([A-Za-z_]+)\}/g)].map((m) => m[1].toLowerCase());
    eq(`${e}: the preview has a sample for every token of the default mail`, [tokens.length > 0, tokens.filter((k) => !samples.has(k))], [true, []]);
  }
}

async function neverThrows() {
  console.log("\nnever throws");
  fresh();
  const broken = { from: () => { throw new Error(`client broke for ${EMAIL}`); } } as unknown as SupabaseClient;
  const r = await run([ODD_NOTICE, COURSE_NOTICE, JOURNEY_NOTICE], {}, broken);
  eq("a client that throws: an answer for each notice, one line with a fixed code", [r.value, r.json, r.lines.some((l) => l.includes(EMAIL))], [["unsupported", "not_queued", "not_queued"], [line("thrown", 2)], false]);
}

/* ---------------- the list form ---------------- */

const learnerId = (n: number) => `0f000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const learnerEmail = (n: number) => `learner${n}@example.test`;
const pathNotice = (n: number): WriterNotice => ({ id: `0d000000-0000-4000-8000-${String(n).padStart(12, "0")}`, productKind: "path", instanceId: PATH, eventType: "path_completion" });
const keyOf = (n: number) => `notice:${pathNotice(n).id}`;
const many = (n: number): LearnerNotice[] => Array.from({ length: n }, (_, i) => ({ userId: learnerId(i + 1), notice: pathNotice(i + 1) }));
const count = (list: unknown[], v: unknown) => list.filter((x) => x === v).length;
/** A world that holds n learners' addresses and unsent notices. */
const freshMany = (n: number, over: Partial<World> = {}) => fresh({
  profiles: Object.fromEntries(many(n).map((l, i) => [l.userId, learnerEmail(i + 1)])),
  tables: { courses: [{ id: COURSE, title: "Home loans" }], learning_paths: [{ id: PATH, name: "Lending basics" }], completion_notices: many(n).map((l) => noticeRow(l.notice)) },
  ...over,
});
async function runList(learners: LearnerNotice[], over: Partial<CompletionNoticeListArgs> = {}) {
  requests.splice(0);
  const { value, lines } = await captureLogs(() =>
    queueCompletionNoticeList(svc(), { attemptId: null, organizationId: ORG, portalBase: "https://lms.example.test", learners, ...over }));
  return { value, lines, json: lines.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as Row), made: requests.length, calls: requests.map((r) => `${r.method} ${r.table}`).sort() };
}
/** The log line of a call with no attempt behind it. */
const orgLine = (code: string, n: number) => ({ event: COMPLETION_NOT_QUEUED_EVENT, attempt_id: null, org_id: ORG, code, count: n });

async function listQueued() {
  console.log("\nthe list form: the calls do not grow with the learners");
  const CALLS = ["GET learning_paths", "GET organizations", "GET profiles", ...RUN_READS, "POST mail_outbox"].sort();
  for (const n of [1, 2, 60]) {
    freshMany(n);
    const r = await runList(many(n));
    eq(`${n}: all queued in one insert, 7 calls, nothing sent, stamped or logged`, [count(r.value, "queued"), r.value.length, r.made, r.calls, sends().length, stamped(), r.lines], [n, n, 7, CALLS, 0, [], []]);
    eq(`…${n}: each learner's own address, id and key`, world.outboxRows.map((x) => [x.to_user_id, x.to_address, x.dedupe_key, x.event_type]), many(n).map((l, i) => [l.userId, learnerEmail(i + 1), keyOf(i + 1), "path_completion"]));
  }
  eq("each mail names its own learner and the one path", world.outboxRows.slice(0, 2).map((x) => { const c = (x.payload as Row).context as Row; return [c.learner_name, c.path_name, c.path_id, c.portal_url]; }),
    [[learnerEmail(1), "Lending basics", PATH, PORTAL], [learnerEmail(2), "Lending basics", PATH, PORTAL]]);
  const enrolmentId = (n: number) => `0e000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const travellers = (n: number): LearnerNotice[] => many(n).map((l, i) => ({ ...l, notice: { ...l.notice, productKind: "journey", instanceId: enrolmentId(i + 1), eventType: "journey_completion" } }));
  const JOURNEY_CALLS = ["GET journey_enrollments", "GET organizations", "GET profiles", ...RUN_READS, "POST mail_outbox"].sort();
  for (const n of [2, 60]) {
    freshMany(n);
    world.tables.journey_enrollments = travellers(n).map((l) => ({ id: l.notice.instanceId, journey_programs: { name: "First 30 days" } }));
    const r = await runList(travellers(n));
    eq(`${n} learners of one journey, each with an enrolment of their own: all queued, the same 7 calls`, [count(r.value, "queued"), r.calls, new Set(world.outboxRows.map((x) => `${x.event_type} ${((x.payload as Row).context as Row).journey_name}`)).size, world.outboxRows[0].event_type], [n, JOURNEY_CALLS, 1, "journey_completion"]);
  }
  const empty = await runList([]);
  eq("no learner: no call", [empty.value, empty.made], [[], 0]);

  console.log("\neach learner's own outcome, the others' mail untouched");
  freshMany(3);
  await runList([many(3)[1]]);
  const d = await runList(many(3));
  eq("one already waiting among three: that one is the duplicate, two rows more", [d.value, world.outboxRows.map((x) => x.dedupe_key), d.lines], [["queued", "duplicate", "queued"], [keyOf(2), keyOf(1), keyOf(3)], []]);

  freshMany(3);
  delete world.profiles[learnerId(2)];
  const a = await runList(many(3));
  eq("one with no address: one failed row that says so, no send, the two others queued", [a.value, sends().length, logged(), world.outboxRows.map((x) => x.dedupe_key)],
    [["queued", "not_sent", "queued"], 0, [["path_completion", learnerId(2), "failed", NO_ADDRESS]], [keyOf(1), keyOf(3)]]);
  eq("…nothing is learnt of the organisation's SMTP from it", [world.state, requests.some((r) => r.table === "tenant_smtp_state")], [null, false]);
  eq("…and one call more, that row's", a.made, 8);

  freshMany(2);
  world.tables.journey_enrollments = [{ id: ENROLMENT, journey_programs: { name: "First 30 days" } }];
  const mixed = await runList([many(2)[0], { ...many(2)[1], notice: { ...JOURNEY_NOTICE } }, { userId: LEARNER, learnerEmail: EMAIL, score: 0.5, notice: COURSE_NOTICE }]);
  eq("a path's, a journey's and a course's notice in one list: the outcomes keep the caller's order, still one insert", [mixed.value, inserts().length, world.outboxRows.map((x) => [x.event_type, x.to_address, x.dedupe_key]).sort()],
    [["queued", "queued", "queued"], 1, [["asset_completion", EMAIL, `notice:${COURSE_NOTICE.id}`], ["journey_completion", learnerEmail(2), `notice:${JOURNEY_NOTICE.id}`], ["path_completion", learnerEmail(1), keyOf(1)]]]);

  const TWO = ADDRESS_CHUNK + 10;
  freshMany(TWO);
  world.onRequest = (r) => { if (r.table === "profiles") world.profilesFail = (r.query.get("id") ?? "").includes(learnerId(ADDRESS_CHUNK + 1)); };
  const u = await runList(many(TWO));
  eq("one address read of two fails: its own 10 people are held back, the 150 others queued", [u.value.map((o, i) => [o, i < ADDRESS_CHUNK]).filter(([o, first]) => (o === "queued") !== first).length, count(u.value, "not_queued"), world.outboxRows.length], [0, 10, ADDRESS_CHUNK]);
  eq("…counted in the line, and the skip recorded once", u.json, [orgLine("address_unreadable", 10), { event: "mail_recipients_unreadable", site: "completion-notices", org_id: ORG }]);
}

async function listLimits() {
  console.log("\nthe list form past its limits: counted and recorded, never dropped");
  const OVER = NOTICE_LIST_MAX + 5;
  freshMany(OVER);
  const c = await runList(many(OVER));
  const failedRows = world.log.filter((r) => r.status === "failed");
  eq("every learner is either on the list or has a failed row", [count(c.value, "queued") === world.outboxRows.length, count(c.value, "not_queued") === failedRows.length, world.outboxRows.length + failedRows.length], [true, true, OVER]);
  eq("…the five past the cap among them, and the line counts all", [c.value.slice(-5), c.json.filter((l) => l.event === COMPLETION_NOT_QUEUED_EVENT)], [Array(5).fill("not_queued"), [orgLine("left", failedRows.length)]]);
  eq(`…the calls (${c.made}) with the route's own stay within ${CALL_SUM_LIMIT}`, c.made + ADMIN_REQUEST_OWN_CALLS <= CALL_SUM_LIMIT, true);

  freshMany(60, { outboxFails: (what) => what === "insert" });
  const f = await runList(many(60));
  eq("an insert that fails: 60 not queued, one line, 60 failed rows in one insert, nothing sent", [count(f.value, "not_queued"), f.json.filter((l) => l.event === COMPLETION_NOT_QUEUED_EVENT), world.log.length, requests.filter((r) => r.table === "notification_log").length, sends().length, f.made],
    [60, [orgLine("queue_unwritable", 60)], 60, 1, 0, 8]);
  eq("…no line names an address", f.lines.some((l) => l.includes("@example.test")), false);

  freshMany(60, { settings: null });
  const g = await runList(many(60));
  eq("no SMTP set up: 60 rows in one insert, nothing queued or sent, and the calls do not grow", [count(g.value, "not_sent"), world.log.length, requests.filter((r) => r.table === "notification_log").length, inserts().length, sends().length, g.made <= 10], [60, 60, 1, 0, 0, true]);
}

async function listNoList() {
  console.log("\nthe list form on a database without the waiting list");
  freshMany(3, { outbox: "missing", smtp: (to) => (to === learnerEmail(2) ? { ok: false, error: "550 5.1.1 user unknown" } : { ok: true }) });
  const three = await runList(many(3));
  eq("three: one refused by its mailbox, the two others sent and stamped in one update", [three.value, stamped(), requests.filter((r) => r.table === "completion_notices").length], [["sent", "not_sent", "sent"], [pathNotice(1).id, pathNotice(3).id], 1]);

  freshMany(60, { outbox: "missing" });
  const r = await runList(many(60));
  const sent = count(r.value, "sent"), left = count(r.value, "not_queued");
  eq(`sixty: ${sent} sent, ${left} left; each sent one stamped, each left one with its failed row, the line counts them`,
    [sent > 0, left > 0, sent + left, sends().length, stamped().length, world.log.filter((x) => x.status === "sent").length, world.log.filter((x) => x.status === "failed").length, r.json],
    [true, true, 60, sent, sent, sent, left, [orgLine("left", left)]]);
  eq(`…the calls (${r.made}) with the route's own stay within ${CALL_SUM_LIMIT}`, r.made + ADMIN_REQUEST_OWN_CALLS <= CALL_SUM_LIMIT, true);

  const gaps: unknown[] = [];
  // With no daily limit in the way, and with one that is met after 1 to 5 sends (the run then also marks its alert).
  for (let spent = ADMIN_REQUEST_OWN_CALLS; spent <= 30; spent++) for (const sent24h of [null, 0, 1, 2, 3, 4]) {
    freshMany(60, { outbox: "missing", ...(sent24h === null ? {} : { sent24h, state: { organization_id: ORG, state: null, state_changed_at: "2026-12-01T00:00:00+00:00", failed_recipients: [], daily_limit: 30 } }) });
    const b = await runList(many(60), { budget: requestBudget({ spent }) });
    const unsaid = 60 - stamped().length - world.log.filter((x) => x.status === "failed").length;
    if (unsaid !== 0 || count(b.value, "sent") !== stamped().length || b.made + spent > CALL_SUM_LIMIT) gaps.push([spent, sent24h, b.made, unsaid]);
  }
  eq("whatever the route has spent (10 to 30 calls): each of the sixty is stamped or has its failed row, within the limit", gaps, []);

  freshMany(4, { outbox: "missing", state: { organization_id: ORG, state: "healthy", state_changed_at: "2026-12-01T00:00:00+00:00", failed_recipients: [], daily_limit: 30 }, sent24h: 3 });
  const lim = await runList(many(4));
  eq("the daily limit reached on the way: those past it are not sent and each has its row", [count(lim.value, "sent"), count(lim.value, "not_sent"), world.log.filter((x) => x.error === "daily_limit").length], [2, 2, 2]);
}

async function main() {
  installStub();
  try {
    await queued();
    await nothingToMail();
    await refused();
    await noList();
    await notTaken();
    await addresses();
    await wording();
    listedForAdmins();
    await neverThrows();
    await listQueued();
    await listLimits();
    await listNoList();
  } finally {
    removeStub();
  }
  finish();
}

main().catch((e) => { console.error(e); process.exit(1); });
