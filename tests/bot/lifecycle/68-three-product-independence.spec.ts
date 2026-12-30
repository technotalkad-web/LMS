/**
 * ADR 0024 (three independent learning products), spec 68
 * `three-product-independence` (step 62). Phase 2 slice P2-5 creates it with
 * the Start and Preview cases (R6, decision A32); P2-6 adds the launch on
 * launch_context in five blocks of their own (below the P2-5 block, each
 * with its own organisation and seed, so a red case hides only its own
 * block); P2-7 onward add grants per context, webhooks and emails.
 *
 * Start and Preview by mode (P2-5). Without ?mode=preview every role is a
 * learner with real rows; ?mode=preview is a preview for the report-viewing
 * roles only (super_owner, admin, data_analyst), whose row is
 * context_kind 'preview', preview_kind 'course', is_preview true,
 * launch_mode 'Normal', with no official tag, and is never official.
 *
 *   (r1-r3) an enrolled admin, super owner and data analyst each press Preview
 *         first and Start second (item 7); a second Preview resumes the
 *         preview. Item 5b's two mixed reads need two orders, so the roles
 *         split them:
 *         (r1, r3) the preview is COMPLETED before the Start (passed for the
 *         admin, failed for the analyst), which an attempt list that counted
 *         previews would read as the official attempt: the Start would be a
 *         revision visit and the real attempt a second, non-official run. So
 *         the Start must be a first official attempt (a new row, no Revision
 *         Mode badge, is_revision false) and the real attempt, passed on its
 *         own token, gets the LMS.OfficialResult note, while the preview gets
 *         none and no XP;
 *         (r2) the preview stays OPEN during the Start, which a routing read
 *         that counted previews would resume or close: the Start writes a new
 *         row beside it; the preview, finished after the real attempt, gets no
 *         note and no XP and leaves the real attempt as it was.
 *         Every role: two rows; the bar reads "Preview: not an official
 *         record" on the preview only; the preview row is deep-equal across
 *         the Start and the real attempt's result (the real attempt is scored
 *         alone); the learner course page offers each role a Preview link;
 *   (run) a preview that names a run is refused (phase P): ?denied=1, no row;
 *   (3b)  a plain enrolled learner's ?mode=preview: ?denied=1 and no
 *         course_attempts row written, before and after a Start of their own;
 *         their course page offers no Preview;
 *   (3c)  impersonation: a platform owner who is a plain member, enrolled,
 *         impersonating the organisation (requireOrgAccess answers
 *         super_owner): a Start is refused with ?denied=1 and writes nothing,
 *         the course page says "You're impersonating, so this course opens
 *         as a preview only." (never "not enrolled": the member is enrolled)
 *         and offers "Preview instead", a Preview is served and
 *         writes one preview row; once the
 *         impersonation ends the member's own role answers (Preview refused,
 *         Start served). A platform owner with no membership: the Start is
 *         never served and writes nothing (requireOrgAccess reads the
 *         organisation on the caller's session before the impersonation, and
 *         the organisations policy admits members only, so the launch never
 *         reaches the impersonation answer; the redirect is logged by class).
 *         Last in its block: it alone depends on the target's configuration
 *         (IMPERSONATION_SECRET on the app server);
 *   (4)   a data analyst not enrolled: the Start is refused with ?denied=1
 *         and writes nothing; the course page says "not enrolled
 *         in this course" and offers "Preview instead"; the Preview is served;
 *   (5b)  one person holds a preview row and a real row of one course:
 *         (a) a Start opens the course's current version while the preview
 *             is open on the retired one;
 *         (b) an open preview on another language does not bounce an explicit
 *             ?lang= Start to the switch confirm;
 *         (c) through the launch's language picker (no ?lang=, no saved
 *             preference), in a browser whose module content never loads:
 *             the Preview's pick saves no preference and opens Hindi; with
 *             that preview open and holding a stored assessment result (a
 *             failed statement on a sub-activity, so it stays in progress),
 *             the Start's pick of English is neither sent to the confirm nor
 *             held (the switch route answers 200, not 409), runs English and
 *             not the preview's Hindi, and closes nothing;
 *         (d) a completed preview of step 1 leaves step 2 of a strict path
 *             locked for a Start, and step 2's own Preview is still served
 *             (a preview runs outside the path's order); the path page offers
 *             a Preview link on each step, with no ?lp=;
 *         (e) an open preview on another language does not reroute a Start
 *             chosen by the saved preference onto its language (the picker of
 *             (c) always ends in an explicit ?lang=, so it never reaches this
 *             routing);
 *   (m)   a preview launch's subrequest count, measured on a local build: the
 *         server-side fetch() calls of a first preview, a resumed preview and
 *         a first Start, counted inside the app server by
 *         ./subrequest-meter.cjs (preloaded into `next start`, never into this
 *         run) and read back from SUBREQUEST_LOG. Recorded, not asserted (40
 *         is P2-6's gate, (m2) below). Registered only when SUBREQUEST_LOG
 *         is set: on a target without the meter a skipped test would turn
 *         the nightly amber (scripts/lifecycle-summary.mjs), as spec 64's
 *         staging note avoids. The middleware's own call is not in the
 *         figure (ADR 0019 estimates one).
 *
 * P2-6, the launch on launch_context (item 8; steps 22 to 26, rulings A3 and
 * P2-Q2). Every Start reads one launch_context call; the resolver's answer
 * decides the product, and its refusals reach the learner as today's
 * notices (every refusal ?denied=1, P2-N5; upcoming and locked as
 * /dashboard?upcoming= and ?locked=; one holder into that product's launch;
 * several, the course page's chooser, ?choose=1, since phase 6).
 *
 *   Block "three products" (learner R, course C held directly, in path P
 *   and on day 1 of a journey):
 *   (p1)  the example learner through three products at launch: the Library,
 *         ?lp=P and ?journey=E&day=<day id> each open a first attempt in its
 *         own context (context_kind, context_key and the tags, the journey's
 *         day id and pinned version), even after the Individual attempt
 *         passed; each relaunch resumes its own row (the journey's also by an
 *         old link's day number, and with an empty ?lp= beside it); a Library
 *         relaunch after the pass is a revision visit in the Individual
 *         context only, recorded under the key 'individual';
 *   (p2)  a forged ?lp= (a path R is not on, an unknown id, not a uuid,
 *         another organisation's path, a course that is no step of P):
 *         ?denied=1, no attempt and no enrolment written;
 *   (p3)  both product parameters; a journey launch with no day, an unknown
 *         enrolment, an unknown day id or a day number the version lacks:
 *         ?denied=1, nothing written;
 *   (p4)  a launch with no parameter of a course R holds only through path Q
 *         goes into Q's launch (?lp=Q), which then opens it in Q's context;
 *         through two paths, to the course page's chooser (?choose=1, ADR
 *         0024 step 42), which offers one launch per path and no plain
 *         Start; neither redirect nor the chooser writes;
 *   (p5)  the journey page links today's mission by the day's id (item 7;
 *         its review links are the block "journey review links" below).
 *
 *   Block "PostgREST forms" (service role only, no app request):
 *   (rv)  record_revision_visit, six names (key 'individual') and seven
 *         names (the key named), deduplicated per key over 10 seconds;
 *   (cg)  consume_grant, nine names: a path grant is unavailable in another
 *         context, opens a retake with its context in its own, then answers
 *         used; eight names: a journey grant resolves the day number through
 *         the pinned version (a number it lacks is unavailable); an unknown
 *         grant is unavailable from both; a version of another course raises
 *         22023 and consumes nothing;
 *   (rls) the learner's own session can call none of launch_context,
 *         consume_grant or record_revision_visit.
 *
 *   Block "self-enrolment" (step 24, ruling A3, P2-Q2):
 *   (s1)  Start on an "Everyone" course writes one source='self' user row
 *         (assigned by the learner, no dates) and opens the attempt in the
 *         same render: launch_context's second call reads the insert (step
 *         25's mid-render write); a second Start adds no row; an admin's
 *         assignment without dates converts the row (source admin, assigned
 *         by the admin, same id), a dated one sets the admin's date;
 *   (s2)  the same on step 1 of an "Everyone" strict path, with the path
 *         attempt in path:P; step 2 stays locked; an admin's dated path
 *         assignment converts the row;
 *   (a3)  a learner not enrolled presses Start on step 2: the self row is
 *         recorded first, then the strict order sends them to ?locked=, no
 *         attempt;
 *   (q2a) a learner whose own assignment of an "Everyone" course is dated in
 *         the future: ?upcoming=, no attempt, the admin's row unchanged;
 *   (q2b) a learner whose team holds the dated assignment starts at once,
 *         with a source='self' row of their own; the team row unchanged;
 *   (f2)  a learner not enrolled on an "Everyone" strict path presses the
 *         Start of step 1 on the path's page, reached from the dashboard's
 *         path tile (a path-only course has no card, step 42), and another on
 *         the course page: each link, read from the served page and followed
 *         through any redirect inside the course's launch (never ?denied=1),
 *         launches step 1 in the path's context with a source='self' path
 *         row (ruling A3) and no course row (the review's F2, 2026-11-15).
 *
 *   Block "grants in context" (fixture rows through the service role):
 *   (st)  a stale path grant: consume_grant expires it in the render, the
 *         rerun reads the fresh grants, and the launch is a revision visit
 *         in path:P recorded under that key;
 *   (w)   the worst path of step 70: a self-enrolling learner's first launch
 *         of step 2 of an "Everyone" strict path that consumes a path grant
 *         (A3: launch_context reads step 1 as not done before the insert and
 *         done after it, in the same render);
 *   (m2)  item 9's measured count, branch by branch, on a local build with
 *         the meter (registered only when SUBREQUEST_LOG is set): the worst
 *         path is asserted at or under 40 with the middleware's one call;
 *         the other branches are recorded;
 *   (u)   the evaluate rerun after 'used' (step 25): four concurrent Starts
 *         on one unused path grant all serve the one retake (the 'used'
 *         answer needs a request whose grant read precedes the winner's
 *         commit: reliable at a runner's latency, not guaranteed where calls
 *         take a few milliseconds, spec 53 (5)'s disclosure). Last in its
 *         block, so a red there skips neither (w) nor (m2).
 *
 *   Block "journey review links" (item 7, step 22; learner J holds two
 *   two-day journeys whose pinned versions put course B on both days, and
 *   day 1 of each is credited on course A: the state a publish leaves after
 *   it swapped day 1's course from A to B; fixture rows through the service
 *   role):
 *   (rl1) an active enrolment: the done day's row and its cell in the day
 *         grid (the two "Revise day 1" links) each open A, the course on the
 *         day's credit row, by day 1's id; no link opens day 1 on B or names a
 *         day by its number; followed, the link is a revision visit on A in
 *         the day's context, recorded under that key;
 *   (rl2) a completed enrolment: "Revisit your missions" links day 1 to A and
 *         day 2 (credited on B) to B, each by its day's id, and nothing else
 *         of the enrolment; day 1's link is a revision visit in its context.
 *
 * P2-9, the language switch per context (step 27, decisions A24 and A37,
 * criterion 23). Block "language contexts" (learner W holds bilingual cmi5
 * course L directly, in path P and on day 1 of a journey):
 *   (ls2) three Starts in English, one open row per product; the Library's
 *         row takes a scored answer inside the AU (the cmi5 hold of ADR 0014
 *         step 18), the path's row a statement;
 *   (ls3) rule (1) inside each product: ?lang=hi goes to the launch's own
 *         picker with the launch's context (?lp=, or ?journey= and the day's
 *         id, also from an old link's number) and ?switch=hi; nothing
 *         written;
 *   (ls4) the path's switch on that picker in a browser: Cancel sends
 *         nothing; OK sends the path's context, closes the path's English
 *         row only (status abandoned, its data and statements kept), leaves
 *         the Library's (assessed) and the day's open rows as they were,
 *         saves the one preference, goes on to the path's launch in Hindi,
 *         and writes one audit row, ids and language codes only;
 *   (ls5) the Library's switch is held by its own assessed row (409
 *         requires_finish, nothing written); the day's switch is not held by
 *         it, counts and closes the day's row only, with its audit row;
 *   (ls6) a context W does not hold, a preview context and a malformed one:
 *         400, nothing saved, closed or audited;
 *   (ls7) "Change language" on the path page's step and the journey page's
 *         mission link the launch's own picker in that context
 *         (?switch=choose), which renders and writes nothing.
 *
 * Phase 3, the completion writer in the request (steps 28, 31 and 32): three
 * blocks. Each organisation has a CRM address on a listener of this machine
 * and SMTP settings that reach no server, so its completion mail waits on the
 * list (migration 0118), is read there, and is cancelled in afterAll. No case
 * calls the writer.
 *
 *   Block "a cmi5 completion" (the statements route):
 *   (ef1) an Individual completion gives points, one claim, one mail under
 *         the claim's notice: key and one latched message (number 1), in the
 *         request; a revision visit adds nothing;
 *   (ef2) a granted retake: a message with number 2 and no second mail;
 *   (ef3) a path's last step: the completion row, the end banner, one path
 *         mail and the out_of_scope marker on each step; no message;
 *   (ef4) a second completed row and a revision visit after it: nothing;
 *   (ef5) the scope 'all': each step's message names the path, with the
 *         three path fields and attempt_number null;
 *   (ef6) the two last steps of a random-order path at the same moment: one
 *         completion, one claim, one mail.
 *
 *   Block "the scheduled sweep" (cmi5 rows; the SCORM ones join when
 *   SCORM_LATCH_FROM has its real value). It POSTs
 *   /api/cron/gamification-refresh itself. Both sweeps work on the whole
 *   database's queues, so it calls until its own rows are done, at most eight
 *   times, and a case that needs more fails with the count left:
 *   (sw1) the state a failed writer call leaves (fixture rows): nothing is
 *         there; the sweep writes the points, both claims and the path's
 *         completion, but no mail; the held message then goes with number 2,
 *         and the path's step is marked;
 *   (sw2) a held first attempt overtaken by a completed retake: one message,
 *         the retake's, number 2; the first is marked not_official, unsent.
 *
 *   Block "the SCORM commit route":
 *   (sc1) an Individual completion, as (ef1); the same commit again adds
 *         nothing;
 *   (sc2) a fail, then a pass on one attempt of a package without the final
 *         fail: two messages, one mail;
 *   (sc3) a path's only step: the path's mail and no course mail, the marker;
 *         a granted retake adds nothing;
 *   (sc4) an admin's Preview: its result is saved and nothing else happens.
 *
 * Phase 4, another attempt in one learning path (steps 37 and 38), through the
 * screens in a browser and the app's own routes. One organisation, no SMTP
 * settings, so its mail is recorded and none leaves; the mail's words and link
 * are not checked here.
 *   (at1) no "Request another attempt" on a path step that is not started or
 *         in progress, also when the Library's result passed; one after a
 *         failed result, on that path's page only; asked early, the route
 *         refuses;
 *   (at2) the dialog names the path; one pending row under the path's key;
 *         the other path and the Library say nothing until asked themselves;
 *   (at3) the queue shows the learner's two rows, each with its product's name,
 *         figures and confirmation;
 *   (at4) approval: a Library launch does not use the grant; the path's launch
 *         opens the retake there; the Library's result is unchanged;
 *   (at5) a path not held is refused; a grant that lapsed unused holds nobody
 *         back; two requests at once make one row; a declined request opens no
 *         retake and the step shows the note;
 *   (at6) a bulk grant in the path reaches those who failed there, a learner
 *         whose grant lapsed included, and nobody who failed the Library only;
 *         two launches at once use a grant once;
 *   (at7) a passed step needs the confirmation; its failed retake keeps the
 *         step done and the path completed;
 *   (at8) a view-only entry shows no button.
 *
 * Needs 0107 on the target database: every seed FAILS without it. By hand on
 * staging after the code is deployed, never while another lifecycle run is in
 * progress. It joined PRODUCT_SPECS in scripts/lifecycle-nightly.sh (step 73)
 * with P2-6, after its green hand run of 2026-11-15 (36 of 36); (f2) and the
 * block "journey review links" came after that run, from the slice's review,
 * and were type-checked only when they joined, as were phase 3's blocks
 * and phase 4's. Phase 3's need the app on this machine
 * (scripts/lifecycle-nightly.sh, or a local build) and LIFECYCLE_CRON_SECRET,
 * which that script sets: a missing secret or a remote app fails them, never a
 * skip. Data stays in the lifecycle-* namespace; the platform-owner marks are
 * removed in afterAll. Logs carry ids and counts only.
 */
import { test, expect, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page, type Request as PageRequest } from "@playwright/test";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { addMember, createAuthUser, createOrg, markPlatformOwner, rand, svc } from "./data";
import { assignCourse, authedContext, courseHandle, grantDecidedAfter, GUARDIAN_ROUTE_TIMEOUT_MS, scormCommit } from "./helpers";
import {
  authTokenFor,
  cmi5Zip,
  fixtureAttemptContext,
  has0107,
  scormZip,
  sessionClient,
  uploadNew,
  VERB,
  XAPI_HEADERS,
  zipFile,
} from "./p0-helpers";
import { todayStr } from "../../../lib/journey/journey";

type User = { id: string; email: string; password: string };
type Role = "admin" | "super_owner" | "data_analyst" | "user";
type Row = Record<string, unknown>;
type Att = {
  id: string;
  course_version_id: string;
  status: string;
  completion_status: string;
  success_status: string;
  score: number | null;
  is_revision: boolean | null;
  is_preview: boolean | null;
  launch_mode: string | null;
  context_kind: string | null;
  preview_kind: string | null;
  learning_path_id: string | null;
  journey_enrollment_id: string | null;
};
const ATT_COLUMNS =
  "id, course_version_id, status, completion_status, success_status, score, is_revision, is_preview, launch_mode, context_kind, preview_kind, learning_path_id, journey_enrollment_id";

const AU = "https://qa.bot/cmi5/au1";
const PREVIEW_COPY = "Preview: not an official record";
/** A course preview row as P2-5 writes it (ADR 0024 step 22's preview row, decision A32). */
const PREVIEW_ROW = {
  context_kind: "preview",
  preview_kind: "course",
  is_preview: true,
  launch_mode: "Normal",
  is_revision: false,
  learning_path_id: null,
  journey_enrollment_id: null,
};
/** A Start without a product parameter: the Individual product, never a preview or a revision. */
const REAL_ROW = { context_kind: "individual", is_preview: false, is_revision: false, learning_path_id: null, journey_enrollment_id: null };
/** The meter's log (./subrequest-meter.cjs), set only when the app server runs on this machine with the meter. */
const METER_LOG = process.env.SUBREQUEST_LOG;

// ── HTTP helpers (spec 63's noFollow, copied; spec 63 stays unchanged) ──────
type NoFollow = { status: number; location: string; body: string };

async function noFollow(req: APIRequestContext, url: string): Promise<NoFollow> {
  const res = await req.get(url, { maxRedirects: 0, timeout: 120_000 });
  const location = res.headers()["location"] ?? "";
  const body = res.status() === 200 ? await res.text() : "";
  return { status: res.status(), location, body };
}

/**
 * Where a response redirects (path and query), from a 3xx Location or from
 * Next's redirect marker in a 200 body once the loading boundary has
 * streamed; null for a page that rendered. Never a bare substring of the
 * body: every learner page carries /{org}/dashboard links.
 */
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

const describe = (r: NoFollow) => `${r.status} → ${redirectTarget(r) ?? "(rendered)"}`;
/** The launch's HTML with React's text separators removed, for copy checks. */
const text = (html: string) => html.replace(/<!-- -->/g, "");

/** A served launch: 200, no redirect, the course's iframe. Returns the iframe's src and the HTML. */
async function served(req: APIRequestContext, url: string): Promise<{ src: string; html: string }> {
  const r = await noFollow(req, url);
  expect(r.status, `${url}: ${describe(r)}`).toBe(200);
  expect(redirectTarget(r), `${url}: no redirect`).toBeNull();
  const m = /<iframe[^>]+src="([^"]+)"/.exec(r.body);
  expect(m, `${url}: the launch renders the course iframe`).toBeTruthy();
  return { src: m![1].replace(/&amp;/g, "&"), html: text(r.body) };
}

function expectPreviewBar(html: string, what: string) {
  expect(html, `${what}: the preview's bar`).toContain(PREVIEW_COPY);
  expect(html, `${what}: the preview badge`).toContain('data-testid="preview-badge"');
  expect(html, `${what}: no Continue`).not.toContain('data-testid="continue-next"');
  expect(html, `${what}: no Revision Mode badge`).not.toContain('data-testid="practice-badge"');
}

function expectStartBar(html: string, what: string) {
  expect(html, `${what}: not a preview`).not.toContain(PREVIEW_COPY);
  expect(html, `${what}: no preview badge`).not.toContain('data-testid="preview-badge"');
  expect(html, `${what}: not a revision visit`).not.toContain('data-testid="practice-badge"');
}

// ── row readers (by attempt id or by user and version; context-aware) ───────
async function rowsOf(userId: string, versionId?: string): Promise<Att[]> {
  let q = svc().from("course_attempts").select(ATT_COLUMNS).eq("user_id", userId);
  if (versionId) q = q.eq("course_version_id", versionId);
  const { data, error } = await q.order("started_at");
  expect(error, `attempts read: ${error?.message}`).toBeNull();
  return (data ?? []) as unknown as Att[];
}

async function fullRow(id: string): Promise<Row> {
  const { data, error } = await svc().from("course_attempts").select("*").eq("id", id).single();
  expect(error, `attempt ${id}: ${error?.message}`).toBeNull();
  return data as Row;
}

const previewsOf = (rows: Att[]) => rows.filter((r) => r.context_kind === "preview");
const realOf = (rows: Att[]) => rows.filter((r) => r.context_kind !== "preview");

/** The official result note (ADR 0017 step 19), written only for an official run. */
async function noteStatus(attemptId: string): Promise<string | null> {
  const { data, error } = await svc().from("xapi_state").select("content").eq("attempt_id", attemptId).eq("state_id", "LMS.OfficialResult").maybeSingle();
  expect(error, `note read: ${error?.message}`).toBeNull();
  return ((data as { content?: { status?: string } } | null)?.content?.status as string | undefined) ?? null;
}

async function xpCount(attemptId: string): Promise<number> {
  const { count, error } = await svc().from("xp_events").select("id", { count: "exact", head: true }).eq("attempt_id", attemptId);
  expect(error, `xp read: ${error?.message}`).toBeNull();
  return count ?? 0;
}

// ── cmi5 results on an attempt's own launch token (spec 63's finish, copied) ─
function statement(u: User, verb: string, registration: string, extra: Record<string, unknown> = {}) {
  return {
    id: randomUUID(),
    actor: { objectType: "Agent", name: u.email, account: { homePage: "https://qa.bot", name: u.id } },
    verb: { id: VERB(verb) },
    object: { objectType: "Activity", id: AU },
    context: { registration },
    ...extra,
  };
}

async function finish(req: APIRequestContext, u: User, attemptId: string, outcome: "passed" | "failed", scaled: number) {
  const auth = await authTokenFor(req, attemptId);
  const res = await req.post("/api/xapi/statements", {
    headers: { ...XAPI_HEADERS, Authorization: auth },
    data: [
      statement(u, "initialized", attemptId),
      statement(u, "completed", attemptId, { result: { completion: true } }),
      statement(u, outcome, attemptId, { result: { success: outcome === "passed", score: { scaled } } }),
    ],
  });
  expect(res.status(), await res.text()).toBe(200);
}

/**
 * A scored answer inside the AU, as an assessment block sends it: a failed
 * statement whose object is a sub-activity. It is stored on the attempt (the
 * switch route's hold looks for a stored passed or failed), and the attempt
 * stays in progress (only the AU's own outcome completes it).
 */
async function assessInside(req: APIRequestContext, u: User, attemptId: string) {
  const auth = await authTokenFor(req, attemptId);
  const res = await req.post("/api/xapi/statements", {
    headers: { ...XAPI_HEADERS, Authorization: auth },
    data: [
      statement(u, "initialized", attemptId),
      statement(u, "failed", attemptId, {
        object: { objectType: "Activity", id: `${AU}/assessment` },
        result: { success: false, score: { scaled: 0.3 } },
      }),
    ],
  });
  expect(res.status(), await res.text()).toBe(200);
}

async function outcomeStatements(attemptId: string): Promise<number> {
  const { count, error } = await svc()
    .from("xapi_statements")
    .select("statement_id", { count: "exact", head: true })
    .eq("attempt_id", attemptId)
    .in("verb", [VERB("passed"), VERB("failed")]);
  expect(error, `statements read: ${error?.message}`).toBeNull();
  return count ?? 0;
}

async function savedLanguage(userId: string, courseId: string): Promise<string | null> {
  const { data, error } = await svc()
    .from("course_language_preferences")
    .select("language")
    .eq("user_id", userId)
    .eq("course_id", courseId)
    .maybeSingle();
  expect(error, `preference read: ${error?.message}`).toBeNull();
  return (data as { language?: string } | null)?.language ?? null;
}

// ── the launch's language picker, in a browser (5b-c) ───────────────────────
type Sent = { method: string; url: string };

/**
 * A launch that renders the language picker (no ?lang=, no saved preference),
 * in a page whose module content never loads (spec 63's launchPage), so no
 * fixture spends an attempt's fetch token. `sent` lists the page's requests.
 */
async function pickerPage(ctx: BrowserContext, url: string): Promise<{ page: Page; sent: Sent[] }> {
  const page = await ctx.newPage();
  await page.route(/\/content\//, (r) => r.abort());
  const sent: Sent[] = [];
  page.on("request", (r) => sent.push({ method: r.method(), url: r.url() }));
  const res = await page.goto(url, { timeout: 120_000 });
  expect(res?.status(), `${url} → ${res?.status()}`).toBe(200);
  await expect(page.getByRole("heading", { name: "Choose your language" }), `${url}: the launch's language picker`).toBeVisible({
    timeout: 60_000,
  });
  return { page, sent };
}

/**
 * Picks `code` on the picker. The click is retried until hydration has
 * attached the handler, and never once `handled()` says the handler ran (it
 * sent its request): the buttons are then disabled and the page navigates.
 */
async function pick(page: Page, code: string, handled: () => boolean) {
  const button = page.getByRole("button").filter({ has: page.locator("code", { hasText: new RegExp(`^${code}$`) }) });
  await expect(button, `the picker offers ${code}`).toHaveCount(1);
  await expect(async () => {
    if (!handled()) await button.click({ timeout: 5_000 });
    expect(handled(), `the pick of ${code} reached the picker's handler`).toBe(true);
  }).toPass({ timeout: 30_000 });
}

// ── the meter (./subrequest-meter.cjs) ──────────────────────────────────────
type Metered = { path: string; status: number; fetches: number; supabase: number; other: number };

function meterLines(): Metered[] {
  if (!METER_LOG || !fs.existsSync(METER_LOG)) return [];
  return fs
    .readFileSync(METER_LOG, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Metered);
}

/** One GET of `url` and the meter's line for it (the line appended after the call began, for this path). */
async function metered(req: APIRequestContext, url: string): Promise<Metered> {
  const from = meterLines().length;
  const r = await noFollow(req, url);
  expect(r.status, `${url}: ${describe(r)}`).toBe(200);
  expect(redirectTarget(r), `${url}: served, not redirected`).toBeNull();
  let mine: Metered[] = [];
  for (let i = 0; i < 50 && mine.length === 0; i++) {
    mine = meterLines().slice(from).filter((l) => l.path === url);
    if (mine.length === 0) await new Promise((res) => setTimeout(res, 100));
  }
  expect(mine.length, `the meter logged ${url} (is the app server running with the meter and this SUBREQUEST_LOG?)`).toBe(1);
  return mine[0];
}

test.describe.serial("ADR 0024 P2-5 — Start and Preview by mode", () => {
  const s: {
    org?: { id: string; slug: string };
    setupCtx?: BrowserContext;
    users: Partial<Record<"admin" | "owner" | "analyst" | "learner" | "meter" | "imp" | "outsider", User>>;
    ctx: Partial<Record<"admin" | "owner" | "analyst" | "learner" | "meter" | "imp" | "outsider", BrowserContext>>;
    platformOwners: string[];
    /** K: the role cases, the refusals, impersonation and the meter. */
    k?: string;
    vK?: string;
    /** V: replaced in (5b-a). */
    v?: string;
    vPkg?: string;
    vV1?: string;
    vZip?: Buffer;
    /** L: English and Hindi, (5b-b) and (5b-c). */
    l?: { courseId: string; enVersion: string; hiVersion: string };
    /** A strict path P1 → P2, (5b-d) and (4). */
    p1?: string;
    p2?: string;
    vP1?: string;
    vP2?: string;
    pathId?: string;
  } = { users: {}, ctx: {}, platformOwners: [] };
  const slug = () => s.org!.slug;
  const startUrl = (courseId: string, q = "") => `/${slug()}/courses/${courseId}/launch${q}`;
  const previewUrl = (courseId: string, extra = "") => `/${slug()}/courses/${courseId}/launch?mode=preview${extra}`;
  const denied = () => `/${slug()}/dashboard?denied=1`;

  test.afterAll(async () => {
    for (const c of Object.values(s.ctx)) await c?.close().catch(() => {});
    await s.setupCtx?.close().catch(() => {});
    // No platform owner is left behind on staging by this spec.
    for (const id of s.platformOwners) await svc().from("platform_owners").delete().eq("user_id", id);
  });

  test("seed: courses K and V, bilingual L, a strict path P1 → P2; an admin, a super owner, an analyst, a learner, a metered admin and two platform owners", async ({ browser, baseURL }) => {
    expect(await has0107(), "0107 is not applied on this database: spec 68 needs course_attempts.context_kind").toBe(true);
    const org = await createOrg({ name: "Lifecycle Three Products" });
    s.org = org;
    const mk = async (key: keyof typeof s.users, role: Role | null) => {
      const u = (await createAuthUser({ profile: { first_name: "Products", last_name: key, must_change_password: false } })) as User;
      if (role) await addMember({ organizationId: org.id, userId: u.id, role });
      s.users[key] = u;
      return u;
    };
    const setup = (await createAuthUser({ profile: { first_name: "Products", last_name: "Setup", must_change_password: false } })) as User;
    await addMember({ organizationId: org.id, userId: setup.id, role: "super_owner" });
    s.setupCtx = await authedContext(browser, baseURL!, setup.email, setup.password);
    const areq = s.setupCtx.request;

    const admin = await mk("admin", "admin");
    const owner = await mk("owner", "super_owner");
    const analyst = await mk("analyst", "data_analyst");
    const learner = await mk("learner", "user");
    const meter = await mk("meter", "admin");
    const imp = await mk("imp", "user");
    const outsider = await mk("outsider", null);
    for (const u of [imp, outsider]) {
      await markPlatformOwner(u.id);
      s.platformOwners.push(u.id);
    }

    const tag = rand(6);
    const up = async (name: string, buf: Buffer) => {
      const r = await uploadNew(areq, org.slug, name, buf);
      expect(r.ok(), `upload ${name} → ${r.status()}: ${await r.text()}`).toBeTruthy();
      return (await r.json()).courseId as string;
    };
    s.k = await up("k.zip", await cmi5Zip({ courseId: `urn:qa:products:${tag}:k`, title: "QA Products K" }));
    s.vK = (await courseHandle(s.k)).versionId;
    s.vZip = await cmi5Zip({ courseId: `urn:qa:products:${tag}:v`, title: "QA Products V" });
    s.v = await up("v.zip", s.vZip);
    s.vV1 = (await courseHandle(s.v)).versionId;
    const { data: vp, error: vpErr } = await svc().from("course_packages").select("id").eq("course_id", s.v).single();
    expect(vpErr, `V's package: ${vpErr?.message}`).toBeNull();
    s.vPkg = (vp as { id: string }).id;
    s.p1 = await up("p1.zip", await cmi5Zip({ courseId: `urn:qa:products:${tag}:p1`, title: "QA Products Step One" }));
    s.p2 = await up("p2.zip", await cmi5Zip({ courseId: `urn:qa:products:${tag}:p2`, title: "QA Products Step Two" }));
    s.vP1 = (await courseHandle(s.p1)).versionId;
    s.vP2 = (await courseHandle(s.p2)).versionId;

    // L in English and Hindi (spec 53's bilingual(), inline).
    const lZip = await cmi5Zip({ courseId: `urn:qa:products:${tag}:l`, title: "QA Products L" });
    const lId = await up("l.zip", lZip);
    const { data: l0 } = await svc().from("course_packages").select("id, current_version_id").eq("course_id", lId).single();
    const enPkg = (l0 as { id: string }).id;
    const promote = await areq.patch(`/api/courses/${lId}/packages/${enPkg}`, { data: { orgSlug: org.slug, language: "en", display_name: "English" } });
    expect(promote.ok(), `promote → ${promote.status()}: ${await promote.text()}`).toBeTruthy();
    const addHi = await areq.post(`/api/courses/${lId}/packages`, {
      multipart: { orgSlug: org.slug, language: "hi", display_name: "Hindi", file: zipFile("l.zip", lZip) },
      timeout: GUARDIAN_ROUTE_TIMEOUT_MS,
    });
    expect(addHi.ok(), `add hi → ${addHi.status()}: ${await addHi.text()}`).toBeTruthy();
    const { data: hi } = await svc().from("course_packages").select("current_version_id").eq("course_id", lId).eq("language", "hi").single();
    s.l = {
      courseId: lId,
      enVersion: (l0 as { current_version_id: string }).current_version_id,
      hiVersion: (hi as { current_version_id: string }).current_version_id,
    };

    const { data: p, error: pathErr } = await svc()
      .from("learning_paths")
      .insert({ organization_id: org.id, name: "Products Path", slug: `qa-prd-${rand(6)}`, sequence_mode: "strict" })
      .select("id")
      .single();
    expect(pathErr, `path seed: ${pathErr?.message}`).toBeNull();
    s.pathId = (p as { id: string }).id;
    const { error: se } = await svc().from("learning_path_courses").insert([
      { path_id: s.pathId, course_id: s.p1, step_number: 1 },
      { path_id: s.pathId, course_id: s.p2, step_number: 2 },
    ]);
    expect(se, `path steps: ${se?.message}`).toBeNull();
    const { error: pae } = await svc()
      .from("learning_path_assignments")
      .insert({ organization_id: org.id, path_id: s.pathId, assignee_type: "user", user_id: owner.id });
    expect(pae, `path assignment: ${pae?.message}`).toBeNull();

    // Enrolment: every role-case user, the learner, the metered admin and the
    // member platform owner on K; the admin on V; the analyst (5b-b), the
    // super owner (5b-c) and the admin (5b-e) on L. The analyst holds nothing
    // on the path (case 4).
    for (const u of [admin, owner, analyst, learner, meter, imp]) await assignCourse(areq, org.slug, s.k, u.id);
    await assignCourse(areq, org.slug, s.v, admin.id);
    for (const u of [analyst, owner, admin]) await assignCourse(areq, org.slug, lId, u.id);

    for (const key of Object.keys(s.users) as Array<keyof typeof s.users>) {
      const u = s.users[key]!;
      s.ctx[key] = await authedContext(browser, baseURL!, u.email, u.password);
    }
  });

  // Item 5b's two mixed reads need two orders (header, r1-r3). "completed": the
  // preview is finished before the Start, so an attempt list that counted it
  // would make the Start a revision visit and the real attempt a second,
  // non-official run. "open": the preview is open during the Start, so a
  // routing read that counted it would resume or close it.
  for (const [n, key, label, order, previewOutcome, previewScore] of [
    ["r1", "admin", "admin", "completed", "passed", 0.9],
    ["r2", "owner", "super owner", "open", "failed", 0.2],
    ["r3", "analyst", "data analyst", "completed", "failed", 0.3],
  ] as const) {
    const how = order === "completed" ? "the preview completed, then Start" : "then Start with the preview open";
    test(`(${n}) an enrolled ${label}: Preview first, ${how}; a first official attempt beside the preview, scored alone`, async () => {
      const u = s.users[key]!;
      const req = s.ctx[key]!.request;
      expect(await rowsOf(u.id, s.vK), "nothing before the Preview").toEqual([]);

      // The learner course page offers this role a Preview (step 23's buttons).
      const page = await req.get(`/${slug()}/courses/${s.k}`, { timeout: 120_000 });
      expect(page.ok(), `course page → ${page.status()}`).toBeTruthy();
      expect(await page.text(), "the course page's Preview link").toContain(`/courses/${s.k}/launch?mode=preview`);

      // Preview: one preview row, resumed by a second Preview.
      const pv = await served(req, previewUrl(s.k!));
      expect(pv.src).toContain(`/content/v/${s.vK}/`);
      expectPreviewBar(pv.html, "Preview");
      let rows = await rowsOf(u.id, s.vK);
      expect(rows.length, "one row after the Preview").toBe(1);
      expect(rows[0]).toMatchObject({ ...PREVIEW_ROW, status: "in_progress" });
      const previewId = rows[0].id;
      expectPreviewBar((await served(req, previewUrl(s.k!))).html, "Preview again");
      rows = await rowsOf(u.id, s.vK);
      expect(rows.map((r) => r.id), "the second Preview resumes the preview").toEqual([previewId]);

      if (order === "completed") {
        // The preview's own result, before the Start: never official.
        await finish(req, u, previewId, previewOutcome, previewScore);
        const done = await fullRow(previewId);
        expect([done.completion_status, done.success_status], "the preview is complete before the Start").toEqual(["completed", previewOutcome]);
        expect(await noteStatus(previewId), "no official note for the preview").toBeNull();
        expect(await xpCount(previewId), "no XP for the preview").toBe(0);
      }
      const previewBefore = await fullRow(previewId);

      // Start: a new real row beside the preview, a first official attempt.
      const st = await served(req, startUrl(s.k!));
      expect(st.src).toContain(`/content/v/${s.vK}/`);
      expectStartBar(st.html, "Start");
      rows = await rowsOf(u.id, s.vK);
      expect(rows.length, "two rows: the preview and the real attempt").toBe(2);
      const real = realOf(rows);
      expect(real.length, "one real row").toBe(1);
      expect(real[0].id, "a new row: the Start never resumes the preview").not.toBe(previewId);
      expect(real[0], "a first attempt, not a revision visit").toMatchObject({ ...REAL_ROW, status: "in_progress" });
      expect([null, "Normal"], "a learner's launch mode (Normal with ALDS_P4 on), never Review").toContain(real[0].launch_mode);
      expect(
        await fullRow(previewId),
        order === "completed" ? "the Start left the completed preview as it was" : "the Start left the open preview as it was: not resumed, not closed"
      ).toEqual(previewBefore);

      // The real attempt, passed on its own token, is the official one: had the
      // completed preview been counted, it would hold the official slot and
      // this row would get no note.
      await finish(req, u, real[0].id, "passed", 0.8);
      const realAfter = await fullRow(real[0].id);
      expect([realAfter.status, realAfter.success_status, realAfter.score]).toEqual(["passed", "passed", 0.8]);
      expect(await noteStatus(real[0].id), "the official result note on the real attempt").toBe("passed");
      expect(await fullRow(previewId), "the preview is still as it was").toEqual(previewBefore);
      expect(await noteStatus(previewId), "no note on the preview").toBeNull();
      expect(await xpCount(previewId), "no XP for the preview").toBe(0);

      if (order === "open") {
        // The preview, finished afterwards: never official; the real attempt stays.
        await finish(req, u, previewId, previewOutcome, previewScore);
        const previewDone = await fullRow(previewId);
        expect([previewDone.completion_status, previewDone.success_status], "the preview's own result").toEqual(["completed", previewOutcome]);
        expect(await noteStatus(previewId), "no official note for the preview").toBeNull();
        expect(await xpCount(previewId), "no XP for the preview").toBe(0);
        expect(await fullRow(real[0].id), "the real attempt is as its own result left it").toEqual(realAfter);
        expect(await noteStatus(real[0].id), "the real attempt's note is unchanged").toBe("passed");
      }
      expect((await rowsOf(u.id, s.vK)).length, "still two rows").toBe(2);
    });
  }

  test("(run) a preview that names a run is refused (phase P): ?denied=1, no row", async () => {
    const u = s.users.admin!;
    const before = (await rowsOf(u.id)).map((r) => r.id);
    const r = await noFollow(s.ctx.admin!.request, previewUrl(s.k!, `&run=${randomUUID()}`));
    expect(redirectTarget(r), describe(r)).toBe(denied());
    expect((await rowsOf(u.id)).map((x) => x.id), "no row written").toEqual(before);
  });

  test("(3b) a plain enrolled learner's ?mode=preview is refused with ?denied=1 and writes no row, before and after a Start", async () => {
    const u = s.users.learner!;
    const req = s.ctx.learner!.request;
    const page = await req.get(`/${slug()}/courses/${s.k}`, { timeout: 120_000 });
    expect(page.ok(), `course page → ${page.status()}`).toBeTruthy();
    expect(await page.text(), "no Preview link for a plain user").not.toContain("launch?mode=preview");

    const r = await noFollow(req, previewUrl(s.k!));
    expect(redirectTarget(r), describe(r)).toBe(denied());
    expect(await rowsOf(u.id), "no course_attempts row of any course").toEqual([]);

    // The learner is enrolled: a Start is served and is a real attempt.
    expectStartBar((await served(req, startUrl(s.k!))).html, "Start");
    const rows = await rowsOf(u.id);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ ...REAL_ROW, course_version_id: s.vK, status: "in_progress" });

    const again = await noFollow(req, previewUrl(s.k!));
    expect(redirectTarget(again), describe(again)).toBe(denied());
    expect((await rowsOf(u.id)).map((x) => x.id), "still the one real row").toEqual([rows[0].id]);
  });

  test("(4) a data analyst not enrolled: the Start is refused and writes nothing; the Preview is served", async () => {
    const u = s.users.analyst!;
    const req = s.ctx.analyst!.request;
    // No role bypass for a Start any more (step 23): today's denied notice.
    const r = await noFollow(req, startUrl(s.p1!));
    expect(redirectTarget(r), `the not-enrolled Start: ${describe(r)}`).toBe(denied());
    expect(await rowsOf(u.id, s.vP1), "nothing written").toEqual([]);
    // The course page: "You're not enrolled in this course" and, for a
    // report-viewing role, "Preview instead" (step 23's buttons).
    const cp = await req.get(`/${slug()}/courses/${s.p1}`, { timeout: 120_000 });
    expect(cp.ok(), `course page → ${cp.status()}`).toBeTruthy();
    const cpHtml = text(await cp.text());
    expect(cpHtml, "the not-enrolled notice").toContain('data-testid="not-enrolled"');
    expect(cpHtml).toContain("not enrolled in this course");
    const instead = /<a[^>]*data-testid="preview-instead"[^>]*>/.exec(cpHtml)?.[0] ?? "";
    expect(instead, "Preview instead opens this course's preview").toContain(`/courses/${s.p1}/launch?mode=preview"`);
    expectPreviewBar((await served(req, previewUrl(s.p1!))).html, "not-enrolled Preview");
    const rows = await rowsOf(u.id, s.vP1);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ ...PREVIEW_ROW, status: "in_progress" });
  });

  test("(5b-a) a Start opens the course's current version while a preview is open on the retired one", async () => {
    const u = s.users.admin!;
    const req = s.ctx.admin!.request;
    expect((await served(req, previewUrl(s.v!))).src).toContain(`/content/v/${s.vV1}/`);
    const [pv] = await rowsOf(u.id, s.vV1);
    expect(pv).toMatchObject({ ...PREVIEW_ROW, status: "in_progress" });
    const previewBefore = await fullRow(pv.id);

    // Replace content, grandfather: v1 retired, v2 current; open rows stay.
    const replace = await s.setupCtx!.request.post(`/api/courses/${s.v}/packages/${s.vPkg}/versions`, {
      multipart: { orgSlug: slug(), mode: "grandfather", file: zipFile("v.zip", s.vZip!) },
      timeout: GUARDIAN_ROUTE_TIMEOUT_MS,
    });
    expect(replace.ok(), `replace → ${replace.status()}: ${await replace.text()}`).toBeTruthy();
    const v2 = (await replace.json()).version_id as string;
    expect(v2).not.toBe(s.vV1);

    const st = await served(req, startUrl(s.v!));
    expect(st.src, "the Start runs the current version, not the preview's").toContain(`/content/v/${v2}/`);
    expectStartBar(st.html, "Start");
    const onV2 = await rowsOf(u.id, v2);
    expect(onV2.length).toBe(1);
    expect(onV2[0]).toMatchObject({ ...REAL_ROW, status: "in_progress" });
    expect((await rowsOf(u.id, s.vV1)).map((r) => r.id), "v1 holds only the preview").toEqual([pv.id]);
    expect(await fullRow(pv.id), "the preview is as it was").toEqual(previewBefore);
  });

  test("(5b-b) an open preview on Hindi does not bounce an explicit ?lang=en Start to the switch confirm", async () => {
    const u = s.users.analyst!;
    const req = s.ctx.analyst!.request;
    const L = s.l!;
    expect((await served(req, previewUrl(L.courseId, "&lang=hi"))).src).toContain(`/content/v/${L.hiVersion}/`);
    const [pv] = await rowsOf(u.id, L.hiVersion);
    expect(pv).toMatchObject({ ...PREVIEW_ROW, status: "in_progress" });
    const previewBefore = await fullRow(pv.id);

    // served(): a 200 that renders, never the redirect to ?switch=en.
    const st = await served(req, startUrl(L.courseId, "?lang=en"));
    expect(st.src, "English runs").toContain(`/content/v/${L.enVersion}/`);
    expectStartBar(st.html, "Start");
    const en = await rowsOf(u.id, L.enVersion);
    expect(en.length, "one real attempt in English").toBe(1);
    expect(en[0]).toMatchObject({ ...REAL_ROW, status: "in_progress" });
    expect((await rowsOf(u.id, L.hiVersion)).map((x) => x.id), "Hindi holds only the preview").toEqual([pv.id]);
    expect(await fullRow(pv.id), "the preview is as it was").toEqual(previewBefore);
  });

  test("(5b-c) through the launch's language picker, an open assessed preview on Hindi neither confirms nor holds a Start of English, which runs English, not the preview's Hindi", async () => {
    const u = s.users.owner!;
    const ctx = s.ctx.owner!;
    const L = s.l!;
    const launchPath = `/${slug()}/courses/${L.courseId}/launch`;
    const prefPath = `/api/courses/${L.courseId}/language-preference`;
    const isPut = (r: Sent) => r.method === "PUT" && new URL(r.url).pathname === prefPath;
    expect(await savedLanguage(u.id, L.courseId), "no saved language: the launch shows its picker").toBeNull();
    expect(await rowsOf(u.id, L.enVersion), "nothing on English yet").toEqual([]);
    expect(await rowsOf(u.id, L.hiVersion), "nothing on Hindi yet").toEqual([]);

    // The Preview: the picker's Hindi opens the preview, with no PUT.
    const p = await pickerPage(ctx, previewUrl(L.courseId));
    const toHi = (x: URL) => x.pathname === launchPath && x.searchParams.get("lang") === "hi" && x.searchParams.get("mode") === "preview";
    await pick(p.page, "hi", () => p.sent.some((r) => r.method === "GET" && toHi(new URL(r.url))));
    await p.page.waitForURL(toHi, { timeout: 120_000 });
    await expect(p.page.getByTestId("launch-bar"), "the Hindi preview runs").toBeVisible({ timeout: 60_000 });
    await expect(p.page.getByTestId("preview-badge"), "the preview's bar").toHaveCount(1);
    expect(await p.page.locator("iframe").first().getAttribute("src"), "Hindi runs").toContain(`/content/v/${L.hiVersion}/`);
    expect(p.sent.filter(isPut).length, "a Preview's pick sends no switch").toBe(0);
    await p.page.close();
    expect(await savedLanguage(u.id, L.courseId), "a Preview saves no language preference").toBeNull();
    const [pv] = await rowsOf(u.id, L.hiVersion);
    expect(pv).toMatchObject({ ...PREVIEW_ROW, status: "in_progress" });

    // An answer inside the preview's assessment: a switch route that counted
    // the preview would hold the Start (requires_finish), and without it would
    // send the Start to its confirm (requires_confirm).
    await assessInside(ctx.request, u, pv.id);
    expect(await outcomeStatements(pv.id), "the preview holds a stored assessment result").toBe(1);
    const previewBefore = await fullRow(pv.id);
    expect(previewBefore.status, "the preview is still open").toBe("in_progress");
    expect(previewBefore.completion_status, "a sub-activity's result does not complete it").not.toBe("completed");

    // The Start: the picker's English goes through the switch route.
    const st = await pickerPage(ctx, startUrl(L.courseId));
    const put = st.page.waitForResponse((r) => r.request().method() === "PUT" && new URL(r.url()).pathname === prefPath, {
      timeout: 60_000,
    });
    // If the pick fails first, its own error is the case's; the wait's later
    // timeout must not land on another case.
    put.catch(() => {});
    await pick(st.page, "en", () => st.sent.some(isPut));
    const putRes = await put;
    const putStatus = putRes.status();
    const putBody = putStatus === 200 ? "" : await putRes.text().catch(() => "");
    expect(putStatus, `the picker's switch is neither sent to the confirm nor held (409): ${putBody}`).toBe(200);
    await expect(st.page.getByTestId("launch-bar"), "the Start runs (not the switch confirm, not the picker's message)").toBeVisible({
      timeout: 120_000,
    });
    const at = new URL(st.page.url());
    expect([at.pathname, at.searchParams.get("lang"), at.searchParams.has("mode")], "the launch of English, not a preview").toEqual([
      launchPath,
      "en",
      false,
    ]);
    await expect(st.page.getByTestId("preview-badge"), "not a preview").toHaveCount(0);
    await expect(st.page.getByTestId("practice-badge"), "not a revision visit").toHaveCount(0);
    expect(await st.page.locator("iframe").first().getAttribute("src"), "English runs, not the preview's Hindi").toContain(
      `/content/v/${L.enVersion}/`
    );
    expect(st.sent.filter(isPut).length, "one switch request").toBe(1);
    await st.page.close();

    expect(await savedLanguage(u.id, L.courseId), "the Start's pick saved English").toBe("en");
    const en = await rowsOf(u.id, L.enVersion);
    expect(en.length, "one real attempt in English").toBe(1);
    expect(en[0]).toMatchObject({ ...REAL_ROW, status: "in_progress" });
    expect((await rowsOf(u.id, L.hiVersion)).map((x) => x.id), "Hindi holds only the preview").toEqual([pv.id]);
    expect(await fullRow(pv.id), "the preview is as it was: open, not closed by the switch").toEqual(previewBefore);
  });

  test("(5b-d) a completed preview of step 1 leaves step 2 of a strict path locked for a Start", async () => {
    const u = s.users.owner!;
    const req = s.ctx.owner!.request;
    // The path page: a Preview link on each step, with no ?lp=.
    const pathPage = await req.get(`/${slug()}/paths/${s.pathId}`, { timeout: 120_000 });
    expect(pathPage.ok(), `path page → ${pathPage.status()}`).toBeTruthy();
    const pathHtml = (await pathPage.text()).replace(/&amp;/g, "&");
    for (const c of [s.p1!, s.p2!]) expect(pathHtml, `step ${c === s.p1 ? 1 : 2}'s Preview link`).toContain(`/courses/${c}/launch?mode=preview`);
    expect(pathHtml, "a Preview link carries no ?lp=").not.toMatch(/launch\?mode=preview[^"]*lp=/);

    expectPreviewBar((await served(req, previewUrl(s.p1!))).html, "step 1's Preview");
    const [pv] = await rowsOf(u.id, s.vP1);
    expect(pv).toMatchObject({ ...PREVIEW_ROW, status: "in_progress" });
    await finish(req, u, pv.id, "passed", 0.9);
    const done = await fullRow(pv.id);
    expect([done.completion_status, done.success_status], "the preview of step 1 is complete and passed").toEqual(["completed", "passed"]);
    expect(await noteStatus(pv.id), "never official").toBeNull();
    expect(await xpCount(pv.id), "no XP").toBe(0);
    expect(realOf(await rowsOf(u.id, s.vP1)), "no real attempt on step 1").toEqual([]);

    const r = await noFollow(req, startUrl(s.p2!, `?lp=${s.pathId}`));
    expect(redirectTarget(r), `step 2 stays locked: ${describe(r)}`).toBe(`/${slug()}/dashboard?locked=${s.p2}`);
    expect(await rowsOf(u.id, s.vP2), "nothing written on step 2").toEqual([]);
    // A preview runs outside the path's order: step 2's Preview is served.
    expectPreviewBar((await served(req, previewUrl(s.p2!))).html, "step 2's Preview");
    const onP2 = await rowsOf(u.id, s.vP2);
    expect(onP2.length).toBe(1);
    expect(onP2[0]).toMatchObject({ ...PREVIEW_ROW, status: "in_progress" });
  });

  test("(5b-e) an open preview on Hindi does not reroute a Start chosen by the saved preference (English)", async () => {
    const u = s.users.admin!;
    const req = s.ctx.admin!.request;
    const L = s.l!;
    expect(await rowsOf(u.id, L.enVersion), "nothing on English yet").toEqual([]);
    // The preference first, so the Start below is chosen by it (the picker of
    // (5b-c) always ends in an explicit ?lang=). (5b-c) holds the switch
    // route's own answer with a preview open.
    const pref = await req.put(`/api/courses/${L.courseId}/language-preference`, { data: { orgSlug: slug(), language: "en" } });
    expect(pref.status(), await pref.text()).toBe(200);
    expect((await served(req, previewUrl(L.courseId, "&lang=hi"))).src).toContain(`/content/v/${L.hiVersion}/`);
    const [pv] = await rowsOf(u.id, L.hiVersion);
    expect(pv).toMatchObject({ ...PREVIEW_ROW, status: "in_progress" });
    const previewBefore = await fullRow(pv.id);

    const st = await served(req, startUrl(L.courseId));
    expect(st.src, "the preference's language runs, not the preview's").toContain(`/content/v/${L.enVersion}/`);
    expectStartBar(st.html, "Start");
    const en = await rowsOf(u.id, L.enVersion);
    expect(en.length, "one real attempt in English").toBe(1);
    expect(en[0]).toMatchObject({ ...REAL_ROW, status: "in_progress" });
    expect((await rowsOf(u.id, L.hiVersion)).map((x) => x.id), "Hindi holds only the preview").toEqual([pv.id]);
    expect(await fullRow(pv.id), "the preview is as it was").toEqual(previewBefore);
  });

  // Registered only where the meter runs (the app server here with
  // NODE_OPTIONS=--require ./tests/bot/lifecycle/subrequest-meter.cjs and
  // SUBREQUEST_LOG set for both): a skipped test would turn the nightly amber.
  if (METER_LOG) test("(m) a preview launch's subrequest count, measured on a local build", async () => {
    const u = s.users.meter!;
    const req = s.ctx.meter!.request;
    expect(await rowsOf(u.id), "a fresh admin").toEqual([]);
    const first = await metered(req, previewUrl(s.k!));
    const resume = await metered(req, previewUrl(s.k!));
    const start = await metered(req, startUrl(s.k!));
    const rows = await rowsOf(u.id, s.vK);
    expect(previewsOf(rows).length, "one preview").toBe(1);
    expect(realOf(rows).length, "one real attempt").toBe(1);
    const fmt = (m: Metered) => `${m.fetches} (database ${m.supabase}, other ${m.other})`;
    const line =
      `server-side fetches per request, middleware not included: first Preview ${fmt(first)}; ` +
      `resumed Preview ${fmt(resume)}; first Start ${fmt(start)}`;
    console.log(`[spec 68] subrequests: ${line}`);
    test.info().annotations.push({ type: "subrequests", description: line });
  });

  // Last in its block: the one case that depends on the target's configuration
  // (IMPERSONATION_SECRET on the app server, the Secure impersonation cookie),
  // so a red here skips no other case.
  test("(3c) impersonation: a Start is refused with ?denied=1 and writes nothing; Preview stays allowed", async () => {
    const u = s.users.imp!;
    const ctx = s.ctx.imp!;
    const startImp = await ctx.request.post("/api/super/impersonate", { data: { org_id: s.org!.id, reason: "lifecycle spec 68 (ADR 0024 P2-5 3c)" } });
    expect(startImp.status(), `impersonate → ${startImp.status()} (the target needs IMPERSONATION_SECRET): ${await startImp.text()}`).toBeLessThan(400);
    expect((await ctx.cookies()).some((c) => c.name === "lms_impersonation"), "the impersonation cookie is set").toBe(true);
    try {
      const active = await ctx.request.get("/api/super/impersonate");
      expect(await active.text(), "the impersonation is active for this organisation").toContain(s.org!.id);
      // The course page offers an impersonator the preview only, with its own
      // line: the member is enrolled in K, so never "not enrolled". (The
      // asserted copy has no apostrophe: React escapes one in served HTML.)
      const cp = await ctx.request.get(`/${slug()}/courses/${s.k}`, { timeout: 120_000 });
      expect(cp.ok(), `course page → ${cp.status()}`).toBeTruthy();
      const cpHtml = text(await cp.text());
      expect(cpHtml, "the impersonation card").toContain('data-testid="impersonation-preview-only"');
      expect(cpHtml, "the impersonation line").toContain("impersonating, so this course opens as a preview only.");
      expect(cpHtml, "no not-enrolled card for an enrolled impersonator").not.toContain('data-testid="not-enrolled"');
      expect(cpHtml, "no not-enrolled line for an enrolled impersonator").not.toContain("not enrolled in this course");
      expect(cpHtml, "Preview instead, for an impersonator").toContain('data-testid="preview-instead"');

      const r = await noFollow(ctx.request, startUrl(s.k!));
      expect(redirectTarget(r), describe(r)).toBe(denied());
      expect(await rowsOf(u.id), "an impersonated Start writes nothing").toEqual([]);

      const pv = await served(ctx.request, previewUrl(s.k!));
      expectPreviewBar(pv.html, "impersonated Preview");
      const rows = await rowsOf(u.id);
      expect(rows.length, "one row: the preview").toBe(1);
      expect(rows[0]).toMatchObject({ ...PREVIEW_ROW, course_version_id: s.vK, status: "in_progress" });
    } finally {
      const end = await ctx.request.delete("/api/super/impersonate");
      expect(end.status(), `end impersonation → ${end.status()}`).toBeLessThan(400);
    }

    // The impersonation over, the member's own role (user) answers: no
    // Preview; a Start is a real attempt (the refusal above was the ruling's).
    const refused = await noFollow(ctx.request, previewUrl(s.k!));
    expect(redirectTarget(refused), describe(refused)).toBe(denied());
    expectStartBar((await served(ctx.request, startUrl(s.k!))).html, "own Start");
    const rows = await rowsOf(u.id, s.vK);
    expect(previewsOf(rows).length, "the preview").toBe(1);
    expect(realOf(rows).length, "and one real attempt").toBe(1);
    expect(realOf(rows)[0]).toMatchObject({ ...REAL_ROW, status: "in_progress" });

    // A platform owner with no membership: never a served Start, never a row.
    const outCtx = s.ctx.outsider!;
    const out = await outCtx.request.post("/api/super/impersonate", { data: { org_id: s.org!.id, reason: "lifecycle spec 68 (ADR 0024 P2-5 3c)" } });
    expect(out.status(), `impersonate (no membership) → ${out.status()}`).toBeLessThan(400);
    try {
      const o = await noFollow(outCtx.request, startUrl(s.k!));
      const target = redirectTarget(o);
      expect(o.status === 200 && target === null, `a non-member's Start is not served: ${describe(o)}`).toBe(false);
      const op = await noFollow(outCtx.request, previewUrl(s.k!));
      const cls = (t: string | null) => (t === null ? "rendered" : t.startsWith("/select-org") ? "select-org" : t.includes("denied=1") ? "denied" : "other");
      console.log(`[spec 68] non-member impersonator: Start → ${cls(target)}, Preview → ${cls(redirectTarget(op))}`);
      expect(realOf(await rowsOf(s.users.outsider!.id)), "no real attempt for a non-member").toEqual([]);
    } finally {
      await outCtx.request.delete("/api/super/impersonate");
    }
  });
});

// ════════════════════════════════════════════════════════════════════════════
// P2-6: the launch on launch_context (ADR 0024 phase 2, item 8). Five blocks,
// each with its own organisation and seed: a failed test restarts the worker
// and skips the rest of its own block only, and no block reads another's seed.
// ════════════════════════════════════════════════════════════════════════════

type Course = { id: string; v: string };
type Journey = { programId: string; dayId: string; versionId: string };
/** A course_attempts row with its context columns (0107). */
type CtxAtt = Att & {
  journey_day: number | null;
  journey_day_id: string | null;
  journey_version_id: string | null;
  context_key: string | null;
};
const CTX_COLUMNS = `${ATT_COLUMNS}, journey_day, journey_day_id, journey_version_id, context_key`;
/** An enrolment row (course_assignments or learning_path_assignments), as P2-6 writes and converts it. */
type Enrolment = {
  id: string;
  assignee_type: string;
  user_id: string | null;
  team_id: string | null;
  source: string;
  assigned_by: string | null;
  due_at: string | null;
  organization_id: string;
};
const ENROLMENT_COLUMNS = "id, assignee_type, user_id, team_id, source, assigned_by, due_at, organization_id";
type CourseEnrolment = Enrolment & { release_at: string | null };
type Grant = { status: string; used_at: string | null; used_attempt_id: string | null; decision_note: string | null; context_key: string | null };
/** launch_context's path answer (0107 section 6p), the keys these cases read. */
type PathFact = {
  found: boolean;
  visibility?: string;
  sequence_mode?: string | null;
  enrolled?: boolean;
  self_row?: boolean;
  course_step?: number | null;
  steps?: Array<{ course_id: string; step_number: number; done: boolean }>;
};
type ConsumeAnswer = { outcome: string; attempt_id: string | null; abandoned_ids: string[] | null };

/** The middleware's own subrequest, which the meter does not see (ADR 0019 estimates one). */
const MIDDLEWARE_SUBREQUESTS = 1;
/** Step 70's gate for one launch request: 40 of the Workers budget of 50. */
const LAUNCH_BUDGET = 40;
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const sameInstant = (a: string | null | undefined, b: string | null | undefined) =>
  typeof a === "string" && typeof b === "string" && Date.parse(a) === Date.parse(b);

async function ctxRows(userId: string, versionId?: string): Promise<CtxAtt[]> {
  let q = svc().from("course_attempts").select(CTX_COLUMNS).eq("user_id", userId);
  if (versionId) q = q.eq("course_version_id", versionId);
  const { data, error } = await q.order("started_at");
  expect(error, `attempts read: ${error?.message}`).toBeNull();
  return (data ?? []) as unknown as CtxAtt[];
}

/** Every attempt id of a user, sorted: a refusal writes none. */
const attemptIds = async (userId: string) => (await ctxRows(userId)).map((r) => r.id).sort();

/** The attempt a served cmi5 launch runs: its registration (the launch page's cmi5 launch parameters). */
function registrationOf(src: string): string | null {
  try {
    return new URL(src, "http://x.invalid").searchParams.get("registration");
  } catch {
    return null;
  }
}

async function courseEnrolments(courseId: string, userId: string): Promise<CourseEnrolment[]> {
  const { data, error } = await svc()
    .from("course_assignments")
    .select(`${ENROLMENT_COLUMNS}, release_at`)
    .eq("course_id", courseId)
    .eq("user_id", userId)
    .order("assigned_at");
  expect(error, `course enrolment read: ${error?.message}`).toBeNull();
  return (data ?? []) as unknown as CourseEnrolment[];
}

async function pathEnrolments(pathId: string, userId: string): Promise<Enrolment[]> {
  const { data, error } = await svc()
    .from("learning_path_assignments")
    .select(ENROLMENT_COLUMNS)
    .eq("path_id", pathId)
    .eq("user_id", userId)
    .order("assigned_at");
  expect(error, `path enrolment read: ${error?.message}`).toBeNull();
  return (data ?? []) as unknown as Enrolment[];
}

/** Every enrolment row naming the user, of courses and paths, sorted: a refusal writes none. */
async function enrolmentIds(userId: string): Promise<string[]> {
  const ids: string[] = [];
  for (const table of ["course_assignments", "learning_path_assignments"]) {
    const { data, error } = await svc().from(table).select("id").eq("user_id", userId);
    expect(error, `${table} read: ${error?.message}`).toBeNull();
    ids.push(...((data ?? []) as Array<{ id: string }>).map((r) => r.id));
  }
  return ids.sort();
}

/** launch_context's path facts, read through the service role as the launch page reads them. */
async function pathFacts(userId: string, orgId: string, courseId: string, pathId: string): Promise<PathFact> {
  const { data, error } = await svc().rpc("launch_context", {
    p_user: userId,
    p_org: orgId,
    p_course: courseId,
    p_path: pathId,
    p_enrollment: null,
    p_day_id: null,
    p_day: null,
  });
  expect(error, `launch_context: ${error?.code} ${error?.message}`).toBeNull();
  return ((data as { path?: PathFact | null } | null)?.path ?? { found: false }) as PathFact;
}

const stepDone = (f: PathFact, step: number) => f.steps?.find((x) => x.step_number === step)?.done ?? null;

async function grantRow(id: string): Promise<Grant> {
  const { data, error } = await svc()
    .from("attempt_requests")
    .select("status, used_at, used_attempt_id, decision_note, context_key")
    .eq("id", id)
    .single();
  expect(error, `grant ${id}: ${error?.message}`).toBeNull();
  return data as Grant;
}

async function visitsOf(userId: string, courseId?: string): Promise<Array<{ context_key: string; attempt_id: string | null }>> {
  let q = svc().from("revision_visits").select("context_key, attempt_id").eq("user_id", userId);
  if (courseId) q = q.eq("course_id", courseId);
  const { data, error } = await q.order("launched_at");
  expect(error, `visits read: ${error?.message}`).toBeNull();
  return (data ?? []) as Array<{ context_key: string; attempt_id: string | null }>;
}

async function newLearner(orgId: string, key: string): Promise<User> {
  const u = (await createAuthUser({ profile: { first_name: "Contexts", last_name: key, must_change_password: false } })) as User;
  await addMember({ organizationId: orgId, userId: u.id, role: "user" });
  return u;
}

/** A cmi5 course uploaded through the app (distinct course id and title: the integrity check). */
async function cmi5Course(req: APIRequestContext, orgSlug: string, tag: string, key: string, title: string): Promise<Course> {
  const r = await uploadNew(req, orgSlug, `${key}.zip`, await cmi5Zip({ courseId: `urn:qa:launchctx:${tag}:${key}`, title }));
  expect(r.ok(), `upload ${key} → ${r.status()}: ${await r.text()}`).toBeTruthy();
  const id = (await r.json()).courseId as string;
  return { id, v: (await courseHandle(id)).versionId };
}

/** A course with one cmi5 version, written through the service role only (no file; never launched). */
async function bareCourse(orgId: string, title: string): Promise<Course> {
  const db = svc();
  const { data: c, error: ce } = await db
    .from("courses")
    .insert({ organization_id: orgId, title, slug: `qa-lctx-${rand(6)}`, status: "published" })
    .select("id")
    .single();
  expect(ce, `course ${title}: ${ce?.message}`).toBeNull();
  const id = (c as { id: string }).id;
  const { data: p, error: pe } = await db.from("course_packages").insert({ course_id: id, language: "en", display_name: "English" }).select("id").single();
  expect(pe, `package ${title}: ${pe?.message}`).toBeNull();
  const { data: v, error: ve } = await db
    .from("course_versions")
    .insert({
      course_id: id,
      version_number: 1,
      manifest_type: "cmi5",
      launch_url: "index.html",
      storage_prefix: `courses/${id}/v1/`,
      manifest_data: { raw: { auId: `urn:qa:launchctx:${rand(6)}` } },
      package_id: (p as { id: string }).id,
    })
    .select("id")
    .single();
  expect(ve, `version ${title}: ${ve?.message}`).toBeNull();
  const vid = (v as { id: string }).id;
  const { error: ue } = await db.from("courses").update({ current_version_id: vid }).eq("id", id);
  expect(ue, `current version ${title}: ${ue?.message}`).toBeNull();
  return { id, v: vid };
}

async function newPath(
  orgId: string,
  name: string,
  opts: { visibility: "private" | "org_public"; sequence: "strict" | "random" },
  steps: string[]
): Promise<string> {
  const { data, error } = await svc()
    .from("learning_paths")
    .insert({ organization_id: orgId, name, slug: `qa-lctx-${rand(6)}`, sequence_mode: opts.sequence, visibility: opts.visibility, is_active: true })
    .select("id")
    .single();
  expect(error, `path ${name}: ${error?.message}`).toBeNull();
  const pathId = (data as { id: string }).id;
  if (steps.length > 0) {
    const { error: se } = await svc()
      .from("learning_path_courses")
      .insert(steps.map((courseId, i) => ({ path_id: pathId, course_id: courseId, step_number: i + 1 })));
    expect(se, `path ${name} steps: ${se?.message}`).toBeNull();
  }
  return pathId;
}

/** An admin's path assignment of one learner (source defaults to 'admin'). */
async function assignPath(orgId: string, pathId: string, userId: string): Promise<void> {
  const { error } = await svc().from("learning_path_assignments").insert({ organization_id: orgId, path_id: pathId, assignee_type: "user", user_id: userId });
  expect(error, `path assignment: ${error?.message}`).toBeNull();
}

/**
 * A one-day journey whose day 1 is `courseId`, open today in either unlock
 * mode (count_sundays, so any weekday): spec 55 (j)'s shape, the day row
 * before the version, which names the day's id itself (day_ids, source
 * 'editor'; ADR 0024 step 64, P2-N9).
 */
async function oneDayJourney(orgId: string, name: string, courseId: string): Promise<Journey> {
  const db = svc();
  const { data: program, error: pErr } = await db
    .from("journey_programs")
    .insert({ organization_id: orgId, name, days_total: 1, count_sundays: true })
    .select("id")
    .single();
  expect(pErr, `program ${name}: ${pErr?.message}`).toBeNull();
  const programId = (program as { id: string }).id;
  const { data: day, error: dErr } = await db
    .from("journey_days")
    .insert({ program_id: programId, organization_id: orgId, day_number: 1, course_id: courseId, mission_title: `${name} mission` })
    .select("id")
    .single();
  expect(dErr, `journey day ${name}: ${dErr?.message}`).toBeNull();
  const dayId = (day as { id: string }).id;
  const { data: jv, error: vErr } = await db
    .from("journey_versions")
    .insert({
      program_id: programId,
      organization_id: orgId,
      version_number: 1,
      name,
      days_total: 1,
      count_sundays: true,
      completion_title: "Yoddha",
      days: [{ day: 1, course_id: courseId, mission_title: `${name} mission` }],
      day_ids: { "1": dayId },
      day_ids_source: "editor",
    })
    .select("id")
    .single();
  expect(vErr, `journey version ${name}: ${vErr?.message}`).toBeNull();
  const versionId = (jv as { id: string }).id;
  const { error: cErr } = await db.from("journey_programs").update({ current_version_id: versionId }).eq("id", programId);
  expect(cErr, `program version ${name}: ${cErr?.message}`).toBeNull();
  return { programId, dayId, versionId };
}

async function enrolJourney(j: Journey, orgId: string, userId: string): Promise<string> {
  const { data, error } = await svc()
    .from("journey_enrollments")
    .insert({ program_id: j.programId, version_id: j.versionId, organization_id: orgId, user_id: userId, start_date: todayStr(), status: "active" })
    .select("id")
    .single();
  expect(error, `journey enrolment: ${error?.message}`).toBeNull();
  return (data as { id: string }).id;
}

/** A completed official attempt in a path's context (fixture row through the service role; ADR 0024 step 64). */
async function pathAttempt(o: {
  versionId: string;
  userId: string;
  orgId: string;
  pathId: string;
  outcome: "passed" | "failed";
  completedAt: string;
}): Promise<string> {
  const { data, error } = await svc()
    .from("course_attempts")
    .insert({
      course_version_id: o.versionId,
      user_id: o.userId,
      organization_id: o.orgId,
      status: o.outcome,
      completion_status: "completed",
      success_status: o.outcome,
      score: o.outcome === "passed" ? 0.9 : 0.3,
      started_at: new Date(Date.parse(o.completedAt) - 600_000).toISOString(),
      completed_at: o.completedAt,
      cmi_data: {},
      ...fixtureAttemptContext({ learning_path_id: o.pathId }),
    })
    .select("id")
    .single();
  expect(error, `path fixture attempt: ${error?.message}`).toBeNull();
  return (data as { id: string }).id;
}

/**
 * An approved, unused grant of one retake in a path's context (context_key
 * path:<id>, generated). `confirmed` is the admin's confirmation over a result
 * that stands, without which consume_grant expires the grant. `expiresAt` in
 * the past makes one that lapsed unused.
 */
async function pathGrant(o: {
  orgId: string;
  courseId: string;
  userId: string;
  pathId: string;
  decidedBy: string;
  decidedAt: string;
  confirmed?: boolean;
  expiresAt?: string;
}): Promise<string> {
  const { data, error } = await svc()
    .from("attempt_requests")
    .insert({
      organization_id: o.orgId,
      course_id: o.courseId,
      user_id: o.userId,
      status: "approved",
      source: "bulk",
      decided_by: o.decidedBy,
      decided_at: o.decidedAt,
      expires_at: o.expiresAt ?? null,
      context_kind: "path",
      learning_path_id: o.pathId,
      override_confirmed: o.confirmed ?? false,
    })
    .select("id")
    .single();
  expect(error, `path grant: ${error?.message}`).toBeNull();
  return (data as { id: string }).id;
}

function expectRevisionBar(html: string, what: string) {
  expect(html, `${what}: not a preview`).not.toContain(PREVIEW_COPY);
  expect(html, `${what}: a revision visit's badge`).toContain('data-testid="practice-badge"');
}

/** A served page's <a> tags: each opening tag with its href (entities decoded). */
function anchors(html: string): Array<{ tag: string; href: string }> {
  return [...html.matchAll(/<a\b[^>]*>/g)].flatMap((m) => {
    const href = /\shref="([^"]*)"/.exec(m[0])?.[1];
    return href === undefined ? [] : [{ tag: m[0], href: href.replace(/&amp;/g, "&") }];
  });
}

/** A link's path and query, parsed (null for one that is no URL). */
function linkUrl(href: string): URL | null {
  try {
    return new URL(href, "http://x.invalid");
  } catch {
    return null;
  }
}

/** The distinct links of a served page to one course's launch (path and query), its Preview links left out. */
function launchLinks(html: string, launchPath: string): string[] {
  const out = new Set<string>();
  for (const a of anchors(html)) {
    const u = linkUrl(a.href);
    if (u && u.pathname === launchPath && u.searchParams.get("mode") !== "preview") out.add(u.pathname + u.search);
  }
  return [...out];
}

/**
 * A launch link followed as a browser follows it, one redirect at a time (at
 * most three, each inside the same course's launch: a holder's relaunch with
 * ?lp= or ?journey=), to a served launch; never ?denied=1. Returns the hops
 * (paths and queries: ids only) and the served launch's iframe src and HTML.
 */
async function followLaunch(req: APIRequestContext, url: string, launchPath: string): Promise<{ hops: string[]; src: string; html: string }> {
  const hops = [url];
  let r = await noFollow(req, url);
  for (let t = redirectTarget(r); t !== null; t = redirectTarget(r)) {
    hops.push(t);
    const trail = hops.join(" → ");
    expect(t.includes("denied=1"), `never ?denied=1: ${trail}`).toBe(false);
    expect(linkUrl(t)?.pathname, `each redirect stays in the course's launch: ${trail}`).toBe(launchPath);
    expect(hops.length, `at most three redirects: ${trail}`).toBeLessThanOrEqual(4);
    r = await noFollow(req, t);
  }
  const trail = hops.join(" → ");
  expect(r.status, `${trail}: ${describe(r)}`).toBe(200);
  const m = /<iframe[^>]+src="([^"]+)"/.exec(r.body);
  expect(m, `${trail}: the launch renders the course iframe`).toBeTruthy();
  return { hops, src: m![1].replace(/&amp;/g, "&"), html: text(r.body) };
}

/** A two-day journey's ids: the program, its pinned version and its days' ids by number. */
type TwoDayJourney = { programId: string; versionId: string; dayIds: { 1: string; 2: string } };

/**
 * A two-day journey whose days 1 and 2 both hold `courseId` in the pinned
 * version, open today in either unlock mode (count_sundays): spec 55 (j)'s
 * shape, the day rows before the version, which names the days' ids itself
 * (day_ids, source 'editor'; ADR 0024 step 64, P2-N9). With a credit of day
 * 1 on another course (creditDay), it is the state a publish leaves after it
 * swapped day 1's course: the day keeps its id and its credit row keeps the
 * course the learner completed (ADR 0024 step 22, section 95's row "A day's
 * course swapped").
 */
async function twoDayJourney(orgId: string, name: string, courseId: string): Promise<TwoDayJourney> {
  const db = svc();
  const { data: program, error: pErr } = await db
    .from("journey_programs")
    .insert({ organization_id: orgId, name, days_total: 2, count_sundays: true })
    .select("id")
    .single();
  expect(pErr, `program ${name}: ${pErr?.message}`).toBeNull();
  const programId = (program as { id: string }).id;
  const { data: days, error: dErr } = await db
    .from("journey_days")
    .insert([1, 2].map((n) => ({ program_id: programId, organization_id: orgId, day_number: n, course_id: courseId, mission_title: `${name} day ${n}` })))
    .select("id, day_number");
  expect(dErr, `journey days ${name}: ${dErr?.message}`).toBeNull();
  const dayRows = (days ?? []) as Array<{ id: string; day_number: number }>;
  const day1 = dayRows.find((d) => d.day_number === 1)?.id;
  const day2 = dayRows.find((d) => d.day_number === 2)?.id;
  expect([typeof day1, typeof day2], `journey days ${name}: both written`).toEqual(["string", "string"]);
  const { data: jv, error: vErr } = await db
    .from("journey_versions")
    .insert({
      program_id: programId,
      organization_id: orgId,
      version_number: 1,
      name,
      days_total: 2,
      count_sundays: true,
      completion_title: "Yoddha",
      days: [
        { day: 1, course_id: courseId, mission_title: `${name} day 1` },
        { day: 2, course_id: courseId, mission_title: `${name} day 2` },
      ],
      day_ids: { "1": day1, "2": day2 },
      day_ids_source: "editor",
    })
    .select("id")
    .single();
  expect(vErr, `journey version ${name}: ${vErr?.message}`).toBeNull();
  const versionId = (jv as { id: string }).id;
  const { error: cErr } = await db.from("journey_programs").update({ current_version_id: versionId }).eq("id", programId);
  expect(cErr, `program version ${name}: ${cErr?.message}`).toBeNull();
  return { programId, versionId, dayIds: { 1: day1!, 2: day2! } };
}

/** A journey enrolment, active or completed, starting today (fixture row through the service role). */
async function enrolJourneyAs(j: TwoDayJourney, orgId: string, userId: string, status: "active" | "completed"): Promise<string> {
  const { data, error } = await svc()
    .from("journey_enrollments")
    .insert({
      program_id: j.programId,
      version_id: j.versionId,
      organization_id: orgId,
      user_id: userId,
      start_date: todayStr(),
      status,
      completed_at: status === "completed" ? new Date().toISOString() : null,
    })
    .select("id")
    .single();
  expect(error, `journey enrolment (${status}): ${error?.message}`).toBeNull();
  return (data as { id: string }).id;
}

/**
 * A journey day's credit earned on `course` (fixture rows through the
 * service role): the passed official attempt in the day's context and the
 * credit row that names it and its course, spec 46's columns.
 */
async function creditDay(o: { orgId: string; userId: string; enr: string; day: 1 | 2; dayId: string; course: Course }): Promise<void> {
  const db = svc();
  const doneAt = hoursAgo(1);
  const { data, error } = await db
    .from("course_attempts")
    .insert({
      course_version_id: o.course.v,
      user_id: o.userId,
      organization_id: o.orgId,
      status: "passed",
      completion_status: "completed",
      success_status: "passed",
      score: 0.9,
      started_at: new Date(Date.parse(doneAt) - 600_000).toISOString(),
      completed_at: doneAt,
      cmi_data: {},
      ...fixtureAttemptContext({ journey_enrollment_id: o.enr, journey_day: o.day, journey_day_id: o.dayId }),
    })
    .select("id")
    .single();
  expect(error, `journey day ${o.day} attempt: ${error?.message}`).toBeNull();
  const { error: pErr } = await db.from("journey_day_progress").insert({
    enrollment_id: o.enr,
    organization_id: o.orgId,
    user_id: o.userId,
    day_number: o.day,
    day_id: o.dayId,
    course_id: o.course.id,
    attempt_id: (data as { id: string }).id,
    completed_at: doneAt,
  });
  expect(pErr, `journey day ${o.day} credit: ${pErr?.message}`).toBeNull();
}

test.describe.serial("ADR 0024 P2-6 — one learner through three products at launch; refusals and holders", () => {
  const s: {
    org?: { id: string; slug: string };
    adminCtx?: BrowserContext;
    r?: User;
    rCtx?: BrowserContext;
    /** C: R's course in all three products. */
    c?: Course;
    /** D: held by R only through path Q (step 1). */
    d?: Course;
    /** D2: held by R through Q (step 2) and Q2 (step 1). */
    d2?: Course;
    p?: string;
    q?: string;
    q2?: string;
    /** X: a private path that holds C, which R is not on. */
    x?: string;
    otherPath?: string;
    j?: Journey;
    enr?: string;
  } = {};
  const slug = () => s.org!.slug;
  const startUrl = (courseId: string, q = "") => `/${slug()}/courses/${courseId}/launch${q}`;
  const denied = () => `/${slug()}/dashboard?denied=1`;

  test.afterAll(async () => {
    await s.rCtx?.close().catch(() => {});
    await s.adminCtx?.close().catch(() => {});
  });

  test("seed: courses C, D, D2; paths P (C), Q (D, D2), Q2 (D2), X (C) and another organisation's path; a one-day journey on C; learner R on C, P, Q, Q2 and the journey", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(600_000);
    expect(await has0107(), "0107 is not applied on this database: P2-6's launch reads launch_context").toBe(true);
    const org = await createOrg({ name: "Lifecycle Launch Contexts" });
    s.org = org;
    const admin = (await createAuthUser({ profile: { first_name: "Contexts", last_name: "Admin", must_change_password: false } })) as User;
    await addMember({ organizationId: org.id, userId: admin.id, role: "admin" });
    s.adminCtx = await authedContext(browser, baseURL!, admin.email, admin.password);
    const areq = s.adminCtx.request;
    s.r = await newLearner(org.id, "R");

    const tag = rand(6);
    s.c = await cmi5Course(areq, org.slug, tag, "c", "QA Contexts C");
    s.d = await cmi5Course(areq, org.slug, tag, "d", "QA Contexts D");
    s.d2 = await cmi5Course(areq, org.slug, tag, "d2", "QA Contexts D2");
    s.p = await newPath(org.id, "Contexts P", { visibility: "private", sequence: "strict" }, [s.c.id]);
    s.q = await newPath(org.id, "Contexts Q", { visibility: "private", sequence: "strict" }, [s.d.id, s.d2.id]);
    s.q2 = await newPath(org.id, "Contexts Q2", { visibility: "private", sequence: "random" }, [s.d2.id]);
    s.x = await newPath(org.id, "Contexts X", { visibility: "private", sequence: "strict" }, [s.c.id]);
    const other = await createOrg({ name: "Lifecycle Launch Contexts Other" });
    s.otherPath = await newPath(other.id, "Contexts Other", { visibility: "private", sequence: "strict" }, []);

    await assignCourse(areq, org.slug, s.c.id, s.r.id);
    for (const pathId of [s.p, s.q, s.q2]) await assignPath(org.id, pathId, s.r.id);
    s.j = await oneDayJourney(org.id, "Contexts Journey", s.c.id);
    s.enr = await enrolJourney(s.j, org.id, s.r.id);
    s.rCtx = await authedContext(browser, baseURL!, s.r.email, s.r.password);
  });

  test("(p1) the example learner through three products: the Library, ?lp=P and the journey day each open a first attempt in its own context; each relaunch resumes its own row", async () => {
    const r = s.r!;
    const req = s.rCtx!.request;
    const C = s.c!;
    const j = s.j!;
    expect(await ctxRows(r.id), "nothing before").toEqual([]);

    // The Library: the Individual product, passed on its own token.
    const lib = await served(req, startUrl(C.id));
    expectStartBar(lib.html, "Library Start");
    let rows = await ctxRows(r.id, C.v);
    expect(rows.length, "one row after the Library Start").toBe(1);
    const ind = rows[0];
    expect(ind).toMatchObject({ ...REAL_ROW, context_key: "individual", journey_day_id: null, status: "in_progress" });
    expect(registrationOf(lib.src), "the Library launch runs the Individual row").toBe(ind.id);
    await finish(req, r, ind.id, "passed", 0.9);
    const indDone = await fullRow(ind.id);
    expect([indDone.completion_status, indDone.success_status], "the Individual result").toEqual(["completed", "passed"]);

    // The path: a first attempt in path:P, never a revision visit of the
    // Individual result (each product has its own official attempt).
    const viaPath = await served(req, startUrl(C.id, `?lp=${s.p}`));
    expectStartBar(viaPath.html, "path Start");
    rows = await ctxRows(r.id, C.v);
    const inPath = rows.filter((x) => x.context_kind === "path");
    expect(inPath.length, "one path row").toBe(1);
    expect(inPath[0]).toMatchObject({
      context_kind: "path",
      context_key: `path:${s.p}`,
      learning_path_id: s.p,
      journey_enrollment_id: null,
      journey_day_id: null,
      is_preview: false,
      is_revision: false,
      status: "in_progress",
    });
    expect(registrationOf(viaPath.src), "the path launch runs the path row").toBe(inPath[0].id);

    // The journey day, by its id (the link the journey page makes).
    const viaDay = await served(req, startUrl(C.id, `?journey=${s.enr}&day=${j.dayId}`));
    expectStartBar(viaDay.html, "journey Start");
    rows = await ctxRows(r.id, C.v);
    const inDay = rows.filter((x) => x.context_kind === "journey");
    expect(inDay.length, "one journey row").toBe(1);
    expect(inDay[0]).toMatchObject({
      context_kind: "journey",
      context_key: `journey:${s.enr}:${j.dayId}`,
      journey_enrollment_id: s.enr,
      journey_day: 1,
      journey_day_id: j.dayId,
      journey_version_id: j.versionId,
      learning_path_id: null,
      is_preview: false,
      is_revision: false,
      status: "in_progress",
    });
    expect(registrationOf(viaDay.src), "the journey launch runs the journey row").toBe(inDay[0].id);
    expect(rows.length, "three rows of one version, one per product").toBe(3);
    expect(await fullRow(ind.id), "the Individual result as its own run left it").toEqual(indDone);

    // Each relaunch resumes its own row.
    const mine = [ind.id, inPath[0].id, inDay[0].id];
    for (const [what, q, want] of [
      ["the path again", `?lp=${s.p}`, inPath[0].id],
      ["the journey day again, by its id", `?journey=${s.enr}&day=${j.dayId}`, inDay[0].id],
      ["the journey day by an old link's number", `?journey=${s.enr}&day=1`, inDay[0].id],
      ["the journey day with an empty ?lp= beside it (an empty parameter is absent)", `?lp=&journey=${s.enr}&day=${j.dayId}`, inDay[0].id],
    ] as const) {
      const again = await served(req, startUrl(C.id, q));
      expectStartBar(again.html, what);
      expect(registrationOf(again.src), `${what}: resumes its own row`).toBe(want);
    }
    expect((await ctxRows(r.id, C.v)).map((x) => x.id).sort(), "still the three rows").toEqual([...mine].sort());

    // The Library again, after the pass: a revision visit in the Individual
    // context only; the path and journey rows stay open.
    const revisit = await served(req, startUrl(C.id));
    expectRevisionBar(revisit.html, "Library relaunch after the pass");
    rows = await ctxRows(r.id, C.v);
    const visit = rows.find((x) => !mine.includes(x.id));
    expect(visit, "a new row for the revision visit").toBeTruthy();
    expect(visit!).toMatchObject({ context_kind: "individual", context_key: "individual", is_revision: true, status: "in_progress" });
    expect(registrationOf(revisit.src), "the revision visit runs its own row").toBe(visit!.id);
    for (const [id, what] of [
      [inPath[0].id, "path"],
      [inDay[0].id, "journey"],
    ] as const) {
      expect((await fullRow(id)).status, `the ${what} row stays open`).toBe("in_progress");
    }
    expect(await visitsOf(r.id, C.id), "one visit, recorded under the Individual key").toEqual([{ context_key: "individual", attempt_id: visit!.id }]);
  });

  test("(p2) a forged ?lp= is refused with ?denied=1 and writes no attempt and no enrolment", async () => {
    const r = s.r!;
    const req = s.rCtx!.request;
    const before = { attempts: await attemptIds(r.id), enrolments: await enrolmentIds(r.id) };
    for (const [what, course, lp] of [
      ["a private path R is not on, which holds the course", s.c!.id, s.x!],
      ["a path id no path has", s.c!.id, randomUUID()],
      ["a path id that is not a uuid", s.c!.id, "not-a-uuid"],
      ["another organisation's path", s.c!.id, s.otherPath!],
      ["a path R is on, of which the course is no step", s.d!.id, s.p!],
    ] as const) {
      const res = await noFollow(req, startUrl(course, `?lp=${encodeURIComponent(lp)}`));
      expect(redirectTarget(res), `${what}: ${describe(res)}`).toBe(denied());
    }
    expect(await attemptIds(r.id), "no attempt written").toEqual(before.attempts);
    expect(await enrolmentIds(r.id), "no enrolment written").toEqual(before.enrolments);
  });

  test("(p3) both product parameters, and a journey launch that names no open day of the learner's, are refused with ?denied=1 and write nothing", async () => {
    const r = s.r!;
    const req = s.rCtx!.request;
    const j = s.j!;
    const before = { attempts: await attemptIds(r.id), enrolments: await enrolmentIds(r.id) };
    for (const [what, q] of [
      ["both ?lp= and ?journey=", `?lp=${s.p}&journey=${s.enr}&day=${j.dayId}`],
      ["?journey= with no day", `?journey=${s.enr}`],
      ["a journey enrolment id no enrolment has", `?journey=${randomUUID()}&day=${j.dayId}`],
      ["a day id that is no day of the pinned version", `?journey=${s.enr}&day=${randomUUID()}`],
      ["a day number the pinned version does not hold", `?journey=${s.enr}&day=2`],
    ] as const) {
      const res = await noFollow(req, startUrl(s.c!.id, q));
      expect(redirectTarget(res), `${what}: ${describe(res)}`).toBe(denied());
    }
    expect(await attemptIds(r.id), "no attempt written").toEqual(before.attempts);
    expect(await enrolmentIds(r.id), "no enrolment written").toEqual(before.enrolments);
  });

  test("(p4) a launch with no product parameter of a course R holds only through a path goes into that path's launch; through two paths, to the course page's chooser, one launch per path", async () => {
    const r = s.r!;
    const req = s.rCtx!.request;
    const before = { attempts: await attemptIds(r.id), enrolments: await enrolmentIds(r.id) };
    const into = startUrl(s.d!.id, `?lp=${s.q}`);
    const one = await noFollow(req, startUrl(s.d!.id));
    expect(redirectTarget(one), `one holder (path Q): ${describe(one)}`).toBe(into);
    const two = await noFollow(req, startUrl(s.d2!.id));
    expect(redirectTarget(two), `two holders (Q and Q2): ${describe(two)}`).toBe(`/${slug()}/courses/${s.d2!.id}?choose=1`);
    const chooser = await noFollow(req, redirectTarget(two)!);
    expect(chooser.status, `the chooser: ${describe(chooser)}`).toBe(200);
    expect(redirectTarget(chooser), "the chooser is served").toBeNull();
    expect(chooser.body, "the chooser").toContain('data-testid="course-chooser"');
    expect(launchLinks(chooser.body, startUrl(s.d2!.id)).sort(), "one launch per path, no plain Start").toEqual(
      [s.q, s.q2].map((p) => startUrl(s.d2!.id, `?lp=${p}`)).sort()
    );
    expect(await attemptIds(r.id), "neither redirect nor the chooser writes an attempt").toEqual(before.attempts);
    expect(await enrolmentIds(r.id), "nor an enrolment").toEqual(before.enrolments);

    // Followed, Q's launch opens D in Q's context.
    const inQ = await served(req, into);
    expectStartBar(inQ.html, "D through Q");
    const rows = await ctxRows(r.id, s.d!.v);
    expect(rows.length, "one row on D").toBe(1);
    expect(rows[0]).toMatchObject({ context_kind: "path", context_key: `path:${s.q}`, learning_path_id: s.q, is_revision: false, status: "in_progress" });
    expect(registrationOf(inQ.src)).toBe(rows[0].id);
  });

  test("(p5) the journey page links R's mission of the day by the day's id (item 7)", async () => {
    const res = await s.rCtx!.request.get(`/${slug()}/journey`, { timeout: 120_000 });
    expect(res.ok(), `journey page → ${res.status()}`).toBeTruthy();
    const html = (await res.text()).replace(/&amp;/g, "&");
    expect(html, "today's mission carries the day's id").toContain(`/courses/${s.c!.id}/launch?journey=${s.enr}&day=${s.j!.dayId}`);
  });
});

test.describe.serial("ADR 0024 P2-6 — both forms of record_revision_visit and consume_grant through PostgREST", () => {
  const s: {
    org?: { id: string; slug: string };
    x?: User;
    course?: Course;
    other?: Course;
    pathId?: string;
    j?: Journey;
    enr?: string;
    /** An individual grant left open by (cg-22023), refused to the session in (rls). */
    open?: string;
  } = {};
  const visit = () => ({
    p_org: s.org!.id,
    p_user: s.x!.id,
    p_course: s.course!.id,
    p_version: s.course!.v,
    p_attempt: null,
    p_kind: "cmi5",
  });
  const nine = (o: Record<string, unknown>) => ({
    p_grant_id: null,
    p_user_id: s.x!.id,
    p_course_id: s.course!.id,
    p_version_id: s.course!.v,
    p_org_id: s.org!.id,
    p_learning_path_id: null,
    p_journey_enrollment_id: null,
    p_journey_day: null,
    p_journey_day_id: null,
    ...o,
  });
  const eight = (o: Record<string, unknown>) => ({
    p_grant_id: null,
    p_user_id: s.x!.id,
    p_course_id: s.course!.id,
    p_version_id: s.course!.v,
    p_org_id: s.org!.id,
    p_learning_path_id: null,
    p_journey_enrollment_id: null,
    p_journey_day: null,
    ...o,
  });

  async function rpcVisit(args: Record<string, unknown>): Promise<boolean> {
    const { data, error } = await svc().rpc("record_revision_visit", args);
    expect(error, `record_revision_visit: ${error?.code} ${error?.message}`).toBeNull();
    return data as boolean;
  }

  async function consume(args: Record<string, unknown>): Promise<ConsumeAnswer> {
    const { data, error } = await svc().rpc("consume_grant", args);
    expect(error, `consume_grant: ${error?.code} ${error?.message}`).toBeNull();
    const row = (Array.isArray(data) ? data[0] : data) as ConsumeAnswer | null;
    expect(row, "consume_grant answers one row").toBeTruthy();
    return row!;
  }

  async function grant(ctx: Record<string, unknown>): Promise<string> {
    const { data, error } = await svc()
      .from("attempt_requests")
      .insert({
        organization_id: s.org!.id,
        course_id: s.course!.id,
        user_id: s.x!.id,
        status: "approved",
        source: "bulk",
        decided_at: new Date().toISOString(),
        ...ctx,
      })
      .select("id")
      .single();
    expect(error, `grant: ${error?.message}`).toBeNull();
    return (data as { id: string }).id;
  }

  test("seed (service role only): a course with one version and a second course, a path on the course, a one-day journey on it, learner X enrolled", async () => {
    expect(await has0107(), "0107 is not applied on this database").toBe(true);
    const org = await createOrg({ name: "Lifecycle Launch Context Functions" });
    s.org = org;
    s.x = await newLearner(org.id, "X");
    s.course = await bareCourse(org.id, "QA Contexts Functions");
    s.other = await bareCourse(org.id, "QA Contexts Functions Other");
    s.pathId = await newPath(org.id, "Functions Path", { visibility: "private", sequence: "strict" }, [s.course.id]);
    s.j = await oneDayJourney(org.id, "Functions Journey", s.course.id);
    s.enr = await enrolJourney(s.j, org.id, s.x.id);
  });

  test("(rv) record_revision_visit: six names write the key 'individual', seven names the key given; the 10-second dedupe is per key", async () => {
    const pathKey = `path:${s.pathId}`;
    expect(await rpcVisit(visit()), "six names: written").toBe(true);
    expect(await rpcVisit(visit()), "six names again: deduplicated").toBe(false);
    expect(await rpcVisit({ ...visit(), p_context_key: "individual" }), "seven names, 'individual': the same key, deduplicated").toBe(false);
    expect(await rpcVisit({ ...visit(), p_context_key: pathKey }), "seven names, another key: written").toBe(true);
    expect(await rpcVisit({ ...visit(), p_context_key: pathKey }), "seven names again: deduplicated").toBe(false);
    const keys = (await visitsOf(s.x!.id, s.course!.id)).map((v) => v.context_key).sort();
    expect(keys, "two visits, one per key").toEqual(["individual", pathKey].sort());
  });

  test("(cg) consume_grant: nine names consume only in the grant's own context; eight names resolve the day number through the pinned version; an unknown grant is unavailable from both", async () => {
    const x = s.x!;
    const j = s.j!;
    // A path grant: unavailable in the Individual context, opened in its own.
    const g1 = await grant({ context_kind: "path", learning_path_id: s.pathId });
    expect((await grantRow(g1)).context_key).toBe(`path:${s.pathId}`);
    expect((await consume(nine({ p_grant_id: g1 }))).outcome, "nine names, another context").toBe("unavailable");
    const opened = await consume(nine({ p_grant_id: g1, p_learning_path_id: s.pathId }));
    expect(opened.outcome, "nine names, the grant's own context").toBe("opened");
    expect(opened.abandoned_ids ?? [], "nothing open in path:P to abandon").toEqual([]);
    const a1 = opened.attempt_id!;
    expect(await fullRow(a1), "the retake names its context").toMatchObject({
      course_version_id: s.course!.v,
      context_kind: "path",
      context_key: `path:${s.pathId}`,
      learning_path_id: s.pathId,
      journey_enrollment_id: null,
      is_revision: false,
      status: "in_progress",
    });
    const g1Row = await grantRow(g1);
    expect([g1Row.used_attempt_id, g1Row.used_at !== null]).toEqual([a1, true]);
    expect((await consume(nine({ p_grant_id: g1, p_learning_path_id: s.pathId }))).outcome, "nine names, spent").toBe("used");

    // A journey grant on day 1: the nine-name form needs the day's id; the
    // eight-name form resolves the number through the pinned version.
    const g2 = await grant({ context_kind: "journey", journey_enrollment_id: s.enr, journey_day: 1, journey_day_id: j.dayId });
    expect((await grantRow(g2)).context_key).toBe(`journey:${s.enr}:${j.dayId}`);
    expect(
      (await consume(nine({ p_grant_id: g2, p_journey_enrollment_id: s.enr, p_journey_day: 1, p_journey_day_id: null }))).outcome,
      "nine names, no day id: no key"
    ).toBe("unavailable");
    expect(
      (await consume(eight({ p_grant_id: g2, p_journey_enrollment_id: s.enr, p_journey_day: 2 }))).outcome,
      "eight names, a day number the pinned version lacks"
    ).toBe("unavailable");
    const viaNumber = await consume(eight({ p_grant_id: g2, p_journey_enrollment_id: s.enr, p_journey_day: 1 }));
    expect(viaNumber.outcome, "eight names, day 1").toBe("opened");
    const a2 = viaNumber.attempt_id!;
    expect(await fullRow(a2), "the journey retake names the day's id and the pinned version").toMatchObject({
      course_version_id: s.course!.v,
      context_kind: "journey",
      context_key: `journey:${s.enr}:${j.dayId}`,
      journey_enrollment_id: s.enr,
      journey_day: 1,
      journey_day_id: j.dayId,
      journey_version_id: j.versionId,
      learning_path_id: null,
      is_revision: false,
      status: "in_progress",
    });
    expect((await grantRow(g2)).used_attempt_id).toBe(a2);

    // A grant id no grant has: unavailable from both forms, nothing written.
    const unknown = randomUUID();
    expect((await consume(nine({ p_grant_id: unknown }))).outcome).toBe("unavailable");
    expect((await consume(eight({ p_grant_id: unknown }))).outcome).toBe("unavailable");
    expect(await attemptIds(x.id), "the two retakes only").toEqual([a1, a2].sort());
  });

  test("(cg-22023) consume_grant naming a version of another course raises 22023 and consumes nothing", async () => {
    const g3 = await grant({});
    s.open = g3;
    const before = await attemptIds(s.x!.id);
    const { error } = await svc().rpc("consume_grant", nine({ p_grant_id: g3, p_version_id: s.other!.v }));
    expect(error?.code, `the consistency check: ${error?.message}`).toBe("22023");
    const g = await grantRow(g3);
    expect([g.status, g.used_at, g.used_attempt_id, g.context_key]).toEqual(["approved", null, null, "individual"]);
    expect(await attemptIds(s.x!.id), "nothing written").toEqual(before);
  });

  test("(rls) the learner's own session can call none of launch_context, consume_grant or record_revision_visit; nothing is written", async () => {
    const x = s.x!;
    const db = await sessionClient(x);
    const attempts = await attemptIds(x.id);
    const visits = (await visitsOf(x.id)).length;
    const lc = await db.rpc("launch_context", {
      p_user: x.id,
      p_org: s.org!.id,
      p_course: s.course!.id,
      p_path: null,
      p_enrollment: null,
      p_day_id: null,
      p_day: null,
    });
    // A revoked execute privilege answers 42501 (permission denied), as a
    // revoked table privilege does (spec 55); any other error, a wrong
    // argument set for one, would not prove the grant.
    const refused = (what: string, e: { code?: string; message?: string } | null) =>
      expect(e?.code ?? "no error", `${what} on the learner's session: ${e?.message ?? ""}`).toBe("42501");
    refused("launch_context", lc.error);
    const cg9 = await db.rpc("consume_grant", nine({ p_grant_id: s.open! }));
    refused("consume_grant, nine names", cg9.error);
    const cg8 = await db.rpc("consume_grant", eight({ p_grant_id: s.open! }));
    refused("consume_grant, eight names", cg8.error);
    const rv7 = await db.rpc("record_revision_visit", { ...visit(), p_context_key: `path:${randomUUID()}` });
    refused("record_revision_visit, seven names", rv7.error);
    const rv6 = await db.rpc("record_revision_visit", visit());
    refused("record_revision_visit, six names", rv6.error);
    expect(await attemptIds(x.id), "no attempt written").toEqual(attempts);
    expect((await visitsOf(x.id)).length, "no visit written").toBe(visits);
    expect((await grantRow(s.open!)).used_at, "the grant is unused").toBeNull();
  });
});

test.describe.serial("ADR 0024 P2-6 — self-enrolment on an Everyone course and path; P2-Q2", () => {
  const s: {
    org?: { id: string; slug: string };
    admin?: User;
    adminCtx?: BrowserContext;
    /** G: an "Everyone in this org" course. */
    g?: Course;
    /** E1, E2: the steps of the "Everyone" strict path PE. */
    e1?: Course;
    e2?: Course;
    pe?: string;
    team?: string;
    /** fd, fc: (f2)'s learners, made in that case (not by the seed). */
    users: Partial<Record<"s1" | "s2" | "s3" | "q1" | "q2" | "fd" | "fc", User>>;
    ctx: Partial<Record<"s1" | "s2" | "s3" | "q1" | "q2" | "fd" | "fc", BrowserContext>>;
  } = { users: {}, ctx: {} };
  const slug = () => s.org!.slug;
  const startUrl = (courseId: string, q = "") => `/${slug()}/courses/${courseId}/launch${q}`;

  test.afterAll(async () => {
    for (const c of Object.values(s.ctx)) await c?.close().catch(() => {});
    await s.adminCtx?.close().catch(() => {});
  });

  test("seed: an Everyone course G; an Everyone strict path PE (E1, E2); a team T; five learners with no enrolment", async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    expect(await has0107(), "0107 is not applied on this database: self-enrolment writes source").toBe(true);
    const org = await createOrg({ name: "Lifecycle Self Enrolment" });
    s.org = org;
    const admin = (await createAuthUser({ profile: { first_name: "Contexts", last_name: "Admin", must_change_password: false } })) as User;
    await addMember({ organizationId: org.id, userId: admin.id, role: "admin" });
    s.admin = admin;
    s.adminCtx = await authedContext(browser, baseURL!, admin.email, admin.password);
    const areq = s.adminCtx.request;
    const tag = rand(6);
    s.g = await cmi5Course(areq, org.slug, tag, "g", "QA Self Enrolment G");
    s.e1 = await cmi5Course(areq, org.slug, tag, "e1", "QA Self Enrolment Step One");
    s.e2 = await cmi5Course(areq, org.slug, tag, "e2", "QA Self Enrolment Step Two");
    const { error: ve } = await svc().from("courses").update({ visibility: "org_public" }).eq("id", s.g.id);
    expect(ve, `G's visibility: ${ve?.message}`).toBeNull();
    s.pe = await newPath(org.id, "Everyone Path", { visibility: "org_public", sequence: "strict" }, [s.e1.id, s.e2.id]);
    for (const key of ["s1", "s2", "s3", "q1", "q2"] as const) s.users[key] = await newLearner(org.id, key);
    const { data: t, error: te } = await svc()
      .from("teams")
      .insert({ organization_id: org.id, name: "Self Enrolment T", slug: `qa-lctx-t-${rand(6)}` })
      .select("id")
      .single();
    expect(te, `team: ${te?.message}`).toBeNull();
    s.team = (t as { id: string }).id;
    const { error: me } = await svc().from("team_members").insert({ team_id: s.team, user_id: s.users.q2!.id });
    expect(me, `team member: ${me?.message}`).toBeNull();
    for (const key of Object.keys(s.users) as Array<keyof typeof s.users>) {
      const u = s.users[key]!;
      expect(await enrolmentIds(u.id), `${key} starts with no enrolment`).toEqual([]);
      s.ctx[key] = await authedContext(browser, baseURL!, u.email, u.password);
    }
  });

  test("(s1) Start on an Everyone course: the source='self' row and the attempt in the same render (step 25's mid-render write); a second Start adds no row; an admin's assignment converts the row", async () => {
    const u = s.users.s1!;
    const req = s.ctx.s1!.request;
    const G = s.g!;
    expect(await courseEnrolments(G.id, u.id), "no row before the Start").toEqual([]);

    const first = await served(req, startUrl(G.id));
    expectStartBar(first.html, "the first Start");
    const rows = await courseEnrolments(G.id, u.id);
    expect(rows.length, "one enrolment row, written by the Start").toBe(1);
    expect(rows[0]).toMatchObject({
      assignee_type: "user",
      user_id: u.id,
      team_id: null,
      source: "self",
      assigned_by: u.id,
      due_at: null,
      release_at: null,
      organization_id: s.org!.id,
    });
    const att = await ctxRows(u.id, G.v);
    expect(att.length, "one attempt").toBe(1);
    expect(att[0]).toMatchObject({ ...REAL_ROW, context_key: "individual", status: "in_progress" });
    // The same request wrote the row and opened the attempt: launch_context's
    // second call (a POST, never memoized) read the insert as enrolled.
    expect(registrationOf(first.src), "the first Start runs the attempt it opened").toBe(att[0].id);

    const second = await served(req, startUrl(G.id));
    expect(registrationOf(second.src), "a second Start resumes").toBe(att[0].id);
    expect((await courseEnrolments(G.id, u.id)).map((e) => e.id), "a second Start adds no row").toEqual([rows[0].id]);
    expect((await ctxRows(u.id, G.v)).map((x) => x.id), "nor an attempt").toEqual([att[0].id]);

    // An admin's assignment with no dates converts the row in place.
    const a1 = await s.adminCtx!.request.post("/api/assignments", { data: { orgSlug: slug(), courseId: G.id, userIds: [u.id] } });
    expect(a1.ok(), `assign (no dates) → ${a1.status()}: ${await a1.text()}`).toBeTruthy();
    let conv = await courseEnrolments(G.id, u.id);
    expect(conv.length, "still one row").toBe(1);
    expect(conv[0], "converted: the admin's row").toMatchObject({ id: rows[0].id, source: "admin", assigned_by: s.admin!.id, due_at: null });
    // A dated assignment sets the admin's date on the same row.
    const due = inDays(7);
    const a2 = await s.adminCtx!.request.post("/api/assignments", { data: { orgSlug: slug(), courseId: G.id, userIds: [u.id], dueAt: due } });
    expect(a2.ok(), `assign (dated) → ${a2.status()}: ${await a2.text()}`).toBeTruthy();
    conv = await courseEnrolments(G.id, u.id);
    expect(conv.length, "still one row").toBe(1);
    expect(conv[0]).toMatchObject({ id: rows[0].id, source: "admin", assigned_by: s.admin!.id });
    expect(sameInstant(conv[0].due_at, due), `the admin's due date (${conv[0].due_at})`).toBe(true);
    expect(registrationOf((await served(req, startUrl(G.id))).src), "the learner's attempt is unchanged by the conversion").toBe(att[0].id);
  });

  test("(s2) Start on step 1 of an Everyone strict path: the source='self' path row and the path attempt in the same render; a second Start adds no row; step 2 stays locked; an admin's dated assignment converts the row", async () => {
    const u = s.users.s2!;
    const req = s.ctx.s2!.request;
    const PE = s.pe!;
    expect(await pathEnrolments(PE, u.id), "no row before the Start").toEqual([]);

    const first = await served(req, startUrl(s.e1!.id, `?lp=${PE}`));
    expectStartBar(first.html, "step 1's first Start");
    const rows = await pathEnrolments(PE, u.id);
    expect(rows.length, "one path enrolment row, written by the Start").toBe(1);
    expect(rows[0]).toMatchObject({ assignee_type: "user", user_id: u.id, team_id: null, source: "self", assigned_by: u.id, due_at: null, organization_id: s.org!.id });
    const att = await ctxRows(u.id, s.e1!.v);
    expect(att.length, "one attempt").toBe(1);
    expect(att[0]).toMatchObject({ context_kind: "path", context_key: `path:${PE}`, learning_path_id: PE, is_revision: false, status: "in_progress" });
    expect(registrationOf(first.src), "the first Start runs the attempt it opened").toBe(att[0].id);

    const second = await served(req, startUrl(s.e1!.id, `?lp=${PE}`));
    expect(registrationOf(second.src), "a second Start resumes").toBe(att[0].id);
    expect((await pathEnrolments(PE, u.id)).map((e) => e.id), "a second Start adds no row").toEqual([rows[0].id]);

    // Step 1 is in progress: the strict order holds step 2.
    const locked = await noFollow(req, startUrl(s.e2!.id, `?lp=${PE}`));
    expect(redirectTarget(locked), `step 2: ${describe(locked)}`).toBe(`/${slug()}/dashboard?locked=${s.e2!.id}`);
    expect(await ctxRows(u.id, s.e2!.v), "nothing written on step 2").toEqual([]);
    expect((await pathEnrolments(PE, u.id)).map((e) => e.id), "still the one row").toEqual([rows[0].id]);

    // An admin's dated path assignment converts the row in place.
    const due = inDays(14);
    const a = await s.adminCtx!.request.post("/api/learning-path-assignments", { data: { orgSlug: slug(), pathId: PE, userIds: [u.id], dueAt: due } });
    expect(a.ok(), `assign the path → ${a.status()}: ${await a.text()}`).toBeTruthy();
    const conv = await pathEnrolments(PE, u.id);
    expect(conv.length, "still one row").toBe(1);
    expect(conv[0], "converted: the admin's row").toMatchObject({ id: rows[0].id, source: "admin", assigned_by: s.admin!.id });
    expect(sameInstant(conv[0].due_at, due), `the admin's due date (${conv[0].due_at})`).toBe(true);
  });

  test("(a3) ruling A3: a learner not enrolled on an Everyone strict path presses Start on step 2: the self row is recorded first, then the strict order holds step 2; no attempt", async () => {
    const u = s.users.s3!;
    const req = s.ctx.s3!.request;
    const PE = s.pe!;
    const before = await pathFacts(u.id, s.org!.id, s.e2!.id, PE);
    expect(before, "not enrolled: launch_context reads the A3 state").toMatchObject({ found: true, visibility: "org_public", enrolled: false, self_row: false, course_step: 2 });

    const r = await noFollow(req, startUrl(s.e2!.id, `?lp=${PE}`));
    expect(redirectTarget(r), `step 2: ${describe(r)}`).toBe(`/${slug()}/dashboard?locked=${s.e2!.id}`);
    const rows = await pathEnrolments(PE, u.id);
    expect(rows.length, "the enrolment is recorded before the strict order is read").toBe(1);
    expect(rows[0]).toMatchObject({ source: "self", assigned_by: u.id, assignee_type: "user", due_at: null });
    expect(await ctxRows(u.id), "no attempt of any course").toEqual([]);
    const after = await pathFacts(u.id, s.org!.id, s.e2!.id, PE);
    expect(after).toMatchObject({ enrolled: true, self_row: true });
    expect(stepDone(after, 1), "step 1 is not done: the lock stands").toBe(false);
  });

  test("(q2a) P2-Q2: a learner whose own assignment of an Everyone course is dated in the future is held back: ?upcoming=, no attempt, the admin's row unchanged", async () => {
    const u = s.users.q1!;
    const G = s.g!;
    const release = inDays(1);
    const a = await s.adminCtx!.request.post("/api/assignments", { data: { orgSlug: slug(), courseId: G.id, userIds: [u.id], releaseAt: release } });
    expect(a.ok(), `assign with a release date → ${a.status()}: ${await a.text()}`).toBeTruthy();
    const before = await courseEnrolments(G.id, u.id);
    expect(before.length, "the admin's own row").toBe(1);
    expect(before[0]).toMatchObject({ assignee_type: "user", source: "admin", assigned_by: s.admin!.id });
    expect(sameInstant(before[0].release_at, release), `released tomorrow (${before[0].release_at})`).toBe(true);

    const r = await noFollow(s.ctx.q1!.request, startUrl(G.id));
    expect(redirectTarget(r), `the Start: ${describe(r)}`).toBe(`/${slug()}/dashboard?upcoming=${G.id}`);
    expect(await ctxRows(u.id), "no attempt").toEqual([]);
    expect(await courseEnrolments(G.id, u.id), "the admin's row unchanged, no self row").toEqual(before);
  });

  test("(q2b) P2-Q2: a learner whose team holds the dated assignment starts at once, with a source='self' row of their own", async () => {
    const u = s.users.q2!;
    const G = s.g!;
    const release = inDays(1);
    const a = await s.adminCtx!.request.post("/api/assignments", { data: { orgSlug: slug(), courseId: G.id, teamIds: [s.team!], releaseAt: release } });
    expect(a.ok(), `assign the team with a release date → ${a.status()}: ${await a.text()}`).toBeTruthy();
    const teamRows = async () => {
      const { data, error } = await svc().from("course_assignments").select("id, release_at, source").eq("course_id", G.id).eq("team_id", s.team!);
      expect(error, `team row read: ${error?.message}`).toBeNull();
      return (data ?? []) as Array<{ id: string; release_at: string | null; source: string }>;
    };
    const teamBefore = await teamRows();
    expect(teamBefore.length, "the team's row").toBe(1);
    expect(sameInstant(teamBefore[0].release_at, release), `the team's row released tomorrow (${teamBefore[0].release_at})`).toBe(true);
    expect(await courseEnrolments(G.id, u.id), "no row of the learner's own").toEqual([]);

    const st = await served(s.ctx.q2!.request, startUrl(G.id));
    expectStartBar(st.html, "the Start");
    const own = await courseEnrolments(G.id, u.id);
    expect(own.length, "one row of the learner's own").toBe(1);
    expect(own[0]).toMatchObject({ assignee_type: "user", user_id: u.id, source: "self", assigned_by: u.id, due_at: null, release_at: null });
    const att = await ctxRows(u.id, G.v);
    expect(att.length, "one attempt").toBe(1);
    expect(att[0]).toMatchObject({ ...REAL_ROW, status: "in_progress" });
    expect(registrationOf(st.src)).toBe(att[0].id);
    expect(await teamRows(), "the team's row unchanged").toEqual(teamBefore);
  });

  test("(f2) a learner not enrolled on an Everyone strict path: the Start of step 1 on the path's page, reached from the dashboard's tile, and on the course page, launches it in path:PE with a source='self' path row (A3), never ?denied=1", async ({
    browser,
    baseURL,
  }) => {
    // The review's F2 (2026-11-15): the dashboard lists every "Everyone"
    // path as a tile (its steps have no card of their own since ADR 0024 step
    // 42), the path's page offers Start on step 1, and the course page offers
    // Start on a step that only such a path grants, so each Start must reach
    // the path's launch. The links are read from the served pages, never built here,
    // and followed through any redirect inside the course's launch (a holder's
    // relaunch with ?lp=), so the case holds whichever side carries the path.
    // One fresh learner per surface: after the first Start the learner is
    // enrolled, and a second surface would prove nothing.
    test.setTimeout(300_000);
    const PE = s.pe!;
    const E1 = s.e1!;
    const launchPath = `/${slug()}/courses/${E1.id}/launch`;
    for (const [key, surface, page] of [
      ["fd", "the path's page", `/${slug()}/paths/${PE}`],
      ["fc", "the course page", `/${slug()}/courses/${E1.id}`],
    ] as const) {
      const u = await newLearner(s.org!.id, key);
      s.users[key] = u;
      const ctx = await authedContext(browser, baseURL!, u.email, u.password);
      s.ctx[key] = ctx;
      expect(await enrolmentIds(u.id), `${surface}: no enrolment before the Start`).toEqual([]);
      expect(await pathFacts(u.id, s.org!.id, E1.id, PE), `${surface}: not enrolled on PE, step 1`).toMatchObject({
        found: true,
        visibility: "org_public",
        enrolled: false,
        self_row: false,
        course_step: 1,
      });

      if (key === "fd") {
        // The way there: the dashboard's tile, and no card for the path-only course.
        const dash = await ctx.request.get(`/${slug()}/dashboard`, { timeout: 120_000 });
        expect(dash.ok(), `the dashboard → ${dash.status()}`).toBeTruthy();
        const html = await dash.text();
        const paths = anchors(html).map((a) => linkUrl(a.href)?.pathname);
        expect(paths, "the dashboard's tile opens the path").toContain(page);
        expect(paths, "no card for the path-only course").not.toContain(`/${slug()}/courses/${E1.id}`);
        expect(launchLinks(html, launchPath), "nor a Start of it").toEqual([]);
      }
      const res = await ctx.request.get(page, { timeout: 120_000 });
      expect(res.ok(), `${surface} → ${res.status()}`).toBeTruthy();
      const links = launchLinks(await res.text(), launchPath);
      expect(links.length, `${surface}: offers a Start of step 1`).toBeGreaterThan(0);
      let attemptId: string | null = null;
      for (const link of links) {
        const st = await followLaunch(ctx.request, link, launchPath);
        expectStartBar(st.html, `${surface}: ${st.hops.join(" → ")}`);
        const att = await ctxRows(u.id, E1.v);
        expect(att.length, `${surface}: one attempt on step 1`).toBe(1);
        expect(att[0]).toMatchObject({ context_kind: "path", context_key: `path:${PE}`, learning_path_id: PE, is_revision: false, status: "in_progress" });
        expect(registrationOf(st.src), `${surface}: the launch runs that attempt`).toBe(att[0].id);
        attemptId ??= att[0].id;
        expect(att[0].id, `${surface}: every Start link launches the one attempt`).toBe(attemptId);
      }
      const rows = await pathEnrolments(PE, u.id);
      expect(rows.length, `${surface}: one path enrolment row, written by the Start`).toBe(1);
      expect(rows[0]).toMatchObject({ assignee_type: "user", user_id: u.id, team_id: null, source: "self", assigned_by: u.id, due_at: null, organization_id: s.org!.id });
      expect(await courseEnrolments(E1.id, u.id), `${surface}: no course row (E1 is no "Everyone" course)`).toEqual([]);
      expect((await ctxRows(u.id)).map((x) => x.id), `${surface}: no other attempt`).toEqual([attemptId]);
      console.log(`[spec 68] (f2) ${key}: ${links.length} Start link(s), ${links.map((l) => linkUrl(l)?.searchParams.has("lp") ? "with ?lp=" : "without ?lp=").join(", ")}`);
    }
  });
});

test.describe.serial("ADR 0024 P2-6 — grants in context: the rerun after used and after stale, the worst path and its measured count", () => {
  const s: {
    org?: { id: string; slug: string };
    admin?: User;
    adminCtx?: BrowserContext;
    /** H: step 1 of the private strict path PH. */
    h?: Course;
    ph?: string;
    /** W1, W2: the steps of the "Everyone" strict path PW (the worst path). */
    w1?: Course;
    w2?: Course;
    pw?: string;
    /** Meter only: an "Everyone" course and a one-day journey on H. */
    g2?: Course;
    j2?: Journey;
    users: Partial<Record<"g" | "st" | "w", User>>;
    ctx: Partial<Record<"g" | "st" | "w", BrowserContext>>;
  } = { users: {}, ctx: {} };
  const slug = () => s.org!.slug;
  const startUrl = (courseId: string, q = "") => `/${slug()}/courses/${courseId}/launch${q}`;

  test.afterAll(async () => {
    for (const c of Object.values(s.ctx)) await c?.close().catch(() => {});
    await s.adminCtx?.close().catch(() => {});
  });

  test("seed: a private strict path PH (H) with two learners on it; an Everyone strict path PW (W1, W2); a third learner on nothing", async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    expect(await has0107(), "0107 is not applied on this database: grants carry a context").toBe(true);
    const org = await createOrg({ name: "Lifecycle Grants In Context" });
    s.org = org;
    const admin = (await createAuthUser({ profile: { first_name: "Contexts", last_name: "Admin", must_change_password: false } })) as User;
    await addMember({ organizationId: org.id, userId: admin.id, role: "admin" });
    s.admin = admin;
    s.adminCtx = await authedContext(browser, baseURL!, admin.email, admin.password);
    const areq = s.adminCtx.request;
    const tag = rand(6);
    s.h = await cmi5Course(areq, org.slug, tag, "h", "QA Grants H");
    s.w1 = await cmi5Course(areq, org.slug, tag, "w1", "QA Grants Step One");
    s.w2 = await cmi5Course(areq, org.slug, tag, "w2", "QA Grants Step Two");
    s.ph = await newPath(org.id, "Grants Path", { visibility: "private", sequence: "strict" }, [s.h.id]);
    s.pw = await newPath(org.id, "Grants Everyone Path", { visibility: "org_public", sequence: "strict" }, [s.w1.id, s.w2.id]);
    if (METER_LOG) {
      s.g2 = await cmi5Course(areq, org.slug, tag, "g2", "QA Grants Everyone Course");
      const { error: ve } = await svc().from("courses").update({ visibility: "org_public" }).eq("id", s.g2.id);
      expect(ve, `G2's visibility: ${ve?.message}`).toBeNull();
      s.j2 = await oneDayJourney(org.id, "Grants Journey", s.h.id);
    }
    for (const key of ["g", "st", "w"] as const) {
      const u = await newLearner(org.id, key);
      s.users[key] = u;
      if (key !== "w") await assignPath(org.id, s.ph, u.id);
      s.ctx[key] = await authedContext(browser, baseURL!, u.email, u.password);
    }
  });

  test("(st) a stale path grant: consume_grant expires it in the render, the rerun reads the fresh grants, and the launch is a revision visit in path:P recorded under that key", async () => {
    const u = s.users.st!;
    const H = s.h!;
    const official = await pathAttempt({ versionId: H.v, userId: u.id, orgId: s.org!.id, pathId: s.ph!, outcome: "failed", completedAt: hoursAgo(1) });
    // Decided before the official result completed: stale (consume_grant step 6).
    const grantId = await pathGrant({ orgId: s.org!.id, courseId: H.id, userId: u.id, pathId: s.ph!, decidedBy: s.admin!.id, decidedAt: hoursAgo(2) });
    const st = await served(s.ctx.st!.request, startUrl(H.id, `?lp=${s.ph}`));
    expectRevisionBar(st.html, "the Start after the stale grant");
    const rows = await ctxRows(u.id, H.v);
    expect(rows.length, "the official attempt and the revision visit's row").toBe(2);
    const visitRow = rows.find((x) => x.id !== official)!;
    expect(visitRow).toMatchObject({ context_kind: "path", context_key: `path:${s.ph}`, learning_path_id: s.ph, is_revision: true, status: "in_progress" });
    expect(registrationOf(st.src)).toBe(visitRow.id);
    const g = await grantRow(grantId);
    expect([g.status, g.used_at, g.used_attempt_id], "expired unused").toEqual(["expired", null, null]);
    expect(g.decision_note ?? "", "the stale note").toContain("decided before");
    expect(await visitsOf(u.id, H.id), "one visit, under the path's key").toEqual([{ context_key: `path:${s.ph}`, attempt_id: visitRow.id }]);
  });

  test("(w) the worst path of step 70 (fixture rows): a self-enrolling learner's first launch of step 2 of an Everyone strict path consumes a path grant; A3's second call reads step 1 done after the insert", async () => {
    const u = s.users.w!;
    const W1 = s.w1!;
    const W2 = s.w2!;
    const PW = s.pw!;
    await pathAttempt({ versionId: W1.v, userId: u.id, orgId: s.org!.id, pathId: PW, outcome: "passed", completedAt: hoursAgo(3) });
    const failed = await pathAttempt({ versionId: W2.v, userId: u.id, orgId: s.org!.id, pathId: PW, outcome: "failed", completedAt: hoursAgo(2) });
    const failedBefore = await fullRow(failed);
    const grantId = await pathGrant({
      orgId: s.org!.id,
      courseId: W2.id,
      userId: u.id,
      pathId: PW,
      decidedBy: s.admin!.id,
      decidedAt: await grantDecidedAfter(failed),
    });
    // The state: no enrolment, so v_path_step_status reads step 1 as not done.
    const before = await pathFacts(u.id, s.org!.id, W2.id, PW);
    expect(before, "the worst path's state").toMatchObject({ found: true, visibility: "org_public", sequence_mode: "strict", enrolled: false, self_row: false, course_step: 2 });
    expect(stepDone(before, 1), "step 1 reads not done before the enrolment").toBe(false);

    const launch = await served(s.ctx.w!.request, startUrl(W2.id, `?lp=${PW}`));
    expectStartBar(launch.html, "the worst path's Start");
    // Enrolled first ...
    const enr = await pathEnrolments(PW, u.id);
    expect(enr.length, "one self row").toBe(1);
    expect(enr[0]).toMatchObject({ assignee_type: "user", source: "self", assigned_by: u.id, due_at: null });
    const after = await pathFacts(u.id, s.org!.id, W2.id, PW);
    expect(after).toMatchObject({ enrolled: true, self_row: true });
    expect(stepDone(after, 1), "step 1 done once enrolled").toBe(true);
    // ... then the grant opened a retake in path:PW, in the same render.
    const rows = await ctxRows(u.id, W2.v);
    expect(rows.length, "the failed official attempt and the retake").toBe(2);
    const retake = rows.find((x) => x.id !== failed)!;
    expect(retake).toMatchObject({ context_kind: "path", context_key: `path:${PW}`, learning_path_id: PW, is_revision: false, status: "in_progress" });
    expect(registrationOf(launch.src), "the launch runs the retake").toBe(retake.id);
    const g = await grantRow(grantId);
    expect([g.status, g.used_attempt_id], "the grant spent on the retake").toEqual(["approved", retake.id]);
    expect(await fullRow(failed), "the failed attempt as it was").toEqual(failedBefore);
  });

  // Item 9. Registered only where the meter runs (the app server here with
  // NODE_OPTIONS=--require ./tests/bot/lifecycle/subrequest-meter.cjs and
  // SUBREQUEST_LOG set for both; a local production build against the
  // staging database): elsewhere a skipped test would turn the nightly amber.
  // Each branch is a fresh learner and fixture rows; the meter counts every
  // server-side fetch of the one launch request, the learner layout included
  // and the middleware not (one more, ADR 0019). Run it once with the app
  // server's ALDS_P4 off and once on (each line says which, read from the
  // served row's launch mode).
  if (METER_LOG) test("(m2) item 9: the launch's subrequest count per branch, measured on a local build (fixture rows); the worst path at or under 40 with the middleware", async ({ browser, baseURL }) => {
    test.setTimeout(900_000);
    const org = s.org!;
    const ctxs: BrowserContext[] = [];
    const lines: Array<{ branch: string; worst: boolean; total: number; line: string }> = [];
    const learner = async (key: string) => {
      const u = await newLearner(org.id, `meter-${key}`);
      const ctx = await authedContext(browser, baseURL!, u.email, u.password);
      ctxs.push(ctx);
      return { u, req: ctx.request };
    };
    const newestOpen = async (userId: string) => {
      const open = (await ctxRows(userId)).filter((r) => r.status === "in_progress");
      expect(open.length, "the launch opened a row").toBeGreaterThan(0);
      return open[open.length - 1];
    };
    const measure = async (branch: string, worst: boolean, req: APIRequestContext, url: string, check: () => Promise<CtxAtt>) => {
      const m = await metered(req, url);
      const row = await check();
      // ALDS_P4 on writes the 0100 launch mode on every launch's row (Normal,
      // or Review on a revision row); off, it stays null.
      const mode = (await fullRow(row.id)).launch_mode;
      const p4 = mode === null || mode === undefined ? "ALDS_P4 off" : "ALDS_P4 on";
      const total = m.fetches + MIDDLEWARE_SUBREQUESTS;
      const line = `${branch}: ${m.fetches} (database ${m.supabase}, other ${m.other}) + middleware ${MIDDLEWARE_SUBREQUESTS} = ${total}${total > LAUNCH_BUDGET ? " (over 40)" : ""}; ${p4}`;
      console.log(`[spec 68] subrequests: ${line}`);
      test.info().annotations.push({ type: "subrequests", description: line });
      lines.push({ branch, worst, total, line });
    };
    try {
      // 1. The worst path: the self-enrolment insert, A3's second call, and a grant opened.
      {
        const { u, req } = await learner("worst");
        await pathAttempt({ versionId: s.w1!.v, userId: u.id, orgId: org.id, pathId: s.pw!, outcome: "passed", completedAt: hoursAgo(3) });
        const failed = await pathAttempt({ versionId: s.w2!.v, userId: u.id, orgId: org.id, pathId: s.pw!, outcome: "failed", completedAt: hoursAgo(2) });
        const grantId = await pathGrant({ orgId: org.id, courseId: s.w2!.id, userId: u.id, pathId: s.pw!, decidedBy: s.admin!.id, decidedAt: await grantDecidedAfter(failed) });
        await measure("worst path: self-enrolling first strict-path launch that consumes a grant", true, req, startUrl(s.w2!.id, `?lp=${s.pw}`), async () => {
          expect((await pathEnrolments(s.pw!, u.id)).map((e) => e.source), "enrolled by the launch").toEqual(["self"]);
          const g = await grantRow(grantId);
          expect(g.used_attempt_id, "the grant opened the retake").toBeTruthy();
          return (await ctxRows(u.id)).find((r) => r.id === g.used_attempt_id)!;
        });
      }
      // 2. The same Start whose grant is stale: consume_grant answers 'stale', the rerun, a revision visit.
      {
        const { u, req } = await learner("stale");
        await pathAttempt({ versionId: s.w1!.v, userId: u.id, orgId: org.id, pathId: s.pw!, outcome: "passed", completedAt: hoursAgo(3) });
        await pathAttempt({ versionId: s.w2!.v, userId: u.id, orgId: org.id, pathId: s.pw!, outcome: "failed", completedAt: hoursAgo(1) });
        const grantId = await pathGrant({ orgId: org.id, courseId: s.w2!.id, userId: u.id, pathId: s.pw!, decidedBy: s.admin!.id, decidedAt: hoursAgo(2) });
        await measure("self-enrolling strict-path launch whose grant is stale (rerun, revision visit)", false, req, startUrl(s.w2!.id, `?lp=${s.pw}`), async () => {
          expect((await grantRow(grantId)).status, "the grant expired as stale").toBe("expired");
          const row = await newestOpen(u.id);
          expect(row).toMatchObject({ context_kind: "path", is_revision: true });
          return row;
        });
      }
      // 3. A3 with no grant: the first official attempt of step 2.
      {
        const { u, req } = await learner("a3");
        await pathAttempt({ versionId: s.w1!.v, userId: u.id, orgId: org.id, pathId: s.pw!, outcome: "passed", completedAt: hoursAgo(3) });
        await measure("self-enrolling first strict-path launch, no grant", false, req, startUrl(s.w2!.id, `?lp=${s.pw}`), async () => {
          const row = await newestOpen(u.id);
          expect(row).toMatchObject({ context_kind: "path", course_version_id: s.w2!.v, is_revision: false });
          return row;
        });
      }
      // 4. The Individual self-enrolment on an "Everyone" course.
      {
        const { u, req } = await learner("course");
        await measure("self-enrolling first Start of an Everyone course", false, req, startUrl(s.g2!.id), async () => {
          expect((await courseEnrolments(s.g2!.id, u.id)).map((e) => e.source), "enrolled by the launch").toEqual(["self"]);
          const row = await newestOpen(u.id);
          expect(row).toMatchObject({ context_kind: "individual", course_version_id: s.g2!.v });
          return row;
        });
      }
      // 5. A journey day by its id (with the pinned version's days read for warming).
      {
        const { u, req } = await learner("journey");
        const enr = await enrolJourney(s.j2!, org.id, u.id);
        await measure("first Start of a journey day, by its id", false, req, startUrl(s.h!.id, `?journey=${enr}&day=${s.j2!.dayId}`), async () => {
          const row = await newestOpen(u.id);
          expect(row).toMatchObject({ context_kind: "journey", journey_day_id: s.j2!.dayId });
          return row;
        });
      }
      // 6. P2-5's baseline: the first Start of an assigned course.
      {
        const { u, req } = await learner("assigned");
        await assignCourse(s.adminCtx!.request, org.slug, s.h!.id, u.id);
        await measure("first Start of an assigned course (Individual)", false, req, startUrl(s.h!.id), async () => {
          const row = await newestOpen(u.id);
          expect(row).toMatchObject({ context_kind: "individual", course_version_id: s.h!.v });
          return row;
        });
      }
    } finally {
      for (const c of ctxs) await c.close().catch(() => {});
    }
    const worst = lines.find((l) => l.worst)!;
    expect(worst.total, `step 70's gate, the worst path: ${worst.line}`).toBeLessThanOrEqual(LAUNCH_BUDGET);
  });

  test("(u) step 25, the evaluate rerun after 'used': four concurrent Starts on one unused path grant all serve the one retake", async () => {
    // A request whose grant read precedes the winner's commit waits on the
    // grant's row lock, then consume_grant answers 'used' and the page reruns
    // its grants read and evaluate() in the same render: each rerun read
    // carries its own abort signal, so it sees the retake and resumes it. A
    // memoized rerun would see the grant unused and no retake, and refuse
    // with the retry notice. The race needs requests that overlap: reliable
    // at a runner's latency, not guaranteed where calls take a few
    // milliseconds (spec 53 (5)'s disclosure); every answer is checked either
    // way.
    const u = s.users.g!;
    const H = s.h!;
    const official = await pathAttempt({ versionId: H.v, userId: u.id, orgId: s.org!.id, pathId: s.ph!, outcome: "failed", completedAt: hoursAgo(2) });
    const officialBefore = await fullRow(official);
    const grantId = await pathGrant({
      orgId: s.org!.id,
      courseId: H.id,
      userId: u.id,
      pathId: s.ph!,
      decidedBy: s.admin!.id,
      decidedAt: await grantDecidedAfter(official),
    });
    const url = startUrl(H.id, `?lp=${s.ph}`);
    const answers = await Promise.all(Array.from({ length: 4 }, () => noFollow(s.ctx.g!.request, url)));
    const regs: Array<string | null> = [];
    for (const [i, a] of answers.entries()) {
      expect(a.status, `Start ${i + 1}: ${describe(a)}`).toBe(200);
      expect(redirectTarget(a), `Start ${i + 1}: served, never the retry notice`).toBeNull();
      const m = /<iframe[^>]+src="([^"]+)"/.exec(a.body);
      expect(m, `Start ${i + 1}: the course iframe`).toBeTruthy();
      regs.push(registrationOf(m![1].replace(/&amp;/g, "&")));
    }
    const rows = await ctxRows(u.id, H.v);
    expect(rows.length, "the official attempt and one retake").toBe(2);
    const retake = rows.find((x) => x.id !== official)!;
    expect(retake).toMatchObject({ context_kind: "path", context_key: `path:${s.ph}`, learning_path_id: s.ph, is_revision: false, status: "in_progress" });
    expect([...new Set(regs)], "every Start serves the one retake").toEqual([retake.id]);
    const g = await grantRow(grantId);
    expect([g.status, g.used_attempt_id, g.used_at !== null], "the grant spent once, on the retake").toEqual(["approved", retake.id, true]);
    expect(await fullRow(official), "the official attempt as it was").toEqual(officialBefore);
  });
});

test.describe.serial("ADR 0024 P2-6 — the journey page's review links open the credit row's course by the day's id (item 7)", () => {
  const s: {
    org?: { id: string; slug: string };
    adminCtx?: BrowserContext;
    j?: User;
    jCtx?: BrowserContext;
    /** A: the course day 1 was credited on, before the swap (launched). */
    a?: Course;
    /** B: day 1's course after the swap, and day 2's (fixture; never launched). */
    b?: Course;
    /** J's active enrolment: day 1 credited on A, day 2 not yet. */
    active?: { journey: TwoDayJourney; enr: string };
    /** J's completed enrolment: day 1 credited on A, day 2 on B. */
    done?: { journey: TwoDayJourney; enr: string };
  } = {};
  const slug = () => s.org!.slug;
  const launchOf = (courseId: string, enr: string, dayId: string) => `/${slug()}/courses/${courseId}/launch?journey=${enr}&day=${dayId}`;

  test.afterAll(async () => {
    await s.jCtx?.close().catch(() => {});
    await s.adminCtx?.close().catch(() => {});
  });

  test("seed: course A (uploaded) and B (fixture); two two-day journeys on B; learner J active on one with day 1 credited on A, completed on the other with day 1 credited on A and day 2 on B", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(600_000);
    expect(await has0107(), "0107 is not applied on this database: the links carry day ids").toBe(true);
    const org = await createOrg({ name: "Lifecycle Journey Review Links" });
    s.org = org;
    const admin = (await createAuthUser({ profile: { first_name: "Contexts", last_name: "Admin", must_change_password: false } })) as User;
    await addMember({ organizationId: org.id, userId: admin.id, role: "admin" });
    s.adminCtx = await authedContext(browser, baseURL!, admin.email, admin.password);
    s.a = await cmi5Course(s.adminCtx.request, org.slug, rand(6), "a", "QA Review Links A");
    s.b = await bareCourse(org.id, "QA Review Links B");
    const j = await newLearner(org.id, "J");
    s.j = j;

    const active = await twoDayJourney(org.id, "Review Links Active", s.b.id);
    const activeEnr = await enrolJourneyAs(active, org.id, j.id, "active");
    await creditDay({ orgId: org.id, userId: j.id, enr: activeEnr, day: 1, dayId: active.dayIds[1], course: s.a });
    s.active = { journey: active, enr: activeEnr };

    const done = await twoDayJourney(org.id, "Review Links Done", s.b.id);
    const doneEnr = await enrolJourneyAs(done, org.id, j.id, "completed");
    await creditDay({ orgId: org.id, userId: j.id, enr: doneEnr, day: 1, dayId: done.dayIds[1], course: s.a });
    await creditDay({ orgId: org.id, userId: j.id, enr: doneEnr, day: 2, dayId: done.dayIds[2], course: s.b });
    s.done = { journey: done, enr: doneEnr };
    s.jCtx = await authedContext(browser, baseURL!, j.email, j.password);
  });

  test("(rl1) an active enrolment: the done day's row and its grid cell link the launch of A, day 1's credit course, by day 1's id, never B; the link serves a revision visit in the day's context", async () => {
    const j = s.j!;
    const A = s.a!;
    const { journey, enr } = s.active!;
    const day1 = journey.dayIds[1];
    const want = launchOf(A.id, enr, day1);
    const res = await s.jCtx!.request.get(`/${slug()}/journey?j=${enr}`, { timeout: 120_000 });
    expect(res.ok(), `journey page → ${res.status()}`).toBeTruthy();
    const links = anchors(await res.text());

    // The week's done row and the day grid's cell, both labelled "Revise day 1".
    const revise = links.filter((a) => a.tag.includes('aria-label="Revise day 1"'));
    expect(revise.map((a) => a.href), "the done day's row and its grid cell each open A by day 1's id").toEqual([want, want]);
    // No link of the page opens day 1 on another course, or names a day by its number.
    const ofThisJourney = links.flatMap((a) => {
      const u = linkUrl(a.href);
      return u && u.searchParams.get("journey") === enr ? [{ path: u.pathname, day: u.searchParams.get("day") }] : [];
    });
    expect(
      ofThisJourney.filter((l) => l.day === day1).map((l) => l.path),
      "every link of day 1 opens A, the course on its credit row (B, the day's course now, never)"
    ).toEqual([`/${slug()}/courses/${A.id}/launch`, `/${slug()}/courses/${A.id}/launch`]);
    expect(
      ofThisJourney.filter((l) => l.day !== day1 && l.day !== journey.dayIds[2]).map((l) => l.day),
      "every launch link names a day of the pinned version by its id"
    ).toEqual([]);

    // Followed, the link is the review of the credited day: a revision visit
    // on A in the day's context, recorded under that key.
    const attemptsBefore = await attemptIds(j.id);
    const visit = await served(s.jCtx!.request, want);
    expectRevisionBar(visit.html, "day 1's Revise link");
    const fresh = (await ctxRows(j.id)).filter((x) => !attemptsBefore.includes(x.id));
    expect(fresh.length, "one row written: the revision visit").toBe(1);
    expect(fresh[0]).toMatchObject({
      course_version_id: A.v,
      context_kind: "journey",
      context_key: `journey:${enr}:${day1}`,
      journey_enrollment_id: enr,
      journey_day: 1,
      journey_day_id: day1,
      journey_version_id: journey.versionId,
      is_preview: false,
      is_revision: true,
      status: "in_progress",
    });
    expect(registrationOf(visit.src), "the Revise link runs the revision visit").toBe(fresh[0].id);
    expect(await visitsOf(j.id, A.id), "one visit, recorded under the day's key").toEqual([{ context_key: `journey:${enr}:${day1}`, attempt_id: fresh[0].id }]);
  });

  test("(rl2) a completed enrolment: 'Revisit your missions' links day 1 to A and day 2 to B, the courses on their credit rows, each by its day's id; day 1's link serves a revision visit in its context", async () => {
    const j = s.j!;
    const A = s.a!;
    const B = s.b!;
    const { journey, enr } = s.done!;
    const res = await s.jCtx!.request.get(`/${slug()}/journey?j=${enr}`, { timeout: 120_000 });
    expect(res.ok(), `journey page → ${res.status()}`).toBeTruthy();
    const html = await res.text();
    // The list's heading as rendered markup (the page's RSC payload carries
    // the same words as JSON, with no <h3> tag).
    const heading = /<h3\b[^>]*>[^<]*Revisit your missions<\/h3>/.exec(html);
    expect(heading, "the completed enrolment's Revisit list").toBeTruthy();
    const at = heading!.index;
    const end = html.indexOf("</section>", at);
    expect(end, "the Revisit list's section ends").toBeGreaterThan(at);
    const listed = anchors(html.slice(at, end)).map((a) => a.href);
    const day1 = launchOf(A.id, enr, journey.dayIds[1]);
    const day2 = launchOf(B.id, enr, journey.dayIds[2]);
    expect(listed, "day 1 on A (its credit course, B never), day 2 on B, each by its day's id").toEqual([day1, day2]);
    expect(
      anchors(html).filter((a) => linkUrl(a.href)?.searchParams.get("journey") === enr).map((a) => a.href),
      "no other launch link of this enrolment on the page"
    ).toEqual([day1, day2]);

    const attemptsBefore = await attemptIds(j.id);
    const visit = await served(s.jCtx!.request, day1);
    expectRevisionBar(visit.html, "day 1's Revisit link");
    const fresh = (await ctxRows(j.id)).filter((x) => !attemptsBefore.includes(x.id));
    expect(fresh.length, "one row written: the revision visit").toBe(1);
    expect(fresh[0]).toMatchObject({
      course_version_id: A.v,
      context_kind: "journey",
      context_key: `journey:${enr}:${journey.dayIds[1]}`,
      journey_enrollment_id: enr,
      journey_day: 1,
      journey_day_id: journey.dayIds[1],
      is_revision: true,
      status: "in_progress",
    });
    expect(registrationOf(visit.src), "the Revisit link runs the revision visit").toBe(fresh[0].id);
    expect(await visitsOf(j.id, A.id), "the visit recorded under the day's key").toContainEqual({
      context_key: `journey:${enr}:${journey.dayIds[1]}`,
      attempt_id: fresh[0].id,
    });
  });
});
/** A platform_audit_log row of the language switch (ADR 0024 decision A37), as the service role reads it. */
type SwitchAudit = { actor_user_id: string | null; action: string; target_type: string | null; target_id: string | null; metadata: Row | null };

async function switchAudits(courseId: string): Promise<SwitchAudit[]> {
  const { data, error } = await svc()
    .from("platform_audit_log")
    .select("actor_user_id, action, target_type, target_id, metadata")
    .eq("action", "course.language_switched")
    .eq("target_id", courseId)
    .order("at");
  expect(error, `audit read: ${error?.message}`).toBeNull();
  return (data ?? []) as SwitchAudit[];
}

/** Every statement stored on an attempt (a switch deletes none; criterion 23). */
async function statementCount(attemptId: string): Promise<number> {
  const { count, error } = await svc().from("xapi_statements").select("statement_id", { count: "exact", head: true }).eq("attempt_id", attemptId);
  expect(error, `statements read: ${error?.message}`).toBeNull();
  return count ?? 0;
}

/** `&` as Next's flight data escapes it inside a streamed body: a backslash, then u0026. */
const FLIGHT_AMP = String.fromCharCode(92) + "u0026";

/**
 * Where a response redirects, as a comparable value: the path and the
 * parameters, whatever escaping it carried. A 3xx Location; or Next's marker
 * in a streamed 200 body, where `&` may arrive as `&amp;` (an attribute) or
 * as FLIGHT_AMP (the flight data), at which redirectTarget()'s pattern
 * stops. Null for a page that rendered.
 */
function redirectParts(r: NoFollow): { path: string; params: Record<string, string> } | null {
  let target: string | null = null;
  if (r.status >= 300 && r.status < 400) target = r.location;
  else if (r.status === 200) {
    const body = r.body.split(FLIGHT_AMP).join("&").replace(/&amp;/g, "&");
    target = /NEXT_REDIRECT;(?:replace|push);(.+?);30[0-9];/.exec(body)?.[1] ?? null;
  }
  if (target === null) return null;
  const u = new URL(target, "http://x.invalid");
  return { path: u.pathname, params: Object.fromEntries([...u.searchParams.entries()].sort()) };
}

test.describe.serial("ADR 0024 P2-9 — the language switch in one product (criterion 23)", () => {
  const s: {
    org?: { id: string; slug: string };
    adminCtx?: BrowserContext;
    w?: User;
    wCtx?: BrowserContext;
    /** L: English and Hindi. */
    l?: { id: string; en: string; hi: string };
    /** P: W's private path, L its only step. X: a private path on L that W is not on. */
    p?: string;
    x?: string;
    j?: Journey;
    enr?: string;
    /** W's three open English rows of L, one per product (ls2). */
    ind?: string;
    inPath?: string;
    inDay?: string;
  } = {};
  const slug = () => s.org!.slug;
  const launch = (q: string) => `/${slug()}/courses/${s.l!.id}/launch${q}`;
  const putSwitch = (data: Record<string, unknown>) =>
    s.wCtx!.request.put(`/api/courses/${s.l!.id}/language-preference`, { data: { orgSlug: slug(), language: "hi", ...data } });
  /** W's rows of L in English, every context, by id. */
  const statusById = async () => Object.fromEntries((await ctxRows(s.w!.id, s.l!.en)).map((r) => [r.id, r.status]));
  /** The fields a switch must not touch on the row it closes: everything but the status. */
  const kept = (r: Row) => {
    const { status: _status, ...rest } = r;
    void _status;
    return Object.fromEntries(
      Object.entries(rest).filter(([k]) =>
        ["id", "course_version_id", "context_key", "completion_status", "success_status", "score", "started_at", "completed_at", "cmi_data", "is_revision"].includes(k)
      )
    );
  };

  test.afterAll(async () => {
    await s.wCtx?.close().catch(() => {});
    await s.adminCtx?.close().catch(() => {});
  });

  test("(ls1) seed: bilingual cmi5 course L; a private path P on L and another, X, on L; a one-day journey on L; learner W on L directly, on P and on the journey", async ({
    browser,
    baseURL,
  }) => {
    test.setTimeout(600_000);
    expect(await has0107(), "0107 is not applied on this database: P2-9's switch reads context_key").toBe(true);
    const org = await createOrg({ name: "Lifecycle Language Contexts" });
    s.org = org;
    const admin = (await createAuthUser({ profile: { first_name: "Switch", last_name: "Admin", must_change_password: false } })) as User;
    await addMember({ organizationId: org.id, userId: admin.id, role: "admin" });
    s.adminCtx = await authedContext(browser, baseURL!, admin.email, admin.password);
    const areq = s.adminCtx.request;
    s.w = await newLearner(org.id, "W");

    // L in English and Hindi (the P2-5 block's seed, inline).
    const tag = rand(6);
    const lZip = await cmi5Zip({ courseId: `urn:qa:langctx:${tag}:l`, title: "QA Language Contexts L" });
    const up = await uploadNew(areq, org.slug, "l.zip", lZip);
    expect(up.ok(), `upload → ${up.status()}: ${await up.text()}`).toBeTruthy();
    const lId = (await up.json()).courseId as string;
    const { data: l0 } = await svc().from("course_packages").select("id, current_version_id").eq("course_id", lId).single();
    const enPkg = (l0 as { id: string }).id;
    const promote = await areq.patch(`/api/courses/${lId}/packages/${enPkg}`, { data: { orgSlug: org.slug, language: "en", display_name: "English" } });
    expect(promote.ok(), `promote → ${promote.status()}: ${await promote.text()}`).toBeTruthy();
    const addHi = await areq.post(`/api/courses/${lId}/packages`, {
      multipart: { orgSlug: org.slug, language: "hi", display_name: "Hindi", file: zipFile("l.zip", lZip) },
      timeout: GUARDIAN_ROUTE_TIMEOUT_MS,
    });
    expect(addHi.ok(), `add hi → ${addHi.status()}: ${await addHi.text()}`).toBeTruthy();
    const { data: hi } = await svc().from("course_packages").select("current_version_id").eq("course_id", lId).eq("language", "hi").single();
    s.l = { id: lId, en: (l0 as { current_version_id: string }).current_version_id, hi: (hi as { current_version_id: string }).current_version_id };

    s.p = await newPath(org.id, "Language P", { visibility: "private", sequence: "random" }, [lId]);
    s.x = await newPath(org.id, "Language X", { visibility: "private", sequence: "random" }, [lId]);
    await assignCourse(areq, org.slug, lId, s.w.id);
    await assignPath(org.id, s.p, s.w.id);
    s.j = await oneDayJourney(org.id, "Language Journey", lId);
    s.enr = await enrolJourney(s.j, org.id, s.w.id);
    s.wCtx = await authedContext(browser, baseURL!, s.w.email, s.w.password);
  });

  test("(ls2) three Starts in English, one per product: the Library, the path and the journey day each open their own row", async () => {
    const w = s.w!;
    const req = s.wCtx!.request;
    for (const q of ["?lang=en", `?lp=${s.p}&lang=en`, `?journey=${s.enr}&day=${s.j!.dayId}&lang=en`]) {
      const r = await served(req, launch(q));
      expect(r.src, `${q}: English`).toContain(`/content/v/${s.l!.en}/`);
    }
    const rows = await ctxRows(w.id, s.l!.en);
    expect(rows.map((r) => [r.context_key, r.status]).sort(), "three open English rows, one per context").toEqual(
      [["individual", "in_progress"], [`journey:${s.enr}:${s.j!.dayId}`, "in_progress"], [`path:${s.p}`, "in_progress"]].sort()
    );
    s.ind = rows.find((r) => r.context_key === "individual")!.id;
    s.inPath = rows.find((r) => r.context_kind === "path")!.id;
    s.inDay = rows.find((r) => r.context_kind === "journey")!.id;
    // The Individual attempt takes a scored answer inside the AU (it stays in
    // progress): the cmi5 hold of ADR 0014 step 18 for that product only. The
    // path's attempt sends a statement too, so its statements can be counted
    // after the switch closes it.
    await assessInside(req, w, s.ind);
    const auth = await authTokenFor(req, s.inPath);
    const st = await req.post("/api/xapi/statements", {
      headers: { ...XAPI_HEADERS, Authorization: auth },
      data: [statement(w, "initialized", s.inPath)],
    });
    expect(st.status(), await st.text()).toBe(200);
    expect(await statementCount(s.inPath), "the path's attempt holds a statement").toBeGreaterThan(0);
    expect(await savedLanguage(w.id, s.l!.id), "no saved language yet").toBeNull();
  });

  test("(ls3) rule (1) inside each product: ?lang=hi goes to the launch's own picker with the launch's context and ?switch=hi, and writes nothing", async () => {
    const req = s.wCtx!.request;
    const before = await statusById();
    const want = (params: Record<string, string>) => ({ path: `/${slug()}/courses/${s.l!.id}/launch`, params: Object.fromEntries(Object.entries(params).sort()) });
    for (const [what, q, params] of [
      ["the Library", "?lang=hi", { switch: "hi" }],
      ["the path", `?lp=${s.p}&lang=hi`, { lp: s.p!, switch: "hi" }],
      ["the journey day, by its id", `?journey=${s.enr}&day=${s.j!.dayId}&lang=hi`, { journey: s.enr!, day: s.j!.dayId, switch: "hi" }],
      ["the journey day, by an old link's number (the redirect names the id)", `?journey=${s.enr}&day=1&lang=hi`, { journey: s.enr!, day: s.j!.dayId, switch: "hi" }],
    ] as const) {
      const r = await noFollow(req, launch(q));
      expect(redirectParts(r), `${what}: ${describe(r)}`).toEqual(want(params));
      expect(r.body, `${what}: no Hindi module served`).not.toContain(`/content/v/${s.l!.hi}/`);
    }
    expect(await statusById(), "nothing closed or opened").toEqual(before);
    expect((await ctxRows(s.w!.id, s.l!.hi)).length, "no Hindi row").toBe(0);
  });

  test("(ls4) the path's switch on the launch's own picker: Cancel changes nothing; OK closes the path's open attempt only, keeps its data and statements, and writes one audit row with ids only", async () => {
    const w = s.w!;
    const before = { ind: await fullRow(s.ind!), inDay: await fullRow(s.inDay!), inPath: await fullRow(s.inPath!), statements: await statementCount(s.inPath!) };
    const audits = (await switchAudits(s.l!.id)).length;

    // Cancel: the confirm opens at once for Hindi, in the path's words, and nothing is sent.
    const first = await pickerPage(s.wCtx!, launch(`?lp=${s.p}&switch=hi`));
    await expect(first.page.getByRole("heading", { name: "Change Course Language?" })).toBeVisible({ timeout: 30_000 });
    await expect(first.page.getByTestId("language-switch-copy")).toContainText("on this step of the path will be reset");
    await expect(first.page.getByTestId("language-switch-copy")).toContainText("completed results are not changed");
    await first.page.getByRole("button", { name: "Cancel" }).click();
    await expect(first.page.getByRole("heading", { name: "Change Course Language?" })).toHaveCount(0);
    expect(first.sent.filter((r) => r.method === "PUT").length, "Cancel sends no switch").toBe(0);
    await first.page.close();
    expect((await fullRow(s.inPath!)).status, "the path's attempt is still open after Cancel").toBe("in_progress");
    expect(await savedLanguage(w.id, s.l!.id), "no language saved by Cancel").toBeNull();

    // OK: one switch, naming the path's context.
    const second = await pickerPage(s.wCtx!, launch(`?lp=${s.p}&switch=hi`));
    await expect(second.page.getByRole("heading", { name: "Change Course Language?" })).toBeVisible({ timeout: 30_000 });
    const switched = second.page.waitForResponse((r) => r.url().includes("/language-preference") && r.request().method() === "PUT");
    await second.page.getByRole("button", { name: "OK, Switch Language" }).click();
    const res = await switched;
    expect(res.request().postDataJSON(), "the picker sends the launch's own context").toMatchObject({ language: "hi", restart_if_in_progress: true, context: { kind: "path", path_id: s.p } });
    // The status only: the picker navigates at once, so the body may be gone
    // (5b-c's pattern); the rows and the audit row below carry what it closed.
    const status = res.status();
    expect(status, `the switch: ${status === 200 ? "" : await res.text().catch(() => "")}`).toBe(200);
    // The picker goes on to the path's launch in Hindi, ?switch= dropped.
    await second.page.waitForURL((u) => u.searchParams.get("lang") === "hi" && !u.searchParams.has("switch") && u.searchParams.get("lp") === s.p, { timeout: 60_000 });
    await second.page.close();

    // Criterion 23: the path's English attempt is closed, not deleted; its data
    // and statements stay; the other products' attempts are as they were.
    const closed = await fullRow(s.inPath!);
    expect(closed.status, "the path's English attempt is abandoned").toBe("abandoned");
    expect(kept(closed), "…its row and data kept").toEqual(kept(before.inPath));
    expect(await statementCount(s.inPath!), "…its statements kept").toBe(before.statements);
    expect(await fullRow(s.ind!), "the Library's open (assessed) attempt is untouched").toEqual(before.ind);
    expect(await fullRow(s.inDay!), "the journey day's open attempt is untouched").toEqual(before.inDay);
    expect(await savedLanguage(w.id, s.l!.id), "the one saved language per learner and course").toBe("hi");
    const hiRows = await ctxRows(w.id, s.l!.hi);
    expect(hiRows.map((r) => [r.context_key, r.status]), "the path's launch in Hindi opened a new path row").toEqual([[`path:${s.p}`, "in_progress"]]);

    // Decision A37: one audit row, ids and language codes only.
    const rows = await switchAudits(s.l!.id);
    expect(rows.length, "one audit row more").toBe(audits + 1);
    const a = rows[rows.length - 1];
    expect([a.actor_user_id, a.target_type, a.target_id]).toEqual([w.id, "course", s.l!.id]);
    expect(a.metadata).toEqual({
      courseId: s.l!.id,
      organizationId: s.org!.id,
      context: { kind: "path", pathId: s.p },
      contextKey: `path:${s.p}`,
      fromLanguages: ["en"],
      toLanguage: "hi",
      attemptIds: [s.inPath],
    });
    expect(JSON.stringify(a), "no email in the audit row").not.toContain(w.email);
  });

  test("(ls5) the Library's switch is held by its own assessed attempt; the journey day's switch is not, and closes the day's attempt only", async () => {
    const w = s.w!;
    const before = { ind: await fullRow(s.ind!), audits: (await switchAudits(s.l!.id)).length };
    const held = await putSwitch({ restart_if_in_progress: true });
    expect(held.status(), await held.text()).toBe(409);
    expect((await held.json()).requires_finish, "the Library's assessed attempt holds the Library's switch").toBe(true);
    expect(await fullRow(s.ind!), "nothing changed on it").toEqual(before.ind);
    expect((await switchAudits(s.l!.id)).length, "no audit row").toBe(before.audits);

    const confirm = await putSwitch({ context: { kind: "journey", journey_enrollment_id: s.enr, day_id: s.j!.dayId } });
    expect(confirm.status(), await confirm.text()).toBe(409);
    expect((await confirm.json()).in_progress_attempts, "the day's switch counts the day's attempt only").toBe(1);
    const day = await putSwitch({ restart_if_in_progress: true, context: { kind: "journey", journey_enrollment_id: s.enr, day_id: s.j!.dayId } });
    expect(day.status(), await day.text()).toBe(200);
    expect(await day.json()).toEqual({ ok: true, abandoned: 1, kept_grant_retakes: 0 });
    expect((await fullRow(s.inDay!)).status, "the day's English attempt is abandoned").toBe("abandoned");
    expect(await fullRow(s.ind!), "the Library's attempt is still as it was").toEqual(before.ind);
    const rows = await switchAudits(s.l!.id);
    expect(rows.length, "one audit row more").toBe(before.audits + 1);
    expect(rows[rows.length - 1].metadata).toMatchObject({
      context: { kind: "journey", journeyEnrollmentId: s.enr, dayId: s.j!.dayId },
      contextKey: `journey:${s.enr}:${s.j!.dayId}`,
      attemptIds: [s.inDay],
    });
    expect(rows[rows.length - 1].actor_user_id).toBe(w.id);
  });

  test("(ls6) a context W does not hold, a preview context and a malformed one: 400, nothing saved, closed or audited", async () => {
    const before = { rows: await statusById(), hi: (await ctxRows(s.w!.id, s.l!.hi)).map((r) => [r.id, r.status]), audits: (await switchAudits(s.l!.id)).length };
    for (const [what, context] of [
      ["a path W is not on", { kind: "path", path_id: s.x }],
      ["a path id no path has", { kind: "path", path_id: randomUUID() }],
      ["a day id that is no day of W's enrolment", { kind: "journey", journey_enrollment_id: s.enr, day_id: randomUUID() }],
      ["an enrolment id no enrolment has", { kind: "journey", journey_enrollment_id: randomUUID(), day_id: s.j!.dayId }],
      ["a preview", { kind: "preview" }],
      ["a path with no id", { kind: "path" }],
      ["a journey day by its number", { kind: "journey", journey_enrollment_id: s.enr, day_id: "1" }],
    ] as const) {
      const r = await putSwitch({ language: "en", restart_if_in_progress: true, context });
      expect(r.status(), `${what}: ${await r.text()}`).toBe(400);
    }
    expect(await statusById(), "no English row changed").toEqual(before.rows);
    expect((await ctxRows(s.w!.id, s.l!.hi)).map((r) => [r.id, r.status]), "no Hindi row changed").toEqual(before.hi);
    expect(await savedLanguage(s.w!.id, s.l!.id), "the saved language is still Hindi").toBe("hi");
    expect((await switchAudits(s.l!.id)).length, "no audit row").toBe(before.audits);
  });

  test("(ls7) \"Change language\" on the path's step and on the journey's mission opens the launch's own picker in that context", async () => {
    const req = s.wCtx!.request;
    const decoded = async (url: string) => {
      const res = await req.get(url, { timeout: 120_000 });
      expect(res.ok(), `${url} → ${res.status()}`).toBeTruthy();
      return (await res.text()).replace(/&amp;/g, "&");
    };
    const pathLink = `/${slug()}/courses/${s.l!.id}/launch?lp=${s.p}&switch=choose`;
    expect(await decoded(`/${slug()}/paths/${s.p}`), "the path page's step offers it").toContain(pathLink);
    const dayLink = `/${slug()}/courses/${s.l!.id}/launch?journey=${s.enr}&day=${s.j!.dayId}&switch=choose`;
    expect(await decoded(`/${slug()}/journey`), "the journey page's mission offers it").toContain(dayLink);
    const before = await statusById();
    for (const link of [pathLink, dayLink]) {
      const r = await noFollow(req, link);
      expect([r.status, redirectTarget(r)], `${link}: the picker renders`).toEqual([200, null]);
      expect(text(r.body), `${link}: the picker, no module`).toContain("Choose your language");
      expect(r.body, `${link}: no module served`).not.toMatch(/<iframe[^>]+\/content\/v\//);
    }
    expect(await statusById(), "opening the picker writes nothing").toEqual(before);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// Phase 3: the completion writer in the request, its mail and its message.
// ════════════════════════════════════════════════════════════════════════════

/** The secret of the app this machine started (scripts/lifecycle-nightly.sh sets it, a fresh one a run). It never reaches a log. */
const CRON_SECRET = process.env.LIFECYCLE_CRON_SECRET || "";
/** A reserved top-level name (spec 79): it never resolves, so no mail can leave. */
const NO_MAIL_HOST = "smtp.lifecycle-68.invalid";
const COMPLETION_EVENTS = ["asset_completion", "path_completion", "journey_completion"];
/** The hold sweep takes rows complete for 15 minutes (WEBHOOK_HOLD_MINUTES), newest first, a few a call: a minute more keeps a fixture near the front. */
const HELD_LONG_ENOUGH_MS = 16 * 60_000;
/** The most sweep calls one wait makes. Both queues are the whole database's, so one call may be spent on other rows. */
const SWEEP_CALLS = 8;

type Hooks = { url: string; bodies: string[]; close: () => Promise<void> };
/** What these cases read of a CRM message. A body holds an address, so none is ever printed whole. */
type Message = {
  user_id: string;
  course_id: string;
  passed: boolean;
  score: number | null;
  attempt_number: number | null;
  context_attempt_number?: number | null;
  context?: { kind: string; learning_path_id: string | null };
  passed_ever?: boolean | null;
  passed_by_rule?: boolean | null;
  done_recorded_at?: string | null;
};
type Claim = { id: string; product_kind: string; instance_id: string; event_type: string; attempt_id: string | null; origin: string };

/** The CRM of these cases: a listener on this machine (spec 51's), the only plain-http receiver the app sends to. */
async function hookListener(): Promise<Hooks> {
  const bodies: string[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      bodies.push(body);
      res.writeHead(200).end("ok");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`,
    bodies,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

/** The app must run on this machine: it posts to the listener, and it holds this run's cron secret. */
function expectLocalApp(baseURL: string) {
  expect(["localhost", "127.0.0.1"], "phase 3's cases run on an in-runner or local build (ADR 0037): the app posts to a listener on this machine")
    .toContain(new URL(baseURL).hostname);
}

/**
 * The organisation's CRM address, and SMTP settings that are complete and
 * reach no server, so completion mail waits on the list and none leaves. An
 * alert "sent just now" keeps any drain from marking one (spec 79). Called
 * after the assignments, whose own mail then never waits.
 */
async function connect(orgId: string, hookUrl: string) {
  const now = new Date().toISOString();
  const writes = [
    await svc().from("org_integration_settings").upsert({ organization_id: orgId, webhook_url: hookUrl }, { onConflict: "organization_id" }),
    await svc().from("tenant_smtp_state").upsert({ organization_id: orgId, last_alert_at: now, updated_at: now }, { onConflict: "organization_id" }),
    await svc().from("notification_settings").upsert(
      {
        organization_id: orgId,
        smtp_host: NO_MAIL_HOST,
        smtp_port: 465,
        smtp_secure: true,
        smtp_user: "mailer@lifecycle.test",
        smtp_password: `S68-${rand(12)}`,
        from_email: "mailer@lifecycle.test",
        from_name: "Lifecycle 68",
        email_paused: false,
      },
      { onConflict: "organization_id" }
    ),
  ];
  expect(writes.map((w) => w.error?.code ?? null), "the CRM address, the SMTP state and settings").toEqual([null, null, null]);
}

/** After a block: nothing of its organisation is left waiting to be sent, by any app on this database. */
async function disconnect(orgId: string | undefined, hooks: Hooks | undefined) {
  await hooks?.close();
  if (!orgId) return;
  const writes = [
    await svc().from("org_integration_settings").update({ webhook_url: null }).eq("organization_id", orgId),
    await svc()
      .from("mail_outbox")
      .update({ status: "cancelled", to_address: null, payload: null, error_code: "spec_68_cleanup", finished_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .eq("status", "pending"),
  ];
  expect(writes.map((w) => w.error?.code ?? null), "the clean-up's two writes").toEqual([null, null]);
}

/** One learner's messages so far, in the order they came, without what identifies the person. */
function messagesOf(hooks: Hooks, userId: string) {
  return hooks.bodies
    .map((b) => JSON.parse(b) as Message)
    .filter((m) => m.user_id === userId)
    .map((m) => ({
      course: m.course_id,
      kind: m.context?.kind,
      path: m.context?.learning_path_id ?? null,
      passed: m.passed,
      score: m.score,
      number: m.attempt_number,
      inContext: m.context_attempt_number,
      ...("passed_ever" in m ? { facts: [m.passed_ever, m.passed_by_rule, typeof m.done_recorded_at] } : {}),
    }));
}

async function claimsFor(userId: string): Promise<Claim[]> {
  const { data, error } = await svc()
    .from("completion_notices")
    .select("id, product_kind, instance_id, event_type, attempt_id, origin")
    .eq("user_id", userId)
    .order("claimed_at");
  expect(error, `claims read: ${error?.message}`).toBeNull();
  return (data ?? []) as Claim[];
}

/** One learner's completion mail on the waiting list: the event and the key, whatever became of the row. */
async function completionMails(userId: string): Promise<Array<[string, string | null]>> {
  const { data, error } = await svc().from("mail_outbox").select("event_type, dedupe_key").eq("to_user_id", userId).in("event_type", COMPLETION_EVENTS).order("created_at");
  expect(error, `waiting list read: ${error?.message}`).toBeNull();
  return ((data ?? []) as Array<{ event_type: string; dedupe_key: string | null }>).map((r) => [r.event_type, r.dedupe_key]);
}

/** The learner's one claim and its one mail, under the claim's own key: nothing else was ever claimed or queued for them. */
async function expectOneMail(userId: string, want: { product: "individual" | "path"; instance: string; attempt: string }, what: string) {
  const claims = await claimsFor(userId);
  const event = want.product === "path" ? "path_completion" : "asset_completion";
  expect(claims.map((c) => [c.product_kind, c.instance_id, c.event_type, c.attempt_id, c.origin]), `${what}: one claim`)
    .toEqual([[want.product, want.instance, event, want.attempt, "learner"]]);
  expect(await completionMails(userId), `${what}: one mail, under the claim's key`).toEqual([[event, `notice:${claims[0].id}`]]);
}

async function pathCompletions(pathId: string, userId: string): Promise<string[]> {
  const { data, error } = await svc().from("learning_path_completions").select("id").eq("path_id", pathId).eq("user_id", userId);
  expect(error, `path completions read: ${error?.message}`).toBeNull();
  return ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
}

/** What phase 3 leaves on an attempt: the writer's stamp, the message's latch and the marker. */
async function effectsOn(attemptId: string) {
  const r = await fullRow(attemptId);
  return {
    stamped: r.side_effects_at !== null && r.side_effects_sig === r.settle_sig,
    latch: (r.completion_webhook_at ?? null) as string | null,
    marker: (r.webhook_skip_reason ?? null) as string | null,
  };
}

/** An approved, unused grant of one retake in the Individual context, decided after that attempt; `confirmed` as in pathGrant. */
async function individualGrant(o: { orgId: string; courseId: string; userId: string; decidedBy: string; after: string; confirmed?: boolean }): Promise<void> {
  const { error } = await svc().from("attempt_requests").insert({
    organization_id: o.orgId,
    course_id: o.courseId,
    user_id: o.userId,
    status: "approved",
    source: "bulk",
    decided_by: o.decidedBy,
    decided_at: await grantDecidedAfter(o.after),
    context_kind: "individual",
    override_confirmed: o.confirmed ?? false,
  });
  expect(error, `grant: ${error?.message}`).toBeNull();
}

/** Launches and returns the one attempt the launch opened (a revision visit's row, or an official one). */
async function openedBy(req: APIRequestContext, u: User, url: string, revision = false): Promise<string> {
  const before = new Set((await ctxRows(u.id)).map((r) => r.id));
  await served(req, url);
  const fresh = (await ctxRows(u.id)).filter((r) => !before.has(r.id));
  expect(fresh.map((r) => [r.is_revision === true, r.status]), `${url}: one new row`).toEqual([[revision, "in_progress"]]);
  return fresh[0].id;
}

/** The shared start of a block: the organisation, its admin and the listener. */
async function phase3Org(browser: Browser, baseURL: string, name: string) {
  expectLocalApp(baseURL);
  expect(await has0107(), "0107 is not applied on this database: phase 3 needs the completion writer").toBe(true);
  const org = await createOrg({ name });
  const admin = (await createAuthUser({ profile: { first_name: "Effects", last_name: "Admin", must_change_password: false } })) as User;
  await addMember({ organizationId: org.id, userId: admin.id, role: "admin" });
  return { org, admin, adminCtx: await authedContext(browser, baseURL, admin.email, admin.password), hooks: await hookListener() };
}
type Phase3World = Awaited<ReturnType<typeof phase3Org>>;

test.describe.serial("ADR 0024 phase 3 — a cmi5 completion: its points, mail and message in the request", () => {
  const s: {
    w?: Phase3World;
    a?: Course;
    b?: Course;
    /** P: A then B, strict. Q: A and B in any order. Neither is another's. */
    p?: string;
    q?: string;
    users: Partial<Record<"one" | "retake" | "path" | "all" | "both", User>>;
    ctx: Partial<Record<"one" | "retake" | "path" | "all" | "both", BrowserContext>>;
    lastStep?: string;
  } = { users: {}, ctx: {} };
  const url = (c: Course, q = "") => `/${s.w!.org.slug}/courses/${c.id}/launch${q}`;

  test.afterAll(async () => {
    for (const c of Object.values(s.ctx)) await c?.close().catch(() => {});
    await s.w?.adminCtx.close().catch(() => {});
    await disconnect(s.w?.org.id, s.w?.hooks);
  });

  test("seed: cmi5 courses A and B; a strict path P and a random-order path Q on both; five learners; a CRM listener and SMTP settings that reach no server", async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    const w = await phase3Org(browser, baseURL!, "Lifecycle Effects In Request");
    s.w = w;
    const areq = w.adminCtx.request;
    const tag = rand(6);
    s.a = await cmi5Course(areq, w.org.slug, tag, "a", "QA Effects A");
    s.b = await cmi5Course(areq, w.org.slug, tag, "b", "QA Effects B");
    s.p = await newPath(w.org.id, "Effects Path", { visibility: "private", sequence: "strict" }, [s.a.id, s.b.id]);
    s.q = await newPath(w.org.id, "Effects Any Order", { visibility: "private", sequence: "random" }, [s.a.id, s.b.id]);
    for (const key of ["one", "retake", "path", "all", "both"] as const) {
      const u = await newLearner(w.org.id, key);
      s.users[key] = u;
      if (key === "one" || key === "retake") await assignCourse(areq, w.org.slug, s.a.id, u.id);
      else await assignPath(w.org.id, key === "both" ? s.q : s.p, u.id);
      s.ctx[key] = await authedContext(browser, baseURL!, u.email, u.password);
    }
    await connect(w.org.id, w.hooks.url);
  });

  test("(ef1) an Individual completion: points, one mail under the claim's key, one latched message; a revision visit adds nothing", async () => {
    test.setTimeout(300_000);
    const u = s.users.one!;
    const req = s.ctx.one!.request;
    const att = await openedBy(req, u, url(s.a!));
    await finish(req, u, att, "passed", 0.9);
    const effects = await effectsOn(att);
    expect([effects.stamped, typeof effects.latch, effects.marker], "stamped, sent, no marker").toEqual([true, "string", null]);
    const xp = await xpCount(att);
    expect(xp, "points in the same request").toBeGreaterThan(0);
    await expectOneMail(u.id, { product: "individual", instance: s.a!.id, attempt: att }, "the completion");
    const message = [{ course: s.a!.id, kind: "individual", path: null, passed: true, score: 90, number: 1, inContext: 1 }];
    expect(messagesOf(s.w!.hooks, u.id), "one message, with no path field").toEqual(message);

    const visit = await openedBy(req, u, url(s.a!), true);
    await finish(req, u, visit, "passed", 1);
    expect(await effectsOn(visit), "the visit's row: no stamp, no message, no marker").toEqual({ stamped: false, latch: null, marker: null });
    expect(await effectsOn(att), "the official row as it was").toEqual(effects);
    expect([await xpCount(att), await xpCount(visit)], "no more points").toEqual([xp, 0]);
    await expectOneMail(u.id, { product: "individual", instance: s.a!.id, attempt: att }, "after the visit");
    expect(messagesOf(s.w!.hooks, u.id), "still one message").toEqual(message);
  });

  test("(ef2) a granted retake: a message with number 2, and no second mail", async () => {
    test.setTimeout(300_000);
    const u = s.users.retake!;
    const req = s.ctx.retake!.request;
    const first = await openedBy(req, u, url(s.a!));
    await finish(req, u, first, "failed", 0.3);
    const sent = await effectsOn(first);
    await individualGrant({ orgId: s.w!.org.id, courseId: s.a!.id, userId: u.id, decidedBy: s.w!.admin.id, after: first });
    const retake = await openedBy(req, u, url(s.a!));
    await finish(req, u, retake, "passed", 0.8);
    expect(messagesOf(s.w!.hooks, u.id).map((m) => [m.passed, m.score, m.number, m.inContext]), "one message each, the retake's with number 2")
      .toEqual([[false, 30, 1, 1], [true, 80, 2, 2]]);
    expect(await effectsOn(first), "the first attempt's row as it was").toEqual(sent);
    expect((await effectsOn(retake)).latch, "the retake's own latch").not.toBeNull();
    // A course that requires no pass is completed by its first attempt: the claim, and so the mail, is that one's.
    await expectOneMail(u.id, { product: "individual", instance: s.a!.id, attempt: first }, "after the retake");
  });

  test("(ef3) a path's last step: the completion, the end banner, one path mail and the out_of_scope marker, in the request", async () => {
    test.setTimeout(300_000);
    const u = s.users.path!;
    const req = s.ctx.path!.request;
    const lp = `?lp=${s.p}`;
    const one = await openedBy(req, u, url(s.a!, lp));
    await finish(req, u, one, "passed", 0.9);
    expect(await effectsOn(one), "step 1: stamped, not sent, marked").toEqual({ stamped: true, latch: null, marker: "out_of_scope" });
    expect([(await pathCompletions(s.p!, u.id)).length, (await claimsFor(u.id)).length, (await completionMails(u.id)).length], "step 1 completes nothing and mails nothing").toEqual([0, 0, 0]);

    const two = await openedBy(req, u, url(s.b!, lp));
    s.lastStep = two;
    await finish(req, u, two, "passed", 0.9);
    expect((await pathCompletions(s.p!, u.id)).length, "the path's completion row").toBe(1);
    expect(await effectsOn(two), "the last step: stamped, not sent, marked").toEqual({ stamped: true, latch: null, marker: "out_of_scope" });
    await expectOneMail(u.id, { product: "path", instance: s.p!, attempt: two }, "the path");
    expect(messagesOf(s.w!.hooks, u.id), "an organisation that takes Individual messages only gets none").toEqual([]);
    const page = await noFollow(req, `/${s.w!.org.slug}/paths/${s.p}?end=1`);
    expect(page.status, describe(page)).toBe(200);
    expect(page.body, "the end banner").toContain('data-testid="continue-end-banner"');
  });

  test("(ef4) after the path's completion, a second completed row and a revision visit add nothing", async () => {
    test.setTimeout(300_000);
    const u = s.users.path!;
    const req = s.ctx.path!.request;
    const lp = `?lp=${s.p}`;
    const done = await pathCompletions(s.p!, u.id);
    await pathGrant({ orgId: s.w!.org.id, courseId: s.b!.id, userId: u.id, pathId: s.p!, decidedBy: s.w!.admin.id, decidedAt: await grantDecidedAfter(s.lastStep!), confirmed: true });
    const retake = await openedBy(req, u, url(s.b!, lp));
    await finish(req, u, retake, "passed", 1);
    expect(await effectsOn(retake), "the retake: stamped and marked").toEqual({ stamped: true, latch: null, marker: "out_of_scope" });
    const visit = await openedBy(req, u, url(s.a!, lp), true);
    await finish(req, u, visit, "passed", 1);
    expect(await effectsOn(visit), "the visit: nothing").toEqual({ stamped: false, latch: null, marker: null });
    expect(await pathCompletions(s.p!, u.id), "the one completion row").toEqual(done);
    await expectOneMail(u.id, { product: "path", instance: s.p!, attempt: s.lastStep! }, "still");
    expect(messagesOf(s.w!.hooks, u.id), "no message").toEqual([]);
  });

  test("(ef5) under the scope 'all' each path step sends its message, with the three path fields and attempt_number null", async () => {
    test.setTimeout(300_000);
    const u = s.users.all!;
    const req = s.ctx.all!.request;
    // No route or page writes the scope yet, so the case sets it as the service role.
    const scope = async (webhook_contexts: "individual" | "all") => {
      const { error } = await svc().from("org_integration_settings").update({ webhook_contexts }).eq("organization_id", s.w!.org.id);
      expect(error, `scope ${webhook_contexts}: ${error?.message}`).toBeNull();
    };
    await scope("all");
    try {
      const steps: string[] = [];
      for (const c of [s.a!, s.b!]) {
        const att = await openedBy(req, u, url(c, `?lp=${s.p}`));
        await finish(req, u, att, "passed", 0.9);
        const e = await effectsOn(att);
        expect([e.stamped, typeof e.latch, e.marker], "stamped, sent, no marker").toEqual([true, "string", null]);
        steps.push(att);
      }
      expect(messagesOf(s.w!.hooks, u.id), "one message a step").toEqual(
        [s.a!, s.b!].map((c) => ({ course: c.id, kind: "path", path: s.p, passed: true, score: 90, number: null, inContext: 1, facts: [true, true, "string"] }))
      );
      await expectOneMail(u.id, { product: "path", instance: s.p!, attempt: steps[1] }, "the scope changes no mail");
    } finally {
      await scope("individual");
    }
  });

  test("(ef6) the two last steps of a random-order path completed at the same moment: one completion, one claim, one mail", async () => {
    test.setTimeout(300_000);
    const u = s.users.both!;
    const req = s.ctx.both!.request;
    const lp = `?lp=${s.q}`;
    const atts = [await openedBy(req, u, url(s.a!, lp)), await openedBy(req, u, url(s.b!, lp))];
    await Promise.all(atts.map((att) => finish(req, u, att, "passed", 0.9)));
    expect((await pathCompletions(s.q!, u.id)).length, "one completion").toBe(1);
    const [claim] = await claimsFor(u.id);
    expect(atts, "the claim is one of the two attempts'").toContain(claim?.attempt_id);
    await expectOneMail(u.id, { product: "path", instance: s.q!, attempt: claim.attempt_id! }, "the path");
    for (const att of atts) expect(await effectsOn(att), "each step: stamped and marked").toEqual({ stamped: true, latch: null, marker: "out_of_scope" });
    expect(messagesOf(s.w!.hooks, u.id), "no message").toEqual([]);
  });
});

test.describe.serial("ADR 0024 phase 3 — what the scheduled sweep repairs, sends and marks", () => {
  const s: { w?: Phase3World; baseURL?: string; a?: Course; x?: Course; y?: Course; py?: string; u?: User; o?: User; oCtx?: BrowserContext } = {};

  test.afterAll(async () => {
    await s.oCtx?.close().catch(() => {});
    await s.w?.adminCtx.close().catch(() => {});
    await disconnect(s.w?.org.id, s.w?.hooks);
  });

  /**
   * POSTs the gamification refresh, which drains the completion sweep and
   * then runs the hold sweep, until `done` answers true, at most SWEEP_CALLS
   * times. Plain fetch, as spec 78's: a Playwright request that fails in
   * transport prints its headers, the secret with them.
   */
  async function sweepUntil(done: () => Promise<boolean>, what: string): Promise<void> {
    const statuses: number[] = [];
    for (let i = 0; i < SWEEP_CALLS; i++) {
      const res = await fetch(new URL("/api/cron/gamification-refresh", s.baseURL), {
        method: "POST",
        headers: { "x-cron-secret": CRON_SECRET },
        signal: AbortSignal.timeout(180_000),
      });
      const body = (await res.json().catch(() => null)) as { completion_sweep_drain?: { stopped?: string } } | null;
      expect(res.status, "the app takes this run's cron secret").not.toBe(401);
      statuses.push(res.status);
      if (await done()) {
        console.log(`[spec 68] ${what}: ${statuses.length} sweep call(s)`);
        return;
      }
      // The staging database's own job may hold the sweep's key (spec 78's 'busy').
      if (body?.completion_sweep_drain?.stopped === "busy") await new Promise((r) => setTimeout(r, 6_000));
    }
    const { data } = await svc().rpc("completion_sweep_backlog");
    const left = (data as { candidates?: unknown } | null)?.candidates;
    expect(false, `${what}: not after ${SWEEP_CALLS} calls (statuses ${statuses.join(", ")}; ${String(left)} rows still wait for the completion sweep)`).toBe(true);
  }

  /** A completed cmi5 row that no writer call has seen: what a request leaves whose call failed (step 64's fixture form). */
  async function unwritten(o: { course: Course; userId: string; outcome: "passed" | "failed"; completedAt: string; pathId?: string; sentAt?: string }): Promise<string> {
    const { data, error } = await svc()
      .from("course_attempts")
      .insert({
        course_version_id: o.course.v,
        user_id: o.userId,
        organization_id: s.w!.org.id,
        status: o.outcome,
        completion_status: "completed",
        success_status: o.outcome,
        score: o.outcome === "passed" ? 0.9 : 0.3,
        started_at: new Date(Date.parse(o.completedAt) - 600_000).toISOString(),
        completed_at: o.completedAt,
        completion_webhook_at: o.sentAt ?? null,
        cmi_data: {},
        ...fixtureAttemptContext(o.pathId ? { learning_path_id: o.pathId } : {}),
      })
      .select("id")
      .single();
    expect(error, `fixture attempt: ${error?.message}`).toBeNull();
    return (data as { id: string }).id;
  }

  test("seed: this run's cron secret, 0112's backlog function, a cmi5 course A, fixture courses X and Y, a one-step path on Y, two learners", async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    expect(CRON_SECRET, "set LIFECYCLE_CRON_SECRET (scripts/lifecycle-nightly.sh sets it for the app it starts)").not.toBe("");
    const { error } = await svc().rpc("completion_sweep_backlog");
    expect(error, `completion_sweep_backlog: ${error?.code} (is 0112 applied?)`).toBeNull();
    s.baseURL = baseURL!;
    const w = await phase3Org(browser, baseURL!, "Lifecycle Effects By Sweep");
    s.w = w;
    s.a = await cmi5Course(w.adminCtx.request, w.org.slug, rand(6), "sw", "QA Effects Sweep");
    s.x = await bareCourse(w.org.id, "QA Effects Unwritten");
    s.y = await bareCourse(w.org.id, "QA Effects Unwritten Step");
    s.py = await newPath(w.org.id, "Effects Unwritten Path", { visibility: "private", sequence: "strict" }, [s.y.id]);
    s.u = await newLearner(w.org.id, "unwritten");
    s.o = await newLearner(w.org.id, "overtaken");
    await assignCourse(w.adminCtx.request, w.org.slug, s.x.id, s.u.id);
    await assignPath(w.org.id, s.py, s.u.id);
    await assignCourse(w.adminCtx.request, w.org.slug, s.a.id, s.o.id);
    s.oCtx = await authedContext(browser, baseURL!, s.o.email, s.o.password);
    await connect(w.org.id, w.hooks.url);
  });

  test("(sw1) a completion whose writer call failed: no points, claim, completion, mail or message; the sweep repairs all but the mail, and the message goes with its right number", async () => {
    test.setTimeout(1_200_000);
    // A writer call cannot be made to fail from outside, so the case starts
    // from the state such a call leaves (the unit files prove that a failed
    // call sends nothing). It is a granted retake, after an attempt whose
    // message was sent, so the number to expect is 2; without its grant the
    // first attempt would stay the official one.
    const u = s.u!;
    const held = new Date(Date.now() - HELD_LONG_ENOUGH_MS).toISOString();
    const earlier = await unwritten({ course: s.x!, userId: u.id, outcome: "failed", completedAt: hoursAgo(2), sentAt: hoursAgo(2) });
    const att = await unwritten({ course: s.x!, userId: u.id, outcome: "passed", completedAt: held });
    const { error: ge } = await svc().from("attempt_requests").insert({
      organization_id: s.w!.org.id,
      course_id: s.x!.id,
      user_id: u.id,
      status: "approved",
      source: "bulk",
      decided_by: s.w!.admin.id,
      decided_at: hoursAgo(1),
      context_kind: "individual",
      used_at: hoursAgo(1),
      used_attempt_id: att,
    });
    expect(ge, `the retake's used grant: ${ge?.message}`).toBeNull();
    const step = await unwritten({ course: s.y!, userId: u.id, outcome: "passed", completedAt: held, pathId: s.py });
    const nothing = { stamped: false, latch: null, marker: null };
    expect([await effectsOn(att), await effectsOn(step)], "neither row was written or sent").toEqual([nothing, nothing]);
    expect([await xpCount(att), (await claimsFor(u.id)).length, (await pathCompletions(s.py!, u.id)).length, (await completionMails(u.id)).length], "no points, claim, completion or mail").toEqual([0, 0, 0, 0]);
    expect(messagesOf(s.w!.hooks, u.id), "no message").toEqual([]);

    await sweepUntil(async () => (await effectsOn(att)).stamped && (await effectsOn(step)).stamped, "the two rows written");
    expect(await xpCount(att), "the points").toBeGreaterThan(0);
    expect((await pathCompletions(s.py!, u.id)).length, "the path's completion").toBe(1);
    expect((await claimsFor(u.id)).map((c) => [c.product_kind, c.instance_id, c.attempt_id]).sort(), "both claims")
      .toEqual([["individual", s.x!.id, att], ["path", s.py!, step]]);

    await sweepUntil(async () => (await effectsOn(att)).latch !== null && (await effectsOn(step)).marker !== null, "the held message sent, the step marked");
    expect(messagesOf(s.w!.hooks, u.id).map((m) => [m.course, m.kind, m.passed, m.number, m.inContext]), "one message, number 2").toEqual([[s.x!.id, "individual", true, 2, 2]]);
    expect((await effectsOn(step)).marker, "the path's step: out of scope").toBe("out_of_scope");
    expect((await effectsOn(earlier)).marker, "the earlier attempt is not the official one").toBe("not_official");
    expect(await completionMails(u.id), "the mail is not repaired (disclosed: no later run repeats it)").toEqual([]);
  });

  test("(sw2) a held first attempt overtaken by a completed retake: the retake's message carries number 2, and nothing is ever sent for the first", async () => {
    test.setTimeout(1_200_000);
    const u = s.o!;
    const req = s.oCtx!.request;
    const url = `/${s.w!.org.slug}/courses/${s.a!.id}/launch`;
    const first = await openedBy(req, u, url);
    // A completion with no result, as an unscored module sends it: held for its result or for the session's end.
    const res = await req.post("/api/xapi/statements", {
      headers: { ...XAPI_HEADERS, Authorization: await authTokenFor(req, first) },
      data: [statement(u, "initialized", first), statement(u, "completed", first, { result: { completion: true } })],
    });
    expect(res.status(), await res.text()).toBe(200);
    expect(await effectsOn(first), "written, held").toEqual({ stamped: true, latch: null, marker: null });
    // Moved back in time, so the sweep may take it: the 15 minutes are not waited for.
    const { error } = await svc()
      .from("course_attempts")
      .update({ started_at: new Date(Date.now() - HELD_LONG_ENOUGH_MS - 600_000).toISOString(), completed_at: new Date(Date.now() - HELD_LONG_ENOUGH_MS).toISOString() })
      .eq("id", first);
    expect(error, `the first attempt moved back: ${error?.message}`).toBeNull();

    // A completion with no result stands, so its retake needs the admin's confirmation.
    await individualGrant({ orgId: s.w!.org.id, courseId: s.a!.id, userId: u.id, decidedBy: s.w!.admin.id, after: first, confirmed: true });
    const retake = await openedBy(req, u, url);
    await finish(req, u, retake, "passed", 0.8);
    const only = [{ course: s.a!.id, kind: "individual", path: null, passed: true, score: 80, number: 2, inContext: 2 }];
    expect(messagesOf(s.w!.hooks, u.id), "the retake's message, number 2").toEqual(only);

    await sweepUntil(async () => (await effectsOn(first)).marker !== null, "the overtaken attempt marked");
    expect(await effectsOn(first), "marked for good, never sent").toEqual({ stamped: true, latch: null, marker: "not_official" });
    expect(messagesOf(s.w!.hooks, u.id), "still the retake's message only").toEqual(only);
    await expectOneMail(u.id, { product: "individual", instance: s.a!.id, attempt: first }, "one mail for the course");
  });
});

test.describe.serial("ADR 0024 phase 3 — the same effects from the SCORM commit route", () => {
  type Who = "once" | "upgrade" | "step";
  const s: { w?: Phase3World; c?: Course; p?: string; users: Partial<Record<Who, User>>; ctx: Partial<Record<Who, BrowserContext>> } = { users: {}, ctx: {} };
  const url = (q = "") => `/${s.w!.org.slug}/courses/${s.c!.id}/launch${q}`;
  const result = (status: "passed" | "failed", raw: number) => ({ "cmi.core.lesson_status": status, "cmi.core.score.raw": String(raw) });

  test.afterAll(async () => {
    for (const c of Object.values(s.ctx)) await c?.close().catch(() => {});
    await s.w?.adminCtx.close().catch(() => {});
    await disconnect(s.w?.org.id, s.w?.hooks);
  });

  test("seed: a SCORM 1.2 course S with no engine stamp, a one-step path on it, three learners", async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    const w = await phase3Org(browser, baseURL!, "Lifecycle Effects SCORM");
    s.w = w;
    const areq = w.adminCtx.request;
    const up = await uploadNew(areq, w.org.slug, "effects.zip", await scormZip({ title: `QA Effects SCORM ${rand(4)}` }));
    expect(up.ok(), `upload → ${up.status()}: ${await up.text()}`).toBeTruthy();
    const id = (await up.json()).courseId as string;
    s.c = { id, v: (await courseHandle(id)).versionId };
    s.p = await newPath(w.org.id, "Effects SCORM Path", { visibility: "private", sequence: "strict" }, [id]);
    for (const key of ["once", "upgrade", "step"] as const) {
      const u = await newLearner(w.org.id, key);
      s.users[key] = u;
      if (key === "step") await assignPath(w.org.id, s.p, u.id);
      else await assignCourse(areq, w.org.slug, id, u.id);
      s.ctx[key] = await authedContext(browser, baseURL!, u.email, u.password);
    }
    await connect(w.org.id, w.hooks.url);
  });

  test("(sc1) an Individual completion: points, one mail, one latched message; the same commit again adds nothing", async () => {
    test.setTimeout(300_000);
    const u = s.users.once!;
    const req = s.ctx.once!.request;
    const att = await openedBy(req, u, url());
    await scormCommit(req, att, result("passed", 90), true);
    const effects = await effectsOn(att);
    expect([effects.stamped, typeof effects.latch, effects.marker], "stamped, sent, no marker").toEqual([true, "string", null]);
    const xp = await xpCount(att);
    expect(xp, "points in the same request").toBeGreaterThan(0);
    await scormCommit(req, att, result("passed", 90), true);
    expect([await effectsOn(att), await xpCount(att)], "a second commit moves nothing").toEqual([effects, xp]);
    await expectOneMail(u.id, { product: "individual", instance: s.c!.id, attempt: att }, "both commits");
    expect(messagesOf(s.w!.hooks, u.id), "one message").toEqual([{ course: s.c!.id, kind: "individual", path: null, passed: true, score: 90, number: 1, inContext: 1 }]);
  });

  test("(sc2) a fail, then a pass on the same attempt (a package below the final-fail engines): two messages, one mail", async () => {
    test.setTimeout(300_000);
    const u = s.users.upgrade!;
    const req = s.ctx.upgrade!.request;
    const att = await openedBy(req, u, url());
    await scormCommit(req, att, result("failed", 40), true);
    const failed = await effectsOn(att);
    await scormCommit(req, att, result("passed", 90), true);
    const passed = await effectsOn(att);
    expect(Date.parse(passed.latch ?? ""), "the second message moved the latch").toBeGreaterThan(Date.parse(failed.latch ?? ""));
    await scormCommit(req, att, result("passed", 90), true);
    expect(await effectsOn(att), "a repeat of the pass moves nothing").toEqual(passed);
    expect(messagesOf(s.w!.hooks, u.id).map((m) => [m.passed, m.score, m.number]), "two messages of one attempt").toEqual([[false, 40, 1], [true, 90, 1]]);
    await expectOneMail(u.id, { product: "individual", instance: s.c!.id, attempt: att }, "the first result's mail only");
  });

  test("(sc3) a path's only step: the path's completion and mail, no course mail, the marker; a granted retake adds nothing", async () => {
    test.setTimeout(300_000);
    const u = s.users.step!;
    const req = s.ctx.step!.request;
    const lp = `?lp=${s.p}`;
    const att = await openedBy(req, u, url(lp));
    await scormCommit(req, att, result("passed", 90), true);
    const marked = { stamped: true, latch: null, marker: "out_of_scope" };
    expect(await effectsOn(att), "stamped, not sent, marked").toEqual(marked);
    const done = await pathCompletions(s.p!, u.id);
    expect(done.length, "the path's completion row").toBe(1);
    await pathGrant({ orgId: s.w!.org.id, courseId: s.c!.id, userId: u.id, pathId: s.p!, decidedBy: s.w!.admin.id, decidedAt: await grantDecidedAfter(att), confirmed: true });
    const retake = await openedBy(req, u, url(lp));
    await scormCommit(req, retake, result("passed", 100), true);
    expect(await effectsOn(retake), "the retake: the same").toEqual(marked);
    expect(await pathCompletions(s.p!, u.id), "the one completion row").toEqual(done);
    await expectOneMail(u.id, { product: "path", instance: s.p!, attempt: att }, "the path's mail, no course mail");
    expect(messagesOf(s.w!.hooks, u.id), "no message").toEqual([]);
  });

  test("(sc4) an admin's Preview: the row takes its result, and nothing else happens", async () => {
    test.setTimeout(300_000);
    const u = s.w!.admin;
    const req = s.w!.adminCtx.request;
    const att = await openedBy(req, u, url("?mode=preview"));
    await scormCommit(req, att, result("passed", 90), true);
    const row = await fullRow(att);
    expect([row.context_kind, row.completion_status, row.success_status], "a completed preview").toEqual(["preview", "completed", "passed"]);
    expect(await effectsOn(att), "no stamp, no message, no marker").toEqual({ stamped: false, latch: null, marker: null });
    expect([await xpCount(att), (await claimsFor(u.id)).length, (await completionMails(u.id)).length, messagesOf(s.w!.hooks, u.id).length], "no points, claim, mail or message").toEqual([0, 0, 0, 0]);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// Phase 4: another attempt in one learning path, through the screens (steps 37
// and 38). Every request, decision and bulk grant is made by the app; only the
// organisation, the paths and the enrolments are seeded.
// ════════════════════════════════════════════════════════════════════════════

type RequestRow = {
  id: string;
  status: string;
  source: string;
  reason: string | null;
  decision_note: string | null;
  context_key: string | null;
  used_at: string | null;
  used_attempt_id: string | null;
  override_confirmed: boolean | null;
  attempts_used: number | null;
};

/** A learner's requests and grants on one course, in every product, oldest first. */
async function requestsOf(userId: string, courseId: string): Promise<RequestRow[]> {
  const { data, error } = await svc()
    .from("attempt_requests")
    .select("id, status, source, reason, decision_note, context_key, used_at, used_attempt_id, override_confirmed, attempts_used")
    .eq("user_id", userId)
    .eq("course_id", courseId)
    .order("created_at");
  expect(error, `requests read: ${error?.message}`).toBeNull();
  return (data ?? []) as RequestRow[];
}

/** An attempt's result and place: what no other product's request, grant or retake may change. */
async function resultOf(attemptId: string) {
  const r = await fullRow(attemptId);
  return {
    status: r.status,
    completion: r.completion_status,
    success: r.success_status,
    score: r.score,
    completed_at: r.completed_at,
    context_key: r.context_key,
    is_revision: r.is_revision,
  };
}

/**
 * Clicks a button that sends one request, and returns what was sent and the
 * answer. The click is repeated until hydration has attached the handler, and
 * never once the request is out.
 */
async function press(page: Page, button: Locator, method: string, path: string): Promise<{ sent: Record<string, unknown>; status: number; answer: Record<string, unknown> }> {
  const out: PageRequest[] = [];
  const listen = (r: PageRequest) => {
    if (r.method() === method && new URL(r.url()).pathname === path) out.push(r);
  };
  page.on("request", listen);
  await expect(async () => {
    if (out.length === 0) await button.click({ timeout: 5_000 });
    expect(out.length, `${method} ${path} was sent`).toBeGreaterThan(0);
  }).toPass({ timeout: 30_000 });
  const res = await out[0].response();
  expect(res, `${method} ${path}: an answer`).toBeTruthy();
  const answer = (await res!.json().catch(() => ({}))) as Record<string, unknown>;
  page.off("request", listen);
  expect(out.length, `${method} ${path} was sent once`).toBe(1);
  return { sent: out[0].postDataJSON() as Record<string, unknown>, status: res!.status(), answer };
}

const askButton = (page: Page) => page.getByRole("button", { name: "Request another attempt", exact: true });
const startGranted = (page: Page) => page.getByRole("link", { name: "Start granted attempt", exact: true });
const UNDER_REVIEW = "Your request for another attempt is under review.";
const NEEDS_A_PASS = "This module needs a pass to complete this step.";

test.describe.serial("ADR 0024 phase 4 — another attempt in one learning path, through the screens", () => {
  const PATH = "Retake Path";
  const OTHER = "Retake Other Path";
  type Who = "one" | "two" | "three" | "four" | "five" | "view";
  const s: {
    org?: { id: string; slug: string };
    adminCtx?: BrowserContext;
    adminId?: string;
    /** M: step 1 of both paths, which needs a pass there. N: step 2 of P. */
    m?: Course;
    n?: Course;
    p?: string;
    q?: string;
    users: Partial<Record<Who, User>>;
    ctx: Partial<Record<Who, BrowserContext>>;
    platformOwner?: string;
    /** Learner one's Library pass, and the failed attempt in P. */
    library?: string;
    failed?: string;
    libraryResult?: Awaited<ReturnType<typeof resultOf>>;
  } = { users: {}, ctx: {} };
  const slug = () => s.org!.slug;
  const launchOf = (c: Course, pathId?: string) => `/${slug()}/courses/${c.id}/launch${pathId ? `?lp=${pathId}` : ""}`;
  const keyOf = (pathId: string) => `path:${pathId}`;
  const inPath = (pathId: string) => ({ kind: "path", path_id: pathId });
  const ask = (who: Who, context: Record<string, unknown>) =>
    s.ctx[who]!.request.post("/api/attempt-requests", { data: { orgSlug: slug(), courseId: s.m!.id, reason: `Lifecycle: ${who} asks`, context } });

  /** Launches, sends the result and returns the attempt. */
  async function take(who: Who, pathId: string | undefined, outcome: "passed" | "failed", scaled: number): Promise<string> {
    const req = s.ctx[who]!.request;
    const id = await openedBy(req, s.users[who]!, launchOf(s.m!, pathId));
    await finish(req, s.users[who]!, id, outcome, scaled);
    expect((await fullRow(id)).success_status, `${who}: the result is stored`).toBe(outcome);
    return id;
  }

  async function pathPage(who: Who, pathId: string, q = ""): Promise<Page> {
    const page = await s.ctx[who]!.newPage();
    const res = await page.goto(`/${slug()}/paths/${pathId}${q}`, { timeout: 120_000 });
    expect(res?.status(), `path page → ${res?.status()}`).toBe(200);
    await expect(page.getByRole("heading", { name: "Courses in this path", exact: true }), "the path page with its steps").toBeVisible({ timeout: 60_000 });
    return page;
  }

  async function libraryPage(who: Who): Promise<string> {
    const res = await s.ctx[who]!.request.get(`/${slug()}/courses/${s.m!.id}`, { timeout: 120_000 });
    expect(res.status(), "the Library course page").toBe(200);
    return text(await res.text());
  }

  /** The queue, hydrated: the bulk panel's second list opens once a module is chosen (M, which sends nothing). */
  async function queue(): Promise<Page> {
    const page = await s.adminCtx!.newPage();
    const res = await page.goto(`/${slug()}/attempt-requests`, { timeout: 120_000 });
    expect(res?.status(), `queue → ${res?.status()}`).toBe(200);
    const course = page.locator("select").filter({ has: page.locator("option", { hasText: "Choose a module" }) });
    await expect(async () => {
      await course.selectOption("");
      await course.selectOption(s.m!.id);
      await expect(page.getByTestId("bulk-grant-in")).toBeEnabled({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    return page;
  }

  /** One learner's cards in the open tab, all or those of one product. */
  function cards(page: Page, who: Who, product?: string): Locator {
    const mine = page.locator("article").filter({ hasText: s.users[who]!.email });
    return product === undefined ? mine : mine.filter({ has: page.getByText(product, { exact: true }) });
  }

  test.afterAll(async () => {
    for (const c of Object.values(s.ctx)) await c?.close().catch(() => {});
    await s.adminCtx?.close().catch(() => {});
    // No platform owner is left behind by this block.
    if (s.platformOwner) await svc().from("platform_owners").delete().eq("user_id", s.platformOwner);
  });

  test("seed: courses M and N; a strict path P (M, which needs a pass there, then N) and a path Q (M, the same); six learners", async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    expect(await has0107(), "0107 is not applied on this database: requests carry a context").toBe(true);
    const org = await createOrg({ name: "Lifecycle Attempt In A Path" });
    s.org = org;
    const admin = (await createAuthUser({ profile: { first_name: "Contexts", last_name: "Admin", must_change_password: false } })) as User;
    s.adminId = admin.id;
    await addMember({ organizationId: org.id, userId: admin.id, role: "admin" });
    s.adminCtx = await authedContext(browser, baseURL!, admin.email, admin.password);
    const areq = s.adminCtx.request;
    const tag = rand(6);
    s.m = await cmi5Course(areq, org.slug, tag, "m", "QA Retake M");
    s.n = await cmi5Course(areq, org.slug, tag, "n", "QA Retake N");
    s.p = await newPath(org.id, PATH, { visibility: "private", sequence: "strict" }, [s.m.id, s.n.id]);
    s.q = await newPath(org.id, OTHER, { visibility: "private", sequence: "strict" }, [s.m.id]);
    // The steps' own rule; the course itself needs no pass.
    const { data: ruled, error } = await svc()
      .from("learning_path_courses")
      .update({ pass_required: true })
      .in("path_id", [s.p, s.q])
      .eq("course_id", s.m.id)
      .select("path_id");
    expect([error?.message ?? null, ruled?.length], "M needs a pass in both paths").toEqual([null, 2]);
    const on: Record<Who, { library?: boolean; paths: string[] }> = {
      one: { library: true, paths: [s.p, s.q] },
      two: { paths: [s.p] },
      three: { library: true, paths: [s.p] },
      four: { library: true, paths: [s.p] },
      five: { paths: [s.q] },
      view: { paths: [s.p] },
    };
    for (const key of Object.keys(on) as Who[]) {
      const u = await newLearner(org.id, key);
      s.users[key] = u;
      if (on[key].library) await assignCourse(areq, org.slug, s.m.id, u.id);
      for (const pathId of on[key].paths) await assignPath(org.id, pathId, u.id);
      s.ctx[key] = await authedContext(browser, baseURL!, u.email, u.password);
    }
  });

  test("(at1) no button before a failed result in that path, whatever the Library says; one after it, on that path's page only", async () => {
    test.setTimeout(300_000);
    s.library = await take("one", undefined, "passed", 0.9);
    s.libraryResult = await resultOf(s.library);
    expect(s.libraryResult, "the Library's pass").toMatchObject({ context_key: "individual", success: "passed", score: 0.9 });

    const fresh = await pathPage("one", s.p!);
    await expect(fresh.getByRole("link", { name: "Launch", exact: true }), "step 1 can be started").toHaveCount(1);
    await expect(askButton(fresh), "not started: no button").toHaveCount(0);
    await fresh.close();

    const attempt = await openedBy(s.ctx.one!.request, s.users.one!, launchOf(s.m!, s.p!));
    s.failed = attempt;
    const running = await pathPage("one", s.p!);
    await expect(running.getByRole("link", { name: "Resume", exact: true }), "step 1 is in progress").toHaveCount(1);
    await expect(askButton(running), "in progress: no button").toHaveCount(0);
    await running.close();
    const early = await ask("one", inPath(s.p!));
    expect(early.status(), `asked before a result: ${await early.text()}`).toBe(409);
    expect(await requestsOf(s.users.one!.id, s.m!.id), "nothing written").toEqual([]);

    await finish(s.ctx.one!.request, s.users.one!, attempt, "failed", 0.3);
    const failed = await pathPage("one", s.p!, "?failed=1");
    await expect(askButton(failed), "failed: one button").toHaveCount(1);
    await expect(failed.getByText("Not passed", { exact: true })).toHaveCount(1);
    await expect(failed.getByTestId("step-locked"), "step 2 stays locked").toHaveCount(1);
    await expect(failed.getByTestId("continue-failed-banner")).toHaveText(`${NEEDS_A_PASS} You can ask for another attempt below.`);
    await failed.close();

    const other = await pathPage("one", s.q!);
    await expect(other.getByRole("link", { name: "Launch", exact: true }), "the other path: the same course, not started").toHaveCount(1);
    await expect(askButton(other), "the other path: no button").toHaveCount(0);
    await other.close();
  });

  test("(at2) the learner asks on the step: the dialog names the path, one pending row in that path, and only that path's page says so", async () => {
    test.setTimeout(300_000);
    const page = await pathPage("one", s.p!, "?failed=1");
    const dialog = page.getByRole("dialog").filter({ hasText: "Request another attempt" });
    await expect(async () => {
      if (!(await dialog.isVisible())) await askButton(page).click({ timeout: 5_000 });
      await expect(dialog).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(dialog.getByText("This request is for this Learning Path only.", { exact: true })).toBeVisible();
    await dialog.getByRole("textbox").fill("I misread the last question");
    const asked = await press(page, dialog.getByRole("button", { name: "Send request", exact: true }), "POST", "/api/attempt-requests");
    expect(asked.sent, "the page names the course and the path").toMatchObject({ courseId: s.m!.id, context: inPath(s.p!) });
    expect([asked.status, asked.answer.context], "the answer says the context decided").toEqual([200, inPath(s.p!)]);
    await expect(page.getByText(UNDER_REVIEW, { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(askButton(page), "one open request: no button").toHaveCount(0);
    await expect(page.getByTestId("continue-failed-banner"), "nothing more to ask for").toHaveText(NEEDS_A_PASS);
    await page.close();

    const rows = await requestsOf(s.users.one!.id, s.m!.id);
    expect(rows.map((r) => [r.status, r.source, r.context_key, r.reason, r.attempts_used])).toEqual([
      ["pending", "request", keyOf(s.p!), "I misread the last question", 1],
    ]);
    const other = await pathPage("one", s.q!);
    await expect(other.getByText(UNDER_REVIEW, { exact: true }), "the other path says nothing").toHaveCount(0);
    await other.close();
    expect(await libraryPage("one"), "the Library says nothing").not.toContain(UNDER_REVIEW);

    // The same learner asks in the Library too: a second open row, and now its page says so.
    const second = await ask("one", { kind: "individual" });
    expect(second.status(), await second.text()).toBe(200);
    expect(await libraryPage("one"), "the Library's own request").toContain(UNDER_REVIEW);
    expect((await requestsOf(s.users.one!.id, s.m!.id)).map((r) => r.context_key).sort()).toEqual(["individual", keyOf(s.p!)]);
  });

  test("(at3) the queue: one learner and one course, two rows; each names its product and shows that product's result", async () => {
    test.setTimeout(300_000);
    const page = await queue();
    await expect(cards(page, "one"), "two rows").toHaveCount(2);
    const path = cards(page, "one", `Learning Path: ${PATH}`);
    await expect(path).toHaveCount(1);
    await expect(path.getByText("30% · failed", { exact: true })).toBeVisible();
    await expect(path).toContainText("1st attempt failed → Requesting 2nd attempt");
    await expect(path.getByText(`This attempt can be used only inside ${PATH}.`, { exact: true })).toBeVisible();
    await expect(path.getByRole("checkbox"), "a failed result does not stand: nothing to confirm").toHaveCount(0);
    await expect(path.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();

    const library = cards(page, "one", "Library");
    await expect(library).toHaveCount(1);
    await expect(library.getByText("90% · passed", { exact: true })).toBeVisible();
    await expect(library.getByRole("checkbox"), "the Library's pass stands: the confirmation").toHaveCount(1);
    await expect(library.getByRole("button", { name: "Approve", exact: true })).toBeDisabled();
    await expect(library, "no path named").not.toContainText("only inside");
    await page.close();
  });

  test("(at4) approval opens a retake in that path only: a Library launch does not use the grant, and the Library's result never changes", async () => {
    test.setTimeout(300_000);
    const u = s.users.one!;
    const req = s.ctx.one!.request;
    const asked = (await requestsOf(u.id, s.m!.id)).find((r) => r.context_key === keyOf(s.p!))!;
    const page = await queue();
    const card = cards(page, "one", `Learning Path: ${PATH}`);
    const decided = await press(page, card.getByRole("button", { name: "Approve", exact: true }), "PATCH", `/api/attempt-requests/${asked.id}`);
    expect(decided.status, JSON.stringify(decided.answer)).toBe(200);
    await expect(card, "the row leaves the pending tab").toHaveCount(0, { timeout: 60_000 });
    await expect(cards(page, "one", "Library"), "the Library's row still waits").toHaveCount(1);
    await page.close();
    const after = await requestsOf(u.id, s.m!.id);
    expect(after.map((r) => [r.context_key, r.status, r.used_at]).sort()).toEqual([["individual", "pending", null], [keyOf(s.p!), "approved", null]]);

    const granted = await pathPage("one", s.p!, "?failed=1");
    await expect(startGranted(granted)).toHaveAttribute("href", launchOf(s.m!, s.p!));
    await expect(askButton(granted)).toHaveCount(0);
    await expect(granted.getByTestId("continue-failed-banner")).toHaveText(NEEDS_A_PASS);
    await granted.close();
    const other = await pathPage("one", s.q!);
    await expect(startGranted(other), "the other path has no grant").toHaveCount(0);
    await other.close();

    // The Library: a review visit, with the grant still unused.
    await openedBy(req, u, launchOf(s.m!), true);
    expect((await grantRow(asked.id)).used_at, "a Library launch does not use it").toBeNull();
    const failedBefore = await resultOf(s.failed!);

    const retake = await openedBy(req, u, launchOf(s.m!, s.p!));
    expect(await fullRow(retake)).toMatchObject({ context_kind: "path", context_key: keyOf(s.p!), learning_path_id: s.p, is_revision: false });
    expect((await grantRow(asked.id)).used_attempt_id, "the grant is used on it").toBe(retake);
    await finish(req, u, retake, "passed", 0.8);

    const done = await pathPage("one", s.p!);
    await expect(done.getByText("Score: 80%", { exact: true })).toBeVisible();
    await expect(done.getByTestId("step-locked"), "step 2 opens").toHaveCount(0);
    await expect(done.getByRole("link", { name: "Launch", exact: true })).toHaveAttribute("href", launchOf(s.n!, s.p!));
    await expect(askButton(done), "passed: no button").toHaveCount(0);
    await done.close();
    expect(await resultOf(s.library!), "the Library's result as it was").toEqual(s.libraryResult);
    expect(await resultOf(s.failed!), "the first attempt in the path as it was").toEqual(failedBefore);
    expect((await ctxRows(u.id, s.m!.v)).map((r) => `${r.context_key} ${r.is_revision === true ? "visit" : "official"}`).sort(), "two in the Library, two in the path, none in the other")
      .toEqual(["individual official", "individual visit", `${keyOf(s.p!)} official`, `${keyOf(s.p!)} official`]);

    const history = await queue();
    await history.getByRole("button", { name: /^Granted/ }).click();
    const used = cards(history, "one", `Learning Path: ${PATH}`);
    await expect(used.getByRole("link", { name: "Opened retake: passed · 80%", exact: true })).toHaveAttribute("href", `/${slug()}/courses/${s.m!.id}/attempts/${retake}`);
    await expect(used.getByText("30% · failed", { exact: true }), "the result when it was asked for").toBeVisible();
    await history.close();
  });

  test("(at5) a path the learner does not hold is refused; two requests at once make one; a declined one opens no retake, and the step says why", async () => {
    test.setTimeout(300_000);
    const u = s.users.two!;
    await take("two", s.p!, "failed", 0.4);
    const forged = await ask("two", inPath(s.q!));
    expect(forged.status(), `a path not held: ${await forged.text()}`).toBe(400);
    expect(await requestsOf(u.id, s.m!.id), "nothing written").toEqual([]);

    // A grant nobody used by its end date: the step offers the request, and the request is taken.
    const lapsed = await pathGrant({ orgId: s.org!.id, courseId: s.m!.id, userId: u.id, pathId: s.p!, decidedBy: s.adminId!, decidedAt: hoursAgo(3), expiresAt: hoursAgo(1) });
    const offered = await pathPage("two", s.p!);
    await expect(askButton(offered), "the grant lapsed: the learner may ask").toHaveCount(1);
    await expect(startGranted(offered)).toHaveCount(0);
    await offered.close();

    const both = await Promise.all([ask("two", inPath(s.p!)), ask("two", inPath(s.p!))]);
    expect(both.map((r) => r.status()).sort(), "one accepted, one refused").toEqual([200, 409]);
    expect((await both.find((r) => r.status() === 409)!.json()).error).toContain("already have an open attempt request");
    const [closed, row, ...more] = await requestsOf(u.id, s.m!.id);
    expect([closed.id, closed.status, closed.used_at], "the lapsed grant is closed, never used").toEqual([lapsed, "expired", null]);
    expect([row.status, row.context_key, more.length]).toEqual(["pending", keyOf(s.p!), 0]);

    const page = await queue();
    const card = cards(page, "two", `Learning Path: ${PATH}`);
    await card.getByPlaceholder("Optional note to the learner").fill("Please read module 2 first");
    const decided = await press(page, card.getByRole("button", { name: "Decline", exact: true }), "PATCH", `/api/attempt-requests/${row.id}`);
    expect(decided.status, JSON.stringify(decided.answer)).toBe(200);
    await page.close();
    expect((await requestsOf(u.id, s.m!.id)).map((r) => [r.status, r.decision_note, r.used_at])).toEqual([["expired", null, null], ["rejected", "Please read module 2 first", null]]);

    const step = await pathPage("two", s.p!);
    await expect(step.getByText("A previous attempt request was declined. Note: Please read module 2 first", { exact: true })).toBeVisible();
    await expect(startGranted(step)).toHaveCount(0);
    await expect(askButton(step), "the learner may ask again").toHaveCount(1);
    await step.close();
    // openedBy checks the row: a review visit, not an official attempt.
    await openedBy(s.ctx.two!.request, u, launchOf(s.m!, s.p!), true);
  });

  test("(at6) a bulk grant in the path: the learners who failed there, and no one who failed the Library only; two launches at once use a grant once", async () => {
    test.setTimeout(300_000);
    const libraryFail = await take("three", undefined, "failed", 0.2);
    await take("four", undefined, "failed", 0.2);
    await take("three", s.p!, "failed", 0.4);
    // Learner two holds a lapsed grant again: the bulk grant closes it and grants anew.
    await pathGrant({ orgId: s.org!.id, courseId: s.m!.id, userId: s.users.two!.id, pathId: s.p!, decidedBy: s.adminId!, decidedAt: hoursAgo(3), expiresAt: hoursAgo(1) });
    const libraryBefore = await resultOf(libraryFail);
    const oneBefore = await requestsOf(s.users.one!.id, s.m!.id);

    const page = await queue();
    const where = page.getByTestId("bulk-grant-in");
    await expect(where.locator("option"), "the products that hold M").toHaveText(["Grant in: Library", `Grant in: Learning Path: ${OTHER}`, `Grant in: Learning Path: ${PATH}`]);
    await where.selectOption(s.p!);
    const bulk = await press(page, page.getByRole("button", { name: "Grant all failed", exact: true }), "POST", "/api/attempt-requests/bulk");
    expect(bulk.sent).toMatchObject({ courseId: s.m!.id, context: inPath(s.p!) });
    expect(bulk.status, JSON.stringify(bulk.answer)).toBe(200);
    expect(bulk.answer, "learners two and three").toMatchObject({ context: inPath(s.p!), granted: 2, skipped: 0, skipped_live_retake: 0, failed_total: 2 });
    await expect(page.getByText(`Learning Path: ${PATH} · Granted 2 extra attempts.`)).toBeVisible();
    await page.close();

    const open = async (who: Who) => (await requestsOf(s.users[who]!.id, s.m!.id)).map((r) => [r.status, r.source, r.context_key]);
    const grantInPath = ["approved", "bulk", keyOf(s.p!)];
    const lapsedInPath = ["expired", "bulk", keyOf(s.p!)];
    expect(await open("two"), "lapsed, declined, lapsed again; granted now").toEqual([lapsedInPath, ["rejected", "request", keyOf(s.p!)], lapsedInPath, grantInPath]);
    expect(await open("three"), "failed in both: the path's grant only").toEqual([grantInPath]);
    expect(await open("four"), "failed the Library only: nothing").toEqual([]);
    expect(await requestsOf(s.users.one!.id, s.m!.id), "passed the path's retake: nothing new").toEqual(oneBefore);

    const u = s.users.three!;
    const req = s.ctx.three!.request;
    const [grant] = await requestsOf(u.id, s.m!.id);
    await openedBy(req, u, launchOf(s.m!), true);
    expect((await grantRow(grant.id)).used_at, "a Library launch does not use the path's grant").toBeNull();
    const known = new Set(await attemptIds(u.id));
    const answers = await Promise.all([served(req, launchOf(s.m!, s.p!)), served(req, launchOf(s.m!, s.p!))]);
    const opened = (await ctxRows(u.id)).filter((r) => !known.has(r.id));
    expect(opened.map((r) => [r.context_key, r.is_revision, r.status]), "one retake").toEqual([[keyOf(s.p!), false, "in_progress"]]);
    expect(answers.map((a) => registrationOf(a.src)), "both launches run it").toEqual([opened[0].id, opened[0].id]);
    expect((await grantRow(grant.id)).used_attempt_id).toBe(opened[0].id);
    expect(await resultOf(libraryFail), "the Library's result as it was").toEqual(libraryBefore);

    // The same button for the Library finds the other two, so the path's count above was the path's own.
    const library = await s.adminCtx!.request.post(`/api/attempt-requests/bulk?orgSlug=${slug()}`, { data: { courseId: s.m!.id, context: { kind: "individual" } } });
    expect(library.status(), await library.text()).toBe(200);
    expect(await library.json(), "learners three and four").toMatchObject({ context: { kind: "individual" }, granted: 2, failed_total: 2 });
    expect(await open("four")).toEqual([["approved", "bulk", "individual"]]);
  });

  test("(at7) a passed step: the administrator confirms; the failed retake keeps the step done and the path completed", async () => {
    test.setTimeout(300_000);
    const u = s.users.five!;
    await take("five", s.q!, "passed", 0.9);
    const completion = await pathCompletions(s.q!, u.id);
    expect(completion.length, "the path is completed").toBe(1);
    const passed = await pathPage("five", s.q!);
    await expect(passed.getByText("Completed", { exact: true })).toBeVisible();
    await expect(askButton(passed), "a passed step offers no button").toHaveCount(0);
    await passed.close();

    const asked = await ask("five", inPath(s.q!));
    expect(asked.status(), await asked.text()).toBe(200);
    const [row] = await requestsOf(u.id, s.m!.id);
    const page = await queue();
    const card = cards(page, "five", `Learning Path: ${OTHER}`);
    await expect(card).toContainText("This learner passed (90 %).");
    const approve = card.getByRole("button", { name: "Approve", exact: true });
    await expect(approve, "not before the confirmation").toBeDisabled();
    await card.getByRole("checkbox").check();
    await expect(approve, "nor without a reason").toBeDisabled();
    await card.getByRole("textbox").fill("Yearly refresher");
    const decided = await press(page, approve, "PATCH", `/api/attempt-requests/${row.id}`);
    expect(decided.status, JSON.stringify(decided.answer)).toBe(200);
    await page.close();
    expect((await requestsOf(u.id, s.m!.id)).map((r) => [r.status, r.override_confirmed, r.decision_note])).toEqual([["approved", true, "Yearly refresher"]]);

    // The done step starts and resumes its retake in the path.
    const granted = await pathPage("five", s.q!);
    await expect(startGranted(granted)).toHaveAttribute("href", launchOf(s.m!, s.q!));
    await granted.close();
    const retake = await take("five", s.q!, "failed", 0.2);
    expect((await grantRow(row.id)).used_attempt_id).toBe(retake);

    const after = await pathPage("five", s.q!);
    await expect(after.getByText("Completed", { exact: true }), "the step stays done").toBeVisible();
    await expect(after.getByTestId("path-step-label")).toHaveText("Passed Earlier");
    await expect(after.getByRole("heading", { name: /^You finished this path/ }), "the path stays completed").toBeVisible();
    await expect(askButton(after), "its latest result failed: the learner may ask").toHaveCount(1);
    await after.close();
    expect(await pathCompletions(s.q!, u.id), "the one completion row").toEqual(completion);
  });

  // Last in its block: it alone depends on the target's configuration (IMPERSONATION_SECRET on the app server), as (3c).
  test("(at8) a view-only entry shows the failed step and no button; the learner's own session shows it", async () => {
    test.setTimeout(300_000);
    const u = s.users.view!;
    const ctx = s.ctx.view!;
    await take("view", s.p!, "failed", 0.3);
    await markPlatformOwner(u.id);
    s.platformOwner = u.id;
    const own = await pathPage("view", s.p!);
    await expect(askButton(own), "their own session").toHaveCount(1);
    await own.close();
    const start = await ctx.request.post("/api/super/impersonate", { data: { org_id: s.org!.id, reason: "lifecycle spec 68, a view-only path page" } });
    expect(start.status(), `impersonate → ${start.status()} (the target needs IMPERSONATION_SECRET): ${await start.text()}`).toBeLessThan(400);
    try {
      expect(await (await ctx.request.get("/api/super/impersonate")).text(), "the entry is active for this organisation").toContain(s.org!.id);
      const page = await pathPage("view", s.p!);
      await expect(page.getByText("Not passed", { exact: true }), "the same failed step").toHaveCount(1);
      await expect(askButton(page), "view-only: no button").toHaveCount(0);
      await page.close();
    } finally {
      const end = await ctx.request.delete("/api/super/impersonate");
      expect(end.status(), `end impersonation → ${end.status()}`).toBeLessThan(400);
    }
    const back = await pathPage("view", s.p!);
    await expect(askButton(back), "the entry over").toHaveCount(1);
    await back.close();
  });
});
