/**
 * ADR 0024, section F (steps 33 and 36) on staging: points are paid once a
 * course, and each product keeps its own record of what was reached in it.
 * One cmi5 course C, launched and finished through the app's own routes; each
 * case reads xp_events back and compares the learner's whole ledger, so a row
 * too many fails it as well as a row too few.
 *
 *   (r1) C at 0.95 in the Library: the completion's and the high score's
 *        points, the pass marker, and the Library's three event rows.
 *   (r2) C at 1.0 in path P: the perfect score's points only, and P's three
 *        event rows.
 *   (r3) C at 1.0 in path Q: Q's three event rows, and no points.
 *   (r4) granted retakes in the Library, after a first attempt at 0.95: one at
 *        1.0 pays the perfect score; two more, at 0.95 and at 1.0, add nothing.
 *   (r5) C on a journey day: no row of any kind.
 *   (r6) an admin's Preview of C: no row of any kind.
 *   (r7) C with the organisation's gamification off: no row of any kind.
 *
 * An event row is a 0-point row with event_only true, one a rule and a
 * context. The pass marker (0084) is also 0 points, but it is a paid key: one
 * a course. The day's points and the streak are no course's (course_id null),
 * so they are left out of the comparison; (r5) to (r7) allow none of them
 * either.
 *
 * The ledger is append-only, so every run makes its own organisation, course
 * and learners, a fresh learner for each group of cases. The grants are
 * fixture rows. No leaderboard is read here: its views change with 0109.
 *
 * Needs 0107 on the database (the seed fails without it) and an app that
 * carries phase 3, with PRODUCT_JOURNEYS on for (r5). It is in neither list
 * of scripts/lifecycle-nightly.sh until it has had one green run by hand.
 *
 *   npx playwright test --config=playwright.lifecycle.config.ts 70-rewards
 */
import { test, expect, type APIRequestContext, type BrowserContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { addMember, createAuthUser, createOrg, rand, svc } from "./data";
import { assignCourse, authedContext, courseHandle, grantDecidedAfter } from "./helpers";
import { authTokenFor, cmi5Zip, has0107, uploadNew, VERB, XAPI_HEADERS } from "./p0-helpers";
import { todayStr } from "../../../lib/journey/journey";

type User = { id: string; email: string; password: string };
type Att = {
  id: string;
  status: string;
  completion_status: string;
  success_status: string;
  is_revision: boolean | null;
  context_key: string | null;
  settle_sig: string | null;
  side_effects_sig: string | null;
  side_effects_at: string | null;
};
const ATT_COLUMNS = "id, status, completion_status, success_status, is_revision, context_key, settle_sig, side_effects_sig, side_effects_at";
const AU = "https://qa.bot/cmi5/au1";

// ── launch and finish (spec 68's, on its own rows) ──────────────────────────
async function attemptsOf(userId: string): Promise<Att[]> {
  const { data, error } = await svc().from("course_attempts").select(ATT_COLUMNS).eq("user_id", userId).order("started_at");
  expect(error, `attempts read: ${error?.message}`).toBeNull();
  return (data ?? []) as unknown as Att[];
}

/** Launches and returns the one attempt the launch opened, which must be a new, official one in that context. */
async function opened(req: APIRequestContext, u: User, url: string, contextKey: string): Promise<string> {
  const before = new Set((await attemptsOf(u.id)).map((r) => r.id));
  const res = await req.get(url, { maxRedirects: 0, timeout: 120_000 });
  expect(res.status(), `${url}: served (location ${res.headers()["location"] ?? "none"})`).toBe(200);
  expect(await res.text(), `${url}: the launch renders the course iframe`).toMatch(/<iframe[^>]+src="/);
  const fresh = (await attemptsOf(u.id)).filter((r) => !before.has(r.id));
  expect(fresh.map((r) => [r.context_key, r.is_revision === true, r.status]), `${url}: one new row in its own context`).toEqual([
    [contextKey, false, "in_progress"],
  ]);
  return fresh[0].id;
}

/** The AU's own passed result, on the attempt's launch token; the row must have taken it. */
async function pass(req: APIRequestContext, u: User, attemptId: string, scaled: number) {
  const auth = await authTokenFor(req, attemptId);
  const statement = (verb: string, extra: Record<string, unknown> = {}) => ({
    id: randomUUID(),
    actor: { objectType: "Agent", name: u.email, account: { homePage: "https://qa.bot", name: u.id } },
    verb: { id: VERB(verb) },
    object: { objectType: "Activity", id: AU },
    context: { registration: attemptId },
    ...extra,
  });
  const res = await req.post("/api/xapi/statements", {
    headers: { ...XAPI_HEADERS, Authorization: auth },
    data: [
      statement("initialized"),
      statement("completed", { result: { completion: true } }),
      statement("passed", { result: { success: true, score: { scaled } } }),
    ],
  });
  expect(res.status(), await res.text()).toBe(200);
  const row = await attempt(u, attemptId);
  expect([row.completion_status, row.success_status], "the attempt is complete and passed").toEqual(["completed", "passed"]);
}

async function attempt(u: User, id: string): Promise<Att> {
  const row = (await attemptsOf(u.id)).find((r) => r.id === id);
  expect(row, `attempt ${id} is read back`).toBeTruthy();
  return row!;
}

/** The completion writer ran on the row: without this, "no points" could mean that nothing was tried. */
async function expectWritten(u: User, id: string) {
  const row = await attempt(u, id);
  expect([row.side_effects_at !== null, row.side_effects_sig === row.settle_sig], "the completion writer ran on this row").toEqual([true, true]);
}

// ── the ledger ──────────────────────────────────────────────────────────────
type Rule = "course_completed" | "course_passed" | "high_score" | "perfect_score";
type XpRow = {
  rule: string;
  xp: number;
  event_only: boolean;
  course_id: string | null;
  attempt_id: string | null;
  context_kind: string | null;
  context_key: string | null;
};
/** Where a row was earned: the attempt and its context. */
type Place = { attempt: string; key: string };

async function xpRows(userId: string): Promise<XpRow[]> {
  const { data, error } = await svc()
    .from("xp_events")
    .select("rule, xp, event_only, course_id, attempt_id, context_kind, context_key")
    .eq("user_id", userId);
  expect(error, `xp read: ${error?.message}`).toBeNull();
  return (data ?? []) as XpRow[];
}

const line = (rule: string, xp: number, eventOnly: boolean, at: Place) =>
  `${rule} | ${eventOnly ? "event" : "paid key"} | ${xp} | ${at.key} | ${at.attempt}`;
/** The row of a paid key (one a course); the pass marker's is 0 points. */
const paid = (rule: Rule, xp: number, at: Place) => line(rule, xp, false, at);
/** The three event rows a passed result with that tier leaves in its context. */
const events = (tier: "high_score" | "perfect_score", at: Place) =>
  (["course_completed", "course_passed", tier] as const).map((rule) => line(rule, 0, true, at));

/** The learner's whole ledger for the course is exactly `want`, in any order. */
async function expectLedger(userId: string, courseId: string, want: string[], what: string) {
  const rows = await xpRows(userId);
  const daily = rows.filter((r) => r.course_id === null);
  expect(daily.filter((r) => r.rule !== "daily_activity"), `${what}: beside the course, only the day's points`).toEqual([]);
  const got = rows.filter((r) => r.course_id !== null);
  expect(got.filter((r) => r.course_id !== courseId), `${what}: no other course`).toEqual([]);
  expect(got.filter((r) => r.context_kind !== r.context_key?.split(":")[0]), `${what}: each row's kind is its key's`).toEqual([]);
  expect(
    got.map((r) => line(r.rule, r.xp, r.event_only, { attempt: r.attempt_id ?? "none", key: r.context_key ?? "none" })).sort(),
    what
  ).toEqual([...want].sort());
}

// ── fixtures (service role) ─────────────────────────────────────────────────
async function newLearner(orgId: string, name: string): Promise<User> {
  const u = (await createAuthUser({ profile: { first_name: "Rewards", last_name: name, must_change_password: false } })) as User;
  await addMember({ organizationId: orgId, userId: u.id, role: "user" });
  return u;
}

/** A private one-step path on the course, with one learner on it. */
async function pathFor(orgId: string, name: string, courseId: string, userId: string): Promise<string> {
  const db = svc();
  const { data, error } = await db
    .from("learning_paths")
    .insert({ organization_id: orgId, name, slug: `qa-rewards-${rand(6)}`, sequence_mode: "strict", visibility: "private", is_active: true })
    .select("id")
    .single();
  expect(error, `path ${name}: ${error?.message}`).toBeNull();
  const pathId = (data as { id: string }).id;
  const { error: stepError } = await db.from("learning_path_courses").insert({ path_id: pathId, course_id: courseId, step_number: 1 });
  expect(stepError, `path ${name}, step: ${stepError?.message}`).toBeNull();
  const { error: assignError } = await db
    .from("learning_path_assignments")
    .insert({ organization_id: orgId, path_id: pathId, assignee_type: "user", user_id: userId });
  expect(assignError, `path ${name}, assignment: ${assignError?.message}`).toBeNull();
  return pathId;
}

/** A one-day journey on the course, open today, with one learner on it (spec 68's oneDayJourney). */
async function journeyFor(orgId: string, courseId: string, userId: string): Promise<{ enrolment: string; dayId: string }> {
  const db = svc();
  const day = { course_id: courseId, mission_title: "Rewards mission" };
  const { data: program, error: programError } = await db
    .from("journey_programs")
    .insert({ organization_id: orgId, name: "Rewards Journey", days_total: 1, count_sundays: true })
    .select("id")
    .single();
  expect(programError, `program: ${programError?.message}`).toBeNull();
  const programId = (program as { id: string }).id;
  const { data: dayRow, error: dayError } = await db
    .from("journey_days")
    .insert({ program_id: programId, organization_id: orgId, day_number: 1, ...day })
    .select("id")
    .single();
  expect(dayError, `journey day: ${dayError?.message}`).toBeNull();
  const dayId = (dayRow as { id: string }).id;
  const { data: version, error: versionError } = await db
    .from("journey_versions")
    .insert({
      program_id: programId,
      organization_id: orgId,
      version_number: 1,
      name: "Rewards Journey",
      days_total: 1,
      count_sundays: true,
      completion_title: "Yoddha",
      days: [{ day: 1, ...day }],
      day_ids: { "1": dayId },
      day_ids_source: "editor",
    })
    .select("id")
    .single();
  expect(versionError, `journey version: ${versionError?.message}`).toBeNull();
  const versionId = (version as { id: string }).id;
  const { error: currentError } = await db.from("journey_programs").update({ current_version_id: versionId }).eq("id", programId);
  expect(currentError, `current journey version: ${currentError?.message}`).toBeNull();
  const { data: enrolment, error: enrolError } = await db
    .from("journey_enrollments")
    .insert({ program_id: programId, version_id: versionId, organization_id: orgId, user_id: userId, start_date: todayStr(), status: "active" })
    .select("id")
    .single();
  expect(enrolError, `journey enrolment: ${enrolError?.message}`).toBeNull();
  return { enrolment: (enrolment as { id: string }).id, dayId };
}

/** An approved, unused grant of one Library retake over a result that stands, decided after that attempt. */
async function grantRetake(o: { orgId: string; courseId: string; userId: string; decidedBy: string; after: string }) {
  const { error } = await svc().from("attempt_requests").insert({
    organization_id: o.orgId,
    course_id: o.courseId,
    user_id: o.userId,
    status: "approved",
    source: "bulk",
    decided_by: o.decidedBy,
    decided_at: await grantDecidedAfter(o.after),
    context_kind: "individual",
    override_confirmed: true,
  });
  expect(error, `grant: ${error?.message}`).toBeNull();
}

test.describe.serial("ADR 0024 section F — points once a course, one event row a context", () => {
  type Who = "products" | "retakes" | "journey" | "off";
  const s: {
    org?: { id: string; slug: string };
    admin?: User;
    adminCtx?: BrowserContext;
    /** C: the one course of every case. */
    c?: string;
    p?: string;
    q?: string;
    journey?: { enrolment: string; dayId: string };
    users: Partial<Record<Who, User>>;
    ctx: Partial<Record<Who, BrowserContext>>;
    /** The organisation's own amounts, read back in the seed. */
    xp?: { completion: number; high: number; perfect: number };
    /** What the learner of (r1) to (r3) holds so far. */
    ledger: string[];
  } = { users: {}, ctx: {}, ledger: [] };
  const url = (q = "") => `/${s.org!.slug}/courses/${s.c}/launch${q}`;

  test.afterAll(async () => {
    for (const c of Object.values(s.ctx)) await c?.close().catch(() => {});
    await s.adminCtx?.close().catch(() => {});
  });

  test("seed: a cmi5 course C; four learners: one on C, path P and path Q, one for retakes, one on a journey only, one for gamification off", async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    expect(await has0107(), "0107 is not applied on this database: the event rows are its own").toBe(true);
    const org = await createOrg({ name: "Lifecycle Rewards" });
    s.org = org;
    s.admin = (await createAuthUser({ profile: { first_name: "Rewards", last_name: "Admin", must_change_password: false } })) as User;
    await addMember({ organizationId: org.id, userId: s.admin.id, role: "admin" });
    s.adminCtx = await authedContext(browser, baseURL!, s.admin.email, s.admin.password);
    const areq = s.adminCtx.request;

    const zip = await cmi5Zip({ courseId: `urn:qa:rewards:${rand(6)}`, title: "QA Rewards C" });
    const up = await uploadNew(areq, org.slug, "rewards.zip", zip);
    expect(up.ok(), `upload → ${up.status()}: ${await up.text()}`).toBeTruthy();
    s.c = (await up.json()).courseId as string;
    expect((await courseHandle(s.c)).versionId, "C has a current version").toBeTruthy();

    for (const who of ["products", "retakes", "journey", "off"] as const) {
      const u = await newLearner(org.id, who);
      s.users[who] = u;
      if (who !== "journey") await assignCourse(areq, org.slug, s.c, u.id);
      s.ctx[who] = await authedContext(browser, baseURL!, u.email, u.password);
    }
    s.p = await pathFor(org.id, "Rewards P", s.c, s.users.products!.id);
    s.q = await pathFor(org.id, "Rewards Q", s.c, s.users.products!.id);
    s.journey = await journeyFor(org.id, s.c, s.users.journey!.id);

    // The amounts are the organisation's own; no daily limit, so none can hide a payment that should not be there.
    const { data, error } = await svc()
      .from("gamification_settings")
      .upsert({ organization_id: org.id, enabled: true, daily_xp_cap: 0 }, { onConflict: "organization_id" })
      .select("xp_course_completion, xp_high_score_bonus, xp_perfect_score_bonus")
      .single();
    expect(error, `gamification settings: ${error?.message}`).toBeNull();
    const set = data as { xp_course_completion: number; xp_high_score_bonus: number; xp_perfect_score_bonus: number };
    s.xp = { completion: set.xp_course_completion, high: set.xp_high_score_bonus, perfect: set.xp_perfect_score_bonus };
    expect(Math.min(...Object.values(s.xp)), "each of the three is worth something").toBeGreaterThan(0);
  });

  test("(r1) the Library at 0.95: the completion and the high score are paid, and the Library's event rows are written", async () => {
    test.setTimeout(300_000);
    const u = s.users.products!;
    const req = s.ctx.products!.request;
    const at = { key: "individual", attempt: await opened(req, u, url(), "individual") };
    await pass(req, u, at.attempt, 0.95);
    await expectWritten(u, at.attempt);
    s.ledger = [
      paid("course_completed", s.xp!.completion, at),
      paid("course_passed", 0, at),
      paid("high_score", s.xp!.high, at),
      ...events("high_score", at),
    ];
    await expectLedger(u.id, s.c!, s.ledger, "after the Library");
  });

  test("(r2) path P at 1.0: the perfect score is paid, the completion is not paid again, and P has its own event rows", async () => {
    test.setTimeout(300_000);
    const u = s.users.products!;
    const req = s.ctx.products!.request;
    const key = `path:${s.p}`;
    const at = { key, attempt: await opened(req, u, url(`?lp=${s.p}`), key) };
    await pass(req, u, at.attempt, 1);
    await expectWritten(u, at.attempt);
    s.ledger = [...s.ledger, paid("perfect_score", s.xp!.perfect, at), ...events("perfect_score", at)];
    await expectLedger(u.id, s.c!, s.ledger, "after path P");
  });

  test("(r3) path Q at 1.0: Q's event rows, and no points", async () => {
    test.setTimeout(300_000);
    const u = s.users.products!;
    const req = s.ctx.products!.request;
    const key = `path:${s.q}`;
    const at = { key, attempt: await opened(req, u, url(`?lp=${s.q}`), key) };
    await pass(req, u, at.attempt, 1);
    await expectWritten(u, at.attempt);
    s.ledger = [...s.ledger, ...events("perfect_score", at)];
    await expectLedger(u.id, s.c!, s.ledger, "after path Q");
  });

  test("(r4) granted retakes: one at 1.0 pays the tier not yet earned; two more, at 0.95 and at 1.0, add nothing", async () => {
    test.setTimeout(600_000);
    const u = s.users.retakes!;
    const req = s.ctx.retakes!.request;
    const first = { key: "individual", attempt: await opened(req, u, url(), "individual") };
    await pass(req, u, first.attempt, 0.95);
    let ledger = [
      paid("course_completed", s.xp!.completion, first),
      paid("course_passed", 0, first),
      paid("high_score", s.xp!.high, first),
      ...events("high_score", first),
    ];
    await expectLedger(u.id, s.c!, ledger, "after the first attempt");

    let last = first.attempt;
    for (const [n, scaled] of [1, 0.95, 1].entries()) {
      await grantRetake({ orgId: s.org!.id, courseId: s.c!, userId: u.id, decidedBy: s.admin!.id, after: last });
      last = await opened(req, u, url(), "individual");
      await pass(req, u, last, scaled);
      await expectWritten(u, last);
      if (n === 0) {
        // The completion and the pass were already recorded in this context: only the new tier is, once paid and once as an event.
        const at = { key: "individual", attempt: last };
        ledger = [...ledger, paid("perfect_score", s.xp!.perfect, at), line("perfect_score", 0, true, at)];
      }
      await expectLedger(u.id, s.c!, ledger, `after retake ${n + 1}, at ${scaled}`);
    }
  });

  test("(r5) a journey day at 1.0: the day is credited and no row is written", async () => {
    test.setTimeout(300_000);
    const u = s.users.journey!;
    const req = s.ctx.journey!.request;
    const { enrolment, dayId } = s.journey!;
    const att = await opened(req, u, url(`?journey=${enrolment}&day=${dayId}`), `journey:${enrolment}:${dayId}`);
    await pass(req, u, att, 1);
    await expectWritten(u, att);
    const { data, error } = await svc().from("journey_day_progress").select("day_id").eq("enrollment_id", enrolment);
    expect(error, `day progress read: ${error?.message}`).toBeNull();
    expect((data ?? []).map((r) => (r as { day_id: string }).day_id), "the day is credited").toEqual([dayId]);
    expect(await xpRows(u.id), "no row, the day's points included").toEqual([]);
  });

  test("(r6) an admin's Preview at 1.0: the row takes its result and no row is written", async () => {
    test.setTimeout(300_000);
    const u = s.admin!;
    const req = s.adminCtx!.request;
    const before = (await attemptsOf(u.id)).length;
    const res = await req.get(url("?mode=preview"), { maxRedirects: 0, timeout: 120_000 });
    expect(res.status(), "the Preview is served").toBe(200);
    await res.text();
    const rows = await attemptsOf(u.id);
    expect([before, rows.length], "one row, the preview's").toEqual([0, 1]);
    expect(rows[0].context_key, "a preview's context").toMatch(/^preview/);
    await pass(req, u, rows[0].id, 1);
    expect(await xpRows(u.id), "no row, the day's points included").toEqual([]);
  });

  test("(r7) gamification off: the completion is recorded and no row is written", async () => {
    test.setTimeout(300_000);
    const u = s.users.off!;
    const req = s.ctx.off!.request;
    const enabled = async (on: boolean) => {
      const { data, error } = await svc().from("gamification_settings").update({ enabled: on }).eq("organization_id", s.org!.id).select("enabled");
      expect([error?.message ?? null, data], `gamification ${on ? "on" : "off"}`).toEqual([null, [{ enabled: on }]]);
    };
    await enabled(false);
    try {
      const att = await opened(req, u, url(), "individual");
      await pass(req, u, att, 1);
      await expectWritten(u, att);
      expect(await xpRows(u.id), "no row, the day's points included").toEqual([]);
    } finally {
      await enabled(true);
    }
  });
});
