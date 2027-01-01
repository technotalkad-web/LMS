/**
 * ADR 0024 (three independent learning products), spec 73 `product-edges`:
 * the learner pages of phase 6 (step 42) on the real app. Phase 6 creates it
 * with the course and path cases ADR 0033 keeps for the pilot; the path report
 * cases (m) to (o) came with the path pages of steps 43 and 44; the course CSV
 * and feedback cases per product join with their reporting work, the journey
 * cases with release 2. The seed goes through the upload and assignment routes and,
 * for paths, the service role; every attempt is launched through the app and
 * finished on its own launch token. What is asserted is what the screen shows.
 *
 *   Learner R holds: course I on its own; P only in path One; B on its own and
 *   in One; T in paths One and Two; E because it is for "Everyone".
 *   (a)  individual only: a card on the dashboard and in the Library, Start on
 *        both, and a course page that names no other product;
 *   (b)  path only: no card on either page, the path's tile instead; the course
 *        page is no "Individual Course", names the path and links to it, and a
 *        plain Start goes into the path;
 *   (c)  both: a pass on its own shows on the card and the course page while
 *        the path still offers its step; the path's own result then completes
 *        the step, opens there under "View your answers", and changes neither
 *        the card nor the course page nor its list of attempts;
 *   (d)  two paths: a plain Start comes to the chooser, one button per path
 *        and no plain Start; a button's launch runs in that path;
 *   (e)  "Everyone": a Library card for a learner with no enrolment; Start
 *        records one source='self' row and an Individual attempt, and the card
 *        then reads "In progress" with Resume;
 *   (f)  learner W's own date ahead, on a private course and on an "Everyone"
 *        one: "Coming soon" and the date on the card, the date and no Start on
 *        the course page, the launch refused with ?upcoming=, nothing written;
 *   (g)  learner F fails the must-pass step 1 of the strict path Three:
 *        Continue comes to the banner, the step is open again, step 2 stays
 *        locked, "View your answers" opens the failed attempt, which leads
 *        back to the path; the course page shows no result of the path's;
 *   (h)  the same with the course's attempts hidden from learners: no "View
 *        your answers", and the attempt's address goes to the course page;
 *   (i)  a forged ?choose=1: nothing changes for a course held on its own, the
 *        one path's button and no other for a path-only one, ?denied=course
 *        for a learner who does not hold the course;
 *   (j)  B made inactive: its cards, its step, its page and its attempts are
 *        closed, and the steps after it move up by one;
 *   (k)  path One made inactive: its tile, its page and its attempts are
 *        closed; B stays as a course of its own, T is left with path Two, and
 *        P is held no longer. Both are made active again whatever happens;
 *   (l)  another organisation's learner: no page of this organisation opens,
 *        neither by its own address nor under the learner's own organisation,
 *        and no answer carries a course title or a path name;
 *   (m)  the admin's path pages after all that: path One counts R's pass in the
 *        path and nothing R did elsewhere; path Three lists F as Failed and
 *        learner G, who comes through a Custom Group only, as Not started; the
 *        Reports page, the Learners page, the CSV and the paths page agree;
 *   (n)  R finishes path Two, then a step is added to it: R stays Completed,
 *        with 1 of 2 steps done. The step is taken out again whatever happens;
 *   (o)  an assignment that does not count, of a team of the other
 *        organisation: that team's learner is on none of the path's pages.
 *
 * Redirects are read from a 3xx Location or Next's redirect marker, never as a
 * bare substring of a body. Dates are read from the served page, which shows
 * them in UTC until the browser swaps in local time.
 *
 * By hand on staging (npm run test:lifecycle), never while another lifecycle
 * run is in progress; not in the nightly lists until its first green run. Data
 * stays in the lifecycle-* namespace. Needs 0107 on the target database.
 */
import { test, expect, type APIRequestContext, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { addMember, createAuthUser, createOrg, rand, svc } from "./data";
import { assignCourse, authedContext, courseHandle } from "./helpers";
import { authTokenFor, cmi5Zip, has0107, uploadNew, VERB, XAPI_HEADERS } from "./p0-helpers";

type User = { id: string; email: string; password: string };
type Course = { id: string; v: string; title: string };
type PathRef = { id: string; name: string };
const AU = "https://qa.bot/cmi5/au1";

// ── HTTP helpers (spec 68's, copied) ────────────────────────────────────────
type NoFollow = { status: number; location: string; body: string };

async function noFollow(req: APIRequestContext, url: string): Promise<NoFollow> {
  const res = await req.get(url, { maxRedirects: 0, timeout: 120_000 });
  const location = res.headers()["location"] ?? "";
  const body = res.status() === 200 ? await res.text() : "";
  return { status: res.status(), location, body };
}

/** Where a response redirects (path and query); null for a page that rendered. */
function redirectTarget(r: NoFollow): string | null {
  if (r.status >= 300 && r.status < 400) {
    try {
      const u = new URL(r.location, "http://x.invalid");
      return u.pathname + u.search;
    } catch {
      return r.location;
    }
  }
  if (r.status === 200) {
    const m = /NEXT_REDIRECT;(?:replace|push);([^;"\\]+);/.exec(r.body);
    if (m) return m[1];
  }
  return null;
}

const describe = (r: NoFollow) => `${r.status} ${r.location || "(body)"}`;

/** A served page: 200 and no redirect. React's text separators are taken out and &amp; decoded. */
async function served(req: APIRequestContext, url: string): Promise<string> {
  const r = await noFollow(req, url);
  expect(r.status, `${url}: ${describe(r)}`).toBe(200);
  expect(redirectTarget(r), `${url}: no redirect`).toBeNull();
  return r.body.replace(/<!-- -->/g, "").replace(/&amp;/g, "&");
}

/** The server's label of a date (components/ui/local-datetime.tsx), before the browser's local time. */
const utcLabel = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

// ── attempts ────────────────────────────────────────────────────────────────
type Att = { id: string; status: string; context_key: string | null; is_revision: boolean | null };
async function attemptsOf(userId: string, versionId?: string): Promise<Att[]> {
  let q = svc().from("course_attempts").select("id, status, context_key, is_revision").eq("user_id", userId);
  if (versionId) q = q.eq("course_version_id", versionId);
  const { data, error } = await q.order("started_at");
  expect(error, `attempts read: ${error?.message}`).toBeNull();
  return (data ?? []) as Att[];
}

/** spec 61's statement() and finish(), copied: crafted cmi5 statements on the attempt's own launch token. */
function statement(learner: User, verb: string, registration: string, extra: Record<string, unknown> = {}) {
  return {
    id: randomUUID(),
    actor: { objectType: "Agent", name: learner.email, account: { homePage: "https://qa.bot", name: learner.id } },
    verb: { id: VERB(verb) },
    object: { objectType: "Activity", id: AU },
    context: { registration },
    ...extra,
  };
}

async function finish(req: APIRequestContext, learner: User, attemptId: string, outcome: "passed" | "failed", scaled: number) {
  const auth = await authTokenFor(req, attemptId);
  const res = await req.post("/api/xapi/statements", {
    headers: { ...XAPI_HEADERS, Authorization: auth },
    data: [
      statement(learner, "initialized", attemptId),
      statement(learner, "completed", attemptId, { result: { completion: true } }),
      statement(learner, outcome, attemptId, { result: { success: outcome === "passed", score: { scaled } } }),
    ],
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** Launches by a link a page offered and finds the one attempt it opened in `contextKey`. */
async function openAttempt(req: APIRequestContext, learner: User, course: Course, link: string, contextKey: string): Promise<Att> {
  await served(req, link);
  const rows = (await attemptsOf(learner.id, course.v)).filter((a) => a.context_key === contextKey);
  expect(rows.map((a) => [a.status, a.is_revision === true]), `one attempt of ${course.title} in ${contextKey}`).toEqual([["in_progress", false]]);
  return rows[0];
}

// ── the screen ──────────────────────────────────────────────────────────────
async function onPage(ctx: BrowserContext, url: string, look: (page: Page) => Promise<void>): Promise<void> {
  const page = await ctx.newPage();
  try {
    const res = await page.goto(url, { timeout: 120_000 });
    expect(res?.status(), url).toBe(200);
    await look(page);
  } finally {
    await page.close();
  }
}

/** A course card or a path tile of the grid the dashboard and the Library share, by its heading. */
const cardOf = (page: Page, title: string): Locator =>
  page.locator("div.rounded-2xl.flex-col").filter({ has: page.getByRole("heading", { level: 3, name: title, exact: true }) });

/** The admin's path pages: the row of a learner, a tile's figure on the Reports page. */
const rowOf = (page: Page, who: User): Locator => page.locator("tbody tr", { hasText: who.email });
const tileOf = (page: Page, label: string): Locator => page.getByText(label, { exact: true }).first().locator("xpath=following-sibling::div[1]");

const linkIn = (at: Page | Locator, name: string): Locator => at.getByRole("link", { name, exact: true });

/** The page's links to a course's launch, each once. */
const launchLinks = async (page: Page, org: string, course: Course): Promise<string[]> => [
  ...new Set(await page.locator(`a[href^="/${org}/courses/${course.id}/launch"]`).evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""))),
];

test.describe.serial("ADR 0024 step 42 - the learner pages, product by product", () => {
  const s: {
    org?: { id: string; slug: string };
    other?: { id: string; slug: string };
    adminCtx?: BrowserContext;
    r?: User;
    w?: User;
    f?: User;
    x?: User;
    rCtx?: BrowserContext;
    wCtx?: BrowserContext;
    fCtx?: BrowserContext;
    xCtx?: BrowserContext;
    I?: Course;
    P?: Course;
    B?: Course;
    T?: Course;
    E?: Course;
    M?: Course;
    one?: PathRef;
    two?: PathRef;
    three?: PathRef;
    /** W's date. */
    release?: string;
    /** R's attempts on B: on its own, and in path One. */
    bOwn?: string;
    bPath?: string;
    /** F's failed attempt on M in path Three. */
    failed?: string;
  } = {};
  const slug = () => s.org!.slug;
  const dashboard = () => `/${slug()}/dashboard`;
  const library = () => `/${slug()}/courses`;
  const courseUrl = (c: Course, q = "") => `/${slug()}/courses/${c.id}${q}`;
  const launchUrl = (c: Course, p?: PathRef) => `/${slug()}/courses/${c.id}/launch${p ? `?lp=${p.id}` : ""}`;
  const attemptUrl = (c: Course, id: string) => `/${slug()}/courses/${c.id}/attempts/${id}`;
  const pathUrl = (p: PathRef) => `/${slug()}/paths/${p.id}`;
  const cardStart = (c: Course) => `${launchUrl(c)}?back=dashboard`;

  test.afterAll(async () => {
    for (const ctx of [s.rCtx, s.wCtx, s.fCtx, s.xCtx, s.adminCtx]) await ctx?.close().catch(() => {});
  });

  test("seed: six courses, paths One and Two (any order) and Three (strict, must-pass step 1), learners R, W and F, and a learner of another organisation", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(900_000);
    expect(await has0107(), "0107 is not applied on this database: the pages read launch_context").toBe(true);
    const org = await createOrg({ name: "Lifecycle Product Edges" });
    const other = await createOrg({ name: "Lifecycle Product Edges Other" });
    s.org = org;
    s.other = other;
    const user = async (orgId: string, last: string, role: "admin" | "user"): Promise<User> => {
      const u = (await createAuthUser({ profile: { first_name: "Edges", last_name: last, must_change_password: false } })) as User;
      await addMember({ organizationId: orgId, userId: u.id, role });
      return u;
    };
    const admin = await user(org.id, "Admin", "admin");
    s.adminCtx = await authedContext(browser, baseURL!, admin.email, admin.password);
    const areq = s.adminCtx.request;

    const tag = rand(6);
    const course = async (key: string, title: string, set: Record<string, unknown> = {}): Promise<Course> => {
      const r = await uploadNew(areq, org.slug, `${key}.zip`, await cmi5Zip({ courseId: `urn:qa:edges:${tag}:${key}`, title }));
      expect(r.ok(), `upload ${key} → ${r.status()}: ${await r.text()}`).toBeTruthy();
      const id = (await r.json()).courseId as string;
      const { error } = await svc().from("courses").update({ title, ...set }).eq("id", id);
      expect(error, `course ${key}: ${error?.message}`).toBeNull();
      return { id, v: (await courseHandle(id)).versionId, title };
    };
    s.I = await course("i", "QA Edges Individual");
    s.P = await course("p", "QA Edges Path Only");
    s.B = await course("b", "QA Edges Both");
    s.T = await course("t", "QA Edges Two Paths");
    s.E = await course("e", "QA Edges Everyone", { visibility: "org_public" });
    s.M = await course("m", "QA Edges Must Pass", { pass_required: true });

    const path = async (name: string, sequence: "strict" | "random", steps: Course[]): Promise<PathRef> => {
      const { data, error } = await svc()
        .from("learning_paths")
        .insert({ organization_id: org.id, name, slug: `qa-edges-${rand(6)}`, sequence_mode: sequence, visibility: "private", is_active: true })
        .select("id")
        .single();
      expect(error, `path ${name}: ${error?.message}`).toBeNull();
      const id = (data as { id: string }).id;
      const { error: se } = await svc()
        .from("learning_path_courses")
        .insert(steps.map((c, i) => ({ path_id: id, course_id: c.id, step_number: i + 1 })));
      expect(se, `path ${name} steps: ${se?.message}`).toBeNull();
      return { id, name };
    };
    s.one = await path("Edges One", "random", [s.P, s.B, s.T]);
    s.two = await path("Edges Two", "random", [s.T]);
    s.three = await path("Edges Three", "strict", [s.M, s.P]);

    s.r = await user(org.id, "R", "user");
    s.w = await user(org.id, "W", "user");
    s.f = await user(org.id, "F", "user");
    s.x = await user(other.id, "X", "user");
    await assignCourse(areq, org.slug, s.I.id, s.r.id);
    await assignCourse(areq, org.slug, s.B.id, s.r.id);
    for (const [p, u] of [[s.one, s.r], [s.two, s.r], [s.three, s.f]] as const) {
      const { error } = await svc().from("learning_path_assignments").insert({ organization_id: org.id, path_id: p.id, assignee_type: "user", user_id: u.id });
      expect(error, `${p.name} assignment: ${error?.message}`).toBeNull();
    }
    s.release = new Date(Date.now() + 48 * 3_600_000).toISOString();
    for (const c of [s.I, s.E]) {
      const r = await areq.post("/api/assignments", { data: { orgSlug: org.slug, courseId: c.id, userIds: [s.w.id], releaseAt: s.release } });
      expect(r.ok(), `dated assignment of ${c.title} → ${r.status()}: ${await r.text()}`).toBeTruthy();
    }
    s.rCtx = await authedContext(browser, baseURL!, s.r.email, s.r.password);
    s.wCtx = await authedContext(browser, baseURL!, s.w.email, s.w.password);
    s.fCtx = await authedContext(browser, baseURL!, s.f.email, s.f.password);
    s.xCtx = await authedContext(browser, baseURL!, s.x.email, s.x.password);
  });

  test("(a) individual only: a card with Start on the dashboard and in the Library, a course page that names no other product", async () => {
    const I = s.I!;
    for (const url of [dashboard(), library()]) {
      await onPage(s.rCtx!, url, async (page) => {
        const card = cardOf(page, I.title);
        await expect(card, url).toHaveCount(1);
        await expect(card).toContainText("Not started");
        await expect(linkIn(card, "Start")).toHaveAttribute("href", cardStart(I));
        await expect(linkIn(card, `View ${I.title} details`)).toHaveAttribute("href", courseUrl(I));
      });
    }
    await onPage(s.rCtx!, courseUrl(I), async (page) => {
      await expect(page.getByText("Individual Course", { exact: true })).toBeVisible();
      await expect(linkIn(page, "Launch course")).toHaveAttribute("href", launchUrl(I));
      await expect(page.getByTestId("course-holders")).toHaveCount(0);
      await expect(page.getByTestId("course-chooser")).toHaveCount(0);
    });
  });

  test("(b) path only: no card but the path's tile; the course page names the path, and Start goes into it", async () => {
    const [P, one] = [s.P!, s.one!];
    for (const url of [dashboard(), library()]) {
      await onPage(s.rCtx!, url, async (page) => {
        await expect(cardOf(page, s.I!.title), `${url}: the control, a course held on its own`).toHaveCount(1);
        await expect(cardOf(page, P.title), `${url}: no card`).toHaveCount(0);
        await expect(page.locator(`a[href^="${courseUrl(P)}"]`), `${url}: nor any link to the course`).toHaveCount(0);
      });
    }
    await onPage(s.rCtx!, dashboard(), async (page) => {
      const tile = cardOf(page, one.name);
      await expect(tile).toContainText("0/3 steps complete");
      await expect(linkIn(tile, "View path")).toHaveAttribute("href", pathUrl(one));
    });
    await onPage(s.rCtx!, courseUrl(P), async (page) => {
      const lines = page.getByTestId("course-holders").getByRole("listitem");
      await expect(lines).toHaveCount(1);
      await expect(lines).toContainText(`In Learning Path: ${one.name} · Step 1`);
      await expect(linkIn(lines, "Open path")).toHaveAttribute("href", pathUrl(one));
      await expect(linkIn(page, "Launch course")).toBeVisible();
      await expect(page.getByText("Individual Course", { exact: true })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "My attempts" })).toHaveCount(0);
    });
    const plain = await noFollow(s.rCtx!.request, launchUrl(P));
    expect(redirectTarget(plain), `a plain Start: ${describe(plain)}`).toBe(launchUrl(P, one));
    expect(await attemptsOf(s.r!.id, P.v), "nothing written on the way").toEqual([]);
  });

  test("(c) both: each product shows its own result, and the path's changes neither the card nor the course page", async () => {
    const [B, one, req] = [s.B!, s.one!, s.rCtx!.request];
    await onPage(s.rCtx!, courseUrl(B), async (page) => {
      await expect(page.getByText("Individual Course", { exact: true })).toBeVisible();
      await expect(page.getByTestId("course-holders")).toContainText(`Also in Learning Path: ${one.name} · Step 2`);
      expect(await launchLinks(page, slug(), B), "the plain Start only").toEqual([launchUrl(B)]);
    });
    s.bOwn = (await openAttempt(req, s.r!, B, launchUrl(B), "individual")).id;
    await finish(req, s.r!, s.bOwn, "passed", 0.85);

    /** The card and the course page after the pass on its own: the same before and after the path's result. */
    const ownResult = async (when: string) => {
      for (const url of [dashboard(), library()]) {
        await onPage(s.rCtx!, url, async (page) => {
          const card = cardOf(page, B.title);
          await expect(card, `${when}, ${url}`).toContainText("Passed");
          await expect(card, `${when}, ${url}`).toContainText("85%");
          await expect(linkIn(card, "Review")).toHaveAttribute("href", courseUrl(B));
        });
      }
      await onPage(s.rCtx!, courseUrl(B), async (page) => {
        await expect(page.getByText("Official score", { exact: true }), when).toBeVisible();
        await expect(page.getByText("85%", { exact: true }).first(), when).toBeVisible();
        await expect(page.getByText("Review only. Your result does not change.", { exact: true }), when).toBeVisible();
        await expect(linkIn(page, "Review course"), when).toHaveAttribute("href", launchUrl(B));
        await expect(page.getByRole("heading", { name: "My attempts" }), when).toBeVisible();
        const listed = await page.locator(`a[href^="${courseUrl(B)}/attempts/"]`).evaluateAll((els) => els.map((e) => e.getAttribute("href")));
        expect([...new Set(listed)], `${when}: the attempts listed`).toEqual([attemptUrl(B, s.bOwn!)]);
      });
    };
    await ownResult("after the pass on its own");
    await onPage(s.rCtx!, pathUrl(one), async (page) => {
      await expect(page.getByRole("heading", { level: 3, name: B.title, exact: true })).toBeVisible();
      expect(await launchLinks(page, slug(), B), "the path still offers its step").toEqual([launchUrl(B, one)]);
      await expect(page.getByTestId("step-answers"), "no answers in the path yet").toHaveCount(0);
    });
    await onPage(s.rCtx!, dashboard(), async (page) => {
      await expect(cardOf(page, one.name)).toContainText("0/3 steps complete");
    });

    s.bPath = (await openAttempt(req, s.r!, B, launchUrl(B, one), `path:${one.id}`)).id;
    await finish(req, s.r!, s.bPath, "passed", 0.95);
    await onPage(s.rCtx!, pathUrl(one), async (page) => {
      await expect(page.getByTestId("step-answers")).toHaveCount(1);
      await expect(linkIn(page, "View your answers")).toHaveAttribute("href", attemptUrl(B, s.bPath!));
      await expect(page.getByText("Score: 95%", { exact: true })).toBeVisible();
      expect(await launchLinks(page, slug(), B), "the step is done").toEqual([]);
    });
    await onPage(s.rCtx!, dashboard(), async (page) => {
      await expect(cardOf(page, one.name)).toContainText("1/3 steps complete");
    });
    await ownResult("after the path's result");
  });

  test("(d) two paths: a plain Start comes to the chooser, one button per path; a button's launch runs in its path", async () => {
    const [T, one, two, req] = [s.T!, s.one!, s.two!, s.rCtx!.request];
    const plain = await noFollow(req, launchUrl(T));
    expect(redirectTarget(plain), `a plain Start: ${describe(plain)}`).toBe(courseUrl(T, "?choose=1"));
    // The page asks by itself too: ?choose=1 is not what makes the chooser.
    for (const q of ["?choose=1", ""]) {
      await onPage(s.rCtx!, courseUrl(T, q), async (page) => {
        const chooser = page.getByTestId("course-chooser");
        await expect(chooser).toContainText("Open this course in:");
        await expect(linkIn(chooser, `Learning Path: ${one.name} · Step 3`)).toHaveAttribute("href", launchUrl(T, one));
        await expect(linkIn(chooser, `Learning Path: ${two.name} · Step 1`)).toHaveAttribute("href", launchUrl(T, two));
        expect((await launchLinks(page, slug(), T)).sort(), "no plain Start beside them").toEqual([launchUrl(T, one), launchUrl(T, two)].sort());
        await expect(page.getByTestId("course-holders")).toHaveCount(0);
      });
    }
    expect(await attemptsOf(s.r!.id, T.v), "neither the redirect nor the chooser writes").toEqual([]);
    await openAttempt(req, s.r!, T, launchUrl(T, two), `path:${two.id}`);
    expect((await attemptsOf(s.r!.id, T.v)).length, "that one attempt only").toBe(1);
    await onPage(s.rCtx!, dashboard(), async (page) => {
      await expect(linkIn(cardOf(page, two.name), "Continue path")).toHaveAttribute("href", pathUrl(two));
      await expect(cardOf(page, T.title), "still no card of its own").toHaveCount(0);
    });
  });

  test("(e) Everyone: a Library card without an enrolment; Start records a self row and an Individual attempt", async () => {
    const [E, req] = [s.E!, s.rCtx!.request];
    const rows = async () => {
      const { data, error } = await svc().from("course_assignments").select("assignee_type, source").eq("course_id", E.id).eq("user_id", s.r!.id);
      expect(error, `assignments read: ${error?.message}`).toBeNull();
      return data;
    };
    expect(await rows(), "no enrolment before").toEqual([]);
    await onPage(s.rCtx!, library(), async (page) => {
      const card = cardOf(page, E.title);
      await expect(card).toContainText("Not started");
      await expect(linkIn(card, "Start")).toHaveAttribute("href", cardStart(E));
    });
    await onPage(s.rCtx!, courseUrl(E), async (page) => {
      await expect(page.getByText("Individual Course", { exact: true })).toBeVisible();
      await expect(linkIn(page, "Launch course")).toHaveAttribute("href", launchUrl(E));
    });
    expect(await rows(), "looking enrols nobody").toEqual([]);
    await openAttempt(req, s.r!, E, launchUrl(E), "individual");
    expect(await rows(), "one row, by the learner").toEqual([{ assignee_type: "user", source: "self" }]);
    await onPage(s.rCtx!, library(), async (page) => {
      const card = cardOf(page, E.title);
      await expect(card).toContainText("In progress");
      await expect(linkIn(card, "Resume")).toHaveAttribute("href", cardStart(E));
    });
  });

  test("(f) an own date ahead: Coming soon and the date on the card, the date and no Start on the course page, the launch refused", async () => {
    const [I, E, req] = [s.I!, s.E!, s.wCtx!.request];
    const unlocks = `Unlocks ${utcLabel(s.release!)}`;
    for (const url of [dashboard(), library()]) {
      await onPage(s.wCtx!, url, async (page) => {
        for (const c of [I, E]) {
          const card = cardOf(page, c.title);
          await expect(card, `${url}, ${c.title}`).toContainText("Unlocks ");
          await expect(card.getByRole("button", { name: "Coming soon", exact: true })).toBeDisabled();
          await expect(card.getByRole("link"), `${url}, ${c.title}: nothing to open`).toHaveCount(0);
        }
      });
      expect((await served(req, url)).split(unlocks).length - 1, `${url}: both cards name the date`).toBeGreaterThanOrEqual(2);
    }
    for (const [c, testId] of [[I, "not-enrolled"], [E, "course-not-released"]] as const) {
      const html = await served(req, courseUrl(c));
      expect(html, `${c.title}: the date`).toContain(unlocks);
      await onPage(s.wCtx!, courseUrl(c), async (page) => {
        await expect(page.getByRole("heading", { level: 1, name: c.title, exact: true })).toBeVisible();
        await expect(page.getByTestId(testId)).toContainText("Not released to you yet.");
        expect(await launchLinks(page, slug(), c), `${c.title}: no Start`).toEqual([]);
      });
      const start = await noFollow(req, launchUrl(c));
      expect(redirectTarget(start), `${c.title}: ${describe(start)}`).toBe(`${dashboard()}?upcoming=${c.id}`);
    }
    expect(await attemptsOf(s.w!.id), "nothing written").toEqual([]);
  });

  test("(g) a failed must-pass step: Continue comes to the banner, the step opens again, View your answers opens the attempt", async () => {
    const [M, P, three, req] = [s.M!, s.P!, s.three!, s.fCtx!.request];
    s.failed = (await openAttempt(req, s.f!, M, launchUrl(M, three), `path:${three.id}`)).id;
    await finish(req, s.f!, s.failed, "failed", 0.4);
    const next = await noFollow(req, `/${slug()}/continue?lp=${three.id}&from=${M.id}`);
    expect(redirectTarget(next), `Continue: ${describe(next)}`).toBe(`${pathUrl(three)}?failed=1`);
    await onPage(s.fCtx!, redirectTarget(next)!, async (page) => {
      await expect(page.getByTestId("continue-failed-banner")).toHaveText(
        "This module needs a pass to complete this step. You can ask for another attempt below."
      );
      expect(await launchLinks(page, slug(), M), "step 1 opens again").toEqual([launchUrl(M, three)]);
      await expect(page.getByTestId("step-locked"), "step 2 stays locked").toHaveCount(1);
      expect(await launchLinks(page, slug(), P), "step 2: no Start").toEqual([]);
      await expect(page.getByTestId("step-answers")).toHaveCount(1);
      await linkIn(page, "View your answers").click();
      await page.waitForURL(`**${attemptUrl(M, s.failed!)}`, { timeout: 60_000 });
      await expect(linkIn(page, "Back to path")).toHaveAttribute("href", pathUrl(three));
      await expect(page.getByText(`Course: ${M.title}`)).toBeVisible();
    });
    await onPage(s.fCtx!, dashboard(), async (page) => {
      await expect(cardOf(page, three.name)).toContainText("0/2 steps complete");
      await expect(cardOf(page, M.title), "no card of its own").toHaveCount(0);
    });
    await onPage(s.fCtx!, courseUrl(M), async (page) => {
      await expect(page.getByTestId("course-holders")).toContainText(`In Learning Path: ${three.name} · Step 1`);
      await expect(page.getByText("Official score", { exact: true }), "the path's result has one home, the path").toHaveCount(0);
      await expect(page.getByText("Not passed", { exact: true })).toHaveCount(0);
      await expect(page.locator(`a[href^="${courseUrl(M)}/attempts/"]`)).toHaveCount(0);
    });
  });

  test("(h) the course's attempts hidden from learners: no View your answers, and the attempt's address goes to the course page", async () => {
    const [M, three, req] = [s.M!, s.three!, s.fCtx!.request];
    let restoreError: string | null = null;
    try {
      const { error } = await svc().from("courses").update({ show_attempts_history: false }).eq("id", M.id);
      expect(error, `hide the attempts: ${error?.message}`).toBeNull();
      await onPage(s.fCtx!, pathUrl(three), async (page) => {
        await expect(page.getByRole("heading", { level: 3, name: M.title, exact: true })).toBeVisible();
        expect(await launchLinks(page, slug(), M), "the step itself is as before").toEqual([launchUrl(M, three)]);
        await expect(page.getByTestId("step-answers")).toHaveCount(0);
      });
      const r = await noFollow(req, attemptUrl(M, s.failed!));
      expect(redirectTarget(r), describe(r)).toBe(courseUrl(M));
    } finally {
      const { error } = await svc().from("courses").update({ show_attempts_history: true }).eq("id", M.id);
      restoreError = error?.message ?? null;
    }
    expect(restoreError, "the attempts shown again").toBeNull();
    expect(await served(req, pathUrl(three)), "and View your answers with them").toContain('data-testid="step-answers"');
  });

  test("(i) a forged ?choose=1 adds no product and opens no course", async () => {
    const [I, P, one] = [s.I!, s.P!, s.one!];
    await onPage(s.rCtx!, courseUrl(I, "?choose=1"), async (page) => {
      await expect(linkIn(page, "Launch course"), "held on its own: the page as before").toHaveAttribute("href", launchUrl(I));
      await expect(page.getByTestId("course-chooser")).toHaveCount(0);
    });
    await onPage(s.rCtx!, courseUrl(P, "?choose=1"), async (page) => {
      const chooser = page.getByTestId("course-chooser");
      await expect(linkIn(chooser, `Learning Path: ${one.name} · Step 1`)).toBeVisible();
      expect(await launchLinks(page, slug(), P), "one path: its button and no other").toEqual([launchUrl(P, one)]);
      await expect(page.getByText(s.three!.name), "a path of somebody else's is not named").toHaveCount(0);
    });
    const none = await noFollow(s.wCtx!.request, courseUrl(P, "?choose=1"));
    expect(redirectTarget(none), `held nowhere: ${describe(none)}`).toBe(`${dashboard()}?denied=course`);
    expect(none.body, "and not named").not.toContain(P.title);
  });

  test("(j) a course made inactive: its cards, step, page and attempts are closed, and the steps after it move up", async () => {
    const [B, T, I, P, one, req] = [s.B!, s.T!, s.I!, s.P!, s.one!, s.rCtx!.request];
    // The control: open while active ((c) and (d) saw the cards, the step and "Step 3").
    for (const id of [s.bOwn!, s.bPath!]) await served(req, attemptUrl(B, id));
    let restoreError: string | null = null;
    try {
      const { error } = await svc().from("courses").update({ is_active: false }).eq("id", B.id);
      expect(error, `deactivate the course: ${error?.message}`).toBeNull();
      for (const url of [dashboard(), library()]) {
        await onPage(s.rCtx!, url, async (page) => {
          await expect(cardOf(page, I.title), `${url}: the others stay`).toHaveCount(1);
          await expect(cardOf(page, B.title), `${url}: no card`).toHaveCount(0);
        });
      }
      await onPage(s.rCtx!, pathUrl(one), async (page) => {
        await expect(page.getByRole("heading", { level: 3, name: P.title, exact: true })).toBeVisible();
        await expect(page.getByRole("heading", { level: 3, name: B.title, exact: true }), "the step is left out").toHaveCount(0);
        await expect(page.getByTestId("step-answers"), "and its answers").toHaveCount(0);
      });
      await onPage(s.rCtx!, courseUrl(T), async (page) => {
        await expect(linkIn(page.getByTestId("course-chooser"), `Learning Path: ${one.name} · Step 2`), "the number the path's page shows").toBeVisible();
      });
      for (const url of [courseUrl(B), attemptUrl(B, s.bOwn!), attemptUrl(B, s.bPath!)]) {
        const r = await noFollow(req, url);
        expect(redirectTarget(r), `${url}: ${describe(r)}`).toBe(dashboard());
      }
    } finally {
      const { error } = await svc().from("courses").update({ is_active: true }).eq("id", B.id);
      restoreError = error?.message ?? null;
    }
    expect(restoreError, "the course reactivated").toBeNull();
    await onPage(s.rCtx!, dashboard(), async (page) => {
      await expect(cardOf(page, B.title), "active again: the saved result is back").toContainText("85%");
    });
  });

  test("(k) a path made inactive: its tile, page and attempts are closed; what the learner holds elsewhere stays", async () => {
    const [B, T, P, one, two, req] = [s.B!, s.T!, s.P!, s.one!, s.two!, s.rCtx!.request];
    await served(req, attemptUrl(B, s.bPath!));
    let restoreError: string | null = null;
    try {
      const { error } = await svc().from("learning_paths").update({ is_active: false }).eq("id", one.id);
      expect(error, `deactivate the path: ${error?.message}`).toBeNull();
      await onPage(s.rCtx!, dashboard(), async (page) => {
        await expect(cardOf(page, two.name), "the other path stays").toHaveCount(1);
        await expect(cardOf(page, one.name), "no tile").toHaveCount(0);
        await expect(cardOf(page, B.title), "B keeps its own card and result").toContainText("85%");
      });
      for (const url of [pathUrl(one), attemptUrl(B, s.bPath!)]) {
        const r = await noFollow(req, url);
        expect(redirectTarget(r), `${url}: ${describe(r)}`).toBe(dashboard());
      }
      await served(req, attemptUrl(B, s.bOwn!));
      await onPage(s.rCtx!, courseUrl(B), async (page) => {
        await expect(linkIn(page, "Review course")).toBeVisible();
        await expect(page.getByTestId("course-holders"), "B: the path is not named").toHaveCount(0);
      });
      await onPage(s.rCtx!, courseUrl(T), async (page) => {
        await expect(page.getByTestId("course-holders")).toContainText(`In Learning Path: ${two.name} · Step 1`);
        await expect(page.getByTestId("course-chooser"), "T: one path left, nothing to choose").toHaveCount(0);
        await expect(page.getByText(one.name), "T: the closed path is not named").toHaveCount(0);
      });
      const p = await noFollow(req, courseUrl(P));
      expect(redirectTarget(p), `P, held only through that path: ${describe(p)}`).toBe(`${dashboard()}?denied=course`);
    } finally {
      const { error } = await svc().from("learning_paths").update({ is_active: true }).eq("id", one.id);
      restoreError = error?.message ?? null;
    }
    expect(restoreError, "the path reactivated").toBeNull();
    await onPage(s.rCtx!, dashboard(), async (page) => {
      await expect(cardOf(page, one.name), "active again: the saved progress is back").toContainText("1/3 steps complete");
    });
  });

  test("(l) another organisation's learner opens none of these pages, by either organisation's address, and reads no name", async () => {
    const [B, T, one, req] = [s.B!, s.T!, s.one!, s.xCtx!.request];
    const theirs = `/${s.other!.slug}`;
    await served(req, `${theirs}/dashboard`); // the control: the learner is signed in
    const refused: Array<[string, string]> = [
      [courseUrl(B), "/select-org"],
      [courseUrl(T, "?choose=1"), "/select-org"],
      [launchUrl(T, one), "/select-org"],
      [pathUrl(one), "/select-org"],
      [attemptUrl(B, s.bPath!), "/select-org"],
      [`${theirs}/courses/${B.id}`, `${theirs}/dashboard`],
      [`${theirs}/courses/${T.id}?choose=1`, `${theirs}/dashboard`],
      [`${theirs}/paths/${one.id}`, `${theirs}/dashboard`],
      [`${theirs}/courses/${B.id}/attempts/${s.bPath}`, `${theirs}/courses/${B.id}`],
    ];
    for (const [url, to] of refused) {
      const r = await noFollow(req, url);
      expect(redirectTarget(r), `${url}: ${describe(r)}`).toBe(to);
      for (const name of [B.title, T.title, one.name]) expect(r.body, `${url}: names nothing`).not.toContain(name);
    }
    expect(await attemptsOf(s.x!.id), "nothing written").toEqual([]);
  });

  /** The path learners CSV as rows by the learner's address, each by its column's name. No cell of this spec holds a comma. */
  const csvOf = async (p: PathRef): Promise<Map<string, Record<string, string>>> => {
    const res = await s.adminCtx!.request.get(`/api/learning-paths/${p.id}/learners/export?orgSlug=${slug()}`, { timeout: 120_000 });
    expect(res.status(), `the CSV of ${p.name}`).toBe(200);
    const [head, ...lines] = (await res.text()).replace(/^\uFEFF/, "").trim().split("\r\n").map((l) => l.split(",").map((c) => c.replace(/^"|"$/g, "")));
    return new Map(lines.map((l) => [l[head.indexOf("Email")], Object.fromEntries(head.map((h, i) => [h, l[i]]))]));
  };
  const reportUrl = (p: PathRef, page: "reports" | "learners") => `/${slug()}/learning-paths/${p.id}/${page}`;

  test("(m) the admin's path pages: what was done in the path and nowhere else, a failed step, a learner of a Custom Group", async () => {
    const [P, M, one, three] = [s.P!, s.M!, s.one!, s.three!];
    const g = (await createAuthUser({ profile: { first_name: "Edges", last_name: "G", must_change_password: false } })) as User;
    await addMember({ organizationId: s.org!.id, userId: g.id, role: "user" });
    const { data: group, error } = await svc().from("org_groups").insert({ organization_id: s.org!.id, name: `Edges group ${rand(4)}`, group_type: "static", rules: null, is_active: true }).select("id").single();
    expect(error, `the group: ${error?.message}`).toBeNull();
    const groupId = (group as { id: string }).id;
    const { error: me } = await svc().from("org_group_members").insert({ group_id: groupId, organization_id: s.org!.id, user_id: g.id });
    expect(me, `the group's member: ${me?.message}`).toBeNull();
    const { error: ae } = await svc().from("learning_path_assignments").insert({ organization_id: s.org!.id, path_id: three.id, assignee_type: "group", group_id: groupId });
    expect(ae, `the group's assignment: ${ae?.message}`).toBeNull();

    // Path One: R passed B in it; the pass of B on its own and T in path Two are no part of it.
    await onPage(s.adminCtx!, reportUrl(one, "reports"), async (page) => {
      await expect(tileOf(page, "Assigned learners")).toHaveText("1");
      await expect(tileOf(page, "In progress")).toHaveText("1");
      await expect(rowOf(page, s.r!)).toContainText("In progress");
      await expect(rowOf(page, s.r!)).toContainText("1 / 3");
      await expect(page.getByText("Avg time")).toHaveCount(0);
    });
    const r = (await csvOf(one)).get(s.r!.email);
    expect(r, "R in the CSV of path One").toMatchObject({ Status: "in_progress", "Overall progress (%)": "33", "Current step": `Step 1: ${P.title}`, "Current step progress (%)": "", "Courses done": "1", "Courses total": "3", "Enrolled via": "user" });

    // Path Three: F failed its must-pass step; G has not started.
    await onPage(s.adminCtx!, reportUrl(three, "reports"), async (page) => {
      await expect(tileOf(page, "Assigned learners")).toHaveText("2");
      await expect(tileOf(page, "Failed")).toHaveText("1");
      await expect(tileOf(page, "Not started")).toHaveText("1");
      await expect(rowOf(page, s.f!)).toContainText("0 / 2");
    });
    await onPage(s.adminCtx!, reportUrl(three, "learners"), async (page) => {
      await expect(rowOf(page, s.f!)).toContainText("Failed");
      await expect(rowOf(page, g)).toContainText("Custom Group");
      await expect(rowOf(page, g)).toContainText("Not started");
    });
    await onPage(s.adminCtx!, `${reportUrl(three, "learners")}?via=group`, async (page) => {
      await expect(rowOf(page, g)).toHaveCount(1);
      await expect(rowOf(page, s.f!)).toHaveCount(0);
    });
    const csv = await csvOf(three);
    expect(csv.get(s.f!.email), "F in the CSV").toMatchObject({ Status: "failed", "Current step": `Step 1: ${M.title}`, "Courses done": "0" });
    expect(csv.get(g.email), "G in the CSV").toMatchObject({ Status: "not_started", "Last activity (ISO)": "", "Enrolled via": "group" });

    // The paths page lists the same learners.
    await onPage(s.adminCtx!, `/${slug()}/learning-paths`, async (page) => {
      expect(await page.content(), "the learners were read").not.toContain("This report could not be read");
      // A path opens with "Manage"; the button answers only once the page is interactive.
      const head = page.locator("h3", { hasText: three.name }).locator("xpath=ancestor::div[.//button][1]");
      const report = page.locator(`a[href="${reportUrl(three, "reports")}"]`);
      await expect(async () => {
        if (!(await report.isVisible())) await head.getByRole("button", { name: "Manage", exact: true }).click({ timeout: 2_000 });
        await expect(report).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      const learners = page.getByRole("button", { name: /^Enrolled learners/ });
      await expect(learners).toContainText("(2)");
      await learners.click();
      await expect(rowOf(page, s.f!)).toContainText("0/2");
      await expect(rowOf(page, g)).toContainText("Custom Group");
    });
  });

  test("(n) a step added after the learner finished: Completed stays, the added step is not done", async () => {
    const [T, I, two, req] = [s.T!, s.I!, s.two!, s.rCtx!.request];
    const open = (await attemptsOf(s.r!.id, T.v)).find((a) => a.context_key === `path:${two.id}`);
    expect(open, "R's attempt on T in path Two").toBeTruthy();
    await finish(req, s.r!, open!.id, "passed", 0.9);
    await expect.poll(async () => (await csvOf(two)).get(s.r!.email)?.Status, { timeout: 60_000 }).toBe("completed");
    let restoreError: string | null = null;
    try {
      const { error } = await svc().from("learning_path_courses").insert({ path_id: two.id, course_id: I.id, step_number: 2 });
      expect(error, `the added step: ${error?.message}`).toBeNull();
      expect((await csvOf(two)).get(s.r!.email), "the CSV").toMatchObject({ Status: "completed", "Overall progress (%)": "50", "Current step": `Step 2: ${I.title}`, "Courses done": "1", "Courses total": "2" });
      await onPage(s.adminCtx!, reportUrl(two, "reports"), async (page) => {
        await expect(tileOf(page, "Completed")).toHaveText("100%");
        await expect(rowOf(page, s.r!)).toContainText("Completed");
        await expect(rowOf(page, s.r!)).toContainText("1 / 2");
        await expect(page.getByText("All current steps done:")).toContainText("0 of 1");
      });
    } finally {
      const { error } = await svc().from("learning_path_courses").delete().eq("path_id", two.id).eq("course_id", I.id);
      restoreError = error?.message ?? null;
    }
    expect(restoreError, "the step taken out again").toBeNull();
  });

  test("(o) the path's pages and its CSV hold this organisation's learners only", async () => {
    const [one, x] = [s.one!, s.x!];
    const { data: team, error } = await svc().from("teams").insert({ organization_id: s.other!.id, name: "Edges far team", slug: `edges-far-${rand(4)}` }).select("id").single();
    expect(error, `the team: ${error?.message}`).toBeNull();
    const teamId = (team as { id: string }).id;
    const { error: me } = await svc().from("team_members").insert({ team_id: teamId, user_id: x.id });
    expect(me, `the team's member: ${me?.message}`).toBeNull();
    const { error: ae } = await svc().from("learning_path_assignments").insert({ organization_id: s.org!.id, path_id: one.id, assignee_type: "team", team_id: teamId });
    // A database may refuse such a row (23514); the pages are read the same either way.
    if (ae?.code !== "23514") expect(ae, `the assignment: ${ae?.message}`).toBeNull();
    await onPage(s.adminCtx!, reportUrl(one, "reports"), async (page) => {
      await expect(tileOf(page, "Assigned learners")).toHaveText("1");
      await expect(rowOf(page, s.r!)).toHaveCount(1);
      expect(await page.content(), "Reports").not.toContain(x.email);
    });
    await onPage(s.adminCtx!, reportUrl(one, "learners"), async (page) => {
      await expect(rowOf(page, s.r!)).toHaveCount(1);
      expect(await page.content(), "Learners").not.toContain(x.email);
    });
    expect([...(await csvOf(one)).keys()], "the CSV").toEqual([s.r!.email]);
    await onPage(s.adminCtx!, `/${slug()}/learning-paths`, async (page) => {
      expect(await page.content(), "the paths page").not.toContain(x.email);
    });
  });
});
