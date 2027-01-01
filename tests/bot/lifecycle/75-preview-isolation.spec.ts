/**
 * ADR 0024, spec 75: course previews stay apart from every official record,
 * and only an admin deletes them (steps 64, 80 to 85 and 99; ADR 0033's table
 * of the cases that come first).
 *
 * Three blocks, each with its own lifecycle organisation: a failed case skips
 * the rest of its own block only.
 *
 *   isolation        three staff roles Preview a course with the learning
 *                    record store's forwarding on: the score shows in Preview
 *                    Reports and nothing official is written; the same three
 *                    press Start (a real attempt, which does write, so the
 *                    first half measures something); a colleague's Learner
 *                    Analytics and Report Card pages read the same before and
 *                    after previews; restarts and a Preview launch over open
 *                    preview rows queue nothing for the store
 *   manual delete    step 99 in the browser and on the route: the summary, the
 *                    cancel, one preview, one course's, one tester's, the
 *                    organisation's; a changed selection; the history and its
 *                    ids; previews kept for review; by-role rows, which are
 *                    never deleted; old rows, which no schedule deletes; who
 *                    may not delete; another organisation's ids, which
 *                    select nothing
 *   product deletes  step 85: the course, path and language deletes over
 *                    preview data, a learner attempt, a preview kept for
 *                    review and a by-role row, and by a non-admin
 *
 * Not here, because no test run exists yet: every case of a path or journey
 * test run, the journey program's deletes, and a by-role row with an old path
 * tag (tests/unit/attempt-insert-sites.test.ts refuses such a seed). The path
 * cases below seed their run rows; that a real test run writes the same rows
 * is not shown by them. The completion webhook is read by its latch on the
 * attempt row: the organisation has no webhook address, so none is sent.
 *
 * Needs, beside the suite's own settings: 0107 on the database; the cron
 * secret of the app under test (LIFECYCLE_CRON_SECRET, else CRON_SECRET) for
 * the nightly refresh; IMPERSONATION_SECRET on the app for the last case of
 * the second block. Not in the nightly's lists until a hand run is green.
 */
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { test, expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { addMember, createAuthUser, createOrg, markPlatformOwner, rand, svc } from "./data";
import { assignCourse, authedContext, courseHandle, GUARDIAN_ROUTE_TIMEOUT_MS } from "./helpers";
import { authTokenFor, cmi5Zip, fixtureAttemptContext, has0107, sessionClient, uploadNew, VERB, XAPI_HEADERS, zipFile } from "./p0-helpers";

type User = { id: string; email: string; password: string };
type Role = "admin" | "super_owner" | "data_analyst" | "user";
type Row = Record<string, unknown>;
type Course = { id: string; v: string; urn: string };
type World<K extends string> = { org: { id: string; slug: string }; users: Record<K, User>; ctx: Record<K, BrowserContext> };

const AU = "https://qa.bot/cmi5/au1";
const PAGE_TIMEOUT = 120_000;
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const sorted = (ids: string[]) => [...ids].sort();

// ── seeding ─────────────────────────────────────────────────────────────────
async function world<K extends string>(browser: Browser, baseURL: string, name: string, roles: Record<K, Role>): Promise<World<K>> {
  expect(await has0107(), "0107 is not applied on this database: spec 75 needs it").toBe(true);
  const org = await createOrg({ name });
  const users = {} as Record<K, User>;
  const ctx = {} as Record<K, BrowserContext>;
  for (const key of Object.keys(roles) as K[]) {
    const u = (await createAuthUser({ profile: { first_name: "Preview", last_name: key, must_change_password: false } })) as User;
    await addMember({ organizationId: org.id, userId: u.id, role: roles[key] });
    users[key] = u;
    ctx[key] = await authedContext(browser, baseURL, u.email, u.password);
  }
  return { org, users, ctx };
}

async function closeAll(ctx: Record<string, BrowserContext> | undefined) {
  for (const c of Object.values(ctx ?? {})) await c.close().catch(() => {});
}

async function upload(req: APIRequestContext, slug: string, title: string): Promise<Course> {
  const urn = `urn:qa:preview:${rand(8)}`;
  const r = await uploadNew(req, slug, "course.zip", await cmi5Zip({ courseId: urn, title }));
  expect(r.ok(), `upload ${title} → ${r.status()}: ${await r.text()}`).toBeTruthy();
  const id = (await r.json()).courseId as string;
  return { id, v: (await courseHandle(id)).versionId, urn };
}

async function packageOf(courseId: string): Promise<string> {
  const { data, error } = await svc().from("course_packages").select("id").eq("course_id", courseId).single();
  expect(error, `package read: ${error?.message}`).toBeNull();
  return (data as { id: string }).id;
}

const inserted = ({ data, error }: { data: unknown; error: { message: string } | null }, what: string): string => {
  expect(error, `${what}: ${error?.message}`).toBeNull();
  return (data as { id: string }).id;
};

type Seed = { orgId: string; userId: string; v: string; at?: string };

/** A finished course preview, as the launch and the runtime leave one. */
async function seedPreview({ orgId, userId, v, at = daysAgo(1) }: Seed): Promise<string> {
  const row = await svc()
    .from("course_attempts")
    .insert({
      organization_id: orgId,
      user_id: userId,
      course_version_id: v,
      status: "passed",
      completion_status: "completed",
      success_status: "passed",
      score: 0.9,
      cmi_data: {},
      started_at: at,
      completed_at: at,
      last_activity_at: at,
      is_preview: true,
      launch_mode: "Normal",
      context_kind: "preview",
      preview_kind: "course",
    })
    .select("id")
    .single();
  return inserted(row, "preview seed");
}

/** A path test run with one finished step: the run row and its attempt (0107's shape). */
async function seedPathRun({ orgId, userId, v, pathId, at = daysAgo(1) }: Seed & { pathId: string }): Promise<{ run: string; attempt: string }> {
  const run = await seedRun({ orgId, userId, pathId, at });
  const row = await svc()
    .from("course_attempts")
    .insert({
      organization_id: orgId,
      user_id: userId,
      course_version_id: v,
      status: "passed",
      completion_status: "completed",
      success_status: "passed",
      score: 0.9,
      cmi_data: {},
      started_at: at,
      completed_at: at,
      last_activity_at: at,
      is_preview: true,
      launch_mode: "Normal",
      context_kind: "preview",
      preview_kind: "path_run",
      preview_run_id: run,
    })
    .select("id")
    .single();
  return { run, attempt: inserted(row, "path run step seed") };
}

async function seedRun({ orgId, userId, pathId, at }: { orgId: string; userId: string; pathId: string; at: string }): Promise<string> {
  const row = await svc()
    .from("preview_runs")
    .insert({ organization_id: orgId, user_id: userId, kind: "path", learning_path_id: pathId, created_at: at })
    .select("id")
    .single();
  return inserted(row, "run seed");
}

/** An earlier staff attempt, flagged by role (reading R26). */
async function seedByRole({ orgId, userId, v, at = daysAgo(1) }: Seed, open = false): Promise<string> {
  const row = await svc()
    .from("course_attempts")
    .insert({
      organization_id: orgId,
      user_id: userId,
      course_version_id: v,
      status: open ? "in_progress" : "passed",
      completion_status: open ? "in_progress" : "completed",
      success_status: open ? "unknown" : "passed",
      score: open ? null : 0.8,
      cmi_data: {},
      started_at: at,
      completed_at: open ? null : at,
      last_activity_at: at,
      ...fixtureAttemptContext({ is_preview: true }),
    })
    .select("id")
    .single();
  return inserted(row, "by-role seed");
}

/** A real attempt, in the Individual context or in a path's. */
async function seedReal({ orgId, userId, v, at = daysAgo(1) }: Seed, o: { open?: boolean; pathId?: string } = {}): Promise<string> {
  const base = {
    organization_id: orgId,
    user_id: userId,
    course_version_id: v,
    status: o.open ? "in_progress" : "passed",
    completion_status: o.open ? "in_progress" : "completed",
    success_status: o.open ? "unknown" : "passed",
    score: o.open ? null : 0.8,
    cmi_data: {},
    started_at: at,
    completed_at: o.open ? null : at,
    last_activity_at: at,
  };
  const row = await svc()
    .from("course_attempts")
    .insert({ ...base, ...fixtureAttemptContext({ learning_path_id: o.pathId }) })
    .select("id")
    .single();
  return inserted(row, "attempt seed");
}

/** An official row that points at a preview: the delete function keeps such a preview for review. */
async function pointAt(orgId: string, userId: string, attemptId: string) {
  const { error } = await svc()
    .from("xp_events")
    .insert({ organization_id: orgId, user_id: userId, rule: "manual", xp: 0, attempt_id: attemptId, dedupe_key: `lifecycle-75-${attemptId}` });
  expect(error, `points row seed: ${error?.message}`).toBeNull();
}

async function seedPath(orgId: string, name: string): Promise<string> {
  const row = await svc()
    .from("learning_paths")
    .insert({ organization_id: orgId, name, slug: `qa-prev-${rand(6)}`, sequence_mode: "strict" })
    .select("id")
    .single();
  return inserted(row, "path seed");
}

// ── launches and results ────────────────────────────────────────────────────
/** A launch that is served: no redirect, the course's iframe. */
async function open(req: APIRequestContext, slug: string, courseId: string, mode: "start" | "preview") {
  const url = `/${slug}/courses/${courseId}/launch${mode === "preview" ? "?mode=preview" : ""}`;
  const res = await req.get(url, { maxRedirects: 0, timeout: PAGE_TIMEOUT });
  expect(res.status(), `${url} → ${res.status()} ${res.headers()["location"] ?? ""}`).toBe(200);
  expect(await res.text(), `${url}: the course is served`).toMatch(/<iframe[^>]+src="[^"]*\/content\/v\//);
}

type Kind = "preview" | "individual";
/** Opens the course and answers the id of the person's one open attempt of that kind. */
async function opened(req: APIRequestContext, slug: string, c: Course, u: User, kind: Kind): Promise<string> {
  await open(req, slug, c.id, kind === "preview" ? "preview" : "start");
  const { data, error } = await svc()
    .from("course_attempts")
    .select("id, course_version_id, course_versions!inner(course_id)")
    .eq("user_id", u.id)
    .eq("course_versions.course_id", c.id)
    .eq("context_kind", kind)
    .eq("status", "in_progress");
  expect(error, `attempts read: ${error?.message}`).toBeNull();
  const rows = (data ?? []) as Array<{ id: string }>;
  expect(rows.length, `one open ${kind} attempt`).toBe(1);
  return rows[0].id;
}

function statement(u: User, verb: string, registration: string, extra: Row = {}) {
  return {
    id: randomUUID(),
    actor: { objectType: "Agent", name: u.email, account: { homePage: "https://qa.bot", name: u.id } },
    verb: { id: VERB(verb) },
    object: { objectType: "Activity", id: AU },
    context: { registration },
    ...extra,
  };
}

/** Completes and passes an attempt on its own launch token. */
async function pass(req: APIRequestContext, u: User, attemptId: string, scaled: number) {
  const auth = await authTokenFor(req, attemptId);
  const res = await req.post("/api/xapi/statements", {
    headers: { ...XAPI_HEADERS, Authorization: auth },
    data: [
      statement(u, "initialized", attemptId),
      statement(u, "completed", attemptId, { result: { completion: true } }),
      statement(u, "passed", attemptId, { result: { success: true, score: { scaled } } }),
    ],
  });
  expect(res.status(), await res.text()).toBe(200);
}

// ── reading ─────────────────────────────────────────────────────────────────
async function attempt(id: string): Promise<Row> {
  const { data, error } = await svc().from("course_attempts").select("*").eq("id", id).single();
  expect(error, `attempt ${id}: ${error?.message}`).toBeNull();
  return data as Row;
}

/** Which of these attempts still exist. */
async function left(ids: string[]): Promise<string[]> {
  const { data, error } = await svc().from("course_attempts").select("id").in("id", ids);
  expect(error, `attempts read: ${error?.message}`).toBeNull();
  return sorted(((data ?? []) as Array<{ id: string }>).map((r) => r.id));
}

/** Columns that the completion writer's retry and the webhook may stamp at any time, on staging every 15 minutes. */
const STAMPED = ["side_effects_sig", "side_effects_at", "completion_webhook_at", "webhook_skip_reason"];

/** Every attempt of the organisation that no delete may touch, by id and value: the official ones and the by-role ones. */
async function untouchable(orgId: string): Promise<Row[]> {
  const { data, error } = await svc()
    .from("course_attempts")
    .select("*")
    .eq("organization_id", orgId)
    .or("context_kind.neq.preview,preview_kind.eq.legacy_role")
    .order("id");
  expect(error, `attempts read: ${error?.message}`).toBeNull();
  return ((data ?? []) as Row[]).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !STAMPED.includes(k))));
}

async function countIn(table: string, ids: string[]): Promise<number> {
  const { count, error } = await svc().from(table).select("*", { count: "exact" }).in("attempt_id", ids).limit(1);
  expect(error, `${table} read: ${error?.message}`).toBeNull();
  return count ?? 0;
}

/** What the database holds for these previews, in the summary's own words. */
async function held(ids: string[], runs = 0) {
  const [statements, state, launch_tokens, sessions, outbox] = await Promise.all(
    ["xapi_statements", "xapi_state", "cmi5_launch_tokens", "learning_sessions", "lrs_forward_outbox"].map((t) => countIn(t, ids))
  );
  const attempts = (await left(ids)).length;
  return { attempts, test_runs: runs, statements, state, launch_tokens, sessions, outbox, total: attempts + runs + statements + state + launch_tokens + sessions + outbox };
}

type LogRow = { id: string; reason: string; actor_user_id: string; scope: Row; counts: Row; attempt_ids: string[]; run_ids: string[]; excluded: Array<{ attempt_id: string; tables: string[] }> };
async function logRows(orgId: string): Promise<LogRow[]> {
  const { data, error } = await svc().from("preview_purge_log").select("*").eq("organization_id", orgId).order("ran_at");
  expect(error, `deletion log read: ${error?.message}`).toBeNull();
  return (data ?? []) as unknown as LogRow[];
}

const OFFICIAL_TABLES = [
  "xp_events",
  "user_gamification",
  "user_badges",
  "completion_notices",
  "learning_path_completions",
  "learning_path_step_completions",
  "journey_day_progress",
  "revision_visits",
  "attempt_requests",
] as const;
/**
 * How many official rows the organisation has in each table, how many rows its
 * attempts queued for the store (the sweep also queues its enrolments, which
 * name no attempt), and how many completion messages it sent or queued.
 */
async function officialCounts(orgId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of OFFICIAL_TABLES) {
    const { count, error } = await svc().from(table).select("*", { count: "exact" }).eq("organization_id", orgId).limit(1);
    expect(error, `${table} read: ${error?.message}`).toBeNull();
    out[table] = count ?? 0;
  }
  const { count: queued, error: queueError } = await svc().from("lrs_forward_outbox").select("id", { count: "exact" }).eq("organization_id", orgId).not("attempt_id", "is", null).limit(1);
  expect(queueError, `store queue read: ${queueError?.message}`).toBeNull();
  out.lrs_forward_outbox = queued ?? 0;
  for (const table of ["notification_log", "mail_outbox"]) {
    const { count, error } = await svc().from(table).select("id", { count: "exact" }).eq("organization_id", orgId).like("event_type", "%_completion").limit(1);
    expect(error, `${table} read: ${error?.message}`).toBeNull();
    out[table] = count ?? 0;
  }
  return out;
}

// ── the manual delete's route and the nightly refresh ───────────────────────
type PurgeBody = { deleted?: boolean; changed?: boolean; counts: Row; kept: number; kept_ids: string[]; selection_hash: string; at?: string; by?: string; error?: string };
async function purge(req: APIRequestContext, orgSlug: string, scope: Row, hash?: string): Promise<{ status: number; body: PurgeBody }> {
  const res = await req.post("/api/preview/purge", {
    data: { orgSlug, scope, dry_run: hash === undefined, ...(hash === undefined ? {} : { selection_hash: hash }) },
    timeout: PAGE_TIMEOUT,
  });
  return { status: res.status(), body: (await res.json()) as PurgeBody };
}

/** The dry run, then the delete it described. */
async function purgeAll(req: APIRequestContext, orgSlug: string, scope: Row) {
  const dry = await purge(req, orgSlug, scope);
  expect([dry.status, dry.body.deleted], JSON.stringify(dry.body)).toEqual([200, false]);
  const real = await purge(req, orgSlug, scope, dry.body.selection_hash);
  expect([real.status, real.body.deleted], JSON.stringify(real.body)).toEqual([200, true]);
  return { dry: dry.body, real: real.body };
}

/**
 * The nightly report refresh, with the completion sweep it starts. Plain fetch:
 * a Playwright request that fails writes its headers, the secret among them,
 * into the report.
 */
async function nightly(baseURL: string): Promise<Row> {
  const secret = process.env.LIFECYCLE_CRON_SECRET || process.env.CRON_SECRET || "";
  expect(!!secret, "set LIFECYCLE_CRON_SECRET or CRON_SECRET to the cron secret of the app under test").toBe(true);
  const res = await fetch(new URL("/api/cron/refresh-report-views", baseURL), {
    method: "POST",
    headers: { "x-cron-secret": secret },
    signal: AbortSignal.timeout(300_000),
  });
  expect(res.status, "the refresh route took the cron secret").not.toBe(401);
  const body = (await res.json()) as Row;
  expect(body.completion_sweep_drain, "the answer says how the sweep went").toBeTruthy();
  if (res.status !== 200) test.info().annotations.push({ type: "note", description: `the refresh answered ${res.status}: ${String(body.error ?? "")}` });
  return body;
}

// ── Preview Reports in the browser ──────────────────────────────────────────
async function go(ctx: BrowserContext, url: string): Promise<Page> {
  const page = await ctx.newPage();
  const res = await page.goto(url, { timeout: PAGE_TIMEOUT });
  expect(res?.status(), url).toBe(200);
  return page;
}

/** Presses a delete button until the page has hydrated and its dialog shows the summary. */
async function askToDelete(page: Page, button: ReturnType<Page["locator"]>) {
  const dialog = page.getByTestId("preview-delete-dialog");
  await expect(async () => {
    if (!(await dialog.isVisible())) await button.click({ timeout: 5_000 });
    await expect(dialog).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 60_000 });
  await expect(page.getByTestId("preview-delete-counts")).toBeVisible({ timeout: 60_000 });
  return dialog;
}

/** The dialog's count table as label → number. */
async function shownCounts(page: Page): Promise<Record<string, number>> {
  const rows = page.getByTestId("preview-delete-counts").locator("div");
  const out: Record<string, number> = {};
  for (let i = 0; i < (await rows.count()); i++) {
    out[(await rows.nth(i).locator("dt").innerText()).trim()] = Number(await rows.nth(i).locator("dd").innerText());
  }
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
test.describe.serial("ADR 0024 spec 75 — course previews write nothing official", () => {
  let w: World<"admin" | "owner" | "analyst" | "quiet" | "learner" | "manager">;
  /** K: Preview and Start. R: the restarts. */
  let k: Course;
  let r: Course;
  const previews: string[] = [];
  const STAFF = ["admin", "owner", "analyst"] as const;
  const slug = () => w.org.slug;
  const storeRows = async (ids: string[]) => countIn("lrs_forward_outbox", ids);

  test.afterAll(async () => {
    // The store's address answers nothing: stop its retries.
    if (w) await svc().from("tenant_lrs_config").update({ enabled: false }).eq("organization_id", w.org.id);
    await closeAll(w?.ctx);
  });

  test("seed: two courses; three staff, a quiet colleague, a learner and a manager; forwarding and points on", async ({ browser, baseURL }) => {
    w = await world(browser, baseURL!, "Lifecycle Preview Isolation", {
      admin: "admin",
      owner: "super_owner",
      analyst: "data_analyst",
      quiet: "data_analyst",
      learner: "user",
      manager: "user",
    });
    const req = w.ctx.admin.request;
    k = await upload(req, slug(), "QA Preview K");
    r = await upload(req, slug(), "QA Preview R");
    for (const key of [...STAFF, "quiet"] as const) await assignCourse(req, slug(), k.id, w.users[key].id);
    for (const key of ["learner", "admin"] as const) await assignCourse(req, slug(), r.id, w.users[key].id);
    const { error: mgr } = await svc()
      .from("organization_members")
      .update({ line_manager_id: w.users.manager.id })
      .eq("organization_id", w.org.id)
      .eq("user_id", w.users.quiet.id);
    expect(mgr, `line manager: ${mgr?.message}`).toBeNull();
    const { error: pts } = await svc()
      .from("gamification_settings")
      .upsert({ organization_id: w.org.id, enabled: true }, { onConflict: "organization_id" });
    expect(pts, `points settings: ${pts?.message}`).toBeNull();
    const { error: lrs } = await svc()
      .from("tenant_lrs_config")
      .upsert(
        { organization_id: w.org.id, enabled: true, endpoint: "https://lrs.example.test/xapi", auth_key: "k", auth_secret: "s", xapi_version: "1.0.3" },
        { onConflict: "organization_id" }
      );
    expect(lrs, `store settings: ${lrs?.message}`).toBeNull();
  });

  test("an admin, a super owner and an analyst Preview a course: the scores show in Preview Reports, nothing official is written", async () => {
    test.setTimeout(600_000);
    const before = await officialCounts(w.org.id);
    const scores = { admin: 0.9, owner: 0.8, analyst: 0.7 };
    for (const key of STAFF) {
      const u = w.users[key];
      const req = w.ctx[key].request;
      const id = await opened(req, slug(), k, u, "preview");
      await pass(req, u, id, scores[key]);
      previews.push(id);
      expect(await attempt(id), `the ${key}'s preview took its own result`).toMatchObject({
        context_kind: "preview",
        preview_kind: "course",
        is_preview: true,
        completion_status: "completed",
        success_status: "passed",
        score: scores[key],
        // The webhook's latch: a completion that sends one sets it.
        completion_webhook_at: null,
        learning_path_id: null,
        journey_enrollment_id: null,
      });
    }
    expect(await officialCounts(w.org.id), "no official row, no completion message and nothing queued for the store").toEqual(before);

    // Every staff role sees every tester's preview (reading R9).
    for (const key of STAFF) {
      const page = await go(w.ctx[key], `/${slug()}/preview-reports`);
      for (const [i, tester] of STAFF.entries()) {
        const row = page.locator(`[data-preview="${previews[i]}"]`);
        await expect(row, `the ${tester}'s preview, seen by the ${key}`).toContainText(w.users[tester].email);
        await expect(row).toContainText("Passed");
        await expect(row).toContainText(`${Math.round(scores[tester] * 100)}%`);
      }
      await page.close();
    }
    const one = await go(w.ctx.admin, `/${slug()}/preview-reports/${previews[0]}`);
    await expect(one.getByTestId("preview-facts")).toContainText("90%");
    await expect(one.getByTestId("preview-facts"), "the statements are stored with the preview").toContainText("Statements stored");
    await one.close();
  });

  test("the same three press Start: a real attempt each, which does write its official records", async () => {
    test.setTimeout(600_000);
    const before = await officialCounts(w.org.id);
    for (const [i, key] of STAFF.entries()) {
      const u = w.users[key];
      const req = w.ctx[key].request;
      const kept = await attempt(previews[i]);
      const id = await opened(req, slug(), k, u, "individual");
      await pass(req, u, id, 0.8);
      const real = await attempt(id);
      expect(real, `the ${key}'s Start is a real attempt`).toMatchObject({ context_kind: "individual", preview_kind: null, is_preview: false, is_revision: false, success_status: "passed", score: 0.8 });
      expect(real.completion_webhook_at, "a real completion sets the webhook's latch").toBeTruthy();
      expect(await storeRows([id]), "a real attempt is queued for the store").toBeGreaterThan(0);
      expect(await attempt(previews[i]), "the preview is as it was").toEqual(kept);
      expect(kept.completion_webhook_at, "and never took the latch").toBeNull();
    }
    const after = await officialCounts(w.org.id);
    expect(after.xp_events, "points rows for the real attempts").toBeGreaterThan(before.xp_events);
    expect(after.lrs_forward_outbox, "rows for the store").toBeGreaterThan(before.lrs_forward_outbox);
    expect(await storeRows(previews), "none of them a preview's").toBe(0);
  });

  test("a colleague's Learner Analytics and Report Card pages read the same before and after previews", async () => {
    test.setTimeout(600_000);
    const u = w.users.quiet;
    // Ten days old, so an activity of today would move every date on the two pages.
    await seedReal({ orgId: w.org.id, userId: u.id, v: k.v, at: daysAgo(10) }, { open: true });
    const shown = async () => {
      const out: string[] = [];
      for (const [who, url] of [
        ["admin", `/${slug()}/analytics?learner=${u.id}`],
        ["manager", `/${slug()}/team-performance/${u.id}`],
      ] as const) {
        const page = await go(w.ctx[who], url);
        await expect(page.getByRole("heading", { name: /Preview quiet/i }).first(), `${url}: the colleague's page`).toBeVisible({ timeout: 60_000 });
        out.push((await page.locator("main").innerText()).replace(/\s+/g, " "));
        await page.close();
      }
      return out;
    };
    const before = await shown();
    expect(before[0], "the attempt is counted").toMatch(/1 attempts/);
    expect(before[1], "the Report Card page lists the course with its open attempt").toMatch(/QA Preview K In progress/i);
    const id = await opened(w.ctx.quiet.request, slug(), k, u, "preview");
    await pass(w.ctx.quiet.request, u, id, 1);
    expect((await attempt(id)).success_status, "the preview is passed").toBe("passed");
    expect(await shown(), "both pages, word for word").toEqual(before);
  });

  test("restarts and a Preview launch over open preview rows queue nothing for the store; a learner's closed attempt does", async () => {
    test.setTimeout(600_000);
    const req = w.ctx.admin.request;
    const pkg = await packageOf(r.id);
    const replace = async (mode: "force_restart" | "grandfather") => {
      const res = await req.post(`/api/courses/${r.id}/packages/${pkg}/versions`, {
        multipart: { orgSlug: slug(), mode, file: zipFile("r.zip", await cmi5Zip({ courseId: r.urn, title: "QA Preview R", marker: `${mode}-${rand(6)}` })) },
        timeout: GUARDIAN_ROUTE_TIMEOUT_MS,
      });
      expect(res.ok(), `replace (${mode}) → ${res.status()}: ${await res.text()}`).toBeTruthy();
      return (await res.json()).version_id as string;
    };
    const openPair = async () => ({
      preview: await opened(req, slug(), r, w.users.admin, "preview"),
      learner: await opened(w.ctx.learner.request, slug(), r, w.users.learner, "individual"),
    });
    const closed = async (pair: { preview: string; learner: string }, by: string) => {
      expect([(await attempt(pair.preview)).status, (await attempt(pair.learner)).status], `${by} closed both`).toEqual(["abandoned", "abandoned"]);
      expect(await storeRows([pair.learner]), `${by}: the learner's closed attempt is queued`).toBeGreaterThan(0);
      expect(await storeRows([pair.preview]), `${by}: nothing for the preview`).toBe(0);
    };

    // A course update that restarts everybody.
    const first = await openPair();
    const v2 = await replace("force_restart");
    await closed(first, "the forced restart");

    // The restart of one older version.
    const second = await openPair();
    expect((await attempt(second.preview)).course_version_id, "the new preview runs the new version").toBe(v2);
    const v3 = await replace("grandfather");
    const res = await req.post(`/api/courses/${r.id}/packages/${pkg}/versions/${v2}/restart`, { data: { orgSlug: slug(), reason: "lifecycle spec 75" } });
    expect(res.status(), await res.text()).toBe(200);
    await closed(second, "the restart of one version");

    // A Preview launch that closes an open by-role row.
    const old = await seedByRole({ orgId: w.org.id, userId: w.users.admin.id, v: v3 }, true);
    const fresh = await opened(req, slug(), r, w.users.admin, "preview");
    expect(fresh, "a row of its own").not.toBe(old);
    expect((await attempt(old)).status, "the by-role row is closed").toBe("abandoned");
    expect(await storeRows([old, fresh]), "the launch queued nothing").toBe(0);
  });
});

// ════════════════════════════════════════════════════════════════════════════
test.describe.serial("ADR 0024 spec 75 — the manual delete of preview data", () => {
  let w: World<"admin" | "owner" | "analyst" | "learner" | "viewer">;
  let c1: Course;
  let c2: Course;
  /** The organisation's preview rows by what they are for. */
  const p: Record<"admin1" | "owner1" | "analyst1" | "admin2" | "aged" | "kept", string> = { admin1: "", owner1: "", analyst1: "", admin2: "", aged: "", kept: "" };
  let agedRun = "";
  let byRole = "";
  /** The official and by-role attempts as they must stay through every delete. */
  let stay: Row[] = [];
  const slug = () => w.org.slug;
  const admin = () => w.ctx.admin.request;
  const unchanged = async (after: string) => expect(await untouchable(w.org.id), `after ${after}: every official and by-role attempt, by id and value`).toEqual(stay);

  test.afterAll(async () => {
    // No platform owner is left behind on staging by this spec.
    if (w) await svc().from("platform_owners").delete().eq("user_id", w.users.viewer.id);
    await closeAll(w?.ctx);
  });

  test("seed: previews by three staff on two courses, official attempts, a by-role row, old rows and one kept for review", async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    w = await world(browser, baseURL!, "Lifecycle Preview Delete", { admin: "admin", owner: "super_owner", analyst: "data_analyst", learner: "user", viewer: "admin" });
    c1 = await upload(admin(), slug(), "QA Delete One");
    c2 = await upload(admin(), slug(), "QA Delete Two");
    await assignCourse(admin(), slug(), c1.id, w.users.learner.id);
    const real = await opened(w.ctx.learner.request, slug(), c1, w.users.learner, "individual");
    await pass(w.ctx.learner.request, w.users.learner, real, 0.8);
    const at = { orgId: w.org.id };
    await seedReal({ ...at, userId: w.users.owner.id, v: c1.v });
    byRole = await seedByRole({ ...at, userId: w.users.admin.id, v: c1.v });

    for (const [name, key] of [["admin1", "admin"], ["owner1", "owner"]] as const) {
      p[name] = await opened(w.ctx[key].request, slug(), c1, w.users[key], "preview");
      await pass(w.ctx[key].request, w.users[key], p[name], 0.9);
    }
    p.analyst1 = await opened(w.ctx.analyst.request, slug(), c1, w.users.analyst, "preview");
    p.admin2 = await opened(admin(), slug(), c2, w.users.admin, "preview");
    p.aged = await seedPreview({ ...at, userId: w.users.owner.id, v: c2.v, at: daysAgo(730) });
    agedRun = await seedRun({ ...at, userId: w.users.owner.id, pathId: await seedPath(w.org.id, "QA Delete Path"), at: daysAgo(730) });
    p.kept = await seedPreview({ ...at, userId: w.users.analyst.id, v: c2.v });
    await pointAt(w.org.id, w.users.analyst.id, p.kept);
    stay = await untouchable(w.org.id);
    expect(stay.length, "two official attempts and one by-role row").toBe(3);
  });

  test("nothing is deleted on a schedule: two-year-old rows are there after the nightly refresh and its sweep", async ({ baseURL }) => {
    test.setTimeout(600_000);
    const before = await attempt(p.aged);
    const body = await nightly(baseURL!);
    expect(JSON.stringify(body), "the refresh's answer has no entry for preview data").not.toMatch(/preview/i);
    expect(await attempt(p.aged), "the old preview").toEqual(before);
    const { data } = await svc().from("preview_runs").select("id").eq("id", agedRun);
    expect(data, "the old test run").toEqual([{ id: agedRun }]);
    expect(await left(Object.values(p)), "every preview").toEqual(sorted(Object.values(p)));
    expect(await logRows(w.org.id), "no deletion record").toEqual([]);
  });

  test("a learner opens neither the pages nor the route; an analyst reads and cannot delete, own previews included", async () => {
    for (const url of ["", "/delete", `/${p.admin1}`]) {
      const res = await w.ctx.learner.request.get(`/${slug()}/preview-reports${url}`, { maxRedirects: 0, timeout: PAGE_TIMEOUT });
      const body = res.status() === 200 ? await res.text() : "";
      const target = res.headers()["location"] ?? /NEXT_REDIRECT;(?:replace|push);([^;"\\]+);/.exec(body)?.[1] ?? "";
      expect(target, `a learner on preview-reports${url} is sent away`).toContain("denied=1");
      for (const u of [w.users.admin, w.users.owner]) expect(body, "no tester is named").not.toContain(u.email);
    }
    const list = await go(w.ctx.analyst, `/${slug()}/preview-reports`);
    await expect(list.locator(`[data-preview="${p.admin1}"]`), "the analyst sees another tester's preview").toBeVisible();
    await expect(list.getByTestId("preview-delete-one"), "no delete button").toHaveCount(0);
    await list.goto(`/${slug()}/preview-reports/delete`, { timeout: PAGE_TIMEOUT });
    await expect(list.getByTestId("preview-totals")).toBeVisible();
    await expect(list.getByTestId("preview-delete-choices"), "no choices").toHaveCount(0);
    await list.close();

    const dry = await purge(admin(), slug(), { attempt_id: p.analyst1 });
    expect(dry.status).toBe(200);
    for (const key of ["analyst", "learner"] as const) {
      for (const scope of [{ attempt_id: p.analyst1 }, { user_id: w.users.analyst.id }, { organization: true }]) {
        for (const hash of [undefined, dry.body.selection_hash]) {
          const res = await purge(w.ctx[key].request, slug(), scope, hash);
          expect(res.status, `${key}, ${JSON.stringify(Object.keys(scope))}, ${hash ? "delete" : "dry run"}`).toBe(403);
        }
      }
    }
    expect(await left(Object.values(p)), "every preview is still there").toEqual(sorted(Object.values(p)));
    expect(await logRows(w.org.id), "no deletion record").toEqual([]);
  });

  test("another organisation's preview, tester and course select nothing and delete nothing", async ({ browser, baseURL }) => {
    test.setTimeout(300_000);
    const other = await world(browser, baseURL!, "Lifecycle Preview Other", { admin: "admin" });
    try {
      const course = await upload(other.ctx.admin.request, other.org.slug, "QA Other One");
      const theirs = await seedPreview({ orgId: other.org.id, userId: other.users.admin.id, v: course.v });
      const before = await attempt(theirs);
      for (const scope of [{ attempt_id: theirs }, { user_id: other.users.admin.id }, { course_id: course.id }]) {
        const what = Object.keys(scope)[0];
        // Their own admin's summary holds it, so each of the three ids is a real selection.
        const own = await purge(other.ctx.admin.request, other.org.slug, scope);
        expect([own.status, own.body.counts.attempts], `${what}, asked by their own admin`).toEqual([200, 1]);
        const dry = await purge(admin(), slug(), scope);
        expect([dry.status, dry.body.counts.attempts, dry.body.counts.total, dry.body.kept], `${what}: an empty summary`).toEqual([200, 0, 0, 0]);
        const none = await purge(admin(), slug(), scope, dry.body.selection_hash);
        expect([none.status, none.body.deleted], `${what}: nothing to delete`).toEqual([200, false]);
        const taken = await purge(admin(), slug(), scope, own.body.selection_hash);
        expect([taken.status, taken.body.deleted], `${what}, with their summary's hash`).toEqual([409, false]);
        expect((await purge(admin(), other.org.slug, scope, own.body.selection_hash)).status, `${what}, in their organisation's name`).toBe(404);
      }
      expect(await attempt(theirs), "their preview is as it was").toEqual(before);
      expect(await left(Object.values(p)), "and so is every preview here").toEqual(sorted(Object.values(p)));
      expect([await logRows(other.org.id), await logRows(w.org.id)], "no deletion record in either organisation").toEqual([[], []]);
    } finally {
      await closeAll(other.ctx);
    }
  });

  test("one preview in the browser: Cancel deletes nothing; Delete takes what the summary counted; the history has who, when, how many and the ids", async () => {
    test.setTimeout(300_000);
    const page = await go(w.ctx.admin, `/${slug()}/preview-reports`);
    const button = page.locator(`[data-preview="${p.owner1}"]`).getByTestId("preview-delete-one");
    const before = await held([p.owner1]);
    expect(before.statements, "the preview stored statements").toBeGreaterThan(0);

    let dialog = await askToDelete(page, button);
    const shown = await shownCounts(page);
    expect([shown["Previews"], shown["Statements"], shown["Records in all"]], "the summary counts what the database holds").toEqual([1, before.statements, before.total]);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    expect(await held([p.owner1]), "Cancel deletes nothing").toEqual(before);
    expect(await logRows(w.org.id), "and leaves no record").toEqual([]);

    dialog = await askToDelete(page, button);
    await page.getByTestId("preview-delete-confirm").click();
    await expect(page.getByTestId("preview-delete-result")).toContainText(`1 preview, ${before.total} records in all`, { timeout: 60_000 });
    await expect(page.getByTestId("preview-delete-result")).toContainText(`by ${w.users.admin.email}`);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(page.locator(`[data-preview="${p.owner1}"]`), "the row is gone from the list").toHaveCount(0, { timeout: 60_000 });
    expect((await held([p.owner1])).total, "nothing of it is left").toBe(0);
    await unchanged("one preview's delete");

    const log = await logRows(w.org.id);
    expect(log.length, "one record").toBe(1);
    expect(log[0]).toMatchObject({ reason: "manual", actor_user_id: w.users.admin.id, scope: { attempt_id: p.owner1 }, counts: before, attempt_ids: [p.owner1], run_ids: [], excluded: [] });
    await page.goto(`/${slug()}/preview-reports/delete`, { timeout: PAGE_TIMEOUT });
    const row = page.locator(`[data-deletion="${log[0].id}"]`);
    await expect(row).toContainText(w.users.admin.email);
    await expect(row).toContainText("One preview");
    await expect(row).toContainText(`1 preview, ${before.total} records in all`);
    await expect(async () => {
      const [file] = await Promise.all([page.waitForEvent("download", { timeout: 5_000 }), row.getByRole("button", { name: "Download ids" }).click()]);
      expect(fs.readFileSync(await file.path(), "utf8"), "the file names the deleted preview").toContain(p.owner1);
    }).toPass({ timeout: 60_000 });
    await page.close();
  });

  test("a selection that changed is asked again and deletes nothing; then one course's previews go", async () => {
    test.setTimeout(300_000);
    const scope = { course_id: c1.id };
    const dry = await purge(admin(), slug(), scope);
    expect([dry.status, dry.body.counts.attempts, dry.body.kept]).toEqual([200, 2, 0]);
    // Another tester opens the course between the summary and the confirmation.
    const late = await opened(w.ctx.owner.request, slug(), c1, w.users.owner, "preview");
    const records = (await logRows(w.org.id)).length;
    const no = await purge(admin(), slug(), scope, dry.body.selection_hash);
    expect([no.status, no.body.changed, no.body.deleted, no.body.counts.attempts], JSON.stringify(no.body)).toEqual([409, true, false, 3]);
    const ids = [p.admin1, p.analyst1, late];
    expect(await left(ids), "nothing was deleted").toEqual(sorted(ids));
    expect((await logRows(w.org.id)).length, "and nothing was recorded").toBe(records);

    const before = await held(ids);
    const yes = await purge(admin(), slug(), scope, no.body.selection_hash);
    expect([yes.status, yes.body.deleted], JSON.stringify(yes.body)).toEqual([200, true]);
    expect(yes.body.counts, "the counts are the rows that went").toEqual(before);
    expect((await held(ids)).total).toBe(0);
    expect(await left([p.admin2, p.aged, p.kept]), "the other course's previews stay").toEqual(sorted([p.admin2, p.aged, p.kept]));
    const log = (await logRows(w.org.id)).at(-1)!;
    expect(log).toMatchObject({ reason: "manual", scope, counts: before });
    expect(sorted(log.attempt_ids)).toEqual(sorted(ids));
    await unchanged("one course's delete");
  });

  test("one tester's preview data, in the browser: the old preview and the old test run go, nobody else's", async () => {
    test.setTimeout(300_000);
    const before = await held([p.aged], 1);
    const page = await go(w.ctx.owner, `/${slug()}/preview-reports/delete`);
    const choices = page.getByTestId("preview-delete-choices");
    await expect(choices.locator("#preview-tester"), "a person's own previews are offered first").toHaveValue(w.users.owner.id);
    await askToDelete(page, choices.locator("#preview-tester + button"));
    await expect(page.getByTestId("preview-delete-what")).toContainText(`All previews by ${w.users.owner.email}`);
    const shown = await shownCounts(page);
    expect([shown["Previews"], shown["Test runs"], shown["Records in all"]], "the summary counts that tester's rows alone").toEqual([1, 1, before.total]);
    await page.getByTestId("preview-delete-confirm").click();
    await expect(page.getByTestId("preview-delete-result"), "the super owner who confirmed").toContainText(`by ${w.users.owner.email}`, { timeout: 60_000 });
    await page.close();
    const { data } = await svc().from("preview_runs").select("id").eq("id", agedRun);
    expect([await left([p.aged]), data]).toEqual([[], []]);
    expect(await left([p.admin2, p.kept])).toEqual(sorted([p.admin2, p.kept]));
    expect((await logRows(w.org.id)).at(-1)).toMatchObject({ actor_user_id: w.users.owner.id, scope: { user_id: w.users.owner.id }, counts: before, attempt_ids: [p.aged], run_ids: [agedRun] });
    await unchanged("one tester's delete");
  });

  test("all preview data: one kept for review stays and is named; by-role rows are listed, offer no delete, and stay", async () => {
    test.setTimeout(300_000);
    const { dry, real } = await purgeAll(admin(), slug(), { organization: true });
    expect([dry.counts.attempts, dry.kept, dry.kept_ids], "the summary names the preview that stays").toEqual([1, 1, [p.kept]]);
    expect([real.counts.attempts, real.kept]).toEqual([1, 1]);
    expect(await left([p.admin2, p.kept])).toEqual([p.kept]);
    const log = await logRows(w.org.id);
    expect(log.at(-1)!.attempt_ids).toEqual([p.admin2]);
    expect(log.at(-1)!.excluded, "the record says what points at it").toEqual([{ attempt_id: p.kept, tables: ["xp_events"] }]);
    await unchanged("the organisation's delete");

    // Only the kept one is left: a second delete does nothing and records nothing.
    const again = await purge(admin(), slug(), { organization: true });
    expect([again.status, again.body.counts.attempts, again.body.kept]).toEqual([200, 0, 1]);
    const none = await purge(admin(), slug(), { organization: true }, again.body.selection_hash);
    expect([none.status, none.body.deleted]).toEqual([200, false]);
    // A by-role row is in no selection, its own included.
    const own = await purge(admin(), slug(), { attempt_id: byRole });
    expect([own.status, own.body.counts.total, own.body.kept]).toEqual([200, 0, 0]);
    expect((await logRows(w.org.id)).length).toBe(log.length);
    await unchanged("the empty deletes");

    const page = await go(w.ctx.admin, `/${slug()}/preview-reports/delete`);
    await expect(page.locator(`[data-deletion="${log.at(-1)!.id}"]`)).toContainText("1 kept for review");
    const row = page.getByTestId("kept-attempts").locator(`[data-attempt="${byRole}"]`);
    await expect(row).toContainText(w.users.admin.email);
    await expect(row.getByRole("button"), "no delete option").toHaveCount(0);
    await page.goto(`/${slug()}/preview-reports`, { timeout: PAGE_TIMEOUT });
    await expect(page.locator(`[data-preview="${p.kept}"]`), "the kept preview is still listed").toBeVisible();
    await expect(page.locator(`[data-preview="${byRole}"]`), "a by-role row is not a course preview").toHaveCount(0);
    await page.close();
  });

  // Last in its block: it depends on the target's configuration
  // (IMPERSONATION_SECRET on the app), so a red here skips no other case.
  test("a platform owner's view-only session deletes nothing, though the person is an admin of the organisation", async () => {
    await markPlatformOwner(w.users.viewer.id);
    const req = w.ctx.viewer.request;
    const mine = await opened(admin(), slug(), c2, w.users.admin, "preview");
    const scope = { attempt_id: mine };
    const start = await req.post("/api/super/impersonate", { data: { org_id: w.org.id, reason: "lifecycle spec 75" } });
    expect(start.status(), `view-only session → ${start.status()} (the target needs IMPERSONATION_SECRET): ${await start.text()}`).toBeLessThan(400);
    try {
      const hash = (await purge(admin(), slug(), scope)).body.selection_hash;
      const dry = await purge(req, slug(), scope);
      const real = await purge(req, slug(), scope, hash);
      expect([dry.status, real.status]).toEqual([403, 403]);
      expect(await left([mine]), "the preview is still there").toEqual([mine]);
      const page = await go(w.ctx.viewer, `/${slug()}/preview-reports`);
      await expect(page.locator(`[data-preview="${mine}"]`)).toBeVisible();
      await expect(page.getByTestId("preview-delete-one"), "no delete button").toHaveCount(0);
      await page.close();
    } finally {
      const end = await req.delete("/api/super/impersonate");
      expect(end.status(), `end of the session → ${end.status()}`).toBeLessThan(400);
    }
    // The session over, the same person is the admin they are.
    expect((await purge(req, slug(), scope)).status).toBe(200);
  });
});

// ════════════════════════════════════════════════════════════════════════════
test.describe.serial("ADR 0024 spec 75 — product deletes over preview data", () => {
  let w: World<"admin" | "analyst" | "learner">;
  /** One course per case; `language` is for the language delete that succeeds. */
  const c = {} as Record<"previews" | "learner" | "review" | "byRole" | "language", Course>;
  const pv = {} as Record<"previews" | "learner" | "review" | "language", string>;
  let byRole = "";
  let real = "";
  const slug = () => w.org.slug;
  const admin = () => w.ctx.admin.request;
  const exists = async (table: "courses" | "learning_paths" | "course_versions" | "course_packages", id: string) => {
    const { data, error } = await svc().from(table).select("id").eq("id", id);
    expect(error, `${table} read: ${error?.message}`).toBeNull();
    return (data ?? []).length === 1;
  };
  type Answer = { status: number; body: { error?: string; deleted?: boolean; counts?: Row; selection_hash?: string } };
  const del = async (req: APIRequestContext, url: string, data: Row = {}): Promise<Answer> => {
    const res = await req.delete(url, { data: { orgSlug: slug(), ...data }, timeout: PAGE_TIMEOUT });
    return { status: res.status(), body: await res.json().catch(() => ({})) };
  };
  const languageUrl = async (courseId: string) => `/api/courses/${courseId}/packages/${await packageOf(courseId)}?orgSlug=${slug()}`;

  test.afterAll(async () => closeAll(w?.ctx));

  test("seed: five courses: previews only, a learner attempt, one kept for review, a by-role row, and one for its language", async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    w = await world(browser, baseURL!, "Lifecycle Preview Products", { admin: "admin", analyst: "data_analyst", learner: "user" });
    for (const key of ["previews", "learner", "review", "byRole", "language"] as const) c[key] = await upload(admin(), slug(), `QA Product ${key}`);
    const by = { orgId: w.org.id, userId: w.users.admin.id };
    for (const key of ["previews", "learner", "review", "language"] as const) pv[key] = await seedPreview({ ...by, v: c[key].v });
    await pointAt(w.org.id, w.users.admin.id, pv.review);
    byRole = await seedByRole({ ...by, v: c.byRole.v });
    real = await seedReal({ orgId: w.org.id, userId: w.users.learner.id, v: c.learner.v });
  });

  test("a course with a learner attempt, one with a preview kept for review and one with a by-role row: 409, and everything stays", async () => {
    for (const [course, message] of [
      [c.learner, /Cannot delete: 1 learner attempts exist/],
      [c.review, /kept for review/],
      [c.byRole, /earlier staff attempts that are kept/],
    ] as const) {
      const res = await del(admin(), `/api/courses/${course.id}`);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.error).toMatch(message);
      expect(await exists("courses", course.id), "the course stays").toBe(true);
    }
    const all = [...Object.values(pv), byRole, real];
    expect(await left(all), "every attempt stays, the preview beside a learner attempt included").toEqual(sorted(all));
    expect(await logRows(w.org.id), "nothing was deleted").toEqual([]);
  });

  test("an admin's own session at the database: a version and a course that hold a by-role row or a learner attempt are refused", async () => {
    const session = await sessionClient(w.users.admin);
    for (const course of [c.byRole, c.learner]) {
      const version = await session.from("course_versions").delete().eq("id", course.v);
      expect(version.error?.message ?? "", "the version").toMatch(/learner_history_exists/);
      const whole = await session.from("courses").delete().eq("id", course.id);
      expect(whole.error?.message ?? "", "the course").toMatch(/learner_history_exists/);
      expect([await exists("course_versions", course.v), await exists("courses", course.id)]).toEqual([true, true]);
    }
    expect(await left([byRole, real])).toEqual(sorted([byRole, real]));
  });

  test("a course with previews only: a non-admin purges nothing; an admin sees the summary, confirms, and one record is left", async () => {
    const url = `/api/courses/${c.previews.id}`;
    const { body } = await del(admin(), url);
    expect([body.deleted, body.counts?.attempts], JSON.stringify(body)).toEqual([false, 1]);
    expect(await left([pv.previews]), "the summary deletes nothing").toEqual([pv.previews]);
    for (const key of ["analyst", "learner"] as const) {
      // The answer is the delete's own, which finds no row it may delete.
      await del(w.ctx[key].request, url, { confirm: true, selection_hash: body.selection_hash });
      expect([await exists("courses", c.previews.id), await left([pv.previews]), await logRows(w.org.id)], `${key}: nothing deleted, nothing recorded`).toEqual([true, [pv.previews], []]);
    }
    const done = await del(admin(), url, { confirm: true, selection_hash: body.selection_hash });
    expect([done.status, done.body.deleted], JSON.stringify(done.body)).toEqual([200, true]);
    expect([await exists("courses", c.previews.id), await left([pv.previews])]).toEqual([false, []]);
    const log = await logRows(w.org.id);
    expect(log.length, "one record").toBe(1);
    expect(log[0]).toMatchObject({ reason: "product_delete", actor_user_id: w.users.admin.id, scope: { course_id: c.previews.id }, attempt_ids: [pv.previews] });
  });

  test("Learning Paths: a learner attempt or a preview kept for review refuses; a non-admin is refused; a path with preview data only is deleted", async () => {
    const by = { orgId: w.org.id, userId: w.users.admin.id, v: c.learner.v };
    const seeded = async (name: string) => {
      const id = await seedPath(w.org.id, name);
      return { id, ...(await seedPathRun({ ...by, pathId: id })) };
    };
    const only = await seeded("QA Path previews");
    const learned = await seeded("QA Path learner");
    const review = await seeded("QA Path review");
    const learnerAttempt = await seedReal({ orgId: w.org.id, userId: w.users.learner.id, v: c.review.v }, { pathId: learned.id });
    await pointAt(w.org.id, w.users.admin.id, review.attempt);
    const records = (await logRows(w.org.id)).length;
    const runs = async () => {
      const { data, error } = await svc().from("preview_runs").select("id").eq("organization_id", w.org.id);
      expect(error, `runs read: ${error?.message}`).toBeNull();
      return sorted(((data ?? []) as Array<{ id: string }>).map((x) => x.id));
    };

    for (const [path, message] of [[learned, /has learner attempts/], [review, /kept for review/]] as const) {
      const res = await del(admin(), `/api/learning-paths/${path.id}`);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.error).toMatch(message);
      expect(await exists("learning_paths", path.id)).toBe(true);
    }
    const url = `/api/learning-paths/${only.id}`;
    const { body } = await del(admin(), url);
    expect([body.deleted, body.counts?.attempts, body.counts?.test_runs], JSON.stringify(body)).toEqual([false, 1, 1]);
    for (const key of ["analyst", "learner"] as const) {
      expect((await del(w.ctx[key].request, url, { confirm: true, selection_hash: body.selection_hash })).status, key).toBe(403);
    }
    const attempts = [only.attempt, learned.attempt, review.attempt, learnerAttempt];
    expect([await left(attempts), await runs()], "nothing is deleted so far").toEqual([sorted(attempts), sorted([only.run, learned.run, review.run])]);
    expect((await logRows(w.org.id)).length).toBe(records);

    const done = await del(admin(), url, { confirm: true, selection_hash: body.selection_hash });
    expect([done.status, done.body.deleted], JSON.stringify(done.body)).toEqual([200, true]);
    expect(await exists("learning_paths", only.id)).toBe(false);
    const rest = [learned.attempt, review.attempt, learnerAttempt];
    expect([await left(attempts), await runs()], "only its own preview data went").toEqual([sorted(rest), sorted([learned.run, review.run])]);
    const log = await logRows(w.org.id);
    expect(log.length).toBe(records + 1);
    expect(log.at(-1)).toMatchObject({ reason: "product_delete", scope: { learning_path_id: only.id }, attempt_ids: [only.attempt], run_ids: [only.run] });
  });

  test("a language: three reasons to refuse; after the manual delete of the course's previews it is deleted", async () => {
    for (const [course, message] of [
      [c.learner, /learner attempts exist on this language/],
      [c.byRole, /Earlier staff attempts are kept on this language/],
      [c.language, /Only preview data exists on this language/],
    ] as const) {
      const pkg = await packageOf(course.id);
      const res = await del(admin(), await languageUrl(course.id));
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.error).toMatch(message);
      expect(await exists("course_packages", pkg)).toBe(true);
    }
    expect(await left([pv.learner, pv.language, byRole, real]), "the language delete deletes no attempt").toEqual(sorted([pv.learner, pv.language, byRole, real]));

    const url = await languageUrl(c.language.id);
    const pkg = await packageOf(c.language.id);
    await purgeAll(admin(), slug(), { course_id: c.language.id });
    expect(await left([pv.language])).toEqual([]);
    const done = await del(admin(), url);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(await exists("course_packages", pkg)).toBe(false);
  });
});
