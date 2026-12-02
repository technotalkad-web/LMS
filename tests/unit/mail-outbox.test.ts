/**
 * The tenant mail waiting list's core (lib/notifications/outbox.ts, and
 * sendMany's `deliver` in lib/notifications/send.ts) over the stubbed world
 * of tests/unit/mail-world.ts, with the list turned on (`outbox: "present"`)
 * unless a case says otherwise. The world answers mail_outbox and its three
 * functions by migration 0118's rules, less a reminder's state and a
 * completion notice's stamp (the rehearsal holds those).
 *
 *   - how each claimed row ends: sent; a recipient's refusal (failed); a
 *     timeout or an unknown failure (unconfirmed, never sent again); a
 *     failure that did not leave (auth, quota, unreachable) and a run that
 *     stopped, the daily limit, no room and settings that could not be read
 *     (waiting again, no log row); a pause, emptied settings and a deleted
 *     organisation after it was queued (cancelled, the run's row, the key
 *     freed); a member who no longer counts (cancelled, no row); the
 *     platform's call limit (left sending, then ended unconfirmed by a
 *     later claim); a claim never finished and a row past its life (ended by
 *     the claim's sweep, one failed log row each);
 *   - a credential event and a credential key are refused before any call;
 *     the same key waits once, and again once it expired;
 *   - the queue-time gate: a paused, deleted or not-configured organisation
 *     queues nothing and its rows are written as without the list;
 *   - a failing organisation is probed once and the rest wait; the daily
 *     limit; two organisations and the hold; a held organisation probed only
 *     after its hold; the page's drain ignores a hold and writes none; a
 *     scheduled call that ended none of its rows holds, one whose rows came
 *     back only for want of room does not;
 *   - the members read, a row this build cannot read (cancelled, one failed
 *     queue_unreadable log row), the finish that fails, the hand-back whose
 *     finish fails twice; a fresh run's first claim of four (its room, one send
 *     then three, one finish, the count equal to the calls made); a broken
 *     organisation turns failing inside one claim;
 *   - size: inserts split by rows and by bytes, a row too large, the
 *     request's limit and its one log line, a shared text measured once and
 *     counted for every row, a broadcast at every route limit; an insert that
 *     fails after an earlier one landed;
 *   - a key that does not come back: a batch's reads not written, an
 *     attempt's reads already waiting; the answer's counts carry the waiting
 *     mail only when some waits; the run's first send alone, by call or by
 *     run; a request whose organisation is at its daily limit claims its
 *     mail, hands it back with no row and marks the alert once;
 *   - countingAmong; the summary readers; with no list on the database,
 *     sendMany with `deliver` answers exactly as without it.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/mail-outbox.test.ts   (or npm run test:unit)
 */
import {
  ORG,
  OTHER_ORG,
  SMTP_SETTINGS,
  captureLogs,
  claims,
  eq,
  finish,
  finishes,
  freshWorld,
  installStub,
  logInserts,
  logRows,
  outboxInserts,
  removeStub,
  requests,
  sends,
  stateWrites,
  world,
  type Row,
  type World,
} from "./mail-world";
import {
  CRON_SEND_WINDOW_MS,
  MAIL_CALL_COSTS,
  claimRoomCalls,
  cronBudget,
  openRun,
  requestBudget,
  runMail,
  unboundedBudget,
  type MailBudget,
  type RunMailIO,
} from "../../lib/notifications/smtp-state";
import { addMailOutcome, mailCounts, sendMany, type SendResult } from "../../lib/notifications/send";
import {
  CLAIM_LOCK_MS,
  HOLD_MINUTES,
  MAIL_LIFE_MS,
  NOT_MEMBER_TEXT,
  QUEUE_CAPPED_EVENT,
  QUEUE_INSERT_MAX_BYTES,
  QUEUE_INSERT_MAX_ROWS,
  QUEUE_LEFT_TEXT,
  QUEUE_REQUEST_MAX_BYTES,
  QUEUE_ROW_MAX_BYTES,
  QUEUE_UNREADABLE,
  QUEUE_UNWRITABLE_EVENT,
  RETRY_UNWRITTEN_EVENT,
  attemptKey,
  batchKey,
  drainOrg,
  drainWithRun,
  newBatchId,
  noticeKey,
  outboxBatchCounts,
  queueMail,
  readOutboxSummary,
  type OutboxMail,
} from "../../lib/notifications/outbox";
import { countingAmong } from "../../lib/auth/org-membership";
import { BROADCAST_BODY_MAX_BYTES, BROADCAST_LINK_MAX_BYTES, BROADCAST_SUBJECT_MAX_BYTES } from "../../lib/notifications/types";
import { createClient } from "@supabase/supabase-js";

type Person = { id: string; email: string };
const person = (n: number, group = "p", tag = "b"): Person => ({ id: `0${tag}000000-0000-4000-8000-${String(n).padStart(12, "0")}`, email: `${group}-person${n}@example.test` });
const people = (n: number, group?: string, tag?: string) => Array.from({ length: n }, (_, i) => person(i + 1, group, tag));
const membersOf = (list: Person[], org = ORG) => list.map((p) => ({ organization_id: org, user_id: p.id, role: "user", status: "active" }));

const CONTEXT = { course_name: "Home loans", course_id: "0d000000-0000-4000-8000-000000000001", org_name: "Tenant A" };
const mailOf = (p: Person, key: string, event: OutboxMail["event"] = "asset_assignment", over: Partial<OutboxMail> = {}): OutboxMail => ({ event, to: { user_id: p.id, email: p.email }, context: { ...CONTEXT }, key, ...over });

const DEAD = { ok: false as const, error: "Connection refused" };
const AUTH = { ok: false as const, error: "535 5.7.8 Username and Password not accepted" };
const QUOTA = { ok: false as const, error: "550 5.4.5 Daily user sending quota exceeded" };
const REJECTED = { ok: false as const, error: "550 5.1.1 user unknown" };
const TIMEOUT = { ok: false as const, error: "Timed out after 25000ms: SMTP send to smtp.tenant.stub:465" };
const ODD = { ok: false as const, error: "something nobody has seen before" };
const CALL_LIMIT = { ok: false as const, error: "Too many subrequests." };

const past = (ms: number) => new Date(Date.now() - ms).toISOString();
const rowsOf = (org = ORG) => world.outboxRows.filter((r) => r.organization_id === org);
const statusesOf = (org = ORG) => rowsOf(org).map((r) => r.status);
const count = (list: unknown[], v: unknown) => list.filter((x) => x === v).length;
const svcClient = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

/** A fresh world with the list present, and `n` people of ORG on it, queued in one batch. */
async function queued(n: number, over: Partial<World> = {}, event: OutboxMail["event"] = "asset_assignment") {
  const list = people(n);
  freshWorld({ outbox: "present", members: membersOf(list), ...over });
  const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
  const batch = newBatchId();
  const answer = await queueMail(run, list.map((p) => mailOf(p, batchKey(batch, p.id), event)), { batchId: batch });
  requests.splice(0);
  return { list, batch, answer };
}

const pageDrain = (budget: MailBudget = requestBudget(), now?: () => number) => drainOrg({ mode: "page", organizationId: ORG, budget, now });
const scheduledDrain = (budget: MailBudget = cronBudget(), now?: () => number) => drainOrg({ mode: "scheduled", budget, now });

async function threw(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "no throw";
  } catch (e) {
    return e instanceof TypeError ? "TypeError" : String(e);
  }
}

async function main() {
  installStub();
  try {
    await outcomes();
    await refusals();
    await queueGate();
    await failingAndLimits();
    await holds();
    await membersAndFinish();
    await firstClaim();
    await sizes();
    await keysAndCounts();
    await firstAloneByRun();
    await dailyLimitRequest();
    await countingAmongCases();
    await readers();
    await withoutTheList();
  } finally {
    removeStub();
  }
  finish();
}

/* ------------------------------------------------------------- how each row ends */

async function outcomes() {
  console.log("\nhow each claimed row ends");
  {
    const { list } = await queued(1);
    const key = rowsOf()[0].dedupe_key;
    const r = await pageDrain();
    const row = rowsOf()[0];
    eq("sent: the row ends sent, its address and values emptied, its key kept", [row.status, row.to_address, row.payload, row.dedupe_key === key, typeof row.finished_at], ["sent", null, null, true, "string"]);
    eq("…one sent log row, with the address from the row and the run's subject", [world.log.length, world.log[0]?.status, world.log[0]?.to_address, world.log[0]?.error, String(world.log[0]?.subject ?? "").length > 0], [1, "sent", list[0].email, null, true]);
    eq("…the log row's context is the stored part only", Object.keys((world.log[0]?.context ?? {}) as Row).sort(), ["course_id", "course_name", "org_name"]);
    eq("…the drain's numbers", [r.due, r.sent, r.failed, r.retried, r.progress, r.no0118], [1, 1, 0, 0, true, false]);
  }
  {
    await queued(1, { smtp: () => REJECTED });
    const key = rowsOf()[0].dedupe_key;
    await pageDrain();
    const row = rowsOf()[0];
    eq("a recipient's refusal: failed, the run's text on its log row, the key kept", [row.status, row.error_code, row.dedupe_key === key, world.log[0]?.status, String(world.log[0]?.error).startsWith("tenant SMTP failed:")], ["failed", "rejected", true, "failed", true]);
  }
  for (const [label, answer, cls] of [["a timeout", TIMEOUT, "timeout"], ["an unknown failure", ODD, "unknown"]] as const) {
    await queued(1, { smtp: () => answer });
    const key = rowsOf()[0].dedupe_key;
    const r = await pageDrain();
    const row = rowsOf()[0];
    eq(`${label}: unconfirmed (it may have left; never sent again), the run's text and class on its log row, the key kept`,
      [row.status, row.error_code, row.dedupe_key === key, world.log.length, world.log[0]?.status, String(world.log[0]?.error).startsWith("tenant SMTP failed:"), r.failed], ["unconfirmed", cls, true, 1, "failed", true, 1]);
  }
  for (const [label, answer] of [["auth", AUTH], ["quota", QUOTA], ["unreachable", DEAD]] as const) {
    await queued(1, { smtp: () => answer });
    const key = rowsOf()[0].dedupe_key;
    const r = await pageDrain();
    const row = rowsOf()[0];
    eq(`a failure that did not leave (${label}): waiting again, no log row, the key kept`, [row.status, row.locked_until, world.log.length, row.dedupe_key === key, r.retried], ["pending", null, 0, true, 1]);
  }
  {
    await queued(2, { smtp: () => AUTH });
    await pageDrain();
    eq("a run stopped by a flip: the next row is not attempted and waits again, the run's row for it dropped", [statusesOf(), sends().length, world.log.length], [["pending", "pending"], 1, 0]);
  }
  {
    await queued(2, { sent24h: 337 });
    const r = await pageDrain();
    eq("the daily limit: both wait again, no log row, nothing sent", [statusesOf(), world.log.length, sends().length, r.notReady], [["pending", "pending"], 0, 0, "daily_limit"]);
  }
  {
    await queued(2);
    let t = 1_000_000;
    const clock = () => t;
    world.onRequest = (q) => { if (q.table === "rpc/mail_outbox_claim") t += CRON_SEND_WINDOW_MS; };
    const r = await pageDrain(requestBudget({ now: clock }), clock);
    world.onRequest = null;
    eq("no room left after the claim: both wait again, no log row, and the page reads no progress", [statusesOf(), world.log.length, sends().length, r.progress], [["pending", "pending"], 0, 0, false]);
  }
  {
    await queued(8);
    world.settings = "fail";
    const r = await pageDrain();
    eq("settings that cannot be read: the claim's rows wait again, the call counts config_read and stops after one claim",
      [count(statusesOf(), "pending"), world.log.length, r.errors.config_read, claims().length, r.notReady], [8, 0, 1, 1, "unreadable"]);
  }
  {
    await queued(2);
    world.settings = { ...SMTP_SETTINGS, email_paused: true };
    const r = await pageDrain();
    eq("paused after it was queued: cancelled, the key freed, a failed log row as without the list",
      [statusesOf(), rowsOf().map((x) => x.dedupe_key), world.log.map((l) => [l.status, l.subject, l.error]), r.cancelled, r.notReady],
      [["cancelled", "cancelled"], [null, null], [["failed", "(paused)", "Email sending is paused at the org level."], ["failed", "(paused)", "Email sending is paused at the org level."]], 2, "paused"]);
  }
  {
    await queued(1);
    world.settings = { ...SMTP_SETTINGS, smtp_host: null };
    const r = await pageDrain();
    eq("settings emptied after it was queued: cancelled, the key freed, a failed log row, and the not-sent alert marked",
      [statusesOf(), rowsOf()[0].dedupe_key, world.log[0]?.status, String(world.log[0]?.error).includes("not configured"), typeof world.state?.alert_due_at, r.notReady],
      [["cancelled"], null, "failed", true, "string", "not_configured"]);
  }
  {
    await queued(1);
    (world.org as Row).deleted_at = past(60_000);
    await pageDrain();
    eq("the organisation deleted after it was queued: cancelled, the key freed, a failed log row, no alert marked",
      [statusesOf(), rowsOf()[0].dedupe_key, world.log[0]?.status, String(world.log[0]?.error).includes("deleted"), world.state?.alert_due_at ?? null], [["cancelled"], null, "failed", true, null]);
  }
  {
    await queued(8, { smtp: () => CALL_LIMIT });
    const r = await pageDrain();
    eq("the platform's call limit: no finish is made, the claim's rows stay sending (at most four), the rest wait",
      [count(statusesOf(), "sending"), count(statusesOf(), "pending"), finishes().length, r.errors.call_limit], [4, 4, 0, 1]);
    eq("…a call cut off after its claim leaves at most four rows sending", count(statusesOf(), "sending") <= 4, true);
    world.smtp = () => ({ ok: true });
    for (const row of rowsOf()) if (row.status === "sending") row.locked_until = past(1000);
    const key = rowsOf().find((x) => x.status === "sending")?.dedupe_key;
    await pageDrain();
    eq("…a later claim ends them unconfirmed, each with one failed queue_unconfirmed log row, keys kept",
      [count(statusesOf(), "unconfirmed"), world.log.filter((l) => l.error === "queue_unconfirmed").length, rowsOf().some((x) => x.dedupe_key === key)], [4, 4, true]);
  }
  {
    await queued(2);
    const [a, b] = rowsOf();
    Object.assign(a, { status: "sending", locked_until: past(CLAIM_LOCK_MS) });
    Object.assign(b, { expires_at: past(1000) });
    const r = await pageDrain();
    eq("a claim never finished past its lock: unconfirmed by the next claim's sweep, one failed log row queue_unconfirmed, key kept",
      [a.status, a.error_code, a.dedupe_key !== null, world.log.filter((l) => l.error === "queue_unconfirmed").length], ["unconfirmed", "queue_unconfirmed", true, 1]);
    eq("a row past its life: expired by the sweep, one failed log row queue_expired, key freed, nothing sent",
      [b.status, b.error_code, b.dedupe_key, world.log.filter((l) => l.error === "queue_expired").length, sends().length, r.swept], ["expired", "queue_expired", null, 1, 0, { unconfirmed: 1, expired: 1 }]);
    eq("…the lock and the life are five minutes and a day", [CLAIM_LOCK_MS, MAIL_LIFE_MS], [300_000, 86_400_000]);
  }
}

/* ------------------------------------------------------------- refusals and keys */

async function refusals() {
  console.log("\nrefused before any call; the same key waits once");
  {
    freshWorld({ outbox: "present" });
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const before = requests.length;
    const p = person(1);
    eq("a credential event is refused", await threw(() => queueMail(run, [mailOf(p, batchKey(newBatchId(), p.id), "password_reset" as never)])), "TypeError");
    eq("…so is a password in the context", await threw(() => queueMail(run, [mailOf(p, batchKey(newBatchId(), p.id), "asset_assignment", { context: { password: "Sentinel-1" } })])), "TypeError");
    eq("…and a code", await threw(() => queueMail(run, [mailOf(p, batchKey(newBatchId(), p.id), "asset_assignment", { context: { otp_code: "123456" } })])), "TypeError");
    eq("…and a key of no known form", await threw(() => queueMail(run, [mailOf(p, `reminder:${p.id}`)])), "TypeError");
    eq("sendMany with deliver refuses a credential event", await threw(() => sendMany(run, [p], (x) => ({ event: "account_invite", to: { user_id: x.id, email: x.email }, context: {} }), { deliver: "first_group" })), "TypeError");
    eq("…a credential key", await threw(() => sendMany(run, [p], (x) => ({ event: "custom_broadcast", to: { user_id: x.id, email: x.email }, context: { password: "Sentinel-2" }, override: { subject: "s", body_md: "b" } }), { deliver: "queue_only" })), "TypeError");
    eq("…hooks", await threw(() => sendMany(run, [p], (x) => ({ event: "asset_assignment", to: { user_id: x.id, email: x.email }, context: {} }), { deliver: "first_group", hooks: { after: async () => ({ calls: 0 }) } })), "TypeError");
    eq("…a recipient with no user id", await threw(() => sendMany(run, [p], (x) => ({ event: "asset_assignment", to: { email: x.email }, context: {} }), { deliver: "first_group" })), "TypeError");
    eq("…and none of them made a call", requests.length - before, 0);
  }
  {
    freshWorld({ outbox: "present", members: membersOf(people(1)) });
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const p = person(1);
    const key = attemptKey("0e000000-0000-4000-8000-000000000001", "asset_completion", CONTEXT.course_id);
    const first = await queueMail(run, [mailOf(p, key, "asset_completion")]);
    const second = await queueMail(run, [mailOf(p, key, "asset_completion")]);
    eq("the same key is queued once: the second reads duplicate, one row", [first.kind === "answered" && first.results[0].status, second.kind === "answered" && second.results[0].status, rowsOf().length], ["queued", "duplicate", 1]);
    rowsOf()[0].expires_at = past(1000);
    await pageDrain();
    const third = await queueMail(run, [mailOf(p, key, "asset_completion")]);
    eq("…once it expired its key is free and it is queued again", [rowsOf()[0].status, third.kind === "answered" && third.results[0].status, rowsOf().length], ["expired", "queued", 2]);
    eq("the key forms", [batchKey("b1", "u1"), attemptKey("a1", "path_completion", "p1"), noticeKey("n1")], ["batch:b1:u1", "attempt:a1:path_completion:p1", "notice:n1"]);
  }
}

/* ------------------------------------------------------------- the queue-time gate */

async function queueGate() {
  console.log("\nthe queue-time gate: an organisation that cannot send queues nothing, and its rows are written as without the list");
  const list = people(3);
  const mail = (p: Person) => ({ event: "asset_assignment" as const, to: { user_id: p.id, email: p.email }, context: { ...CONTEXT } });
  for (const [label, over] of [
    ["paused", { settings: { ...SMTP_SETTINGS, email_paused: true } }],
    ["the event paused", { settings: { ...SMTP_SETTINGS, event_paused: { asset_assignment: true } } }],
    ["not configured", { settings: { ...SMTP_SETTINGS, from_email: null } }],
    ["deleted", { org: { id: ORG, name: "Tenant A", slug: "tenant-a", deleted_at: past(60_000) } }],
    ["settings unreadable", { settings: "fail" as const }],
  ] as const) {
    freshWorld({ outbox: "present", members: membersOf(list), ...(over as Partial<World>) });
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const withList = await sendMany(run, list, mail, { deliver: "first_group" });
    const listLog = logRows();
    const inserts = outboxInserts().length;
    const claimed = claims().length;
    freshWorld({ members: membersOf(list), ...(over as Partial<World>) });
    const plainRun = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const plain = await sendMany(plainRun, list, mail);
    eq(`${label}: nothing inserted and no claim`, [inserts, claimed, world.outboxRows.length], [0, 0, 0]);
    eq(`${label}: the same results and log rows as without the list`, [JSON.stringify(withList), JSON.stringify(listLog)], [JSON.stringify(plain), JSON.stringify(logRows())]);
  }
}

/* ------------------------------------------------------------- failing, the limit */

async function failingAndLimits() {
  console.log("\na failing organisation, and the daily limit");
  const failing = { organization_id: ORG, state: "failing", state_changed_at: past(3_600_000), failed_recipients: [], last_error_code: "auth", last_alert_at: past(3_600_000) };
  {
    await queued(4, { state: { ...failing }, smtp: () => AUTH });
    const r = await pageDrain();
    eq("failing: one probe goes alone; it failed with auth, so it and the rest wait again, with no log row",
      [sends().length, statusesOf(), world.log.length, claims().length, r.notReady], [1, ["pending", "pending", "pending", "pending"], 0, 1, "failing"]);
  }
  {
    await queued(4, { state: { ...failing }, smtp: () => TIMEOUT });
    await pageDrain();
    eq("…a probe that timed out ends unconfirmed with its log row; the rest wait", [sends().length, count(statusesOf(), "unconfirmed"), count(statusesOf(), "pending"), world.log.length], [1, 1, 3, 1]);
  }
  {
    await queued(4, { sent24h: 336 });
    await pageDrain();
    eq("at the daily limit: the one that fits is sent, the rest wait with no log row", [sends().length, count(statusesOf(), "sent"), count(statusesOf(), "pending"), world.log.length], [1, 1, 3, 1]);
  }
}

/* ------------------------------------------------------------- holds */

async function twoOrgs(orgState: Row | null, orgSmtpDead: boolean) {
  const a = people(4, "a", "a");
  const b = people(4, "b", "b");
  freshWorld({
    outbox: "present",
    otherOrgs: [{ id: OTHER_ORG, name: "Tenant B", slug: "tenant-b", deleted_at: null }],
    members: [...membersOf(a), ...membersOf(b, OTHER_ORG)],
    state: orgState,
    smtp: (to) => (orgSmtpDead && to.startsWith("a-") ? DEAD : { ok: true }),
  });
  for (const [org, list] of [[ORG, a], [OTHER_ORG, b]] as const) {
    const run = await openRun({ organizationId: org, budget: unboundedBudget() });
    const batch = newBatchId();
    await queueMail(run, list.map((p) => mailOf(p, batchKey(batch, p.id))), { batchId: batch });
  }
  requests.splice(0);
  return { a, b };
}

async function holds() {
  console.log("\nthe hold: a scheduled call serves the next organisation");
  const failing = { organization_id: ORG, state: "failing", state_changed_at: past(3_600_000), failed_recipients: [], last_error_code: "unreachable", last_alert_at: past(3_600_000) };
  {
    await twoOrgs({ ...failing }, true);
    const r = await scheduledDrain();
    const holdAt = Date.parse(String(rowsOf()[0].not_before));
    eq("the older organisation is failing: its probe fails, its rows wait again and are held, and the same call serves the other",
      [statusesOf(ORG), statusesOf(OTHER_ORG), r.held, sends().filter((s) => String(s.to).startsWith("a-")).length], [["pending", "pending", "pending", "pending"], ["sent", "sent", "sent", "sent"], 1, 1]);
    eq(`…held for ${HOLD_MINUTES} minutes`, Math.abs(holdAt - (Date.now() + HOLD_MINUTES * 60_000)) < 5_000, true);
    const holdValue = rowsOf()[0].not_before;
    requests.splice(0);
    await scheduledDrain();
    eq("while it is held, a scheduled call does not probe it", [sends().length, statusesOf(ORG)], [0, ["pending", "pending", "pending", "pending"]]);
    await pageDrain();
    eq("the page's drain ignores the hold: it probes once, and writes no hold", [sends().length, finishes().at(-1)?.body && (finishes().at(-1)!.body as Row).p_hold_org, rowsOf()[0].not_before], [1, null, holdValue]);
    for (const row of rowsOf()) row.not_before = past(1000);
    requests.splice(0);
    const after = await scheduledDrain();
    eq("once the hold has ended, a scheduled call probes it once, and holds it again", [sends().length, after.held, Date.parse(String(rowsOf()[0].not_before)) > Date.now()], [1, 1, true]);
  }
  {
    // Two people only, a dead SMTP and no state yet: two failures, no flip.
    const a = people(2, "a", "a");
    const b = people(2, "b", "b");
    freshWorld({
      outbox: "present",
      otherOrgs: [{ id: OTHER_ORG, name: "Tenant B", slug: "tenant-b", deleted_at: null }],
      members: [...membersOf(a), ...membersOf(b, OTHER_ORG)],
      smtp: (to) => (to.startsWith("a-") ? DEAD : { ok: true }),
    });
    for (const [org, list] of [[ORG, a], [OTHER_ORG, b]] as const) {
      const run = await openRun({ organizationId: org, budget: unboundedBudget() });
      const batch = newBatchId();
      await queueMail(run, list.map((p) => mailOf(p, batchKey(batch, p.id))), { batchId: batch });
    }
    const r = await scheduledDrain();
    eq("a scheduled call that ended none of an organisation's rows (two failures that did not leave, no flip) holds it, and serves the other",
      [statusesOf(ORG), world.state?.state ?? null, r.held, statusesOf(OTHER_ORG)], [["pending", "pending"], null, 1, ["sent", "sent"]]);
    const page = await pageDrain();
    eq("…the page's drain then ends none of them and reads no progress", [statusesOf(ORG), page.progress], [["pending", "pending"], false]);
  }
  {
    await queued(2);
    let t = 1_000_000;
    const clock = () => t;
    world.onRequest = (q) => { if (q.table === "rpc/mail_outbox_claim") t += CRON_SEND_WINDOW_MS; };
    const r = await scheduledDrain(cronBudget({ now: clock }), clock);
    world.onRequest = null;
    eq("a scheduled call whose rows came back only for want of room (its time ran out after the claim) holds nothing",
      [statusesOf(), rowsOf().map((x) => x.not_before), r.held], [["pending", "pending"], [null, null], 0]);
  }
  {
    // The first organisation's claim leaves room for a claim of two of the same run, not for opening another.
    await twoOrgs(null, false);
    const spent = 17;
    const b = cronBudget({ spent });
    const r = await scheduledDrain(b);
    const second = finishes()[1]?.body as Row | undefined;
    eq("a scheduled claim that lands on an organisation with no run yet and no room to open it: its rows wait again at once, unsent and not held",
      [statusesOf(ORG), statusesOf(OTHER_ORG), claims().length, ((second?.p_results ?? []) as Row[]).map((e) => e.outcome), second?.p_hold_org ?? null, r.held],
      [["sent", "sent", "sent", "sent"], ["pending", "pending", "pending", "pending"], 2, ["retry", "retry"], null, 0]);
    eq("…within the call's limit, counted equals made", [b.calls <= cronBudget().callLimit, b.calls - spent], [true, requests.length]);
  }
  {
    // The same, its hand-back's finishing call failing once: the second finishing call of the call.
    await twoOrgs(null, false);
    let n = 0;
    world.outboxFails = (w) => w === "finish" && ++n === 2;
    const spent = 17;
    const b = cronBudget({ spent });
    const { value: r, lines } = await captureLogs(() => scheduledDrain(b));
    eq("…its hand-back's finishing call fails once: it is tried again at once, and its rows wait again, counted as retried",
      [finishes().length, statusesOf(OTHER_ORG), lines.filter((l) => l.includes(RETRY_UNWRITTEN_EVENT)).length, r.errors.queue ?? 0, r.retried, r.left],
      [3, ["pending", "pending", "pending", "pending"], 0, 0, 2, 4]);
    eq("…within the call's limit, counted equals made", [b.calls <= cronBudget().callLimit, b.calls - spent], [true, requests.length]);
  }
  {
    // The same, its hand-back's finishing call failing twice.
    await twoOrgs(null, false);
    let n = 0;
    world.outboxFails = (w) => w === "finish" && (++n === 2 || n === 3);
    const spent = 17;
    const b = cronBudget({ spent });
    const { value: r, lines } = await captureLogs(() => scheduledDrain(b));
    const unwritten = lines.filter((l) => l.includes(RETRY_UNWRITTEN_EVENT));
    const line = unwritten[0] ? JSON.parse(unwritten[0]) : {};
    eq("…its hand-back's finishing call fails twice: its rows stay sending, one line with the organisation and the count, queue counted once",
      [finishes().length, statusesOf(OTHER_ORG), unwritten.length, line.org_id, line.count, unwritten[0]?.includes("@") ?? true, r.errors.queue ?? 0],
      [3, ["sending", "sending", "pending", "pending"], 1, OTHER_ORG, 2, false, 1]);
    eq("…the rows are in neither retried nor left (left is what the claim read)", [r.retried, r.left], [0, 2]);
    eq("…within the call's limit, counted equals made", [b.calls <= cronBudget().callLimit, b.calls - spent], [true, requests.length]);
  }
  {
    // The same, its hand-back's finishing call refused for the platform's limit on calls.
    await twoOrgs(null, false);
    let n = 0;
    world.outboxFails = (w) => (w === "finish" && ++n === 2 ? "Too many subrequests." : false);
    const spent = 17;
    const b = cronBudget({ spent });
    const r = await scheduledDrain(b);
    eq("…its hand-back's finishing call meets the platform's limit: not tried again, call_limit counted, the rows in neither retried nor left",
      [finishes().length, statusesOf(OTHER_ORG), r.errors.call_limit ?? 0, r.retried, r.left], [2, ["sending", "sending", "pending", "pending"], 1, 0, 2]);
    eq("…within the call's limit, counted equals made", [b.calls <= cronBudget().callLimit, b.calls - spent], [true, requests.length]);
  }
  {
    // 333 sent, the routine line at 337: a claim of four meets it exactly, with no mail refused.
    await queued(6, { sent24h: 333 });
    const r = await scheduledDrain();
    eq("a scheduled call whose sends meet the routine line exactly holds the organisation's other waiting mail; its next claim finds nothing it may take",
      [count(statusesOf(), "sent"), count(statusesOf(), "pending"), r.held, rowsOf().filter((x) => x.status === "pending").every((x) => Date.parse(String(x.not_before)) > Date.now()), claims().length, sends().length], [4, 2, 1, true, 2, 4]);
  }
  {
    const failingNow = { organization_id: ORG, state: null, state_changed_at: past(3_600_000), failed_recipients: [], last_error_code: null };
    await queued(4, { state: { ...failingNow }, smtp: () => DEAD });
    const r = await scheduledDrain();
    eq("a fresh run's claim of four to a broken organisation: the first alone, then the two still needed, and it turns failing inside the claim",
      [sends().length, world.state?.state, claims()[0] && (claims()[0].body as Row).p_limit, r.held], [3, "failing", 4, 1]);
  }
}

/* ------------------------------------------------------------- members, the finish */

async function membersAndFinish() {
  console.log("\nthe members read and the finish");
  {
    const { list } = await queued(2);
    world.members = membersOf([list[0]]);
    await pageDrain();
    const [kept, gone] = rowsOf();
    eq("a member who no longer counts: cancelled as not_member with no log row and the key freed; the other is sent",
      [kept.status, gone.status, gone.error_code, gone.dedupe_key, world.log.length, world.log[0]?.to_address], ["sent", "cancelled", "not_member", null, 1, list[0].email]);
    eq("…the read is one call for the claim, active rows only", [requests.filter((q) => q.table === "organization_members").length, requests.find((q) => q.table === "organization_members")?.query.get("status")], [1, "eq.active"]);
  }
  {
    // A row a newer build queued: an event this build does not know.
    const { list } = await queued(2);
    const [plain, odd] = rowsOf();
    odd.event_type = "journey_completion";
    const subject = ((odd.payload as Row).log as Row).subject;
    const r = await pageDrain();
    const oddLog = world.log.filter((l) => l.error === QUEUE_UNREADABLE);
    eq("a row this build cannot read, claimed with an ordinary one: the ordinary row is sent; the other is cancelled as unreadable, unsent, its key freed",
      [plain.status, odd.status, odd.error_code, odd.dedupe_key, sends().length], ["sent", "cancelled", "unreadable", null, 1]);
    eq("…one failed log row for it, queue_unreadable, with its own address and the subject it was queued with",
      [oddLog.length, oddLog[0]?.status, oddLog[0]?.to_address, oddLog[0]?.subject, oddLog[0]?.event_type, typeof subject], [1, "failed", list[1].email, subject, "journey_completion", "string"]);
    eq("…the drain counts it cancelled", [r.sent, r.cancelled], [1, 1]);
  }
  {
    const list = people(3);
    freshWorld({ outbox: "present", members: membersOf([list[0], list[2]]) });
    const run = await openRun({ organizationId: ORG, budget: requestBudget() });
    const results = await sendMany(run, list, (p) => ({ event: "asset_assignment", to: { user_id: p.id, email: p.email }, context: { ...CONTEXT } }), { deliver: "first_group" });
    const counts = mailCounts(results);
    eq("first_group with one recipient who no longer counts: that mail reads not emailed, not waiting, with no log row; the others are sent",
      [results.map((r) => r.status), results[1].errorClass, results[1].error, counts.emailed, counts.not_emailed, counts.queued ?? 0, world.log.length, rowsOf()[1].status],
      [["sent", "failed", "sent"], "withdrawn", NOT_MEMBER_TEXT, 2, 1, 0, 2, "cancelled"]);
  }
  {
    await queued(8, { membersFail: true });
    const r = await pageDrain();
    eq("a members read that fails: the group waits again, members_read is counted, nothing is sent, the call stops",
      [count(statusesOf(), "pending"), r.errors.members_read, sends().length, claims().length], [8, 1, 0, 1]);
  }
  {
    await queued(2, { outboxFails: (w) => w === "claim" });
    const r = await pageDrain();
    eq("a claim that fails (not a missing function): queue is counted, nothing is sent, and the list reads present",
      [r.errors.queue, r.no0118, r.due, sends().length, statusesOf()], [1, false, 0, 0, ["pending", "pending"]]);
  }
  {
    await queued(2, { outboxFails: (w) => w === "finish" });
    const r = await pageDrain();
    eq("a finish that fails: the rows stay sending, queue is counted, the call stops, and no log row was written",
      [statusesOf(), r.errors.queue, claims().length, world.log.length, sends().length], [["sending", "sending"], 1, 1, 0, 2]);
    world.outboxFails = null;
    for (const row of rowsOf()) row.locked_until = past(1000);
    await pageDrain();
    eq("…the next claim ends them unconfirmed, with queue_unconfirmed", [statusesOf(), world.log.map((l) => l.error)], [["unconfirmed", "unconfirmed"], ["queue_unconfirmed", "queue_unconfirmed"]]);
  }
  {
    await queued(2, { sent24h: 340, outboxFails: (w) => w === "finish" });
    const { value: r, lines } = await captureLogs(() => pageDrain());
    const line = lines.find((l) => l.includes(RETRY_UNWRITTEN_EVENT));
    eq("a group handed back before any send whose finish fails is tried once more, then writes the fixed line with the organisation and the count",
      [finishes().length, Boolean(line), line ? JSON.parse(line).org_id : null, line ? JSON.parse(line).count : null, r.errors.queue], [2, true, ORG, 2, 1]);
    eq("…the line holds no address", line ? !line.includes("@") : false, true);
  }
}

/* ------------------------------------------------------------- a fresh run's first claim */

async function firstClaim() {
  console.log("\na fresh run's first claim of four: two tails, one send then three, one finish, counted equals made");
  eq("the room a claim needs: 15 for a fresh run's claim of four, 11 for a later claim of four, 8 for a claim of one", [claimRoomCalls(4, true), claimRoomCalls(4, false), claimRoomCalls(1, true), claimRoomCalls(1, false)], [15, 11, 8, 8]);
  {
    await queued(4);
    const b = requestBudget({ spent: 40 - MAIL_CALL_COSTS.open - 15 });
    await pageDrain(b);
    const order = requests.filter((q) => q.path === "/functions/v1/send-smtp" || (q.table === "tenant_smtp_state" && q.method !== "GET") || q.table === "rpc/mail_outbox_finish").map((q) => (q.path === "/functions/v1/send-smtp" ? "send" : q.table === "tenant_smtp_state" ? "state" : "finish"));
    eq("with exactly 15 calls of room after the opening, the claim is of four", (claims()[0]?.body as Row).p_limit, 4);
    eq("…one send alone (its group's state written), then three, then one finish", order, ["send", "state", "send", "send", "send", "finish"]);
    const entries = ((finishes()[0]?.body as Row).p_results ?? []) as Row[];
    eq("…the finish carries the four outcomes and their four log rows, with no address", [entries.length, entries.every((e) => e.outcome === "sent" && (e.log as Row)?.status === "sent"), JSON.stringify(entries).includes("@")], [4, true, false]);
    eq("…the count equals the calls made", b.calls - (40 - MAIL_CALL_COSTS.open - 15), requests.length);
    eq("…and stays within 40", b.calls <= 40, true);
  }
  {
    await queued(4);
    await pageDrain(requestBudget({ spent: 40 - MAIL_CALL_COSTS.open - 14 }));
    eq("one call less of room: a claim of three", (claims()[0]?.body as Row).p_limit, 3);
  }
  {
    await queued(12);
    const b = requestBudget();
    const r = await pageDrain(b);
    eq("a page drain with a whole request's room: claims of four until the room is spent, within 40, counted equals made", [r.claims >= 3, b.calls <= 40, b.calls, r.sent], [true, true, requests.length, r.claims * 4 > 12 ? 12 : r.claims * 4]);
  }
}

/* ------------------------------------------------------------- size */

async function sizes() {
  console.log("\nsize: what one request may queue");
  eq("the numbers", [QUEUE_ROW_MAX_BYTES, QUEUE_INSERT_MAX_ROWS, QUEUE_INSERT_MAX_BYTES, QUEUE_REQUEST_MAX_BYTES], [32_768, 500, 262_144, 524_288]);
  const bodyBytes = (q: { body: unknown }) => new TextEncoder().encode(JSON.stringify(q.body)).length;
  {
    freshWorld({ outbox: "present" });
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const batch = newBatchId();
    const list = people(501);
    // Small rows (no context): the split is by count.
    const a = await queueMail(run, list.map((p) => mailOf(p, batchKey(batch, p.id), "asset_assignment", { context: {} })), { batchId: batch });
    eq("501 small rows: two inserts, of 500 and of 1, all queued, each under the insert's bytes", [outboxInserts().map((q) => (q.body as unknown[]).length), a.kind === "answered" && a.results.every((x) => x.status === "queued"), outboxInserts().every((q) => bodyBytes(q) <= QUEUE_INSERT_MAX_BYTES)], [[500, 1], true, true]);
    eq("…each insert asks back only the id and the key, and skips a key already there", [outboxInserts()[0].query.get("select"), /resolution=ignore-duplicates/.test(outboxInserts()[0].prefer), outboxInserts()[0].query.get("on_conflict")], ["id,dedupe_key", true, "organization_id,dedupe_key"]);
  }
  {
    const list = people(3);
    freshWorld({ outbox: "present", members: membersOf(list), outboxFails: (w) => (w === "insert" ? "Too many subrequests." : false) });
    const run = await openRun({ organizationId: ORG, budget: requestBudget() });
    const results = await sendMany(run, list, (p) => ({ event: "asset_assignment", to: { user_id: p.id, email: p.email }, context: {} }), { deliver: "first_group" });
    eq("an insert the platform's call limit refused: its mail reads queue_unwritable, the run stops (call_limit), and no claim or send follows",
      [results.every((r) => r.errorClass === "queue_unwritable"), run.callLimited, run.errors.call_limit, run.errors.queue ?? 0, claims().length, sends().length], [true, true, 1, 0, 0, 0]);
  }
  {
    // queue_only: no administrator reads its answer, so mail the list did not take is logged.
    const list = people(3);
    const mail = (p: Person) => ({ event: "asset_assignment" as const, to: { user_id: p.id, email: p.email }, context: { ...CONTEXT } });
    const notTaken = async (deliver: "queue_only" | "first_group", over: Partial<World>, spent = 0) => {
      freshWorld({ outbox: "present", members: membersOf(list), ...over });
      const b = requestBudget({ spent });
      const run = await openRun({ organizationId: ORG, budget: b });
      const before = b.calls;
      requests.splice(0);
      const results = await sendMany(run, list, mail, { deliver });
      return { run, results, made: b.calls - before };
    };
    const failed = await notTaken("queue_only", { outboxFails: (w) => w === "insert" });
    eq("queue_only, an insert that fails: its mail reads queue_unwritable as before, and one failed log row for each, error queue_unwritable, in one insert",
      [failed.results.map((r) => r.errorClass), logInserts().length, logRows().map((l) => [l.event_type, l.status, l.error, l.to_address])],
      [list.map(() => "queue_unwritable"), 1, list.map((p) => ["asset_assignment", "failed", "queue_unwritable", p.email])]);
    eq("…counted equals made", failed.made, requests.length);
    const group = await notTaken("first_group", { outboxFails: (w) => w === "insert" });
    eq("…first_group, whose answer an administrator reads: no log row", [group.results.every((r) => r.errorClass === "queue_unwritable"), logInserts().length], [true, 0]);
    const full = await notTaken("queue_only", { outboxFails: (w) => w === "insert" }, 40 - MAIL_CALL_COSTS.open - MAIL_CALL_COSTS.enqueue);
    eq("…queue_only with no room left for one call: no log row and no request after the insert",
      [full.results.every((r) => r.errorClass === "queue_unwritable"), requests.map((q) => q.table)], [true, ["mail_outbox"]]);
    const limited = await notTaken("queue_only", { outboxFails: (w) => (w === "insert" ? "Too many subrequests." : false) });
    eq("…queue_only on a run that met the platform's call limit: no log row and no request after the insert",
      [limited.run.callLimited, limited.results.every((r) => r.errorClass === "queue_unwritable"), requests.map((q) => q.table)], [true, true, ["mail_outbox"]]);
  }
  const text = (n: number) => "x".repeat(n);
  {
    freshWorld({ outbox: "present" });
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const batch = newBatchId();
    let reads = 0;
    const body = text(10_000);
    const override = { subject: "Notice", get body_md() { reads++; return body; }, cta_label: null };
    const list = people(30);
    const a = await queueMail(run, list.map((p) => mailOf(p, batchKey(batch, p.id), "custom_broadcast", { override })), { batchId: batch });
    const sizes = outboxInserts().map(bodyBytes);
    eq("thirty rows of about 10 KB: split by bytes, no insert above 262,144, all queued", [outboxInserts().length, sizes.every((s) => s <= QUEUE_INSERT_MAX_BYTES), outboxInserts().reduce((s, q) => s + (q.body as unknown[]).length, 0), a.kind === "answered" && a.results.every((x) => x.status === "queued")], [2, true, 30, true]);
    eq("…the shared text is measured once: read once to measure and once for each row the inserts send", reads, 1 + 30);
  }
  {
    freshWorld({ outbox: "present" });
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const p = person(1);
    const a = await queueMail(run, [mailOf(p, batchKey(newBatchId(), p.id), "custom_broadcast", { override: { subject: "Big", body_md: text(QUEUE_ROW_MAX_BYTES) } })]);
    eq("a row above the row limit reads left, and nothing is inserted", [a.kind === "answered" && a.results[0], outboxInserts().length], [{ status: "left", error: QUEUE_LEFT_TEXT }, 0]);
  }
  {
    freshWorld({ outbox: "present" });
    const run = await openRun({ organizationId: ORG, budget: requestBudget() });
    const batch = newBatchId();
    const override = { subject: "Notice", body_md: text(10_000), cta_label: null };
    const list = people(60);
    const { value: a, lines } = await captureLogs(() => queueMail(run, list.map((p) => mailOf(p, batchKey(batch, p.id), "custom_broadcast", { override })), { batchId: batch }));
    const results = a.kind === "answered" ? a.results : [];
    const queuedN = results.filter((x) => x.status === "queued").length;
    const left = results.filter((x) => x.status === "left");
    const capped = lines.filter((l) => l.includes(QUEUE_CAPPED_EVENT));
    const sent = outboxInserts().reduce((s, q) => s + bodyBytes(q), 0);
    eq("sixty rows sharing one 10 KB text: each row counts it, so the request's limit is met; the rest read left", [queuedN > 40 && queuedN < 60, left.length, left.every((x) => x.status === "left" && x.error === QUEUE_LEFT_TEXT), queuedN + left.length], [true, 60 - queuedN, true, 60]);
    eq("…the left ones come after the queued ones, and nothing is written for them", [results.findIndex((x) => x.status === "left") === queuedN, world.outboxRows.length, sent <= QUEUE_REQUEST_MAX_BYTES + 1000], [true, queuedN, true]);
    const line = capped[0] ? JSON.parse(capped[0]) : {};
    eq("…one mail_queue_capped line with ids and numbers only", [capped.length, line.org_id, line.batch_id, line.queued, line.past_limit, typeof line.bytes, capped[0]?.includes("@") ?? true], [1, ORG, batch, queuedN, 60 - queuedN, "number", false]);
  }
  {
    freshWorld({ outbox: "present" });
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const p = person(1);
    const link = "https://links.stub/" + "a".repeat(BROADCAST_LINK_MAX_BYTES - 19);
    const label = "L".repeat(80);
    const override = {
      subject: "S".repeat(BROADCAST_SUBJECT_MAX_BYTES),
      body_md: '"'.repeat(BROADCAST_BODY_MAX_BYTES),
      cta_label: null,
      buttons: [{ label, url: link }, { label, url: link }, { label, url: link }],
    };
    const a = await queueMail(run, [mailOf(p, batchKey(newBatchId(), p.id), "custom_broadcast", { override })]);
    const bytes = outboxInserts()[0] ? bodyBytes(outboxInserts()[0]) : 0;
    eq("a broadcast at every route limit, its text all quotation marks, is queued: its row stays under the row limit", [a.kind === "answered" && a.results[0].status, link.length, bytes > 16_000 && bytes < QUEUE_ROW_MAX_BYTES], ["queued", BROADCAST_LINK_MAX_BYTES, true]);
  }
  {
    const list = people(1001);
    freshWorld({ outbox: "present", members: membersOf(list) });
    let n = 0;
    world.failWrite = (q) => q.table === "mail_outbox" && ++n === 2;
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const { value: results, lines } = await captureLogs(() => sendMany(run, list, (p) => ({ event: "asset_assignment", to: { user_id: p.id, email: p.email }, context: {} }), { deliver: "first_group" }));
    const line = lines.find((l) => l.includes(QUEUE_UNWRITABLE_EVENT));
    eq("a second insert that fails after the first landed: no third insert is tried", outboxInserts().length, 2);
    eq("…the first insert's rows wait or were sent by the claim; the rest read queue_unwritable, not emailed",
      [results.slice(0, 500).every((r) => r.status === "queued" || r.status === "sent"), results.slice(500).every((r) => r.errorClass === "queue_unwritable" && r.status === "failed")], [true, true]);
    eq("…one fixed line with the organisation, the code and the counts, no address", [Boolean(line), line ? JSON.parse(line).queued : null, line ? JSON.parse(line).unwritable : null, line?.includes("@") ?? true], [true, 500, 501, false]);
    eq("…and the request's claim still runs", [claims().length, sends().length], [1, 4]);
    const counts = mailCounts(results);
    eq("…the answer: 4 emailed, 496 waiting, 501 not emailed", [counts.emailed, counts.queued, counts.not_emailed], [4, 496, 501]);
  }
}

/* ------------------------------------------------------------- keys that do not come back, the counts */

async function keysAndCounts() {
  console.log("\na key that does not come back; the answer's counts");
  {
    freshWorld({ outbox: "present" });
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const p = person(1);
    const batch = newBatchId();
    world.outboxRows.push({ id: "0c000000-0000-4000-8000-0000000000ff", organization_id: ORG, event_type: "asset_assignment", to_user_id: p.id, status: "sent", dedupe_key: batchKey(batch, p.id), created_at: past(1000), expires_at: past(-1000) });
    const { value: a, lines } = await captureLogs(() => queueMail(run, [mailOf(p, batchKey(batch, p.id))], { batchId: batch }));
    eq("a batch key the insert does not answer was not written: queue_unwritable, with one fixed line", [a.kind === "answered" && a.results[0].status, lines.filter((l) => l.includes(QUEUE_UNWRITABLE_EVENT)).length], ["queue_unwritable", 1]);
    const key = attemptKey("0e000000-0000-4000-8000-000000000002", "asset_completion", CONTEXT.course_id);
    world.outboxRows.push({ id: "0c000000-0000-4000-8000-0000000000fe", organization_id: ORG, event_type: "asset_completion", to_user_id: p.id, status: "pending", dedupe_key: key, created_at: past(1000), expires_at: past(-1000) });
    const { value: b, lines: none } = await captureLogs(() => queueMail(run, [mailOf(p, key, "asset_completion")]));
    eq("an attempt key the insert does not answer was already waiting: duplicate, and no line", [b.kind === "answered" && b.results[0].status, none.length], ["duplicate", 0]);
  }
  {
    const base: SendResult[] = [{ status: "sent", attempted: true, to: "a" }, { status: "failed", errorClass: "timeout", attempted: true, to: "b" }, { status: "failed", errorClass: "rejected", attempted: true, to: "c" }];
    const plain = mailCounts(base, 1);
    eq("an answer with nothing queued has exactly the four keys", Object.keys(plain), ["recipients_unreadable", "emailed", "not_emailed", "not_confirmed"]);
    const withQueue = mailCounts([...base, { status: "queued", attempted: false, to: "d", batch_id: "batch-1" }, { status: "queued", attempted: false, to: "e", duplicate: true, batch_id: "batch-1" }, { status: "failed", errorClass: "left", attempted: false, to: "f" }, { status: "failed", errorClass: "queue_unwritable", attempted: false, to: "g" }]);
    eq("queued mail counts under queued, never not emailed; left and unwritable are not emailed", withQueue, { recipients_unreadable: false, emailed: 1, not_emailed: 3, not_confirmed: 1, queued: 2, batch_id: "batch-1" });
    eq("adding outcomes with nothing queued keeps the four keys", Object.keys(addMailOutcome(plain, plain)), ["recipients_unreadable", "emailed", "not_emailed", "not_confirmed"]);
    eq("…a side with queued mail carries it", [addMailOutcome(plain, withQueue).queued, addMailOutcome(withQueue, plain).queued, addMailOutcome(withQueue, null).queued], [2, 2, 2]);
  }
  {
    freshWorld({ outbox: "present", members: membersOf(people(6)) });
    const run = await openRun({ organizationId: ORG, budget: requestBudget() });
    const results = await sendMany(run, people(6), (p) => ({ event: "custom_broadcast", to: { user_id: p.id, email: p.email }, context: { org_name: "Tenant A" }, override: { subject: "Notice", body_md: "Hello" } }), { deliver: "first_group" });
    const counts = mailCounts(results);
    eq("first_group, six people and nothing older waiting: four sent (one, then three), two waiting with the batch id", [counts.emailed, counts.queued, counts.not_emailed, typeof counts.batch_id, sends().length], [4, 2, 0, "string", 4]);
    const batch = await outboxBatchCounts(svcClient(), ORG, counts.batch_id!);
    eq("…the batch's numbers", batch, { total: 6, sent: 4, failed: 0, not_confirmed: 0, waiting: 2, not_sent: 0 });
    {
      const { batch: ended } = await queued(5);
      const [a, b, c, d] = rowsOf();
      Object.assign(a, { status: "sent", finished_at: past(1000) });
      Object.assign(b, { status: "failed", error_code: "rejected", finished_at: past(1000) });
      Object.assign(c, { status: "unconfirmed", error_code: "timeout", finished_at: past(1000) });
      Object.assign(d, { status: "expired", error_code: "queue_expired", finished_at: past(1000) });
      const n = await outboxBatchCounts(svcClient(), ORG, ended);
      eq("a batch with one failed and one unconfirmed row: failed counts the failed only, not_confirmed the unconfirmed, in that order of keys",
        n, { total: 5, sent: 1, failed: 1, not_confirmed: 1, waiting: 1, not_sent: 1 });
      const sum = typeof n === "string" ? -1 : n.sent + n.failed + n.not_confirmed + n.waiting + n.not_sent;
      eq("…total is the sum of sent, failed, not_confirmed, waiting and not_sent", typeof n === "string" ? n : n.total, sum);
    }
    freshWorld({ outbox: "present", members: membersOf(people(3)) });
    const run2 = await openRun({ organizationId: ORG, budget: requestBudget() });
    const only = await sendMany(run2, people(3), (p) => ({ event: "asset_assignment", to: { user_id: p.id, email: p.email }, context: {} }), { deliver: "queue_only" });
    eq("queue_only queues and sends none", [only.every((r) => r.status === "queued"), sends().length, claims().length, world.outboxRows.length], [true, 0, 0, 3]);
    freshWorld({ outbox: "present" });
    const run3 = await openRun({ organizationId: ORG, budget: requestBudget() });
    const twice = await sendMany(run3, [person(1), person(1)], (p) => ({ event: "asset_assignment", to: { user_id: p.id, email: p.email }, context: {} }), { deliver: "queue_only" });
    eq("the same person twice in one call waits once: the second reads queued, a duplicate, and counts as waiting",
      [twice.map((r) => [r.status, r.duplicate ?? false]), world.outboxRows.length, mailCounts(twice).queued], [[["queued", false], ["queued", true]], 1, 2]);
  }
}

/* ------------------------------------------------------------- the run's first send */

async function firstAloneByRun() {
  console.log("\nthe first send alone: by call (unset) or by run");
  for (const [label, mode, want] of [["unset", undefined, [1, 3]], ["by run", "run", [4]]] as const) {
    freshWorld();
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const groups: number[] = [];
    const io = (firstAlone?: "call" | "run"): RunMailIO<number> => ({
      eventOf: () => "asset_assignment",
      recipientOf: (n) => `u${n}`,
      attempt: async () => ({ ok: true }),
      writeLog: async (entries) => { groups.push(entries.length); return true; },
      rowForDailyLimit: false,
      firstAlone,
    });
    await runMail(run, [0], io());
    groups.length = 0;
    await runMail(run, [1, 2, 3, 4], io(mode));
    eq(`on a run that already attempted a send, a second call (${label}) sends in groups of ${JSON.stringify(want)}`, groups, want);
  }
  {
    freshWorld();
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    const groups: number[] = [];
    const io: RunMailIO<number> = { eventOf: () => "asset_assignment", recipientOf: (n) => `u${n}`, attempt: async () => ({ ok: true }), writeLog: async (e) => { groups.push(e.length); return true; }, rowForDailyLimit: false, firstAlone: "run" };
    await runMail(run, [1, 2, 3, 4], io);
    eq("…by run on a fresh run: the run's first send still goes alone", groups, [1, 3]);
  }
}

/* ------------------------------------------------------------- a request at the daily limit */

async function dailyLimitRequest() {
  console.log("\na request whose organisation's routine mail the daily limit has stopped");
  const list = people(3);
  freshWorld({ outbox: "present", members: membersOf(list), sent24h: 340 });
  const run = await openRun({ organizationId: ORG, budget: requestBudget() });
  const results = await sendMany(run, list, (p) => ({ event: "asset_assignment", to: { user_id: p.id, email: p.email }, context: { ...CONTEXT } }), { deliver: "first_group" });
  const marks = stateWrites().filter((q) => JSON.stringify(q.body).includes("alert_due_at"));
  eq("the mail is queued, claimed by the request, and handed back as daily_limit: it waits, with no log row and nothing sent",
    [results.every((r) => r.status === "queued"), claims().length, statusesOf(), world.log.length, sends().length], [true, 1, ["pending", "pending", "pending"], 0, 0]);
  eq("…its alert is marked once", [marks.length, typeof world.state?.alert_due_at], [1, "string"]);
  eq("…the answer reads three waiting", [mailCounts(results).queued, mailCounts(results).not_emailed], [3, 0]);
  const again = await drainWithRun(run);
  eq("…a second claim on the same run hands them back again and marks nothing more", [again.claimed, statusesOf(), stateWrites().filter((q) => JSON.stringify(q.body).includes("alert_due_at")).length], [true, ["pending", "pending", "pending"], 1]);
}

/* ------------------------------------------------------------- countingAmong */

async function countingAmongCases() {
  console.log("\ncountingAmong: which of a few people still count");
  const [a, b, c, d] = people(4);
  const org = { id: ORG, deleted_at: null };
  freshWorld({
    members: [
      { organization_id: ORG, user_id: a.id, role: "user", status: "active" },
      { organization_id: ORG, user_id: b.id, role: "admin", status: "suspended" },
      { organization_id: OTHER_ORG, user_id: c.id, role: "user", status: "active" },
    ],
  });
  const db = svcClient();
  const got = await countingAmong(db, org, [a.id, b.id, c.id, d.id, a.id]);
  eq("an active member counts; a suspended row, another organisation's row and no row do not", got instanceof Set ? [...got] : got, [a.id]);
  const read = requests.filter((q) => q.table === "organization_members");
  eq("…one read, active rows of that organisation only, with the three columns", [read.length, read[0]?.query.get("status"), read[0]?.query.get("organization_id"), read[0]?.query.get("select")], [1, "eq.active", `eq.${ORG}`, "user_id,role,status"]);
  requests.splice(0);
  eq("a deleted organisation keeps nobody, with no read", [JSON.stringify([...(await countingAmong(db, { id: ORG, deleted_at: past(1000) }, [a.id])) as Set<string>]), requests.length], ["[]", 0]);
  eq("an empty list makes no read", [((await countingAmong(db, org, [])) as Set<string>).size, requests.length], [0, 0]);
  let asked = 0;
  eq("a gate that refuses: no_room, with no read", [await countingAmong(db, org, [a.id], () => { asked++; return false; }), asked, requests.length], ["no_room", 1, 0]);
  world.membersFail = true;
  eq("a read that fails is unreadable, never nobody", await countingAmong(db, org, [a.id]), "unreadable");
}

/* ------------------------------------------------------------- the readers */

async function readers() {
  console.log("\nthe summary readers");
  const db = svcClient();
  freshWorld();
  eq("without the list: missing", [await readOutboxSummary(db, ORG), await outboxBatchCounts(db, ORG, newBatchId())], ["missing", "missing"]);
  freshWorld({ outbox: "present", outboxFails: (w) => w === "summary" });
  eq("a read that fails: unreadable", [await readOutboxSummary(db, null), await outboxBatchCounts(db, ORG, newBatchId())], ["unreadable", "unreadable"]);
  await twoOrgs(null, false);
  const b = requestBudget();
  const all = await readOutboxSummary(db, null, b);
  eq("every organisation with rows, one call charged", [Array.isArray(all) ? all.map((r) => [r.organization_id, r.pending]) : all, b.calls], [[[ORG, 4], [OTHER_ORG, 4]], 1]);
  const one = await readOutboxSummary(db, OTHER_ORG);
  eq("one organisation's row", Array.isArray(one) ? one.map((r) => [r.organization_id, r.pending, r.on_hold, r.sending, typeof r.oldest_pending_at]) : one, [[OTHER_ORG, 4, 0, 0, "string"]]);
}

/* ------------------------------------------------------------- no list on the database */

async function withoutTheList() {
  console.log("\nno list on the database: sendMany with deliver answers as without it");
  const list = people(7);
  const mail = (p: Person) => ({ event: "asset_assignment" as const, to: { user_id: p.id, email: p.email }, context: { ...CONTEXT } });
  for (const deliver of ["first_group", "queue_only"] as const) {
    freshWorld({ members: membersOf(list) });
    const b1 = requestBudget();
    const run = await openRun({ organizationId: ORG, budget: b1 });
    const withDeliver = await sendMany(run, list, mail, { deliver });
    const asked = requests.filter((q) => !(q.table === "mail_outbox" && q.method === "POST")).map((q) => `${q.method} ${q.table || q.path}`);
    const inserts = outboxInserts().length;
    const log1 = JSON.stringify(logRows());
    freshWorld({ members: membersOf(list) });
    const b2 = requestBudget();
    const plainRun = await openRun({ organizationId: ORG, budget: b2 });
    const plain = await sendMany(plainRun, list, mail);
    eq(`${deliver}: the same results`, JSON.stringify(withDeliver), JSON.stringify(plain));
    eq(`${deliver}: one insert tried, then the same requests and the same log rows`, [inserts, asked, log1], [1, requests.map((q) => `${q.method} ${q.table || q.path}`), JSON.stringify(logRows())]);
    eq(`${deliver}: the count differs by that one insert`, b1.calls - b2.calls, 1);
  }
  freshWorld();
  const run = await openRun({ organizationId: ORG, budget: cronBudget() });
  void run;
  const r = await scheduledDrain();
  eq("a scheduled drain on a database without the list: no0118, nothing claimed, no error", [r.no0118, r.due, Object.keys(r.errors).length], [true, 0, 0]);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : "test crashed");
  process.exit(1);
});
