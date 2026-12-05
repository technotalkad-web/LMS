/**
 * The two drain routes of the tenant mail waiting list, run as the platform
 * runs them, over the stubbed world of tests/unit/mail-world.ts (the list
 * turned on where a case says so) with a stubbed next/headers and the auth
 * server's user read:
 *
 *   POST /api/cron/mail-drain (the scheduled drain)
 *   - the cron secret: no header, a wrong one, or no secret set answers 401
 *     with no call made and no heartbeat;
 *   - its answer, built by buildMailCronDetail: every value a number or a
 *     boolean, its keys exactly due, sent, failed, left, left_complete and
 *     the builder's own, with retried, cancelled, on_hold, held, alert,
 *     progress and no_0118 at the top level and not in the heartbeat;
 *   - at most one due alert a call, the oldest, before the drain; the
 *     administrator's route never sends one;
 *   - a broken organisation is held for 30 minutes in the claim's finish
 *     (held 1, its rows on hold), answered 200: a tenant's failed send is
 *     not the route's own failed step, nor is a recipient's refusal;
 *   - its own failed step (a claim that fails) answers 500, with left and
 *     on_hold left out and left_complete false, and the heartbeat carries
 *     the last successful run;
 *   - the heartbeat "mail-drain", ok or error as the answer;
 *   - without migration 0118: 200, no_0118 true and every count 0.
 *
 *   POST /api/notifications/outbox/drain (the administrator's page)
 *   - the broadcast route's guard: 401 signed out; 404 for an unknown
 *     organisation, a membership that does not count or a deleted
 *     organisation; 403 for a role other than super_owner, owner or admin;
 *     503 when the membership cannot be read; 400 for no orgSlug, and for a
 *     batchId that is not a uuid (after the guard). No claim on any of them;
 *   - the drain of the caller's own organisation only, its answer's form,
 *     and done once nothing is left;
 *   - the batch's numbers read with the caller's organisation: another
 *     organisation's batch id reads as an empty batch and its rows are not
 *     touched;
 *   - no alert, no hold; not_ready; without 0118; a summary read that fails
 *     is never done.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/mail-drain-routes.test.ts   (or npm run test:unit)
 */
import Module from "node:module";
import {
  ORG,
  OTHER_ORG,
  PLATFORM_ENV,
  SMTP_SETTINGS,
  eq,
  finish,
  freshWorld,
  installStub,
  removeStub,
  requests,
  sends,
  stub as worldStub,
  world,
  type Row,
  type World,
} from "./mail-world";
import { openRun, unboundedBudget } from "../../lib/notifications/smtp-state";
import { batchKey, newBatchId, queueMail } from "../../lib/notifications/outbox";

const CRON_SECRET = "stub-cron-secret-drain";
const ADMIN = { id: "0c000000-0000-4000-8000-0000000000a0", aud: "authenticated", role: "authenticated", email: "admin@example.test" };
const THIRD_ORG = "0a000000-0000-4000-8000-0000000000c1";
/** The caller of the administrator's route; null: signed out. */
let caller: Row | null = ADMIN;
const session = () => JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: caller });

const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => (caller ? [{ name: "sb-stub-auth-token", value: session() }] : []), get: () => undefined, set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  return load.call(this, request, ...rest);
};

/** The session's user read, counted; everything else goes to the world. */
let authCalls = 0;
const fetchAll = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname === "/auth/v1/user") {
    authCalls++;
    return caller
      ? new Response(JSON.stringify(caller), { status: 200, headers: { "content-type": "application/json" } })
      : new Response(JSON.stringify({ message: "no session" }), { status: 401, headers: { "content-type": "application/json" } });
  }
  return worldStub(input, init);
};

type Person = { id: string; email: string };
const learners = (n: number, tag = "b"): Person[] =>
  Array.from({ length: n }, (_, i) => ({ id: `0${tag}000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`, email: `learner-${tag}${i + 1}@example.test` }));
const membersOf = (list: Person[], org = ORG) => list.map((p) => ({ organization_id: org, user_id: p.id, role: "user", status: "active" }));
const adminOf = (role = "admin", status = "active", org = ORG) => ({ organization_id: org, user_id: ADMIN.id, role, status });

const DEAD = { ok: false as const, error: "Connection refused" };
const REJECTED = { ok: false as const, error: "550 5.1.1 user unknown" };
const past = (ms: number) => new Date(Date.now() - ms).toISOString();
const rowsOf = (org = ORG) => world.outboxRows.filter((r) => r.organization_id === org);
const claimCalls = () => requests.filter((q) => q.table === "rpc/mail_outbox_claim");
const summaryCalls = () => requests.filter((q) => q.table === "rpc/mail_outbox_summary");
const platformSends = () => sends().filter((s) => s.host === "smtp.platform.stub");
const tenantSends = () => sends().filter((s) => s.host === "smtp.tenant.stub");
const beats = () => requests.filter((q) => q.table === "ops_heartbeats");
const onlyNumbersAndBooleans = (o: Row) => Object.entries(o).filter(([, v]) => typeof v !== "number" && typeof v !== "boolean").map(([k]) => k);

/** The keys of the scheduled route's answer: its own, at the top level, and the builder's. */
const CRON_KEYS = ["alert", "cancelled", "due", "failed", "failed_steps", "held", "left", "left_complete", "no_0114", "no_0118", "ok", "on_hold", "progress", "retried", "sent", "stopped_before_send", "unreadable_orgs", "v"];
/** Only the answer carries these; the heartbeat keeps the builder's counts. */
const ANSWER_ONLY = ["alert", "cancelled", "held", "no_0118", "on_hold", "progress", "retried"];

/** A fresh world, the list present unless `over` says otherwise, the caller an administrator of ORG, `n` learners of `org` queued in one batch. */
async function seed(n: number, over: Partial<World> = {}, org = ORG, tag = "b"): Promise<{ batch: string; list: Person[] }> {
  const list = learners(n, tag);
  freshWorld({
    outbox: "present",
    members: [adminOf(), ...membersOf(list, org)],
    otherOrgs: [{ id: OTHER_ORG, name: "Tenant B", slug: "tenant-b", deleted_at: null }],
    ...over,
  });
  const batch = newBatchId();
  if (n > 0) {
    const run = await openRun({ organizationId: org, budget: unboundedBudget() });
    await queueMail(run, list.map((p) => ({ event: "asset_assignment" as const, to: { user_id: p.id, email: p.email }, context: {}, key: batchKey(batch, p.id) })), { batchId: batch });
  }
  requests.splice(0);
  authCalls = 0;
  caller = ADMIN;
  return { batch, list };
}

async function main() {
  installStub();
  globalThis.fetch = fetchAll as typeof fetch;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.CRON_SECRET = CRON_SECRET;
  process.env.NEXT_PUBLIC_SITE_URL = "https://lms.stub";
  Object.assign(process.env, PLATFORM_ENV);
  const cron = await import("../../app/api/cron/mail-drain/route");
  const page = await import("../../app/api/notifications/outbox/drain/route");
  const postCron = async (headers: Record<string, string> = { "x-cron-secret": CRON_SECRET }) => {
    const res = await cron.POST(new Request("http://lms.stub/api/cron/mail-drain", { method: "POST", headers }));
    return { status: res.status, body: (await res.json()) as Row };
  };
  const postPage = async (body: unknown) => {
    const res = await page.POST(new Request("http://lms.stub/api/notifications/outbox/drain", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as Row };
  };
  try {
    await cronCases(postCron, postPage);
    await pageCases(postPage);
  } finally {
    removeStub();
  }
  finish();
}

type Post = (h?: Record<string, string>) => Promise<{ status: number; body: Row }>;
type PagePost = (b: unknown) => Promise<{ status: number; body: Row }>;

/* ------------------------------------------------------------- the scheduled route */

async function cronCases(postCron: Post, postPage: PagePost) {
  console.log("\nthe scheduled route: the cron secret");
  {
    await seed(4);
    const none = await postCron({});
    const wrong = await postCron({ "x-cron-secret": "not-the-secret" });
    eq("no header, or a wrong secret: 401, no call made, no heartbeat, nothing sent", [none.status, wrong.status, requests.length, sends().length, rowsOf().map((r) => r.status)], [401, 401, 0, 0, ["pending", "pending", "pending", "pending"]]);
    const saved = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    const unset = await postCron({ "x-cron-secret": "" });
    process.env.CRON_SECRET = saved;
    eq("no secret set on the server: 401 even for an empty header, no call made", [unset.status, requests.length], [401, 0]);
  }

  console.log("\nthe scheduled route: without migration 0118");
  {
    await seed(0, { outbox: "missing" });
    const r = await postCron();
    eq("200, ok, no_0118 true and every count 0", [r.status, r.body.ok, r.body.no_0118, ...["due", "sent", "failed", "left", "retried", "cancelled", "on_hold", "held", "alert", "failed_steps"].map((k) => r.body[k])], [200, true, true, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    eq("…left_complete true and progress false", [r.body.left_complete, r.body.progress], [true, false]);
    eq("…its keys, each a number or a boolean", [Object.keys(r.body).sort(), onlyNumbersAndBooleans(r.body)], [CRON_KEYS, []]);
    const hb = beats();
    const beat = hb.find((q) => q.method === "POST")?.body as Row | undefined;
    eq("…the heartbeat mail-drain, ok, written once with no read before it (a clean run carries nothing)", [hb.map((q) => q.method), beat?.name, beat?.last_status], [["POST"], "mail-drain", "ok"]);
  }

  console.log("\nthe scheduled route: its answer and its heartbeat");
  {
    await seed(6);
    const r = await postCron();
    eq("six waiting: 200, all six claimed and sent, nothing left, progress", [r.status, r.body.due, r.body.sent, r.body.failed, r.body.left, r.body.left_complete, r.body.progress, r.body.no_0118, r.body.held, r.body.alert], [200, 6, 6, 0, 0, true, true, false, 0, 0]);
    eq("…its keys exactly, each a number or a boolean", [Object.keys(r.body).sort(), onlyNumbersAndBooleans(r.body)], [CRON_KEYS, []]);
    eq("…progress, held and no_0118 at the answer's top level, as a boolean, a number and a boolean", [typeof r.body.progress, typeof r.body.held, typeof r.body.no_0118], ["boolean", "number", "boolean"]);
    eq("…the rows ended sent, through the organisation's own SMTP", [rowsOf().map((x) => x.status), tenantSends().length, platformSends().length], [Array(6).fill("sent"), 6, 0]);
    const beat = beats().find((q) => q.method === "POST")?.body as Row | undefined;
    const detail = (beat?.last_detail ?? {}) as Row;
    eq("…the heartbeat mail-drain, ok, with the builder's counts and none of the answer's own keys", [beat?.name, beat?.last_status, detail.v, detail.due, detail.sent, detail.left, ANSWER_ONLY.filter((k) => k in detail)], ["mail-drain", "ok", 1, 6, 6, 0, []]);
    const text = JSON.stringify(r.body) + JSON.stringify(detail);
    eq("…no organisation id and no address in the answer or the heartbeat", [text.includes(ORG), text.includes("@")], [false, false]);
  }

  console.log("\nthe scheduled route: at most one alert, the oldest, and only from this route");
  {
    const failingDue = (org: string, dueAgoMs: number): Row => ({ organization_id: org, state: "failing", state_changed_at: past(3_600_000), failed_recipients: [], last_error_code: "auth", alert_due_at: past(dueAgoMs), last_alert_at: null });
    const admins = [
      { organization_id: OTHER_ORG, user_id: "0c000000-0000-4000-8000-0000000000b1", role: "admin", status: "active" },
      { organization_id: THIRD_ORG, user_id: "0c000000-0000-4000-8000-0000000000c2", role: "admin", status: "active" },
    ];
    const world4 = async () => {
      await seed(4);
      world.members.push(...admins);
      world.profiles = { "0c000000-0000-4000-8000-0000000000b1": "admin-b@example.test", "0c000000-0000-4000-8000-0000000000c2": "admin-c@example.test" };
      world.otherOrgs.push({ id: THIRD_ORG, name: "Tenant C", slug: "tenant-c", deleted_at: null });
      world.otherStates = [failingDue(THIRD_ORG, 60_000), failingDue(OTHER_ORG, 120_000)];
    };
    await world4();
    const r = await postCron();
    const third = world.otherStates.find((s) => s.organization_id === THIRD_ORG);
    const other = world.otherStates.find((s) => s.organization_id === OTHER_ORG);
    // The administrators' addresses are on a reserved test domain, so the
    // platform sender writes its row as suppressed and sends nothing.
    eq("two alerts due: one call sends one, the oldest (its organisation's administrator only), and the other stays due",
      [r.status, r.body.alert, world.platformLog.map((x) => [x.organization_id, x.to_user_id]), other?.alert_due_at ?? null, typeof third?.alert_due_at],
      [200, 1, [[OTHER_ORG, "0c000000-0000-4000-8000-0000000000b1"]], null, "string"]);
    eq("…then the waiting mail, on the same call: four sent, progress", [r.body.sent, r.body.progress, tenantSends().length], [4, true, 4]);
    const before = third?.alert_due_at;
    requests.splice(0);
    await world4();
    const p = await postPage({ orgSlug: "tenant-a" });
    const thirdAfter = world.otherStates.find((s) => s.organization_id === THIRD_ORG);
    eq("the administrator's route with alerts due: it sends no alert and reads none (its mail is sent, the marks stay)",
      [p.status, p.body.sent_now, platformSends().length + world.platformLog.length, requests.filter((q) => q.table === "tenant_smtp_state" && q.query.get("order") === "alert_due_at.asc").length, typeof thirdAfter?.alert_due_at, typeof before],
      [200, 4, 0, 0, "string", "string"]);
  }

  console.log("\nthe scheduled route: a broken organisation is held, and the call is still clean");
  {
    await seed(6, { smtp: () => DEAD });
    const r = await postCron();
    const holds = rowsOf().map((x) => (typeof x.not_before === "string" ? Math.round((Date.parse(x.not_before) - Date.now()) / 60_000) : null));
    eq("nothing could leave: 200 and ok (a tenant's failed send is not the route's own failed step), held 1, nothing sent or failed, progress",
      [r.status, r.body.ok, r.body.held, r.body.sent, r.body.failed, r.body.progress, r.body.failed_steps], [200, true, 1, 0, 0, true, 0]);
    eq("…the organisation's waiting rows are on hold for 30 minutes, written in the claim's finish, and on_hold counts them",
      [rowsOf().every((x) => x.status === "pending"), holds.every((m) => m !== null && m >= 29 && m <= 30), r.body.on_hold, r.body.left], [true, true, 6, 0]);
    await seed(6, { smtp: () => DEAD });
    const p = await postPage({ orgSlug: "tenant-a" });
    eq("the administrator's route on the same broken organisation writes no hold, and reads no progress", [p.status, rowsOf().every((x) => x.not_before === null), p.body.progress], [200, true, false]);
  }
  {
    await seed(3, { smtp: () => REJECTED });
    const r = await postCron();
    eq("a recipient's refusal: 200 and ok, the rows counted failed", [r.status, r.body.ok, r.body.failed, r.body.sent, rowsOf().map((x) => x.status)], [200, true, 3, 0, ["failed", "failed", "failed"]]);
  }

  console.log("\nthe scheduled route: its own failed step");
  {
    await seed(4, { outboxFails: (what) => what === "claim" });
    world.heartbeat = { last_status: "ok", last_run_at: "2026-12-01T06:00:00.000Z", last_detail: { v: 1 } };
    const r = await postCron();
    const hb = beats();
    const detail = ((hb.find((q) => q.method === "POST")?.body as Row | undefined)?.last_detail ?? {}) as Row;
    eq("a claim that fails: 500, ok false, one failed step, nothing claimed", [r.status, r.body.ok, r.body.failed_steps, r.body.due, r.body.sent], [500, false, 1, 0, 0]);
    eq("…the numbers no claim answered are left out, and left_complete is false", ["left" in r.body, "on_hold" in r.body, r.body.left_complete], [false, false, false]);
    eq("…every value still a number or a boolean", onlyNumbersAndBooleans(r.body), []);
    eq("…the heartbeat: its own row read for the carry, then written as error with the step's word and the last success",
      [hb.map((q) => q.method), (hb.find((q) => q.method === "POST")?.body as Row | undefined)?.last_status, detail.errors, detail.last_ok_at], [["GET", "POST"], "error", { queue: 1 }, "2026-12-01T06:00:00.000Z"]);
  }
}

/* ------------------------------------------------------------- the administrator's route */

async function pageCases(postPage: PagePost) {
  console.log("\nthe administrator's route: the guard");
  const refusedWithNoClaim = async (label: string, body: unknown, want: number, setUp: () => void) => {
    await seed(3);
    setUp();
    const r = await postPage(body);
    eq(`${label}: ${want}, no claim, nothing sent`, [r.status, claimCalls().length, sends().length, rowsOf().map((x) => x.status)], [want, 0, 0, ["pending", "pending", "pending"]]);
    return r;
  };
  await refusedWithNoClaim("no orgSlug", {}, 400, () => {});
  await refusedWithNoClaim("signed out", { orgSlug: "tenant-a" }, 401, () => { caller = null; });
  const signedOutBad = await refusedWithNoClaim("signed out, with a batchId that is not a uuid (the guard first)", { orgSlug: "tenant-a", batchId: "not-a-uuid" }, 401, () => { caller = null; });
  eq("…its answer names no batch", JSON.stringify(signedOutBad.body).includes("batchId"), false);
  await refusedWithNoClaim("an organisation that does not exist", { orgSlug: "no-such-org" }, 404, () => {});
  await refusedWithNoClaim("a membership that is not active", { orgSlug: "tenant-a" }, 404, () => { world.members[0] = adminOf("admin", "inactive"); });
  await refusedWithNoClaim("an administrator of another organisation", { orgSlug: "tenant-a" }, 404, () => { world.members[0] = adminOf("admin", "active", OTHER_ORG); });
  await refusedWithNoClaim("a deleted organisation", { orgSlug: "tenant-a" }, 404, () => { (world.org as Row).deleted_at = past(60_000); });
  for (const role of ["user", "data_analyst", "member"]) {
    await refusedWithNoClaim(`the role ${role}`, { orgSlug: "tenant-a" }, 403, () => { world.members[0] = adminOf(role); });
  }
  await refusedWithNoClaim("the membership cannot be read", { orgSlug: "tenant-a" }, 503, () => { world.membersFail = true; });
  await refusedWithNoClaim("the organisation cannot be read", { orgSlug: "tenant-a" }, 503, () => { world.org = "fail"; });
  for (const bad of ["not-a-uuid", 42, "", "0c000000-0000-4000-8000-0000000000a0x"]) {
    await refusedWithNoClaim(`a batchId that is not a uuid (${JSON.stringify(bad)})`, { orgSlug: "tenant-a", batchId: bad }, 400, () => {});
  }
  for (const role of ["owner", "super_owner", "admin"]) {
    await seed(2);
    world.members[0] = adminOf(role);
    const r = await postPage({ orgSlug: "tenant-a" });
    eq(`the role ${role}: 200, its organisation's mail sent`, [r.status, r.body.sent_now], [200, 2]);
  }

  console.log("\nthe administrator's route: its answer, and done");
  {
    const { batch } = await seed(20);
    const first = await postPage({ orgSlug: "tenant-a", batchId: batch });
    const b1 = first.body.batch as Row;
    eq("twenty waiting: twelve to sixteen sent now, the batch's numbers add up, not done, progress",
      [first.status, (first.body.sent_now as number) >= 12 && (first.body.sent_now as number) <= 16, b1.total, (b1.sent as number) + (b1.waiting as number), b1.sent === first.body.sent_now, first.body.org_waiting === b1.waiting, first.body.done, first.body.progress, first.body.not_ready],
      [200, true, 20, 20, true, true, false, true, null]);
    eq("…its keys exactly", Object.keys(first.body).sort(), ["batch", "done", "not_ready", "org_waiting", "progress", "sent_now"]);
    eq("…the batch's keys exactly, each a number", [Object.keys(b1).sort(), Object.values(b1).every((v) => typeof v === "number")], [["failed", "not_confirmed", "not_sent", "sent", "total", "waiting"], true]);
    const second = await postPage({ orgSlug: "tenant-a", batchId: batch });
    eq("…the next call sends the rest: done, the batch all sent, nothing waiting", [second.body.done, second.body.batch, second.body.org_waiting, (first.body.sent_now as number) + (second.body.sent_now as number)], [true, { total: 20, sent: 20, failed: 0, not_confirmed: 0, waiting: 0, not_sent: 0 }, 0, 20]);
    const third = await postPage({ orgSlug: "tenant-a" });
    eq("…a call with nothing left and no batch named: done, no progress, no batch in the answer", [third.body.done, third.body.progress, third.body.sent_now, "batch" in third.body, third.body.org_waiting], [true, false, 0, false, 0]);
  }

  console.log("\nthe administrator's route: the batch's numbers, read with the caller's organisation");
  {
    // OTHER_ORG's batch of three, and ORG's of two.
    const { batch: theirs } = await seed(3, {}, OTHER_ORG, "e");
    const ours = newBatchId();
    const mine = learners(2, "f");
    world.members.push(...membersOf(mine));
    const run = await openRun({ organizationId: ORG, budget: unboundedBudget() });
    await queueMail(run, mine.map((p) => ({ event: "asset_assignment" as const, to: { user_id: p.id, email: p.email }, context: {}, key: batchKey(ours, p.id) })), { batchId: ours });
    requests.splice(0);
    const r = await postPage({ orgSlug: "tenant-a", batchId: theirs, organizationId: OTHER_ORG });
    const orgs = [...claimCalls(), ...summaryCalls()].map((q) => (q.body as Row).p_org);
    eq("another organisation's batch id: read with the caller's organisation, it is an empty batch, and done",
      [r.status, r.body.batch, r.body.done], [200, { total: 0, sent: 0, failed: 0, not_confirmed: 0, waiting: 0, not_sent: 0 }, true]);
    eq("…every claim and every read named the caller's organisation (from the membership, never the body)", [orgs.length >= 3, orgs.every((o) => o === ORG)], [true, true]);
    eq("…the batch read named that batch id with it", summaryCalls().map((q) => [(q.body as Row).p_org, (q.body as Row).p_batch]), [[ORG, null], [ORG, theirs]]);
    eq("…the caller's own mail went; the other organisation's rows were not touched", [r.body.sent_now, rowsOf(ORG).map((x) => x.status), rowsOf(OTHER_ORG).map((x) => x.status)], [2, ["sent", "sent"], ["pending", "pending", "pending"]]);
  }

  console.log("\nthe administrator's route: not ready, a failed read, and without 0118");
  {
    await seed(2);
    world.settings = { ...SMTP_SETTINGS, email_paused: true };
    const paused = await postPage({ orgSlug: "tenant-a" });
    eq("paused after the mail was queued: not_ready paused (the waiting mail ends cancelled, as the list's rules say)", [paused.status, paused.body.not_ready, paused.body.sent_now, rowsOf().map((x) => x.status)], [200, "paused", 0, ["cancelled", "cancelled"]]);
    await seed(2, { sent24h: 337 });
    const limit = await postPage({ orgSlug: "tenant-a" });
    eq("at its daily limit: not_ready daily_limit, nothing sent, the mail waits, not done", [limit.body.not_ready, limit.body.sent_now, limit.body.org_waiting, limit.body.done], ["daily_limit", 0, 2, false]);
  }
  {
    const { batch } = await seed(2, { outboxFails: (what) => what === "summary" });
    const r = await postPage({ orgSlug: "tenant-a", batchId: batch });
    eq("the numbers cannot be read after the drain: 200, the mail sent, org_waiting and batch null, never done", [r.status, r.body.sent_now, r.body.org_waiting, r.body.batch, r.body.done], [200, 2, null, null, false]);
  }
  {
    await seed(0, { outbox: "missing" });
    const named = await postPage({ orgSlug: "tenant-a", batchId: newBatchId() });
    const bare = await postPage({ orgSlug: "tenant-a" });
    eq("without migration 0118: 200, nothing sent, nothing waiting, an empty batch, no progress, done",
      [named.status, named.body.sent_now, named.body.org_waiting, named.body.batch, named.body.progress, named.body.done, named.body.not_ready],
      [200, 0, 0, { total: 0, sent: 0, failed: 0, not_confirmed: 0, waiting: 0, not_sent: 0 }, false, true, null]);
    eq("…and with no batch named: no batch in the answer, done", ["batch" in bare.body, bare.body.done, summaryCalls().length], [false, true, 0]);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
