/**
 * The admin's reports of learning paths (ADR 0024 steps 43, 44 and 49): the
 * path's Reports page, its Learners page, the learners CSV and the enrolled
 * learners on the paths page read here and nowhere else, so a read that must
 * change changes once.
 *
 *   loadPathAssignments() who the path is given to, the first read of a page.
 *   loadPathReport()      the learners of one path with their status and steps:
 *                         what v_path_progress answers, from cheaper reads. No
 *                         status and no "done" comes from an attempt row.
 *   loadPathActivity()    what a learner did last in the path, from the
 *                         attempts of the path's own context: a date, and for
 *                         the CSV the progress the newest attempt on a step
 *                         reports. Both are shown and decide nothing.
 *   loadPathSources()     how each learner is reached, and the employee id.
 *   loadPeople()          names and addresses.
 *   readEvery()           every row of a list the paths page shows.
 *   loadEnrolledOfPaths() every path of an organisation at once, from stored
 *                         rows only (see there for what that leaves out).
 *   loadPathsOfLearners() every path of some learners at once, with their
 *                         status and steps, for the manager's Report Card.
 *
 * The caller checks the role and finds the path in the organisation with its
 * own client first, then passes a service client. Every read names the
 * organisation, or ids that came from rows of the organisation.
 *
 * An assignment counts only when it and the team or group it names belong to
 * the path's organisation (ownAssignments). A learner whom no such assignment
 * reaches is dropped here, before a name or address is read.
 *
 * Every read is strict. A failed page, an answer without rows, rows out of
 * order and rows that do not add up to their count each make the whole read
 * fail: never fewer rows. The path rule's relations exist from migration 0107
 * on; without them the failure says `missing`, and the page says so.
 *
 * `Room` counts the requests a page may still make. A set that does not fit is
 * cut at a whole learner, in the order of the ids; `covers(id)` tells who is in.
 *
 * No next/* and no Supabase runtime import (tests/unit/path-report-read.test.ts).
 */
import { chunk } from "@/lib/db/chunked";
import { pathRollup, type PathRollup, type PathStatus, type PathStepStatus } from "@/lib/paths/progress";
import { isMissingRelation, type PgError } from "@/lib/scoring/attempt-kind";

// Supabase's builder generics get "excessively deep" when threaded through
// helpers; the calls here are simple enough that a loose client is safer.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export const REPORT_UNREADABLE = "This report could not be read. Reload the page.";
export const REPORT_NEEDS_UPDATE = "This report needs a database update that is not on this site yet.";
/** The words over a list that was cut at `n` learners; `csv`: the CSV has room for all of them. */
export const reportCutText = (n: number, csv: boolean) =>
  `Showing the first ${n.toLocaleString("en-US")} learners.${csv ? " Download the CSV for all of them." : ""}`;

/** Requests one CSV download has for its reads. */
export const CSV_ROOM = 32;
/**
 * Whether the CSV has room for `learners` in a path of `steps` steps. Nobody
 * counts the attempts, the assignments and the members beforehand, so this
 * takes two attempts a step, a direct assignment, one team and one group a
 * learner, and the most the members can cost (loadMembers): it says no before
 * the CSV does. `learners` null: how many there are is not known.
 */
export function csvHolds(learners: number | null, steps: number): boolean {
  if (learners === null) return false;
  const pages = (rows: number) => Math.floor((learners * rows) / PAGE) + 1;
  const byId = Math.ceil(learners / IDS_A_READ);
  const assignments = Math.floor((learners + 100) / PAGE) + 1; // and a hundred of teams and groups
  if (pages(steps) > evenPages(CSV_ROOM - assignments, 3, steps)) return false; // everybody started every step
  // enrolments, completions, teams, groups; started, steps; attempts; names; members
  return assignments + 4 * pages(1) + 2 * pages(steps) + pages(2 * steps) + byId + (1 + byId) <= CSV_ROOM;
}

export type ReportFailure = { ok: false; missing: boolean; code: string };
/** The failure of a read a page made itself. */
export const readFailure = (error: { code?: string | null }): ReportFailure => ({ ok: false, missing: false, code: error.code || "error" });
/** What a person reads for a failure; the reason goes to the log. `id`: the path, or the organisation for all of its paths. */
export function reportFailureText(f: ReportFailure, where: string, id: string): string {
  console.warn(JSON.stringify({ event: "path_report_unreadable", where, id, code: f.code }));
  return f.missing ? REPORT_NEEDS_UPDATE : REPORT_UNREADABLE;
}

/** The requests a page may still make; every read here takes one before it asks. */
export type Room = { left: number };
/** The same room for a read that must leave `keep` requests to a later one. */
export const keeping = (room: Room, keep: number): Room => ({
  get left() {
    return room.left - keep;
  },
  set left(n: number) {
    room.left = n + keep;
  },
});
/** The same room for a read that may take `most` requests of it. */
const atMost = (room: Room, most: number): Room => {
  let mine = most;
  return {
    get left() {
      return Math.min(mine, room.left);
    },
    set left(n: number) {
      const taken = Math.min(mine, room.left) - n;
      mine -= taken;
      room.left -= taken;
    },
  };
};
/**
 * How many pages each read of one row a learner may take, when `reads` of
 * them share `left` requests with a read of `rows` rows a learner: so none
 * reads learners the others have no room for.
 */
const evenPages = (left: number, reads: number, rows: number) => Math.max(1, Math.floor(left / (reads + rows)));

export type PathReportStatus = PathStatus;
/** `completed`: a stored completion exists; it stays true while a granted retake runs (status then says in_progress). */
export type PathReportLearner = PathRollup & { user_id: string };
export type PathReportStep = Pick<
  PathStepStatus,
  "course_id" | "step_number" | "done" | "failed" | "retake_live" | "latest_result"
> & {
  user_id: string;
  latest_score: number | string | null;
  /** The learner did something on it: a live attempt, a result, or it is done. */
  started: boolean;
};

const PAGE = 1000;
/** The house rule (lib/db/chunked.ts): at most 150 ids in one list. */
export const IDS_A_READ = 150;

type Answer = { data: unknown; error: PgError; count?: number | null };
type Counted = { count: "exact" } | undefined;
type Covers = (key: string) => boolean;
/** `total`: how many rows the server counted, cut or not; null when it did not say. */
type Read<T> = { ok: true; rows: T[]; cut: boolean; covers: Covers; total: number | null };
const failed = (code: string, missing = false): ReportFailure => ({ ok: false, missing, code });

async function ask(room: Room, q: () => PromiseLike<Answer>): Promise<Answer | ReportFailure> {
  room.left -= 1;
  let a: Answer;
  try {
    a = await q();
  } catch {
    return failed("thrown");
  }
  // any missing relation: every one read here is there once 0107 is
  if (a.error) return failed(a.error.code || "error", isMissingRelation(a.error, ""));
  return a;
}

/**
 * Every page of one set. `page` orders it by `keyOf` first; `single`: one row
 * a key. When the room ends the set is cut, without the key its last page may
 * have broken off. The first page may ask for the count (`counted`): then that
 * many rows must come.
 */
async function readRows<T>(
  room: Room,
  keyOf: (row: T) => string,
  single: boolean,
  page: (from: number, to: number, counted: Counted) => PromiseLike<Answer>
): Promise<Read<T> | ReportFailure> {
  const rows: T[] = [];
  let total: number | null = null;
  let last = "";
  for (let from = 0; ; from += PAGE) {
    if (room.left <= 0) {
      const covers: Covers = (key) => (single ? key <= last : key < last);
      return { ok: true, rows: rows.filter((r) => covers(keyOf(r))), cut: true, covers, total };
    }
    const a = await ask(room, () => page(from, from + PAGE - 1, from === 0 ? { count: "exact" } : undefined));
    if ("ok" in a) return a;
    if (!Array.isArray(a.data)) return failed("empty_answer");
    if (from === 0 && typeof a.count === "number") total = a.count;
    for (const r of a.data as T[]) {
      const key = keyOf(r);
      if (rows.length > 0 && (single ? key <= last : key < last)) return failed("rows_moved");
      rows.push(r);
      last = key;
    }
    if (a.data.length < PAGE) {
      return total !== null && total !== rows.length ? failed("rows_cut") : { ok: true, rows, cut: false, covers: () => true, total };
    }
  }
}

const byUser = (r: { user_id: string }) => r.user_id;
/** Sorts after every id: whoever could come last. */
const LAST = "~";

/** readRows for `ids` only, 150 at a time, or for everybody when there is no list. `page` is ordered by the learner first. */
async function readOf<T>(
  room: Room,
  keyOf: (row: T) => string,
  single: boolean,
  ids: string[] | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page: (only: (q: any) => any, from: number, to: number, counted: Counted) => PromiseLike<Answer>,
  idColumn = "user_id"
): Promise<Read<T> | ReportFailure> {
  if (!ids) return readRows(room, keyOf, single, (from, to, counted) => page((q) => q, from, to, counted));
  const rows: T[] = [];
  const parts = chunk([...new Set(ids)].sort(), IDS_A_READ);
  for (const part of parts) {
    const read = await readRows<T>(room, keyOf, single, (from, to, counted) => page((q) => q.in(idColumn, part), from, to, counted));
    if (!read.ok) return read;
    rows.push(...read.rows);
    if (read.cut) return { ...read, rows, covers: (key) => key < part[0] || read.covers(key), total: parts.length === 1 ? read.total : null };
  }
  return { ok: true, rows, cut: false, covers: () => true, total: rows.length };
}

/**
 * Every row of a list a page shows as a whole: `page` orders it by `keyOf`
 * first and names what is read; `ids`: for these only, 150 at a time.
 */
export async function readEvery<T>(
  keyOf: (row: T) => string,
  single: boolean,
  page: (from: number, to: number, counted: Counted, only: string[]) => PromiseLike<Answer>,
  ids?: string[]
): Promise<{ ok: true; rows: T[] } | ReportFailure> {
  const rows: T[] = [];
  for (const part of ids ? chunk([...new Set(ids)].sort(), IDS_A_READ) : [[]]) {
    const read = await readRows<T>({ left: Infinity }, keyOf, single, (from, to, counted) => page(from, to, counted, part));
    if (!read.ok) return read;
    rows.push(...read.rows);
  }
  return { ok: true, rows };
}

export type PathStepTitle = { course_id: string; step_number: number; title: string };

/** The steps of one path in order, with the course titles, read by the caller's client. */
export async function loadPathStepTitles(
  client: AnyClient,
  pathId: string
): Promise<{ ok: true; steps: PathStepTitle[] } | ReportFailure> {
  type Row = { course_id: string; step_number: number; courses: { title: string } | Array<{ title: string }> | null };
  const read = await readEvery<Row>((s) => String(s.step_number).padStart(10, "0"), false, (from, to, counted) =>
    client.from("learning_path_courses").select("course_id, step_number, courses(title)", counted).eq("path_id", pathId).order("step_number").order("course_id").range(from, to)
  );
  if (!read.ok) return read;
  const steps = read.rows.map((s) => ({
    course_id: s.course_id,
    step_number: s.step_number,
    title: (Array.isArray(s.courses) ? s.courses[0] : s.courses)?.title ?? "Untitled",
  }));
  return { ok: true, steps };
}

export type ViaKind = "user" | "team" | "org" | "group";
export const VIA_LABELS: Record<ViaKind, string> = { user: "Direct", team: "Team", org: "Org-wide", group: "Custom Group" };
const VIA_ORDER: ViaKind[] = ["user", "team", "org", "group"];
export type PathAssignment = { path_id: string; assignee_type: ViaKind; user_id: string | null; team_id: string | null; group_id?: string | null };
type InOrganisation = { organization_id: string } | Array<{ organization_id: string }> | null;
/** An assignment with whose it is, as ownAssignments needs it. */
export type OwnedAssignment = PathAssignment & { organization_id: string; teams?: InOrganisation; org_groups?: InOrganisation };
/** The columns of an OwnedAssignment beside its own. */
export const ASSIGNED_TO = "teams(organization_id), org_groups(organization_id)";

/** The assignments that count: the organisation's own, and of a team or a group only one of that organisation. */
export function ownAssignments<T extends OwnedAssignment>(rows: T[], orgId: string): T[] {
  const ours = (x: InOrganisation | undefined) => (Array.isArray(x) ? x[0] : x)?.organization_id === orgId;
  return rows.filter(
    (a) =>
      a.organization_id === orgId &&
      (a.assignee_type === "team" ? ours(a.teams) : a.assignee_type === "group" ? ours(a.org_groups) : true)
  );
}

/** `foreign`: the path has an assignment that does not count, so the enrolments hold learners who do not either. */
export type PathAssignments = { rows: PathAssignment[]; foreign: boolean };

/** Who the path is given to. Every row of the path is read, whatever organisation it names, to find the ones that do not count. */
export async function loadPathAssignments(
  svc: AnyClient,
  orgId: string,
  pathId: string,
  room: Room
): Promise<({ ok: true } & PathAssignments) | ReportFailure> {
  const read = await readRows<OwnedAssignment & { id: string }>(room, (a) => a.id, true, (from, to, counted) =>
    svc
      .from("learning_path_assignments")
      .select(`id, organization_id, path_id, assignee_type, user_id, team_id, group_id, ${ASSIGNED_TO}`, counted)
      .eq("path_id", pathId)
      .order("id")
      .range(from, to)
  );
  if (!read.ok) return read;
  if (read.cut) return failed("no_room");
  const rows = ownAssignments(read.rows, orgId);
  return { ok: true, rows, foreign: rows.length < read.rows.length };
}

/**
 * What the path rule makes of one learner's rows of the step view.
 * `unscored`: whether the summary gives the course a live attempt and no
 * result; with a result a step has a live attempt too.
 */
function rollupOf(
  steps: Array<Pick<PathReportStep, "course_id" | "step_number" | "done" | "failed" | "retake_live" | "latest_result">>,
  completed: boolean,
  unscored: (courseId: string) => boolean
): PathRollup {
  return pathRollup(steps, { completed, live: steps.some((s) => s.latest_result !== null || unscored(s.course_id)) });
}

export type PathReport = {
  ok: true;
  /** In the order of their ids. */
  learners: PathReportLearner[];
  /** The learners' steps, in the same order. */
  steps: PathReportStep[];
  /** The path has more learners than `learners` holds. */
  cut: boolean;
  /** How many learners the path has; null when that is not known. */
  total: number | null;
};

/**
 * The learners of one path, as v_path_progress answers them (the proof is
 * scripts/refresh-timing/path-report-proof.mjs). That view reads the attempt
 * summary of every path once more and is too slow for a page, so its parts are
 * read one by one and put together by the rule's own pathRollup():
 *
 *   the enrolments       who is in the path; a path without a step has learners
 *   the completions      "completed"
 *   the attempt summary  the steps with a live attempt and no official result.
 *                        The step view does not tell these: a failed attempt
 *                        that was never completed is neither open nor scored,
 *                        and it is a start. With a result a step is live too.
 *   the step view        done, failed, a live granted retake, the result
 *
 * The enrolments and the summary name no organisation: the caller found the
 * path in its organisation, and a row of anyone who is not enrolled in the
 * path is dropped. `steps`: the path's steps; each learner must have a row for
 * every one. `keep` requests of the room are left to the caller.
 *
 * When one of the `assignments` does not count, the learners the others reach
 * are read too, and the rest are dropped.
 */
export async function loadPathReport(
  svc: AnyClient,
  orgId: string,
  pathId: string,
  opts: { room: Room; keep: number; steps: PathStepTitle[]; assignments: PathAssignments }
): Promise<PathReport | ReportFailure> {
  type Learner = { user_id: string };
  const { room, keep, assignments } = opts;
  const pages = evenPages(room.left - keep, assignments.foreign ? 6 : 3, opts.steps.length);
  const reached = assignments.foreign
    ? await loadReached(svc, orgId, assignments.rows, { room: atMost(keeping(room, keep + 4), 3 * pages) })
    : null;
  if (reached && !reached.ok) return reached;
  const enrolled = await readRows<Learner>(atMost(keeping(room, keep + 3), pages), byUser, true, (from, to, counted) =>
    svc.from("v_path_enrollments_expanded").select("user_id", counted).eq("path_id", pathId).order("user_id").range(from, to)
  );
  if (!enrolled.ok) return enrolled;
  const completions = await readRows<Learner>(atMost(keeping(room, keep + 2), pages), byUser, true, (from, to, counted) =>
    svc.from("learning_path_completions").select("user_id", counted).eq("organization_id", orgId).eq("path_id", pathId).order("user_id").range(from, to)
  );
  if (!completions.ok) return completions;
  const unscored = await readRows<Learner & { course_id: string }>(atMost(keeping(room, keep + 1), pages), byUser, false, (from, to, counted) =>
    svc
      .from("v_context_attempt_summary")
      .select("user_id, course_id", counted)
      .eq("context_key", `path:${pathId}`)
      .is("official_status", null)
      .gt("live_attempt_count", 0)
      .order("user_id")
      .order("course_id")
      .range(from, to)
  );
  if (!unscored.ok) return unscored;
  const steps = await readRows<Omit<PathReportStep, "started">>(keeping(room, keep), byUser, false, (from, to) =>
    svc
      .from("v_path_step_status")
      .select("user_id, course_id, step_number, done, failed, retake_live, latest_result, latest_score")
      .eq("organization_id", orgId)
      .eq("path_id", pathId)
      .order("user_id")
      .order("step_number")
      .order("course_id")
      .range(from, to)
  );
  if (!steps.ok) return steps;

  const all: Array<{ covers: Covers }> = [enrolled, completions, unscored, steps, ...(reached ? [reached] : [])];
  const covers: Covers = (id) => all.every((r) => r.covers(id));
  const completed = new Set(completions.rows.map(byUser));
  const started = new Set(unscored.rows.map((r) => `${r.user_id}|${r.course_id}`));
  const stepsOf = new Map<string, PathReportStep[]>();
  for (const s of steps.rows) {
    const row = { ...s, started: s.done || s.latest_result !== null || started.has(`${s.user_id}|${s.course_id}`) };
    const mine = stepsOf.get(s.user_id);
    if (mine) mine.push(row);
    else stepsOf.set(s.user_id, [row]);
  }
  const report: PathReport = { ok: true, learners: [], steps: [], cut: !covers(LAST), total: assignments.foreign ? null : enrolled.total };
  for (const { user_id } of enrolled.rows.filter((l) => covers(l.user_id) && (!reached || reached.via(assignments.rows, l.user_id).length > 0))) {
    const mine = stepsOf.get(user_id) ?? [];
    if (mine.length !== opts.steps.length) return failed("reads_disagree");
    report.learners.push({ user_id, ...rollupOf(mine, completed.has(user_id), (courseId) => started.has(`${user_id}|${courseId}`)) });
    report.steps.push(...mine);
  }
  return report;
}

export type LearnerPathStep = Pick<PathStepStatus, "course_id" | "step_number" | "done" | "failed" | "retake_live" | "latest_result" | "official_attempt_id"> & {
  latest_score: number | string | null;
};
/** One learner in one path, as v_path_progress answers it, with its steps in order. */
export type LearnerPath = PathRollup & {
  path_id: string;
  user_id: string;
  /** The learner's own date when they have an assignment of their own, else the earliest one that reaches them. */
  due_at: string | null;
  enrolled_at: string | null;
  completed_at: string | null;
  steps: LearnerPathStep[];
};
/** Learners a round of loadPathsOfLearners() reads for. */
export const LEARNERS_A_ROUND = 100;

/** Whether a learner has a live attempt on a course in a path's own context. */
export type LiveInPath = (userId: string, pathId: string, courseId: string) => boolean;
/**
 * LiveInPath from attempt rows the caller holds: live as the attempt summary
 * counts it (live_attempt_count), not a reset attempt and not a review visit.
 */
export function liveInPath(
  attempts: Iterable<{ user_id: string; course_id: string; context_key?: string | null; status?: string | null; is_revision?: boolean | null }>
): LiveInPath {
  const live = new Set<string>();
  for (const a of attempts) {
    if (a.context_key?.startsWith("path:") && a.status !== "abandoned" && a.is_revision !== true) live.add(`${a.user_id}|${a.context_key}|${a.course_id}`);
  }
  return (userId, pathId, courseId) => live.has(`${userId}|path:${pathId}|${courseId}`);
}

/**
 * Every path `userIds` are enrolled in, in one organisation: the parts of
 * v_path_progress that loadPathReport() reads for one path, put together by
 * the same rule. A round of LEARNERS_A_ROUND learners takes three requests,
 * and one more for each further 1,000 rows:
 *
 *   the enrolment terms  who is in which path, the due date and since when
 *   the completions      "completed", and its date
 *   the step view        done, failed, a live granted retake, the result; only
 *                        the rows that say one of these, because a step the
 *                        learner never finished has nothing to tell
 *
 * When the first read names nobody the others are not asked.
 *
 * `live` stands for the attempt summary, which loadPathReport() reads: for a
 * list of learners or of contexts the summary scores every attempt in the
 * database (2.3 s at 20,000 attempts, 3.6 s at 60,000; one path at a time is
 * still over the limit in reads.mjs). The caller holds the learners' attempts,
 * so it passes liveInPath() of them. It says only that a step was started;
 * done, failed, the result and "completed" are the rule's.
 *
 * `stepsOf`: the steps of each path of the organisation. A row for another
 * step means the reads do not belong together, and the whole fails. It fails
 * as well when the room ends: half of a learner's paths is never an answer.
 *
 * The rows of an assignment that does not count are among them: the caller
 * drops the learners its own assignments do not reach.
 */
export async function loadPathsOfLearners(
  svc: AnyClient,
  orgId: string,
  opts: { userIds: string[]; stepsOf: ReadonlyMap<string, ReadonlyArray<{ course_id: string; step_number: number }>>; live: LiveInPath; room: Room }
): Promise<{ ok: true; rows: LearnerPath[] } | ReportFailure> {
  type Pair = { path_id: string; user_id: string };
  const pair = (r: Pair) => `${r.user_id}|${r.path_id}`;
  const { room } = opts;
  const out: LearnerPath[] = [];
  for (const part of chunk([...new Set(opts.userIds)].sort(), LEARNERS_A_ROUND)) {
    const terms = await readRows<Pair & { due_at: string | null; enrolled_at: string | null }>(room, pair, true, (from, to, counted) =>
      svc
        .from("v_path_enrollment_terms")
        .select("path_id, user_id, due_at, enrolled_at", counted)
        .eq("organization_id", orgId)
        .in("user_id", part)
        .order("user_id")
        .order("path_id")
        .range(from, to)
    );
    if (!terms.ok) return terms;
    if (terms.cut) return failed("no_room");
    if (terms.rows.length === 0) continue;
    const completions = await readRows<Pair & { completed_at: string }>(room, pair, true, (from, to, counted) =>
      svc
        .from("learning_path_completions")
        .select("path_id, user_id, completed_at", counted)
        .eq("organization_id", orgId)
        .in("user_id", part)
        .order("user_id")
        .order("path_id")
        .range(from, to)
    );
    if (!completions.ok) return completions;
    if (completions.cut) return failed("no_room");
    const steps = await readRows<Pair & LearnerPathStep>(room, byUser, false, (from, to, counted) =>
      svc
        .from("v_path_step_status")
        .select("path_id, user_id, course_id, step_number, done, failed, retake_live, latest_result, latest_score, official_attempt_id", counted)
        .eq("organization_id", orgId)
        .in("user_id", part)
        .or("done.is.true,retake_live.is.true,latest_result.not.is.null")
        .order("user_id")
        .order("path_id")
        .order("step_number")
        .order("course_id")
        .range(from, to)
    );
    if (!steps.ok) return steps;
    if (steps.cut) return failed("no_room");

    const completedAt = new Map(completions.rows.map((r) => [pair(r), r.completed_at]));
    const said = new Map<string, Map<string, LearnerPathStep>>();
    for (const { path_id, user_id, ...s } of steps.rows) {
      const k = pair({ path_id, user_id });
      said.set(k, (said.get(k) ?? new Map<string, LearnerPathStep>()).set(s.course_id, s));
    }
    for (const t of terms.rows) {
      const mine = said.get(pair(t));
      const all = (opts.stepsOf.get(t.path_id) ?? []).map(
        (s): LearnerPathStep =>
          mine?.get(s.course_id) ?? { course_id: s.course_id, step_number: s.step_number, done: false, failed: false, retake_live: false, latest_result: null, latest_score: null, official_attempt_id: null }
      );
      if (all.filter((s) => mine?.has(s.course_id)).length !== (mine?.size ?? 0)) return failed("reads_disagree");
      out.push({
        ...t,
        ...rollupOf(all, completedAt.has(pair(t)), (courseId) => opts.live(t.user_id, t.path_id, courseId)),
        completed_at: completedAt.get(pair(t)) ?? null,
        steps: all.sort((x, y) => x.step_number - y.step_number),
      });
    }
  }
  return { ok: true, rows: out };
}

export type PathActivity = {
  /** The latest date of an attempt of the path's context, on any course. */
  at: string;
  /** By course, the progress its newest attempt reports (null: it reports none). Filled with `progress` only. */
  newest: Map<string, number | null>;
};

/**
 * What each learner did last in the path. Individual, journey and preview rows
 * have another context; a revision visit and a reset attempt are not read.
 * `ids`: these learners only.
 */
export async function loadPathActivity(
  svc: AnyClient,
  orgId: string,
  pathId: string,
  opts: { room: Room; ids?: string[]; progress?: boolean }
): Promise<{ ok: true; byId: Map<string, PathActivity>; covers: Covers } | ReportFailure> {
  type Version = { course_id: string };
  type Row = { user_id: string; started_at: string; completed_at: string | null; progress_pct?: number | null; course_versions?: Version | Version[] | null };
  const columns = "user_id, started_at, completed_at" + (opts.progress ? ", progress_pct, course_versions(course_id)" : "");
  const read = await readOf<Row>(opts.room, byUser, false, opts.ids, (only, from, to, counted) =>
    only(
      svc
        .from("course_attempts")
        .select(columns, counted)
        .eq("organization_id", orgId)
        .eq("context_key", `path:${pathId}`)
        .eq("is_revision", false)
        .neq("status", "abandoned")
    )
      .order("user_id")
      .order("started_at")
      .order("id")
      .range(from, to)
  );
  if (!read.ok) return read;
  const byId = new Map<string, PathActivity>();
  for (const a of read.rows) {
    const mine = byId.get(a.user_id) ?? { at: "", newest: new Map<string, number | null>() };
    const at = a.completed_at ?? a.started_at;
    if (at > mine.at) mine.at = at;
    const version = Array.isArray(a.course_versions) ? a.course_versions[0] : a.course_versions;
    if (version) mine.newest.set(version.course_id, a.progress_pct ?? null);
    byId.set(a.user_id, mine);
  }
  return { ok: true, byId, covers: read.covers };
}

export type Person = { email: string | null; first_name: string | null; last_name: string | null };

/** Names and addresses of learners an organisation's rows named. */
export async function loadPeople(
  svc: AnyClient,
  ids: string[],
  room: Room
): Promise<{ ok: true; byId: Map<string, Person>; covers: Covers } | ReportFailure> {
  const read = await readOf<Person & { id: string }>(room, (p) => p.id, true, ids, (only, from, to, counted) =>
    only(svc.from("profiles").select("id, email, first_name, last_name", counted)).order("id").range(from, to),
    "id"
  );
  if (!read.ok) return read;
  return { ok: true, byId: new Map(read.rows.map((p) => [p.id, p])), covers: read.covers };
}

/**
 * Whom `assignments` reach: the learners in the teams and groups they name,
 * and the members of the organisation, read here unless the caller has them.
 * `ids`: these learners only.
 */
async function loadReached(
  svc: AnyClient,
  orgId: string,
  assignments: PathAssignment[],
  opts: { room: Room; ids?: string[]; members?: { has: (userId: string) => boolean } }
) {
  type Row = { user_id: string; team_id?: string; group_id?: string };
  const inside = new Set<string>();
  const covers: Covers[] = [];
  let members = opts.members ?? { has: () => false };
  if (!opts.members && assignments.some((a) => a.assignee_type === "org")) {
    const read = await readOf<{ user_id: string }>(opts.room, byUser, true, opts.ids, (only, from, to, counted) =>
      only(svc.from("organization_members").select("user_id", counted).eq("organization_id", orgId)).order("user_id").range(from, to)
    );
    if (!read.ok) return read;
    covers.push(read.covers);
    members = new Set(read.rows.map(byUser));
  }
  const named = (key: "team_id" | "group_id") => [...new Set(assignments.map((a) => a[key]).filter((x): x is string => !!x))].sort();
  for (const [key, relation, columns, organisation] of [
    ["team_id", "team_members", "team_id, user_id, teams!inner(organization_id)", "teams.organization_id"],
    ["group_id", "v_group_members_expanded", "group_id, user_id", "organization_id"],
  ] as const) {
    const those = named(key);
    if (those.length === 0) continue;
    const read = await readOf<Row>(opts.room, byUser, false, opts.ids, (only, from, to, counted) => {
      const q = only(svc.from(relation).select(columns, counted).eq(organisation, orgId));
      // A longer list than one request carries: every team of the organisation, and the lookup below picks.
      return (those.length > IDS_A_READ ? q : q.in(key, those)).order("user_id").order(key).range(from, to);
    });
    if (!read.ok) return read;
    covers.push(read.covers);
    for (const r of read.rows) inside.add(`${r[key]}|${r.user_id}`);
  }
  return {
    ok: true as const,
    covers: ((id) => covers.every((c) => c(id))) as Covers,
    /** How `userId` is reached by `those` of the assignments. */
    via: (those: PathAssignment[], userId: string): ViaKind[] => {
      const reached = those.filter((a) =>
        a.assignee_type === "user" ? a.user_id === userId : a.assignee_type === "org" ? members.has(userId) : inside.has(`${a.team_id ?? a.group_id}|${userId}`)
      );
      return VIA_ORDER.filter((k) => reached.some((a) => a.assignee_type === k));
    },
  };
}

export type LearnerSource = { via: ViaKind[]; employee_id: string | null };

/**
 * The members of the organisation with their employee ids: `ids` only, or
 * enough of them for `learners`. An organisation can be far larger than a
 * path: when its first page is not all, the rest is read for the learners
 * only where that takes fewer requests.
 */
async function loadMembers(svc: AnyClient, orgId: string, opts: { room: Room; ids?: string[]; learners: string[] }) {
  const read = (room: Room, ids?: string[]) =>
    readOf<{ user_id: string; employee_id: string | null }>(room, byUser, true, ids, (only, from, to, counted) =>
      only(svc.from("organization_members").select("user_id, employee_id", counted).eq("organization_id", orgId)).order("user_id").range(from, to)
    );
  if (opts.ids) return read(opts.room, opts.ids);
  const first = await read(atMost(opts.room, 1));
  if (!first.ok || !first.cut) return first;
  const whole = first.total === null ? Infinity : Math.floor(first.total / PAGE) + 1;
  return read(opts.room, Math.ceil(opts.learners.length / IDS_A_READ) < whole ? opts.learners : undefined);
}

/**
 * How each of `learners` is reached by the path's `assignments`, and their
 * employee id. `ids`: these of them only.
 */
export async function loadPathSources(
  svc: AnyClient,
  orgId: string,
  assignments: PathAssignment[],
  opts: { room: Room; ids?: string[]; learners: string[] }
): Promise<{ ok: true; of: (userId: string) => LearnerSource; covers: Covers } | ReportFailure> {
  const members = await loadMembers(svc, orgId, opts);
  if (!members.ok) return members;
  const employeeIds = new Map(members.rows.map((m) => [m.user_id, m.employee_id]));
  const reached = await loadReached(svc, orgId, assignments, { ...opts, members: employeeIds });
  if (!reached.ok) return reached;
  return {
    ok: true,
    of: (id) => ({ via: reached.via(assignments, id), employee_id: employeeIds.get(id) ?? null }),
    covers: (id) => members.covers(id) && reached.covers(id),
  };
}

export type EnrolledLearner = {
  path_id: string;
  user_id: string;
  via: ViaKind[];
  /** A stored completion of the path exists. */
  completed: boolean;
  /** The courses with a stored step fact in this path, whether or not they are a step today. */
  done: Set<string>;
};

/**
 * The learners of every path of an organisation, for the paths page: the
 * enrolments, the stored completions and the stored step facts. Three plain
 * reads, because v_path_progress of a whole organisation is too slow a read
 * for a page.
 *
 * A step can be done by the path rule and have no stored fact, so this page
 * may show FEWER steps done than the path's own report, never more; the exact
 * figures are on that report. It lasts in three cases:
 *   1. a pass rule was relaxed after the learner finished the step without a
 *      pass: the fact is written at their next official completion in the path
 *      (0107 sections 6j and 6q), which may never come;
 *   2. the step was finished before migration 0107;
 *   3. the step was finished while the learner was not enrolled in the path,
 *      and they were enrolled again later.
 *
 * `assignments`: those that count (ownAssignments); a learner whom none of them
 * reaches is left out. `members`: who is in the organisation today;
 * `stepsEach`: how many steps a path has, about, which shares out the room.
 * `cutPaths`: the paths that may have more learners than were read; `total`:
 * at most how many learners any of them has, null when that is not known.
 */
export async function loadEnrolledOfPaths(
  svc: AnyClient,
  orgId: string,
  paths: { ids: string[]; assignments: PathAssignment[]; members: Set<string>; stepsEach: number },
  room: Room
): Promise<{ ok: true; learners: EnrolledLearner[]; cutPaths: Set<string>; total: number | null } | ReportFailure> {
  type Pair = { path_id: string; user_id: string };
  const pair = (r: Pair) => `${r.path_id}|${r.user_id}`;
  if (paths.ids.length === 0) return { ok: true, learners: [], cutPaths: new Set(), total: 0 };
  const sources = await loadReached(svc, orgId, paths.assignments, { room: keeping(room, 3), members: paths.members });
  if (!sources.ok) return sources;
  const pages = evenPages(room.left, 2, paths.stepsEach);
  const completions = await readRows<Pair>(atMost(keeping(room, 2), pages), pair, true, (from, to, counted) =>
    svc.from("learning_path_completions").select("path_id, user_id", counted).eq("organization_id", orgId).order("path_id").order("user_id").range(from, to)
  );
  if (!completions.ok) return completions;
  const enrolled = await readOf<Pair>(atMost(keeping(room, 1), pages), pair, true, paths.ids, (only, from, to, counted) =>
    only(svc.from("v_path_enrollments_expanded").select("path_id, user_id", counted)).order("path_id").order("user_id").range(from, to),
    "path_id"
  );
  if (!enrolled.ok) return enrolled;
  const facts = await readRows<Pair & { course_id: string }>(room, pair, false, (from, to, counted) =>
    svc
      .from("learning_path_step_completions")
      .select("path_id, user_id, course_id", counted)
      .eq("organization_id", orgId)
      .order("path_id")
      .order("user_id")
      .order("course_id")
      .range(from, to)
  );
  if (!facts.ok) return facts;

  const completed = new Set(completions.rows.map(pair));
  const done = new Map<string, Set<string>>();
  for (const f of facts.rows) done.set(pair(f), (done.get(pair(f)) ?? new Set()).add(f.course_id));
  const assignmentsOf = new Map(paths.ids.map((id) => [id, paths.assignments.filter((a) => a.path_id === id)]));
  const covers = (r: Pair) => sources.covers(r.user_id) && [completions, enrolled, facts].every((x) => x.covers(pair(r)));
  return {
    ok: true,
    learners: enrolled.rows.filter(covers).flatMap((r) => {
      const via = sources.via(assignmentsOf.get(r.path_id) ?? [], r.user_id);
      return via.length > 0 ? [{ ...r, via, completed: completed.has(pair(r)), done: done.get(pair(r)) ?? new Set<string>() }] : [];
    }),
    cutPaths: new Set(paths.ids.filter((id) => !covers({ path_id: id, user_id: LAST }))),
    total: enrolled.total,
  };
}
