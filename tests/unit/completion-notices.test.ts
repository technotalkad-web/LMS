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
 * row; an unreadable address is not "no address"; a journey's notice makes
 * no request at all; no log line names an address; and the calls: 6 when the
 * caller gives the address, 7 when it is read here.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/completion-notices.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { COMPLETION_NOT_QUEUED_EVENT, NOTICE_UNSTAMPED_EVENT, queueCompletionNotices, type CompletionNoticesArgs } from "../../lib/notifications/completion-notices";
import type { WriterNotice } from "../../lib/attempts/learning-activity";
import { ORG, captureLogs, eq, finish, freshWorld, installStub, removeStub, requests, world, type Row, type World } from "./mail-world";

const uuid = (n: number) => `0e000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const LEARNER = uuid(1), ATTEMPT = uuid(2), COURSE = uuid(3), PATH = uuid(4), ENROLMENT = uuid(5);
const EMAIL = "learner@example.test";
const COURSE_NOTICE: WriterNotice = { id: uuid(11), productKind: "individual", instanceId: COURSE, eventType: "asset_completion" };
const PATH_NOTICE: WriterNotice = { id: uuid(12), productKind: "path", instanceId: PATH, eventType: "path_completion" };
const JOURNEY_NOTICE: WriterNotice = { id: uuid(13), productKind: "journey", instanceId: ENROLMENT, eventType: "journey_completion" };
const PORTAL = "https://lms.example.test/tenant-a/dashboard";

const noticeRow = (n: WriterNotice): Row => ({ id: n.id, sent_at: null });
const fresh = (over: Partial<World> = {}) => freshWorld({
  outbox: "present",
  profiles: { [LEARNER]: EMAIL },
  tables: {
    courses: [{ id: COURSE, title: "Home loans" }],
    learning_paths: [{ id: PATH, name: "Lending basics" }],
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
  const j = await run([JOURNEY_NOTICE]);
  eq("a journey's notice: unsupported, not a failure, its claim unsent", [j.value, j.made, j.lines, stamped()], [["unsupported"], 0, [], []]);
  const odd = await run([{ ...COURSE_NOTICE, eventType: "path_completion" }]);
  eq("a product with another's event is never mailed", [odd.value, odd.made], [["unsupported"], 0]);
  const both = await run([JOURNEY_NOTICE, COURSE_NOTICE]);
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
  eq("the stamp is a conditional update of sent_at alone", [patch.method, patch.query.get("id"), patch.query.get("sent_at"), Object.keys(patch.body as Row)], ["PATCH", `eq.${COURSE_NOTICE.id}`, "is.null", ["sent_at"]]);
  eq("the stamp is the last request, after the send", requests.indexOf(patch) > requests.indexOf(sends()[0]), true);
  const p = await run([PATH_NOTICE]);
  eq("a path's mail the same way", [p.value, (sends()[0].body as Row).subject, stampOf(PATH_NOTICE) !== null], [["sent"], "You finished Lending basics! 🎉", true]);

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
  fresh({ tables: { courses: [], learning_paths: [], completion_notices: [] } });
  await run([COURSE_NOTICE]);
  await run([PATH_NOTICE]);
  eq("a name that cannot be read: a plain word, and the mail still goes", world.outboxRows.map((r) => { const c = (r.payload as Row).context as Row; return c.course_name ?? c.path_name; }), ["the course", "your learning path"]);
  fresh({ org: { id: ORG, name: "Tenant A", slug: null, deleted_at: null } });
  await run([COURSE_NOTICE]);
  eq("no slug: the link is the site, never a broken one", ((world.outboxRows[0].payload as Row).context as Row).portal_url, "https://lms.example.test");
}

async function neverThrows() {
  console.log("\nnever throws");
  fresh();
  const broken = { from: () => { throw new Error(`client broke for ${EMAIL}`); } } as unknown as SupabaseClient;
  const r = await run([JOURNEY_NOTICE, COURSE_NOTICE], {}, broken);
  eq("a client that throws: an answer for each notice, one line with a fixed code", [r.value, r.json, r.lines.some((l) => l.includes(EMAIL))], [["unsupported", "not_queued"], [line("thrown")], false]);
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
    await neverThrows();
  } finally {
    removeStub();
  }
  finish();
}

main().catch((e) => { console.error(e); process.exit(1); });
