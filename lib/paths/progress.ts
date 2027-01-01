/**
 * The path rule (ADR 0024 steps 43 and 44): `pathProgress()` is the
 * TypeScript twin of v_path_step_status and v_path_progress (0107 section 4f
 * and 4g; build notes N10 to N12 and O1-d, O1-i; twins contract pair 2), and
 * `pathStepStatus()` is its answer for one step.
 *
 * A step is scored in its path's own context, `path:<path id>`, through
 * contextResult (lib/scoring/context.ts); rows of the same course in another
 * context, the Individual one included, never count for the step.
 *
 *   passed_by_rule    some row of the context's scored window satisfies the
 *                     step's resolved rule as it stands now: a window row
 *                     that passed under pass_required, else a window that is
 *                     not empty (N12). Never contextResult's `done` or the
 *                     standing result (O1-k): those know neither an earlier
 *                     pass (D14) nor a stored fact.
 *   done_recorded_at  the done_at of the step's stored fact, the
 *                     learning_path_step_completions row (O1-a), null when
 *                     there is none
 *   passed_in_window  some row of the context's scored window passed,
 *                     whatever the rule (the ADR 0024 note of 2026-11-14,
 *                     O4-b): equal to passed_by_rule under pass_required;
 *                     under no required pass, passed_by_rule says only that
 *                     the window is not empty
 *   passed_ever       passed_by_rule or a stored fact (the owner's O1
 *                     answer, option (ii)); done = passed_ever (step 44)
 *   latest_result, latest_score, official_attempt_id   the standing official
 *                     result of the context under today's rule; the fact
 *                     never changes them, so nothing is hidden
 *   retake_live       a granted retake of the context is in progress (N9)
 *   failed            not passed_ever, the standing result failed and no
 *                     live retake (step 44)
 *   open_attempt      an official row of the context is in progress
 *   released          TypeScript only: release_at is null or not after now
 *   grant_available, grant_expires_at   TypeScript only: an approved grant of
 *                     the context itself, not used and not expired, and when
 *                     it expires; another context's grant is not this step's
 *
 * The path's status, in N11's order: in_progress while some step's granted
 * retake is live (completed or not); completed when the completion row
 * exists; failed when some step is failed; in_progress when some step's
 * context holds a row that is not abandoned and not a revision row (the 0099
 * meaning: a learner with reset attempts only reads not started); else
 * not_started. `completed`, `completed_at` and `overdue` read the stored
 * completion row, never the step count, so a path completed before a step
 * was added stays completed (section L).
 *
 * `pathStepLabel()` picks the words a person reads beside a done step (the
 * owner's O4 answer of 2026-11-14, option (ii)); `PATH_STEP_LABEL_TEXT`
 * holds them, and no page writes them itself.
 *
 * `pathDisplay()` is what the path page and the dashboard tile show of the
 * answer (the owner's P2-Q1 answer, "Leave the step out", and O5-d): a step
 * whose course is inactive is not shown, the shown steps are numbered and
 * counted among themselves, and each shown step's state follows the
 * launch's own rule (lib/attempts/launch-context.ts). `pathProgress()` is
 * not changed by it and still counts every step; "Completed" is the stored
 * completion (`completed`), never the shown count. `resolvedStepRule()` is a
 * step's rule as the readers resolve it (step 8).
 *
 * The fact rows are a required input with no default (O1-i), so a caller
 * cannot leave them out and silently judge every step by today's rule. A
 * phase P test run passes an empty list on purpose. No TypeScript code
 * writes the facts; the writer of step 12 does.
 *
 * Field names on the answer are the views' column names (snake_case), so the
 * parity projection compares them directly (twins contract 3.2); the
 * record's `passedEver` (step 44) is the name of a TypeScript variable or
 * prop reading `passed_ever`.
 *
 * Pure: no next/* and no Supabase runtime import (the house shape of
 * lib/attempts/launch-kind.ts and lib/learner/continue.ts).
 */
import { DEFAULT_POLICY } from "@/lib/scoring/policy";
import {
  contextKeyOf,
  contextResult,
  passedInWindow,
  type ContextAttempt,
  type ContextGrant,
  type ContextResult,
} from "@/lib/scoring/context";

/** A learning_path_courses row with its rule resolved: the step's own pass_required, else the course's. */
export type PathStepInput = {
  course_id: string;
  step_number: number;
  release_at: string | null;
  pass_required: boolean;
};

/** A learning_path_step_completions row (build note O1-a): the step's stored done fact. */
export type PathStepFact = {
  path_id: string;
  course_id: string;
  done_at: string;
  rule_pass_required: boolean;
};

export type PathAttempt = ContextAttempt & { course_id: string };
export type PathGrant = ContextGrant & { course_id: string };

export type PathProgressInput = {
  pathId: string;
  /** The path's current steps. */
  steps: PathStepInput[];
  /** The learner's rows on the steps' courses, any context; the reader maps version → course. */
  attempts: PathAttempt[];
  /** The learner's approved grants on the steps' courses, any context. */
  grants: PathGrant[];
  /** The learner's fact rows for this path. Required (O1-i); rows of another path are ignored. */
  facts: PathStepFact[];
  /** The learning_path_completions row, null when there is none. */
  completion: { completed_at: string; path_score?: number | null } | null;
  /** v_path_enrollment_terms' answer, an input (twins contract 3.2). */
  terms: { due_at: string | null; enrolled_at: string | null };
  /** ISO; release dates, grant expiry and overdue. */
  now: string;
};

export type PathStepStatus = {
  course_id: string;
  step_number: number;
  release_at: string | null;
  /** TypeScript only, against now. */
  released: boolean;
  pass_required: boolean;
  passed_ever: boolean;
  passed_by_rule: boolean;
  done_recorded_at: string | null;
  /** Some row of the scored window passed, whatever the rule (O4-b; the view's last column). */
  passed_in_window: boolean;
  latest_result: "passed" | "failed" | "completed" | null;
  latest_score: number | null;
  done: boolean;
  official_attempt_id: string | null;
  retake_live: boolean;
  failed: boolean;
  open_attempt: boolean;
  /** TypeScript only: an extra attempt granted in this path waits to be started. */
  grant_available: boolean;
  /** TypeScript only: when that grant expires; null for never, and without a grant. */
  grant_expires_at: string | null;
};

export type PathStatus = "not_started" | "in_progress" | "failed" | "completed";

export type PathProgress = {
  /** By step_number. */
  steps: PathStepStatus[];
  steps_total: number;
  steps_done: number;
  next_step: number | null;
  next_course_id: string | null;
  /** The mean of the steps' latest official scores where a step has one; unrounded. */
  path_score: number | null;
  completed: boolean;
  status: PathStatus;
  due_at: string | null;
  enrolled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  overdue: boolean;
};

function ms(iso: string | null | undefined): number {
  if (!iso) return Number.NaN;
  return Date.parse(iso);
}

const lower = (s: string) => s.toLowerCase();

type StepRead = { status: PathStepStatus; context: ContextResult<PathAttempt, PathGrant> };

function readStep(i: {
  pathKey: string;
  step: PathStepInput;
  attempts: PathAttempt[];
  grants: PathGrant[];
  fact: PathStepFact | null;
  now: string;
}): StepRead {
  const context = contextResult({
    key: i.pathKey,
    attempts: i.attempts,
    grants: i.grants,
    policy: DEFAULT_POLICY,
    passRequired: i.step.pass_required,
    now: i.now,
  });
  const s = context.scoring;
  const passedInWin = passedInWindow(context);
  const passedByRule = i.step.pass_required ? passedInWin : s.scoredAttempts > 0;
  const doneRecordedAt = i.fact ? i.fact.done_at : null;
  const passedEver = passedByRule || doneRecordedAt !== null;
  const latestResult = s.officialStatus;
  const retakeLive = context.liveRetake;
  const releaseMs = ms(i.step.release_at);
  return {
    context,
    status: {
      course_id: i.step.course_id,
      step_number: i.step.step_number,
      release_at: i.step.release_at,
      released: i.step.release_at === null || (Number.isFinite(releaseMs) && releaseMs <= ms(i.now)),
      pass_required: i.step.pass_required,
      passed_ever: passedEver,
      passed_by_rule: passedByRule,
      done_recorded_at: doneRecordedAt,
      passed_in_window: passedInWin,
      latest_result: latestResult,
      latest_score: s.officialScore,
      done: passedEver,
      official_attempt_id: s.officialAttempt?.id ?? null,
      retake_live: retakeLive,
      failed: !passedEver && latestResult === "failed" && !retakeLive,
      open_attempt: context.officialRows.some((a) => a.status === "in_progress"),
      grant_available: context.unusedGrant !== null,
      grant_expires_at: context.unusedGrant?.expires_at ?? null,
    },
  };
}

/**
 * One step's answer: the step's rows and grants (any context; the path's own
 * is picked here), its resolved rule and its stored fact or null. The page
 * that already holds one context's rows (Continue, O1-k) calls this for the
 * step it asks about.
 */
export function pathStepStatus(i: {
  pathId: string;
  step: PathStepInput;
  attempts: Array<ContextAttempt & { course_id?: string }>;
  grants: Array<ContextGrant & { course_id?: string }>;
  fact: PathStepFact | null;
  now: string;
}): PathStepStatus {
  const course = lower(i.step.course_id);
  const onCourse = <T extends { course_id?: string }>(x: T) => x.course_id === undefined || lower(x.course_id) === course;
  return readStep({
    pathKey: contextKeyOf({ kind: "path", pathId: i.pathId }),
    step: i.step,
    attempts: i.attempts.filter(onCourse).map((a) => ({ ...a, course_id: i.step.course_id })),
    grants: i.grants.filter(onCourse).map((g) => ({ ...g, course_id: i.step.course_id })),
    fact: i.fact && lower(i.fact.course_id) === course && lower(i.fact.path_id) === lower(i.pathId) ? i.fact : null,
    now: i.now,
  }).status;
}

/** What v_path_progress makes of a learner's steps. */
export type PathRollup = Pick<PathProgress, "steps_total" | "steps_done" | "next_step" | "next_course_id" | "completed" | "status">;

/**
 * The learner's steps rolled up: the counts, the next step and the status in
 * N11's order (0107 section 4g). `pathProgress()` judges the steps itself; the
 * admin's path report (lib/paths/report-read.ts) passes rows of
 * v_path_step_status. `live`: some current step's context holds a row that is
 * not abandoned and not a revision row.
 */
export function pathRollup(
  steps: Array<Pick<PathStepStatus, "course_id" | "step_number" | "done" | "failed" | "retake_live">>,
  learner: { completed: boolean; live: boolean }
): PathRollup {
  const open = steps.filter((s) => !s.done).sort((a, b) => a.step_number - b.step_number);
  let status: PathStatus;
  if (steps.some((s) => s.retake_live)) status = "in_progress";
  else if (learner.completed) status = "completed";
  else if (steps.some((s) => s.failed)) status = "failed";
  else if (learner.live) status = "in_progress";
  else status = "not_started";
  return {
    steps_total: steps.length,
    steps_done: steps.length - open.length,
    next_step: open[0]?.step_number ?? null,
    next_course_id: open[0]?.course_id ?? null,
    completed: learner.completed,
    status,
  };
}

/** The path rule for one (path, learner) (the header has the columns and the status order). */
export function pathProgress(i: PathProgressInput): PathProgress {
  const pathKey = contextKeyOf({ kind: "path", pathId: i.pathId });
  const pathId = lower(i.pathId);

  const attemptsByCourse = new Map<string, PathAttempt[]>();
  for (const a of i.attempts) {
    const k = lower(a.course_id);
    const list = attemptsByCourse.get(k);
    if (list) list.push(a);
    else attemptsByCourse.set(k, [a]);
  }
  const grantsByCourse = new Map<string, PathGrant[]>();
  for (const g of i.grants) {
    const k = lower(g.course_id);
    const list = grantsByCourse.get(k);
    if (list) list.push(g);
    else grantsByCourse.set(k, [g]);
  }
  const factByCourse = new Map<string, PathStepFact>();
  for (const f of i.facts) {
    if (lower(f.path_id) !== pathId) continue;
    const k = lower(f.course_id);
    if (!factByCourse.has(k)) factByCourse.set(k, f);
  }

  const read = [...i.steps]
    .sort((a, b) => a.step_number - b.step_number)
    .map((step) => {
      const k = lower(step.course_id);
      return readStep({
        pathKey,
        step,
        attempts: attemptsByCourse.get(k) ?? [],
        grants: grantsByCourse.get(k) ?? [],
        fact: factByCourse.get(k) ?? null,
        now: i.now,
      });
    });
  const steps = read.map((r) => r.status);

  const scores = steps.map((s) => s.latest_score).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  const rolled = pathRollup(steps, {
    completed: i.completion !== null,
    live: read.some((r) => r.context.officialRows.length > 0),
  });

  let startedAt: string | null = null;
  for (const r of read) {
    for (const a of r.context.officialRows) {
      if (startedAt === null || ms(a.started_at) < ms(startedAt)) startedAt = a.started_at;
    }
  }

  const dueMs = ms(i.terms.due_at);
  return {
    steps,
    ...rolled,
    path_score: scores.length > 0 ? scores.reduce((sum, x) => sum + x, 0) / scores.length : null,
    due_at: i.terms.due_at,
    enrolled_at: i.terms.enrolled_at,
    started_at: startedAt,
    completed_at: i.completion ? i.completion.completed_at : null,
    overdue: i.terms.due_at !== null && Number.isFinite(dueMs) && dueMs < ms(i.now) && !rolled.completed,
  };
}

/**
 * A step's resolved pass rule (ADR 0024 step 8): the step's own
 * `learning_path_courses.pass_required` when it is set (a 0107 column), else
 * the course's `courses.pass_required`. On a database without 0107 the
 * step's value is absent and the course's rule decides, as before.
 */
export function resolvedStepRule(stepRule: boolean | null | undefined, courseRule: boolean | null | undefined): boolean {
  return typeof stepRule === "boolean" ? stepRule : courseRule === true;
}

/** A shown step's state on the path page and the dashboard tile. */
export type PathDisplayState = "completed" | "current" | "locked" | "unreleased";

/** What pathDisplay() reads of a step; a caller with fewer fields than PathStepStatus gets its own back. */
type DisplayInput = Pick<PathStepStatus, "course_id" | "step_number" | "done" | "released">;

export type PathDisplayStep<S extends DisplayInput = PathStepStatus> = S & {
  /** The step's place among the shown steps, from 1, so no gap reveals a hidden step (P2-Q1). */
  position: number;
  state: PathDisplayState;
  /**
   * Locked, and a shown earlier step is not done: the page may say to finish
   * the previous step. False when only hidden steps are in the way (the plain
   * "Locked", no reason given; P2-Q1) and whenever the step is not locked.
   */
  lockedByVisibleStep: boolean;
};

export type PathDisplay<S extends DisplayInput = PathStepStatus> = {
  /** The shown steps, in path order. */
  steps: PathDisplayStep<S>[];
  /** Shown steps that are done ("done of total" and the percentage). */
  done: number;
  /** Shown steps. */
  total: number;
};

/**
 * What the path page and the dashboard tile show of one path's answer (the
 * owner's P2-Q1 answer of 2026-11-14, "Leave the step out", ruled in the ADR
 * 0024 note of that day, section 2; O5-d). A step whose course is not in
 * `activeCourseIds` is left out: no row, no name, no link. The shown steps
 * are numbered by their place among themselves (`position`) and counted
 * among themselves (`done`, `total`). Each shown step's state is the launch's
 * own rule (resolveLaunchContext): done reads "completed"; a step whose
 * release date is still ahead reads "unreleased"; in a path whose order is
 * not random, a step with any earlier step not done (shown or hidden) reads
 * "locked"; any other step reads "current" (it can be launched now). In a
 * random path no step is locked. `sequenceMode` is an argument because
 * PathProgress carries no order (a departure from the plan's two-argument
 * form, recorded with P2-7). Pure; the stored completion stays the caller's
 * to read (`progress.completed`).
 */
export function pathDisplay<S extends DisplayInput>(progress: { steps: S[] }, activeCourseIds: Iterable<string>, sequenceMode: string | null): PathDisplay<S> {
  const active = new Set<string>();
  for (const id of activeCourseIds) active.add(lower(id));
  const shown = (s: S) => active.has(lower(s.course_id));
  const strict = sequenceMode !== "random";
  const steps: PathDisplayStep<S>[] = [];
  for (const s of progress.steps) {
    if (!shown(s)) continue;
    const blocking = strict ? progress.steps.filter((e) => e.step_number < s.step_number && !e.done) : [];
    const state: PathDisplayState = s.done ? "completed" : !s.released ? "unreleased" : blocking.length > 0 ? "locked" : "current";
    steps.push({
      ...s,
      position: steps.length + 1,
      state,
      lockedByVisibleStep: state === "locked" && blocking.some(shown),
    });
  }
  return { steps, done: steps.filter((s) => s.done).length, total: steps.length };
}

/** The learner's newest request for another attempt on a step in its path, while it is pending or was declined. */
export type StepRequest = { status: "pending" | "rejected"; note: string | null };

/**
 * What a step's card says about another attempt (ADR 0024 step 37): a
 * granted retake is running, one is granted and waits, the request is under
 * review, the learner may ask (again, after a request that was declined), or
 * nothing.
 */
export type StepRetry =
  | { kind: "none" | "running" | "pending" | "ask" }
  | { kind: "granted"; expiresAt: string | null }
  | { kind: "rejected"; note: string | null };

/**
 * The learner may ask for another attempt on this step, as far as its result
 * goes: the standing result failed (a done step's failed retake included,
 * D14), no granted retake runs, none waits, and the step can be started now.
 * Only then does the page read the learner's requests.
 */
export function stepMayAsk(step: PathDisplayStep): boolean {
  return (step.state === "current" || step.state === "completed") && step.latest_result === "failed" && !step.retake_live && !step.grant_available;
}

/**
 * The step's StepRetry. `request` is the learner's newest request on it in
 * this path, null for none, and "unread" when the requests could not be read
 * (a database without 0107 included): the step then says nothing, for a
 * request it cannot see may be open. Pure; a view-only entry never calls it.
 */
export function stepRetry(step: PathDisplayStep, request: StepRequest | null | "unread"): StepRetry {
  if (step.state !== "current" && step.state !== "completed") return { kind: "none" };
  if (step.retake_live) return { kind: "running" };
  if (step.grant_available) return { kind: "granted", expiresAt: step.grant_expires_at };
  if (!stepMayAsk(step) || request === "unread") return { kind: "none" };
  if (request === null) return { kind: "ask" };
  return request.status === "pending" ? { kind: "pending" } : { kind: "rejected", note: request.note };
}

/**
 * The words a person reads beside a path step that is done without a
 * standing pass (the owner's O4 answer of 2026-11-14, option (ii): "Please
 * show "Completed Under the Earlier Rule" when a learner completed a step
 * without passing under the previous rules. Show "Passed Earlier" only when
 * the learner actually passed."), exactly so, with those capitals. The path
 * page, the dashboard tile, Path Reports, Learners and the CSV read them
 * from here through `pathStepLabel()`.
 */
export const PATH_STEP_LABEL_TEXT = {
  passed_earlier: "Passed Earlier",
  completed_under_earlier_rule: "Completed Under the Earlier Rule",
} as const;

export type PathStepLabel = keyof typeof PATH_STEP_LABEL_TEXT;

/**
 * The label of one step's answer (the ADR 0024 note of 2026-11-14, O4-a), in
 * this order:
 *   1. not done (passed_ever false): none;
 *   2. passed_by_rule false: the step is done only by its stored fact and no
 *      row of its scored window passed, so "Completed Under the Earlier
 *      Rule";
 *   3. the standing result is not a pass (latest_result can be null) and
 *      some row of the scored window passed (passed_in_window): "Passed
 *      Earlier", D14's case, beside the latest result;
 *   4. otherwise none: the step is done by its standing result under the
 *      rule as it stands.
 * A learner who never passed is never labelled "Passed Earlier", including
 * a step with no required pass whose standing result failed. "Passed" means
 * a pass in the scored window of the path's own context; practice,
 * abandoned, revision and preview rows never count (N12). Pure: the caller
 * passes a step of `pathProgress()` or `pathStepStatus()`, or a row of
 * v_path_step_status with the same column names.
 */
export function pathStepLabel(
  step: Pick<PathStepStatus, "passed_ever" | "passed_by_rule" | "passed_in_window" | "latest_result">,
): PathStepLabel | null {
  if (!step.passed_ever) return null;
  if (!step.passed_by_rule) return "completed_under_earlier_rule";
  if (step.latest_result !== "passed" && step.passed_in_window) return "passed_earlier";
  return null;
}
