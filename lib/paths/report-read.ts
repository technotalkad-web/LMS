/**
 * The admin's reports of learning paths (ADR 0024 steps 43, 44 and 49): the
 * path's Reports page, its Learners page, the learners CSV and the enrolled
 * learners on the paths page read here and nowhere else, so a read that must
 * change changes once.
 *
 *   loadPathReport()      the learners of one path with their status and steps:
 *                         what v_path_progress answers, from cheaper reads. No
 *                         status and no "done" comes from an attempt row.
 *   loadPathActivity()    what a learner did last in the path, from the
 *                         attempts of the path's own context: a date, and for
 *                         the CSV the progress the newest attempt on a step
 *                         reports. Both are shown and decide nothing.
 *   loadPathSources()     how each learner is reached, and the employee id.
 *   loadPeople()          names and addresses.
 *   loadEnrolledOfPaths() every path of an organisation at once, from stored
 *                         rows only (see there for what that leaves out).
 *
 * The caller checks the role and finds the path in the organisation with its
 * own client first, then passes a service client. Every read names the
 * organisation, or ids that came from rows of the organisation.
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
/** The words over a list that was cut at `n` learners. */
export const reportCutText = (n: number) =>
  `Showing the first ${n.toLocaleString("en-US")} learners. Download the CSV for all of them.`;

export type ReportFailure = { ok: false; missing: boolean; code: string };
/** What a person reads for a failure. */
export const reportFailureText = (f: ReportFailure) => (f.missing ? REPORT_NEEDS_UPDATE : REPORT_UNREADABLE);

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

export type PathReportStatus = PathStatus;
/** `completed`: a stored completion exists; it stays true while a granted retake runs (status then says in_progress). */
export type PathReportLearner = PathRollup & { user_id: string };
export type PathReportStep = Pick<
  PathStepStatus,
  "course_id" | "step_number" | "done" | "failed" | "retake_live" | "open_attempt" | "latest_result"
> & { user_id: string; latest_score: number | string | null };

const PAGE = 1000;
/** The house rule (lib/db/chunked.ts): at most 150 ids in one list. */
export const IDS_A_READ = 150;

type Answer = { data: unknown; error: PgError; count?: number | null };
type Counted = { count: "exact" } | undefined;
type Covers = (key: string) => boolean;
type Read<T> = { ok: true; rows: T[]; cut: boolean; covers: Covers };
const failed = (code: string, missing = false): ReportFailure => ({ ok: false, missing, code });

async function ask(room: Room, relation: string, q: () => PromiseLike<Answer>): Promise<Answer | ReportFailure> {
  room.left -= 1;
  let a: Answer;
  try {
    a = await q();
  } catch {
    return failed("thrown");
  }
  if (a.error) return failed(a.error.code || "error", isMissingRelation(a.error, relation));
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
  relation: string,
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
      return { ok: true, rows: rows.filter((r) => covers(keyOf(r))), cut: true, covers };
    }
    const a = await ask(room, relation, () => page(from, from + PAGE - 1, from === 0 ? { count: "exact" } : undefined));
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
      return total !== null && total !== rows.length ? failed("rows_cut") : { ok: true, rows, cut: false, covers: () => true };
    }
  }
}

const byUser = (r: { user_id: string }) => r.user_id;

/** readRows for `ids` only, 150 at a time, or for everybody when there is no list. `page` is ordered by the learner first. */
async function readOf<T>(
  room: Room,
  relation: string,
  keyOf: (row: T) => string,
  single: boolean,
  ids: string[] | undefined,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page: (only: (q: any) => any, from: number, to: number, counted: Counted) => PromiseLike<Answer>,
  idColumn = "user_id"
): Promise<Read<T> | ReportFailure> {
  if (!ids) return readRows(room, relation, keyOf, single, (from, to, counted) => page((q) => q, from, to, counted));
  const rows: T[] = [];
  for (const part of chunk([...new Set(ids)].sort(), IDS_A_READ)) {
    const read = await readRows<T>(room, relation, keyOf, single, (from, to, counted) => page((q) => q.in(idColumn, part), from, to, counted));
    if (!read.ok) return read;
    rows.push(...read.rows);
    if (read.cut) return { ...read, rows, covers: (key) => key < part[0] || read.covers(key) };
  }
  return { ok: true, rows, cut: false, covers: () => true };
}

export type PathStepTitle = { course_id: string; step_number: number; title: string };

/** The steps of one path in order, with the course titles, read by the caller's client. */
export async function loadPathStepTitles(
  client: AnyClient,
  pathId: string
): Promise<{ ok: true; steps: PathStepTitle[] } | ReportFailure> {
  type Row = { course_id: string; step_number: number; courses: { title: string } | Array<{ title: string }> | null };
  const a = await ask({ left: 1 }, "learning_path_courses", () =>
    client.from("learning_path_courses").select("course_id, step_number, courses(title)").eq("path_id", pathId).order("step_number", { ascending: true })
  );
  if ("ok" in a) return a;
  if (!Array.isArray(a.data)) return failed("empty_answer");
  const steps = (a.data as Row[]).map((s) => ({
    course_id: s.course_id,
    step_number: s.step_number,
    title: (Array.isArray(s.courses) ? s.courses[0] : s.courses)?.title ?? "Untitled",
  }));
  return { ok: true, steps };
}

export type PathReport = {
  ok: true;
  /** In the order of their ids. */
  learners: PathReportLearner[];
  /** The learners' steps, in the same order. */
  steps: PathReportStep[];
  /** The path has more learners than `learners` holds. */
  cut: boolean;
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
 */
export async function loadPathReport(
  svc: AnyClient,
  orgId: string,
  pathId: string,
  opts: { room: Room; keep: number; steps: PathStepTitle[] }
): Promise<PathReport | ReportFailure> {
  type Learner = { user_id: string };
  const { room, keep } = opts;
  const enrolled = await readRows<Learner>(keeping(room, keep + 3), "v_path_enrollments_expanded", byUser, true, (from, to, counted) =>
    svc.from("v_path_enrollments_expanded").select("user_id", counted).eq("path_id", pathId).order("user_id").range(from, to)
  );
  if (!enrolled.ok) return enrolled;
  const completions = await readRows<Learner>(keeping(room, keep + 2), "learning_path_completions", byUser, true, (from, to, counted) =>
    svc.from("learning_path_completions").select("user_id", counted).eq("organization_id", orgId).eq("path_id", pathId).order("user_id").range(from, to)
  );
  if (!completions.ok) return completions;
  const unscored = await readRows<Learner & { course_id: string }>(keeping(room, keep + 1), "v_context_attempt_summary", byUser, false, (from, to, counted) =>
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
  const steps = await readRows<PathReportStep>(keeping(room, keep), "v_path_step_status", byUser, false, (from, to) =>
    svc
      .from("v_path_step_status")
      .select("user_id, course_id, step_number, done, failed, retake_live, open_attempt, latest_result, latest_score")
      .eq("organization_id", orgId)
      .eq("path_id", pathId)
      .order("user_id")
      .order("step_number")
      .order("course_id")
      .range(from, to)
  );
  if (!steps.ok) return steps;

  const all = [enrolled, completions, unscored, steps];
  const covers: Covers = (id) => all.every((r) => r.covers(id));
  const completed = new Set(completions.rows.map(byUser));
  const started = new Set(unscored.rows.map((r) => `${r.user_id}|${r.course_id}`));
  const stepsOf = new Map<string, PathReportStep[]>();
  for (const s of steps.rows) {
    const mine = stepsOf.get(s.user_id);
    if (mine) mine.push(s);
    else stepsOf.set(s.user_id, [s]);
  }
  const report: PathReport = { ok: true, learners: [], steps: [], cut: all.some((r) => r.cut) };
  for (const { user_id } of enrolled.rows.filter((l) => covers(l.user_id))) {
    const mine = stepsOf.get(user_id) ?? [];
    if (mine.length !== opts.steps.length) return failed("reads_disagree");
    const live = mine.some((s) => s.latest_result !== null || started.has(`${user_id}|${s.course_id}`));
    report.learners.push({ user_id, ...pathRollup(mine, { completed: completed.has(user_id), live }) });
    report.steps.push(...mine);
  }
  return report;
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
  const read = await readOf<Row>(opts.room, "course_attempts", byUser, false, opts.ids, (only, from, to, counted) =>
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
  const read = await readOf<Person & { id: string }>(room, "profiles", (p) => p.id, true, ids, (only, from, to, counted) =>
    only(svc.from("profiles").select("id, email, first_name, last_name", counted)).order("id").range(from, to),
    "id"
  );
  if (!read.ok) return read;
  return { ok: true, byId: new Map(read.rows.map((p) => [p.id, p])), covers: read.covers };
}

export type ViaKind = "user" | "team" | "org" | "group";
export const VIA_LABELS: Record<ViaKind, string> = { user: "Direct", team: "Team", org: "Org-wide", group: "Custom Group" };
const VIA_ORDER: ViaKind[] = ["user", "team", "org", "group"];
export type PathAssignment = { path_id: string; assignee_type: ViaKind; user_id: string | null; team_id: string | null; group_id?: string | null };

/** The teams and groups `assignments` name, with the learners in them; `ids`: these learners only. */
async function loadReached(svc: AnyClient, orgId: string, assignments: PathAssignment[], opts: { room: Room; ids?: string[] }) {
  type Row = { user_id: string; team_id?: string; group_id?: string };
  const inside = new Set<string>();
  const covers: Covers[] = [];
  const named = (key: "team_id" | "group_id") => [...new Set(assignments.map((a) => a[key]).filter((x): x is string => !!x))].sort();
  for (const [key, relation, columns, organisation] of [
    ["team_id", "team_members", "team_id, user_id, teams!inner(organization_id)", "teams.organization_id"],
    ["group_id", "v_group_members_expanded", "group_id, user_id", "organization_id"],
  ] as const) {
    const those = named(key);
    if (those.length === 0) continue;
    const read = await readOf<Row>(opts.room, relation, byUser, false, opts.ids, (only, from, to, counted) => {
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
    /** How `userId` is reached by these assignments; `member`: they are in the organisation today. */
    via: (those: PathAssignment[], userId: string, member: boolean): ViaKind[] => {
      const reached = those.filter((a) =>
        a.assignee_type === "user" ? a.user_id === userId : a.assignee_type === "org" ? member : inside.has(`${a.team_id ?? a.group_id}|${userId}`)
      );
      return VIA_ORDER.filter((k) => reached.some((a) => a.assignee_type === k));
    },
  };
}

export type LearnerSource = { via: ViaKind[]; employee_id: string | null };

/** How each learner of one path is reached, and their employee id. `ids`: these learners only. */
export async function loadPathSources(
  svc: AnyClient,
  orgId: string,
  pathId: string,
  opts: { room: Room; ids?: string[] }
): Promise<{ ok: true; of: (userId: string) => LearnerSource; covers: Covers } | ReportFailure> {
  const assignments = await readRows<PathAssignment & { id: string }>(opts.room, "learning_path_assignments", (a) => a.id, true, (from, to, counted) =>
    svc
      .from("learning_path_assignments")
      .select("id, path_id, assignee_type, user_id, team_id, group_id", counted)
      .eq("organization_id", orgId)
      .eq("path_id", pathId)
      .order("id")
      .range(from, to)
  );
  if (!assignments.ok) return assignments;
  if (assignments.cut) return failed("no_room");
  const members = await readOf<{ user_id: string; employee_id: string | null }>(opts.room, "organization_members", byUser, true, opts.ids, (only, from, to, counted) =>
    only(svc.from("organization_members").select("user_id, employee_id", counted).eq("organization_id", orgId)).order("user_id").range(from, to)
  );
  if (!members.ok) return members;
  const reached = await loadReached(svc, orgId, assignments.rows, opts);
  if (!reached.ok) return reached;
  const employeeIds = new Map(members.rows.map((m) => [m.user_id, m.employee_id]));
  return {
    ok: true,
    of: (id) => ({ via: reached.via(assignments.rows, id, employeeIds.has(id)), employee_id: employeeIds.get(id) ?? null }),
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
 * `members`: who is in the organisation today. `cutPaths`: the paths that may
 * have more learners than were read.
 */
export async function loadEnrolledOfPaths(
  svc: AnyClient,
  orgId: string,
  paths: { ids: string[]; assignments: PathAssignment[]; members: Set<string> },
  room: Room
): Promise<{ ok: true; learners: EnrolledLearner[]; cutPaths: Set<string> } | ReportFailure> {
  type Pair = { path_id: string; user_id: string };
  const pair = (r: Pair) => `${r.path_id}|${r.user_id}`;
  if (paths.ids.length === 0) return { ok: true, learners: [], cutPaths: new Set() };
  const sources = await loadReached(svc, orgId, paths.assignments, { room: keeping(room, 3) });
  if (!sources.ok) return sources;
  const completions = await readRows<Pair>(keeping(room, 2), "learning_path_completions", pair, true, (from, to, counted) =>
    svc.from("learning_path_completions").select("path_id, user_id", counted).eq("organization_id", orgId).order("path_id").order("user_id").range(from, to)
  );
  if (!completions.ok) return completions;
  const enrolled = await readOf<Pair>(keeping(room, 1), "v_path_enrollments_expanded", pair, true, paths.ids, (only, from, to, counted) =>
    only(svc.from("v_path_enrollments_expanded").select("path_id, user_id", counted)).order("path_id").order("user_id").range(from, to),
    "path_id"
  );
  if (!enrolled.ok) return enrolled;
  const facts = await readRows<Pair & { course_id: string }>(room, "learning_path_step_completions", pair, false, (from, to, counted) =>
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
    learners: enrolled.rows.filter(covers).map((r) => ({
      ...r,
      via: sources.via(assignmentsOf.get(r.path_id) ?? [], r.user_id, paths.members.has(r.user_id)),
      completed: completed.has(pair(r)),
      done: done.get(pair(r)) ?? new Set(),
    })),
    // "~" sorts after every id: the last learner a path could have.
    cutPaths: new Set(paths.ids.filter((id) => !covers({ path_id: id, user_id: "~" }))),
  };
}
