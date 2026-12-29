/**
 * Unit tests for lib/attempts/launch-context.ts (ADR 0024 step 22; step 62's
 * row "launch-context.test.ts"; build note N15; twins contract 5.2): the
 * rows phase 1 builds.
 *
 *   (a) the conflict row: both parameters refused before any fact;
 *   (b) the preview row (phase 2, P2-5 item 2; step 22's `?mode=preview`
 *       row): a report-viewing role (super_owner, admin, data_analyst)
 *       launches the `preview` context with the preview kind `course` and
 *       no official tag, decided before any fact (no launch_context call);
 *       a plain user is refused, an enrolled one included (P2-5 item 3b);
 *       a run is still refused (phase P), with or without the mode;
 *   (c) membership and the course;
 *   (d) the path row: an unassigned ?lp= refused, an inactive path refused,
 *       an unreleased step redirected, the strict lock from the path rule's
 *       done as launch_context returns it, for P only, random mode, the
 *       self-enrol branch for an "Everyone" path;
 *   (e) the journey row: a day admitted when open, credited or resumable; a
 *       numeric day from an old link; a completed enrolment admits review
 *       and resume only; step 23's five cases (a removed day, a swapped
 *       course, a day moved past the calendar ceiling, a completed
 *       enrolment's resume, the swapped day's review); a day started on
 *       another course never opens its current course beside it: its launch
 *       goes into the same day on the started course, which resumes (steps
 *       22 and 93); the unlock rule at `now` in the organisation's timezone;
 *   (f) no product parameter: the Individual row, the self-enrol branch for
 *       an "Everyone" course, and the redirect row (one holder, several,
 *       none with an upcoming assignment, none);
 *   (g) todayStrAt and journeyOpenDayIsOpen;
 *   (h) the owner's O5 answer of 2026-11-14: an inactive course, path or
 *       program refuses the completed learner's review and the in-progress
 *       learner's resume or launch, in every product; made active again,
 *       the same facts (the saved progress, untouched) give the same launch
 *       as before. assert-0107-launch.sql (48) shows launch_context's facts
 *       flipping back with the stored rows unchanged;
 *   (i) refusalWithoutFacts (P2-6 item 1): the conflict row and a run,
 *       answered by the page with no launch_context call;
 *   (j) afterSelfEnrol (P2-6 item 2, P2-Q2 option (i-a)): the four cases
 *       the plan names (inserted then enrolled; 23505 then enrolled; 23505
 *       then self-enrol again, upcoming; any other insert error, retry), and
 *       A3's second answer (the strict lock after the path's insert);
 *   (k) resumeAfterSlotRouting (P2-6 review, launch F4): a journey resume
 *       whose open official rows slot routing abandons opens the day fresh
 *       on an active enrolment's uncredited day with a free window, and
 *       otherwise answers close_then_refuse: the page lets its close run
 *       (the row on the deactivated slot is abandoned), then refuses with
 *       journey_resume_row_abandoned.
 *   (l) courseEntryOf (step 42, note D4): ?choose=1 adds no holder and never
 *       takes the Start away from a learner without one.
 *   Ruling A3 is in (d): an "Everyone" path learner with no enrolment row
 *   launching a later step is told "enrol first", not locked.
 *
 * The test-run row (phase P) adds its cases here when it is built.
 *
 * Run:  npx tsx tests/unit/launch-context.test.ts   (or npm run test:unit)
 */
import {
  afterSelfEnrol,
  courseEntryOf,
  journeyOpenDayIsOpen,
  refusalWithoutFacts,
  resolveLaunchContext,
  resumeAfterSlotRouting,
  type JourneyAdmission,
  type JourneyFacts,
  type LaunchContextFacts,
  type LaunchDecision,
  type LaunchParams,
  type PathFacts,
} from "../../lib/attempts/launch-context";
import { todayStrAt } from "../../lib/journey/journey";
import type { OrgRole } from "../../lib/auth/require-org-access";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const uid = (prefix: string, n: number) => `00000000-0000-4000-8000-${prefix}${String(n).padStart(12 - prefix.length, "0")}`;
const COURSE = uid("cc", 2);
const C1 = uid("cc", 1);
const C3 = uid("cc", 3);
const OTHER = uid("cc", 9);
const PATH = uid("b", 1);
const PATH2 = uid("b", 2);
const ENR = uid("e", 1);
const ENR2 = uid("e", 2);
const DAY3 = uid("d", 3);
const DAY4 = uid("d", 4);
const DAY9 = uid("d", 9);
const ATT = uid("a", 1);
// 2026-06-01 is a Monday; 05:30 in Asia/Kolkata.
const NOW = "2026-06-01T00:00:00Z";

const params = (o: Partial<LaunchParams> = {}): LaunchParams => ({ lp: null, journey: null, day: null, mode: null, run: null, ...o });
function facts(o: Partial<LaunchContextFacts> = {}): LaunchContextFacts {
  return {
    v: 1,
    member: { active: true },
    course: { found: true, is_active: true, visibility: "private", individual: { enrolled: false, upcoming_at: null } },
    path: null,
    journey: null,
    holders: { paths: [], journey_days: [] },
    run: null,
    ...o,
  };
}
type FoundPath = Extract<PathFacts, { found: true }>;
const pathFacts = (o: Partial<FoundPath> = {}): PathFacts => ({
  found: true,
  is_active: true,
  visibility: "private",
  sequence_mode: "strict",
  enrolled: true,
  self_row: false,
  course_step: 2,
  steps: [
    { course_id: C1, step_number: 1, release_at: null, done: true },
    { course_id: COURSE, step_number: 2, release_at: null, done: false },
    { course_id: C3, step_number: 3, release_at: null, done: false },
  ],
  ...o,
});
type FoundJourney = Extract<JourneyFacts, { found: true }>;
const journeyFacts = (o: Partial<FoundJourney> = {}): JourneyFacts => ({
  found: true,
  status: "active",
  program_id: uid("f", 1),
  program_is_active: true,
  start_date: "2026-05-25",
  version_id: uid("f", 2),
  unlock_mode: "calendar",
  count_sundays: false,
  days_total: 30,
  timezone: "Asia/Kolkata",
  day: { id: DAY4, number: 4, in_version: true, removed: false, course_id: COURSE },
  day_credit: null,
  day_open_attempt: null,
  required_days: 10,
  credited_days: 3,
  next_day: 4,
  next_day_id: DAY4,
  resumable_day_ids: [],
  ...o,
});
const resolve = (p: Partial<LaunchParams>, f: LaunchContextFacts | null, o: { role?: OrgRole; now?: string; courseId?: string } = {}): LaunchDecision =>
  resolveLaunchContext({ courseId: o.courseId ?? COURSE, role: o.role ?? "user", params: params(p), facts: f, now: o.now ?? NOW });
const refused = (reason: string) => ({ kind: "refused", reason });
const launchJourney = (admission: string, dayId = DAY4, dayNumber: number | null = 4) => ({
  kind: "launch", selfEnrol: null, context: { kind: "journey", enrollmentId: ENR, dayId, dayNumber, admission },
});

console.log("\n(a) the conflict row");
{
  eq("both ?lp= and ?journey=: refused, with no facts read", resolve({ lp: PATH, journey: ENR, day: DAY4 }, null), refused("context_conflict"));
  eq("…whatever the facts say", resolve({ lp: PATH, journey: ENR }, facts({ path: pathFacts(), journey: journeyFacts() })), refused("context_conflict"));
  eq("…before a preview is looked at", resolve({ lp: PATH, journey: ENR, mode: "preview" }, null), refused("context_conflict"));
  eq("an empty ?lp= is no parameter: no conflict", resolve({ lp: "", journey: ENR, day: DAY4 }, facts({ journey: journeyFacts() })), launchJourney("open"));
  let threw = false;
  try { resolve({}, null); } catch { threw = true; }
  eq("no facts past the conflict row is a caller's error: it throws", threw, true);
}

console.log("\n(b) the preview row: report-viewing roles preview the course; a plain user and a run are refused (P2-5 items 2 and 3b)");
{
  const PREVIEW = { kind: "launch", selfEnrol: null, context: { kind: "preview", previewKind: "course", runId: null, dayId: null } };
  const enrolledFacts = facts({ course: { found: true, is_active: true, visibility: "org_public", individual: { enrolled: true, upcoming_at: null } } });
  for (const role of ["super_owner", "admin", "data_analyst"] as OrgRole[]) {
    eq(`?mode=preview as ${role}: the preview context, kind course`, resolve({ mode: "preview" }, enrolledFacts, { role }), PREVIEW);
    eq(`…as ${role} with no facts read (no launch_context call is made for a preview)`, resolve({ mode: "preview" }, null, { role }), PREVIEW);
    eq(`…as ${role}, not enrolled at all: still the preview (a preview is not an enrolment)`, resolve({ mode: "preview" }, facts(), { role }), PREVIEW);
  }
  eq("?mode=preview as a plain user: refused, with no facts read", resolve({ mode: "preview" }, null, { role: "user" }), refused("preview_not_allowed"));
  eq("…a plain user enrolled on the course: refused, never an unscored run of it (the owner's revision policy)",
    resolve({ mode: "preview" }, enrolledFacts, { role: "user" }), refused("preview_not_allowed"));
  eq("…whatever product parameter the user adds", [
    resolve({ mode: "preview", lp: PATH }, facts({ path: pathFacts() }), { role: "user" }),
    resolve({ mode: "preview", journey: ENR, day: DAY4 }, facts({ journey: journeyFacts() }), { role: "user" }),
  ], [refused("preview_not_allowed"), refused("preview_not_allowed")]);
  eq("a preview carries no official tag: a step's ?lp= is not read (no path context, no self-enrolment)",
    resolve({ mode: "preview", lp: PATH }, facts({ path: pathFacts({ enrolled: false, visibility: "org_public" }) }), { role: "admin" }), PREVIEW);
  eq("…nor a day's ?journey=", resolve({ mode: "preview", journey: ENR, day: DAY4 }, null, { role: "data_analyst" }), PREVIEW);
  eq("…nor a locked or unreleased strict step (a preview opens the course outside the path)",
    resolve({ mode: "preview", lp: PATH }, facts({ path: pathFacts({ steps: [
      { course_id: C1, step_number: 1, release_at: null, done: false },
      { course_id: COURSE, step_number: 2, release_at: "2999-01-01T00:00:00Z", done: false },
    ] }) }), { role: "super_owner" }), PREVIEW);
  eq("the context's kind and preview kind are the result's own fields",
    Object.keys((resolve({ mode: "preview" }, null, { role: "admin" }) as { context: object }).context).sort(), ["dayId", "kind", "previewKind", "runId"]);
  eq("both product parameters with the mode: the conflict row first", resolve({ mode: "preview", lp: PATH, journey: ENR }, null, { role: "admin" }), refused("context_conflict"));
  for (const role of ["super_owner", "admin", "data_analyst", "user"] as OrgRole[]) {
    eq(`a run with the mode as ${role}: refused (phase P), with no facts read`, resolve({ mode: "preview", run: uid("f", 7) }, null, { role }), refused("preview_not_allowed"));
  }
  eq("a run named without the mode: refused", resolve({ run: uid("f", 7), lp: PATH }, facts({ path: pathFacts() })), refused("preview_not_allowed"));
  eq("…an empty ?run= is no run: the preview", resolve({ mode: "preview", run: "  " }, null, { role: "admin" }), PREVIEW);
  eq("without the mode every role is a learner: an enrolled admin's Start is the Individual row",
    resolve({}, enrolledFacts, { role: "admin" }), { kind: "launch", selfEnrol: null, context: { kind: "individual" } });
  eq("…and an unenrolled admin's Start is refused as a learner's is", resolve({}, facts(), { role: "admin" }), refused("not_enrolled"));
  let threw = false;
  try { resolve({}, null, { role: "admin" }); } catch { threw = true; }
  eq("…and needs the facts (only the preview row answers without them)", threw, true);
}

console.log("\n(c) membership and the course");
{
  eq("not an active member: refused", resolve({}, facts({ member: { active: false }, course: { found: true, is_active: true, visibility: "org_public", individual: { enrolled: true, upcoming_at: null } } })), refused("not_member"));
  eq("the course is not in the organisation: refused", resolve({ lp: PATH }, facts({ course: { found: false }, path: pathFacts() })), refused("course_unavailable"));
  eq("an inactive course: refused, whatever the product", resolve({ lp: PATH }, facts({ course: { found: true, is_active: false, visibility: "private", individual: { enrolled: true, upcoming_at: null } }, path: pathFacts() })), refused("course_unavailable"));
}

console.log("\n(d) the path row (?lp=P)");
{
  eq("enrolled, a released step, every earlier step done (strict): path:P", resolve({ lp: PATH }, facts({ path: pathFacts() })), { kind: "launch", selfEnrol: null, context: { kind: "path", pathId: PATH } });
  eq("…an upper-case ?lp= gives the lower-case id", resolve({ lp: PATH.toUpperCase() }, facts({ path: pathFacts() })), { kind: "launch", selfEnrol: null, context: { kind: "path", pathId: PATH } });
  eq("an unassigned ?lp= (a private path, no enrolment): refused", resolve({ lp: PATH }, facts({ path: pathFacts({ enrolled: false }) })), refused("not_enrolled"));
  eq("…an individually entitled learner is still refused on the path", resolve({ lp: PATH }, facts({ course: { found: true, is_active: true, visibility: "org_public", individual: { enrolled: true, upcoming_at: null } }, path: pathFacts({ enrolled: false }) })), refused("not_enrolled"));
  eq("an \"Everyone\" path, not enrolled yet: the launch self-enrols on the path (step 24)", resolve({ lp: PATH }, facts({ path: pathFacts({ enrolled: false, visibility: "org_public" }) })), { kind: "launch", selfEnrol: "path", context: { kind: "path", pathId: PATH } });
  eq("…a self-enrolled learner (the self row recorded) is enrolled: no second self-enrolment", resolve({ lp: PATH }, facts({ path: pathFacts({ enrolled: true, self_row: true, visibility: "org_public" }) })), { kind: "launch", selfEnrol: null, context: { kind: "path", pathId: PATH } });
  // Ruling A3 (P2-6 item 2): v_path_step_status holds enrolled learners
  // only, so for this learner every earlier step reads not done. "Enrol
  // first", before the strict order; the second call's answer applies it.
  const notEnrolledYet = pathFacts({ enrolled: false, visibility: "org_public", steps: [
    { course_id: C1, step_number: 1, release_at: null, done: false },
    { course_id: COURSE, step_number: 2, release_at: null, done: false },
  ] });
  eq("A3: an \"Everyone\" path, not enrolled, launching step 2 (step 1 reads not done): enrol first, not locked",
    resolve({ lp: PATH }, facts({ path: notEnrolledYet })), { kind: "launch", selfEnrol: "path", context: { kind: "path", pathId: PATH } });
  eq("…the second call, enrolled now, step 1 really not done: the locked redirect",
    resolve({ lp: PATH }, facts({ path: pathFacts({ ...notEnrolledYet, enrolled: true, self_row: true } as FoundPath) })), { kind: "redirect", to: "locked", pathId: PATH });
  eq("…the second call, step 1 done by the path rule: path:P, no further self-enrolment",
    resolve({ lp: PATH }, facts({ path: pathFacts({ enrolled: true, self_row: true, visibility: "org_public" }) })), { kind: "launch", selfEnrol: null, context: { kind: "path", pathId: PATH } });
  eq("…a course that is no step of P enrols nobody: refused first",
    resolve({ lp: PATH }, facts({ path: pathFacts({ ...notEnrolledYet, course_step: null } as FoundPath) })), refused("not_a_step"));
  eq("…an unreleased step enrols nobody: the upcoming redirect first",
    resolve({ lp: PATH }, facts({ path: pathFacts({ ...notEnrolledYet, steps: [
      { course_id: C1, step_number: 1, release_at: null, done: false },
      { course_id: COURSE, step_number: 2, release_at: "2999-01-01T00:00:00Z", done: false },
    ] } as FoundPath) })), { kind: "redirect", to: "upcoming", pathId: PATH });
  eq("an inactive path: refused", resolve({ lp: PATH }, facts({ path: pathFacts({ is_active: false }) })), refused("path_unavailable"));
  eq("a path not found in the organisation: refused", resolve({ lp: PATH }, facts({ path: { found: false } })), refused("path_unavailable"));
  eq("no path facts for a ?lp= launch: refused", resolve({ lp: PATH }, facts()), refused("path_unavailable"));
  eq("a ?lp= that is not a uuid: refused", resolve({ lp: "12" }, facts({ path: pathFacts() })), refused("path_unavailable"));
  eq("the course is not a step of P: refused", resolve({ lp: PATH }, facts({ path: pathFacts({ course_step: null }) })), refused("not_a_step"));
  eq("…a step number naming another course: refused", resolve({ lp: PATH }, facts({ path: pathFacts() }), { courseId: OTHER }), refused("not_a_step"));
  const unreleased = pathFacts({ steps: [
    { course_id: C1, step_number: 1, release_at: null, done: true },
    { course_id: COURSE, step_number: 2, release_at: "2999-01-01T00:00:00Z", done: false },
  ] });
  eq("an unreleased step: the upcoming redirect", resolve({ lp: PATH }, facts({ path: unreleased })), { kind: "redirect", to: "upcoming", pathId: PATH });
  const released = pathFacts({ steps: [
    { course_id: C1, step_number: 1, release_at: null, done: true },
    { course_id: COURSE, step_number: 2, release_at: "2001-01-01T00:00:00Z", done: false },
  ] });
  eq("…a release date in the past: launched", resolve({ lp: PATH }, facts({ path: released })).kind, "launch");
  const locked = pathFacts({ steps: [
    { course_id: C1, step_number: 1, release_at: null, done: false },
    { course_id: COURSE, step_number: 2, release_at: null, done: false },
  ] });
  eq("strict order, an earlier step not done: the locked redirect", resolve({ lp: PATH }, facts({ path: locked })), { kind: "redirect", to: "locked", pathId: PATH });
  eq("…random order: launched", resolve({ lp: PATH }, facts({ path: pathFacts({ ...locked, sequence_mode: "random" } as FoundPath) })).kind, "launch");
  eq("…an unreleased step is told before the lock", resolve({ lp: PATH }, facts({ path: pathFacts({ steps: [
    { course_id: C1, step_number: 1, release_at: null, done: false },
    { course_id: COURSE, step_number: 2, release_at: "2999-01-01T00:00:00Z", done: false },
  ] }) })), { kind: "redirect", to: "upcoming", pathId: PATH });
  eq("…the lock reads done as launch_context returns it (a step done by the path rule, D14 or its stored fact, unlocks)",
    resolve({ lp: PATH }, facts({ path: pathFacts() })).kind, "launch");
  eq("…a later step not done never locks", resolve({ lp: PATH }, facts({ path: pathFacts({ course_step: 1, steps: [
    { course_id: COURSE, step_number: 1, release_at: null, done: false },
    { course_id: C3, step_number: 2, release_at: null, done: false },
  ] }) })).kind, "launch");
  eq("…the lock and the release gate are P's only: another path holding the course is not read", resolve({ lp: PATH }, facts({
    path: pathFacts(), holders: { paths: [{ path_id: PATH2, step_number: 5 }], journey_days: [] },
  })), { kind: "launch", selfEnrol: null, context: { kind: "path", pathId: PATH } });
}

console.log("\n(e) the journey row (?journey=E&day=D)");
{
  const j = (o: Partial<FoundJourney> = {}) => facts({ journey: journeyFacts(o) });
  eq("the open day of an active enrolment, holding this course, reached by the calendar: open", resolve({ journey: ENR, day: DAY4 }, j()), launchJourney("open"));
  eq("…an upper-case enrolment id gives the lower-case id", resolve({ journey: ENR.toUpperCase(), day: DAY4.toUpperCase() }, j()), launchJourney("open"));
  eq("a numeric day from an old link, resolved through the pinned version: open", resolve({ journey: ENR, day: "4" }, j()), launchJourney("open"));
  eq("…a number the call resolved to another day: refused", resolve({ journey: ENR, day: "5" }, j()), refused("day_not_open"));
  eq("…a number the pinned version does not hold (no day id): refused", resolve({ journey: ENR, day: "40" }, j({ day: { id: null, number: null, in_version: false, removed: false, course_id: null } })), refused("day_not_open"));
  eq("no day parameter: refused", resolve({ journey: ENR }, j()), refused("day_not_open"));
  eq("a day id that is not the one the facts are for: refused", resolve({ journey: ENR, day: DAY9 }, j()), refused("day_not_open"));
  eq("a day parameter that is neither a uuid nor a number: refused", resolve({ journey: ENR, day: "four" }, j()), refused("day_not_open"));
  eq("the open day not reached by the calendar yet: the journey_locked redirect",
    resolve({ journey: ENR, day: DAY4 }, j({ start_date: "2026-05-30" })), { kind: "redirect", to: "journey_locked", enrollmentId: ENR, dayId: DAY4 });
  eq("a later day than the open one: the journey_locked redirect",
    resolve({ journey: ENR, day: DAY4 }, j({ next_day: 3, next_day_id: DAY3 })), { kind: "redirect", to: "journey_locked", enrollmentId: ENR, dayId: DAY4 });
  eq("a day holding another course (no credit, no open attempt): refused", resolve({ journey: ENR, day: DAY4 }, j({ day: { id: DAY4, number: 4, in_version: true, removed: false, course_id: OTHER } })), refused("day_not_open"));
  eq("a credited day is a review in context", resolve({ journey: ENR, day: DAY4 }, j({ day_credit: { course_id: COURSE, attempt_id: ATT, credit_kind: "attempt", day_number: 4 }, next_day: 5, next_day_id: DAY9 })), launchJourney("review"));
  eq("…a legacy cross-context credit too", resolve({ journey: ENR, day: DAY4 }, j({ day_credit: { course_id: COURSE, attempt_id: null, credit_kind: "legacy_cross_context", day_number: 4 }, next_day: 5, next_day_id: DAY9 })), launchJourney("review"));
  eq("an open official attempt of this course on the day: resume", resolve({ journey: ENR, day: DAY4 }, j({ day_open_attempt: { attempt_id: ATT, course_id: COURSE }, resumable_day_ids: [DAY4] })), launchJourney("resume"));
  // Steps 22, 93 and 95 (R13): the open day whose course a publish swapped
  // after the learner started it holds the started course's open attempt.
  // The launch of that day resumes it: the day's own link (its current
  // course) goes into the same day on the started course, and the day's
  // current course is not opened beside it (P2-6: the open row used to
  // answer `open` here, a second official attempt in the day's context).
  const startedOther = { kind: "redirect", to: "journey", enrollmentId: ENR, dayId: DAY4, courseId: OTHER };
  eq("…an open attempt of another course on the open day: into the same day on the started course, not the day's current course", resolve({ journey: ENR, day: DAY4 }, j({ day_open_attempt: { attempt_id: ATT, course_id: OTHER } })), startedOther);
  eq("…an upper-case started course id gives the lower-case id", resolve({ journey: ENR, day: DAY4 }, j({ day_open_attempt: { attempt_id: ATT, course_id: OTHER.toUpperCase() } })), startedOther);
  eq("…and the started course resumes on that day (the redirect's target: no loop)", resolve({ journey: ENR, day: DAY4 }, j({ day_open_attempt: { attempt_id: ATT, course_id: OTHER } }), { courseId: OTHER }), launchJourney("resume"));
  eq("…in progress mode too", resolve({ journey: ENR, day: DAY4 }, j({ unlock_mode: "progress", day_open_attempt: { attempt_id: ATT, course_id: OTHER } })), startedOther);
  eq("…on a day past the open one too (the started attempt resumes wherever the day sits)",
    resolve({ journey: ENR, day: DAY4 }, j({ next_day: 3, next_day_id: DAY3, day_open_attempt: { attempt_id: ATT, course_id: OTHER } })), startedOther);
  eq("…a day that does not hold the launched course is still refused, an open attempt of another course or not",
    resolve({ journey: ENR, day: DAY4 }, j({ day: { id: DAY4, number: 4, in_version: true, removed: false, course_id: C3 }, day_open_attempt: { attempt_id: ATT, course_id: OTHER } })), refused("day_not_open"));
  eq("…a completed enrolment opens nothing new: review_only, no redirect",
    resolve({ journey: ENR, day: DAY4 }, j({ status: "completed", next_day: null, next_day_id: null, day_open_attempt: { attempt_id: ATT, course_id: OTHER } })), refused("review_only"));
  // Never on a credited day (P2-6 review, launch F3): its review is the
  // credit row's course, so the day's current course is refused there, even
  // with an open attempt of another course in the day's context.
  for (const [what, creditCourse] of [["the started course", OTHER], ["a third course", C1]] as Array<[string, string]>) {
    eq(`…a credited day (its credit on ${what}) with an open attempt of another course, launched with the day's current course: day_not_open, never the redirect`,
      resolve({ journey: ENR, day: DAY4 }, j({ day_credit: { course_id: creditCourse, attempt_id: ATT, credit_kind: "attempt", day_number: 4 }, day_open_attempt: { attempt_id: uid("a", 2), course_id: OTHER }, next_day: 5, next_day_id: DAY9 })),
      refused("day_not_open"));
  }

  // Step 23's five cases.
  eq("step 23 (1): a started day that was removed: resume", resolve({ journey: ENR, day: DAY9 }, j({
    day: { id: DAY9, number: null, in_version: false, removed: true, course_id: null }, day_open_attempt: { attempt_id: ATT, course_id: COURSE }, resumable_day_ids: [DAY9],
  })), launchJourney("resume", DAY9, null));
  eq("step 23 (2): a started day whose course a publish swapped: resume of the course started", resolve({ journey: ENR, day: DAY4 }, j({
    day: { id: DAY4, number: 4, in_version: true, removed: false, course_id: OTHER }, day_open_attempt: { attempt_id: ATT, course_id: COURSE },
  })), launchJourney("resume"));
  eq("step 23 (3): a started day moved past the calendar ceiling: resume", resolve({ journey: ENR, day: DAY4 }, j({
    day: { id: DAY4, number: 25, in_version: true, removed: false, course_id: COURSE }, day_open_attempt: { attempt_id: ATT, course_id: COURSE }, next_day: 2, next_day_id: DAY3,
  })), launchJourney("resume", DAY4, 25));
  eq("step 23 (4): a completed enrolment, an attempt open when a publish completed it: resume", resolve({ journey: ENR, day: DAY4 }, j({
    status: "completed", day_open_attempt: { attempt_id: ATT, course_id: COURSE }, next_day: null, next_day_id: null,
  })), launchJourney("resume"));
  const swappedCredited = { day: { id: DAY4, number: 4, in_version: true, removed: false, course_id: OTHER }, day_credit: { course_id: COURSE, attempt_id: ATT, credit_kind: "attempt", day_number: 4 }, next_day: 5, next_day_id: DAY9 };
  eq("step 23 (5): a credited day whose course was swapped: the review opens the credited course", resolve({ journey: ENR, day: DAY4 }, j(swappedCredited)), launchJourney("review"));
  eq("…and the day's new course is not offered to a learner who completed the day", resolve({ journey: ENR, day: DAY4 }, j(swappedCredited), { courseId: OTHER }), refused("day_not_open"));

  eq("a completed enrolment admits review", resolve({ journey: ENR, day: DAY4 }, j({ status: "completed", day_credit: { course_id: COURSE, attempt_id: ATT, credit_kind: "attempt", day_number: 4 }, next_day: null, next_day_id: null })), launchJourney("review"));
  eq("…and never a new official attempt, even on its next required day", resolve({ journey: ENR, day: DAY4 }, j({ status: "completed" })), refused("review_only"));
  eq("a reset enrolment: refused", resolve({ journey: ENR, day: DAY4 }, j({ status: "reset", day_credit: { course_id: COURSE, attempt_id: ATT, credit_kind: "attempt", day_number: 4 } })), refused("journey_unavailable"));
  eq("an enrolment not the learner's or not in the organisation: refused", resolve({ journey: ENR, day: DAY4 }, facts({ journey: { found: false } })), refused("journey_unavailable"));
  eq("no journey facts for a ?journey= launch: refused", resolve({ journey: ENR, day: DAY4 }, facts()), refused("journey_unavailable"));
  eq("an inactive program: refused, a review included", resolve({ journey: ENR, day: DAY4 }, j({ program_is_active: false, day_credit: { course_id: COURSE, attempt_id: ATT, credit_kind: "attempt", day_number: 4 } })), refused("journey_unavailable"));
  eq("a ?journey= that is not a uuid: refused", resolve({ journey: "7", day: DAY4 }, j()), refused("journey_unavailable"));
  eq("progress mode: the open day is open as soon as the journey has started", resolve({ journey: ENR, day: DAY4 }, j({ unlock_mode: "progress", start_date: "2026-05-30", next_day: 4 })), launchJourney("open"));
  eq("…but not before its start date", resolve({ journey: ENR, day: DAY4 }, j({ unlock_mode: "progress", start_date: "2026-06-02" })), { kind: "redirect", to: "journey_locked", enrollmentId: ENR, dayId: DAY4 });
  eq("zero required days: no open day", resolve({ journey: ENR, day: DAY4 }, j({ required_days: 0, credited_days: 0, next_day: null, next_day_id: null })), { kind: "redirect", to: "journey_locked", enrollmentId: ENR, dayId: DAY4 });
  // 2026-05-31T20:00Z is 2026-06-01 in Asia/Kolkata and 2026-05-31 in UTC.
  const lateUtc = "2026-05-31T20:00:00Z";
  const dayOne = { start_date: "2026-06-01", next_day: 1, next_day_id: DAY4, day: { id: DAY4, number: 1, in_version: true, removed: false, course_id: COURSE } };
  eq("the calendar is the organisation's: day 1 open in Asia/Kolkata at 20:00 UTC the evening before", resolve({ journey: ENR, day: DAY4 }, j(dayOne), { now: lateUtc }), launchJourney("open", DAY4, 1));
  eq("…not yet open in UTC", resolve({ journey: ENR, day: DAY4 }, j({ ...dayOne, timezone: "UTC" }), { now: lateUtc }).kind, "redirect");
  eq("…no timezone reads the default (Asia/Kolkata)", resolve({ journey: ENR, day: DAY4 }, j({ ...dayOne, timezone: null }), { now: lateUtc }).kind, "launch");
}

console.log("\n(f) no product parameter: the Individual row and the redirect row");
{
  const course = (enrolled: boolean, visibility = "private", upcoming: string | null = null) =>
    ({ found: true as const, is_active: true, visibility, individual: { enrolled, upcoming_at: upcoming } });
  eq("a released direct enrolment: individual", resolve({}, facts({ course: course(true) })), { kind: "launch", selfEnrol: null, context: { kind: "individual" } });
  eq("…whatever paths and journeys hold the course", resolve({}, facts({ course: course(true), holders: { paths: [{ path_id: PATH, step_number: 1 }], journey_days: [] } })), { kind: "launch", selfEnrol: null, context: { kind: "individual" } });
  eq("an \"Everyone\" course, not enrolled yet: individual, self-enrolled first (step 24)", resolve({}, facts({ course: course(false, "org_public") })), { kind: "launch", selfEnrol: "course", context: { kind: "individual" } });
  eq("…with a direct assignment not released yet: self-enrolled at once (today's access check reads org_public first)",
    resolve({}, facts({ course: course(false, "org_public", "2999-01-01T00:00:00Z") })), { kind: "launch", selfEnrol: "course", context: { kind: "individual" } });
  eq("not entitled, exactly one path holds the course: into that path", resolve({}, facts({ holders: { paths: [{ path_id: PATH, step_number: 2 }], journey_days: [] } })), { kind: "redirect", to: "path", pathId: PATH });
  eq("not entitled, exactly one journey day holds it: into that day", resolve({}, facts({ holders: { paths: [], journey_days: [{ enrollment_id: ENR, day_id: DAY4, day_number: 4, credited: false }] } })), { kind: "redirect", to: "journey", enrollmentId: ENR, dayId: DAY4 });
  eq("…a credited day counts as a holder too (its review is in context)", resolve({}, facts({ holders: { paths: [], journey_days: [{ enrollment_id: ENR, day_id: DAY4, day_number: 4, credited: true }] } })), { kind: "redirect", to: "journey", enrollmentId: ENR, dayId: DAY4 });
  eq("several holders: the chooser", resolve({}, facts({ holders: { paths: [{ path_id: PATH, step_number: 2 }], journey_days: [{ enrollment_id: ENR2, day_id: DAY4, day_number: 4, credited: false }] } })), { kind: "redirect", to: "chooser" });
  eq("…one course on two days of one enrolment is two holders", resolve({}, facts({ holders: { paths: [], journey_days: [
    { enrollment_id: ENR, day_id: DAY3, day_number: 3, credited: true }, { enrollment_id: ENR, day_id: DAY4, day_number: 4, credited: false },
  ] } })), { kind: "redirect", to: "chooser" });
  eq("no holder, a direct assignment not released yet: the upcoming redirect", resolve({}, facts({ course: course(false, "private", "2999-01-01T00:00:00Z") })), { kind: "redirect", to: "upcoming" });
  eq("…a holder goes before the upcoming notice", resolve({}, facts({ course: course(false, "private", "2999-01-01T00:00:00Z"), holders: { paths: [{ path_id: PATH, step_number: 2 }], journey_days: [] } })), { kind: "redirect", to: "path", pathId: PATH });
  eq("no entitlement and no holder: refused as today", resolve({}, facts()), refused("not_enrolled"));
}

console.log("\n(g) todayStrAt and journeyOpenDayIsOpen");
{
  eq("todayStrAt: the date in the zone at the instant", [todayStrAt("2026-05-31T20:00:00Z", "Asia/Kolkata"), todayStrAt("2026-05-31T20:00:00Z", "UTC")], ["2026-06-01", "2026-05-31"]);
  let threw = false;
  try { todayStrAt("not a date", "UTC"); } catch { threw = true; }
  eq("todayStrAt: an invalid instant throws", threw, true);
  const base = { start_date: "2026-05-25", days_total: 30, count_sundays: false, unlock_mode: "calendar", timezone: "Asia/Kolkata", next_day: 7 };
  // 2026-05-25 (Mon) to 2026-06-01 (Mon): eight days, one Sunday.
  eq("calendar: day 7 open on the seventh counted day (a Sunday skipped)", journeyOpenDayIsOpen(base, NOW), true);
  eq("…day 8 is not", journeyOpenDayIsOpen({ ...base, next_day: 8 }, NOW), false);
  eq("…with Sundays counted, day 8 is", journeyOpenDayIsOpen({ ...base, next_day: 8, count_sundays: true }, NOW), true);
  eq("…capped at days_total", journeyOpenDayIsOpen({ ...base, days_total: 5, next_day: 6 }, NOW), false);
  eq("no next day: never open", journeyOpenDayIsOpen({ ...base, next_day: null }, NOW), false);
}

console.log("\n(h) O5: inactive content is closed to every learner; reactivation restores access from the saved progress");
{
  const credit = { course_id: COURSE, attempt_id: ATT, credit_kind: "attempt", day_number: 4 };
  const course = (is_active: boolean, enrolled = true) =>
    ({ found: true as const, is_active, visibility: "private", individual: { enrolled, upcoming_at: null } });
  const doneStep = { course_step: 1, steps: [{ course_id: COURSE, step_number: 1, release_at: null, done: true }] };
  // Each launch: what, its params, the facts while the content is active,
  // the same facts with the content inactive, and the refusal. The facts
  // carry no Individual attempt (the course row refuses before the attempts
  // are read), so a completed and an in-progress Individual learner meet the
  // same refusal.
  const launches: Array<[string, Partial<LaunchParams>, LaunchContextFacts, LaunchContextFacts, string]> = [
    ["an Individual course the learner completed: the revision visit", {},
      facts({ course: course(true) }), facts({ course: course(false) }), "course_unavailable"],
    ["…an \"Everyone\" course: no self-enrolment", {},
      facts({ course: { ...course(true, false), visibility: "org_public" } }),
      facts({ course: { ...course(false, false), visibility: "org_public" } }), "course_unavailable"],
    ["a done path step, its course inactive: the review in the path", { lp: PATH },
      facts({ course: course(true, false), path: pathFacts(doneStep) }),
      facts({ course: course(false, false), path: pathFacts(doneStep) }), "course_unavailable"],
    ["a done path step, the path inactive: the review", { lp: PATH },
      facts({ path: pathFacts(doneStep) }), facts({ path: pathFacts({ ...doneStep, is_active: false }) }), "path_unavailable"],
    ["…the path's open step, the path inactive: the resume", { lp: PATH },
      facts({ path: pathFacts() }), facts({ path: pathFacts({ is_active: false }) }), "path_unavailable"],
    ["…an \"Everyone\" path, the path inactive: no self-enrolment", { lp: PATH },
      facts({ path: pathFacts({ enrolled: false, visibility: "org_public" }) }),
      facts({ path: pathFacts({ enrolled: false, visibility: "org_public", is_active: false }) }), "path_unavailable"],
    ["a credited day, its course inactive: the review in the journey", { journey: ENR, day: DAY4 },
      facts({ course: course(true, false), journey: journeyFacts({ day_credit: credit, next_day: 5, next_day_id: DAY9 }) }),
      facts({ course: course(false, false), journey: journeyFacts({ day_credit: credit, next_day: 5, next_day_id: DAY9 }) }), "course_unavailable"],
    ["a completed enrolment's credited day, the program inactive: the review", { journey: ENR, day: DAY4 },
      facts({ journey: journeyFacts({ status: "completed", day_credit: credit, next_day: null, next_day_id: null }) }),
      facts({ journey: journeyFacts({ status: "completed", program_is_active: false, day_credit: credit, next_day: null, next_day_id: null }) }),
      "journey_unavailable"],
    ["…a completed enrolment's attempt open when a publish completed it, the program inactive: the resume", { journey: ENR, day: DAY4 },
      facts({ journey: journeyFacts({ status: "completed", day_open_attempt: { attempt_id: ATT, course_id: COURSE }, next_day: null, next_day_id: null }) }),
      facts({ journey: journeyFacts({ status: "completed", program_is_active: false, day_open_attempt: { attempt_id: ATT, course_id: COURSE }, next_day: null, next_day_id: null }) }),
      "journey_unavailable"],
    ["…an active enrolment's open attempt, the program inactive: the resume", { journey: ENR, day: DAY4 },
      facts({ journey: journeyFacts({ day_open_attempt: { attempt_id: ATT, course_id: COURSE }, resumable_day_ids: [DAY4] }) }),
      facts({ journey: journeyFacts({ program_is_active: false, day_open_attempt: { attempt_id: ATT, course_id: COURSE }, resumable_day_ids: [DAY4] }) }),
      "journey_unavailable"],
    ["…an active enrolment's open day, the program inactive: the launch", { journey: ENR, day: DAY4 },
      facts({ journey: journeyFacts() }), facts({ journey: journeyFacts({ program_is_active: false }) }), "journey_unavailable"],
  ];
  for (const [what, p, active, inactive, reason] of launches) {
    const before = resolve(p, active);
    eq(`${what}: admitted while active`, before.kind, "launch");
    eq(`${what}: refused while inactive`, resolve(p, inactive), refused(reason));
    // made active again: launch_context answers the facts it answered before
    // (assert-0107-launch.sql (48)), so the launch is the same one
    eq(`${what}: the same launch once active again`, resolve(p, JSON.parse(JSON.stringify(active)) as LaunchContextFacts), before);
  }
  eq("the admissions while active, in order",
    launches.map(([, p, active]) => {
      const d = resolve(p, active);
      if (d.kind !== "launch") return d.kind;
      return d.context.kind === "journey" ? d.context.admission : d.context.kind + (d.selfEnrol ? " (self-enrolled)" : "");
    }),
    ["individual", "individual (self-enrolled)", "path", "path", "path", "path (self-enrolled)", "review", "review", "resume", "resume", "open"]);
  // launch_context names no holder for an inactive course, path or program
  // (0107 6p; ruling A1 and the O5 answer); were one there, an inactive
  // course is still refused before any holder is read.
  eq("no product parameter, an inactive course with holders in the facts: refused before any holder is read",
    resolve({}, facts({ course: course(false, false), holders: { paths: [{ path_id: PATH, step_number: 1 }], journey_days: [{ enrollment_id: ENR, day_id: DAY4, day_number: 4, credited: true }] } })),
    refused("course_unavailable"));
}

console.log("\n(i) refusalWithoutFacts: the rows the page answers with no launch_context call (P2-6 item 1)");
{
  eq("both product parameters: context_conflict", refusalWithoutFacts({ lp: PATH, journey: ENR, run: null }), "context_conflict");
  eq("…trimmed, an empty one counted as absent", [refusalWithoutFacts({ lp: " ", journey: ENR, run: null }), refusalWithoutFacts({ lp: PATH, journey: "", run: null })], [null, null]);
  eq("a run with no mode: preview_not_allowed (phase P)", refusalWithoutFacts({ lp: null, journey: null, run: uid("f", 7) }), "preview_not_allowed");
  eq("…the conflict row first", refusalWithoutFacts({ lp: PATH, journey: ENR, run: uid("f", 7) }), "context_conflict");
  eq("one product parameter, or none: null (the call is made)",
    [refusalWithoutFacts({ lp: PATH, journey: null, run: null }), refusalWithoutFacts({ lp: null, journey: ENR, run: null }), refusalWithoutFacts({ lp: null, journey: null, run: null })], [null, null, null]);
  eq("the resolver answers the same rows from the same rule",
    [resolve({ lp: PATH, journey: ENR }, null), resolve({ run: uid("f", 7) }, null)], [refused("context_conflict"), refused("preview_not_allowed")]);
}

console.log("\n(j) afterSelfEnrol: P2-Q2 option (i-a) after the self-enrolment insert and the second call (step 24, A3)");
{
  const individual: LaunchDecision = { kind: "launch", selfEnrol: null, context: { kind: "individual" } };
  const selfCourse: LaunchDecision = { kind: "launch", selfEnrol: "course", context: { kind: "individual" } };
  const selfPath: LaunchDecision = { kind: "launch", selfEnrol: "path", context: { kind: "path", pathId: PATH } };
  const onPath: LaunchDecision = { kind: "launch", selfEnrol: null, context: { kind: "path", pathId: PATH } };
  // The four cases P2-6 item 2 names.
  eq("(1) inserted, then enrolled: go on and launch", afterSelfEnrol({ selfEnrol: "course", insert: "inserted", second: individual }), { kind: "go_on", decision: individual });
  eq("(2) 23505, then enrolled (a concurrent Start's row): go on and launch", afterSelfEnrol({ selfEnrol: "course", insert: "already_enrolled", second: individual }), { kind: "go_on", decision: individual });
  eq("(3) 23505, then self-enrol again: the learner's own direct row is not released: upcoming, no second insert",
    afterSelfEnrol({ selfEnrol: "course", insert: "already_enrolled", second: selfCourse }), { kind: "upcoming" });
  eq("(4) any other insert error: the retry notice (no second call is made)",
    afterSelfEnrol({ selfEnrol: "course", insert: "failed", second: null }), { kind: "retry", reason: "self_enrol_course_insert_failed" });
  // Beside them.
  eq("the upcoming answer is the course's only: a path's 23505 then self-enrol again is the retry notice",
    afterSelfEnrol({ selfEnrol: "path", insert: "already_enrolled", second: selfPath }), { kind: "retry", reason: "self_enrol_path_not_recorded" });
  eq("…an insert that succeeded and still reads not enrolled: the retry notice, never a loop of inserts",
    afterSelfEnrol({ selfEnrol: "course", insert: "inserted", second: selfCourse }), { kind: "retry", reason: "self_enrol_course_not_recorded" });
  eq("…a path insert that failed: the retry notice", afterSelfEnrol({ selfEnrol: "path", insert: "failed", second: null }), { kind: "retry", reason: "self_enrol_path_insert_failed" });
  eq("A3: the path inserted, then the strict lock from the second call: go on with the locked redirect",
    afterSelfEnrol({ selfEnrol: "path", insert: "inserted", second: { kind: "redirect", to: "locked", pathId: PATH } }),
    { kind: "go_on", decision: { kind: "redirect", to: "locked", pathId: PATH } });
  eq("A3: the path inserted, then step 1 done: go on and launch path:P", afterSelfEnrol({ selfEnrol: "path", insert: "inserted", second: onPath }), { kind: "go_on", decision: onPath });
  eq("a refusal on the second call (the course made inactive between the calls): go on with it",
    afterSelfEnrol({ selfEnrol: "course", insert: "inserted", second: refused("course_unavailable") as LaunchDecision }), { kind: "go_on", decision: refused("course_unavailable") });
  eq("no second answer after an insert that did not fail: the retry notice", afterSelfEnrol({ selfEnrol: "course", insert: "inserted", second: null }), { kind: "retry", reason: "self_enrol_no_second_answer" });
}

console.log("\n(k) resumeAfterSlotRouting: a journey resume whose open rows slot routing abandons (P2-6 review, launch F4), decided before the close, acted on after it");
{
  type Ask = Parameters<typeof resumeAfterSlotRouting>[0];
  const base: Ask = {
    admission: "resume",
    openOfficialIds: [ATT],
    abandon: [ATT],
    enrolmentStatus: "active",
    dayCredited: false,
    dayNumber: 4,
    candidate: "first",
  };
  const ask = (o: Partial<Ask> = {}) => resumeAfterSlotRouting({ ...base, ...o });
  const A2 = uid("a", 2);
  eq("routing abandons the only open official row, an active enrolment, an uncredited day with a number, a free window: open (the close, then the fresh official attempt)", ask(), "open");
  eq("…ids compared without case", ask({ abandon: [ATT.toUpperCase()] }), "open");
  eq("…every open official row abandoned (two, both on deactivated slots): open", ask({ openOfficialIds: [ATT, A2], abandon: [A2, ATT] }), "open");
  eq("not a resume (open, review): unchanged, whatever routing abandons", (["open", "review"] as JourneyAdmission[]).map((admission) => ask({ admission })), ["unchanged", "unchanged"]);
  eq("routing abandons nothing: unchanged (the resume takes its row)", ask({ abandon: [] }), "unchanged");
  eq("routing keeps an open official row (own slot, or a retake it never abandons): unchanged", ask({ openOfficialIds: [ATT, A2] }), "unchanged");
  eq("no open official row in the context (it completed meanwhile): unchanged (refused at the row, nothing inserted)", ask({ openOfficialIds: [] }), "unchanged");
  eq("a completed enrolment: close_then_refuse (it opens nothing new)", ask({ enrolmentStatus: "completed" }), "close_then_refuse");
  eq("an unknown enrolment status: close_then_refuse", ask({ enrolmentStatus: null }), "close_then_refuse");
  eq("a credited day: close_then_refuse (no new official attempt on it)", ask({ dayCredited: true }), "close_then_refuse");
  eq("no day number (a removed day), or not a day number: refuse (a journey row needs it)", [ask({ dayNumber: null }), ask({ dayNumber: 0 })], ["close_then_refuse", "close_then_refuse"]);
  eq("a used window (at_row) or a grant: refuse (not a first attempt)", [ask({ candidate: "at_row" }), ask({ candidate: "grant" })], ["close_then_refuse", "close_then_refuse"]);
}

console.log("\n(l) courseEntryOf: ?choose=1 on the course page");
{
  const holder = { path_id: PATH, step_number: 2 };
  const entry = (paths: (typeof holder)[], choose: boolean) => {
    const e = courseEntryOf({ courseId: COURSE, role: "user", facts: facts({ holders: { paths, journey_days: [] } }), now: NOW, choose, ownReleaseAt: null });
    return [e.own, e.start, e.holders.length];
  };
  eq("no holder and not held on its own: no chooser without a button in it", [entry([], false), entry([], true)], [[false, "start", 0], [false, "start", 0]]);
  eq("one holder: the plain Start, or its button when asked", [entry([holder], false), entry([holder], true)], [[false, "start", 1], [false, "choose", 1]]);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
