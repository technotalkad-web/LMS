/**
 * Every read of Preview data. Two kinds of reader use it: the delete routes
 * (ADR 0024 steps 40, 82 and 85: what a product or a language still holds
 * before it is deleted) and Preview Reports (steps 84 and 99; the second half
 * of this file). lib/preview/ is the only
 * place beside the launch page and lib/alds/launch.ts that names
 * `preview_kind` (step 62). This file imports nothing from purge.ts and
 * deletes nothing (step 81).
 *
 * "By-role" is a row the 0107 paste labelled `legacy_role`: an earlier staff
 * attempt, kept for good (step 82). No purge selects it.
 *
 * Callers pass a service-role client, after their own check of the caller's
 * role. For the delete routes every failed read throws: a delete never goes on
 * over a count that was not read. Preview Reports' readers never throw: each
 * answers `unavailable` on a database without 0107 and `failed` when it could
 * not be read, so that neither is shown as an empty list. Each names the
 * organisation, because row security does not stand behind the service role.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { countLearnerAttempts } from "@/lib/courses/learner-history";
import { extractInteractionsFromCmi } from "@/lib/interactions/extract-cmi";
import { extractInteractionsFromXapi } from "@/lib/interactions/extract-xapi";
import type { Interaction } from "@/lib/interactions/types";
import { isMissingColumn, isMissingRelation, type PgError } from "@/lib/scoring/attempt-kind";
import { contextKeyOf, contextResult } from "@/lib/scoring/context";
import { DEFAULT_POLICY } from "@/lib/scoring/policy";
import type { CmiData } from "@/lib/scorm/types";
import type { XapiStatement } from "@/lib/xapi/types";

type CountAnswer = { count: number | null; error: PgError };

/**
 * The exact count of a read, or 0 on a database without `preview_kind` (0107):
 * no row carries a kind there, and the counts beside this one hold every row.
 */
function kindCount({ count, error }: CountAnswer): number {
  if (isMissingColumn(error, "preview_kind")) return 0;
  return exactCount({ count, error });
}
function exactCount({ count, error }: CountAnswer): number {
  if (error) throw new Error(`preview counts: attempts read failed: ${error.message ?? error.code ?? "unknown"}`);
  if (typeof count !== "number") throw new Error("preview counts: attempts read answered no count");
  return count;
}

/** The attempts that carry a Learning Path's tag, and how many of them are by-role rows. */
export type PathAttempts = { tagged: number; byRole: number };

/**
 * Every attempt with the path's tag blocks the path's delete, a by-role row
 * included: its key refuses the delete and no purge selects it (step 85). A
 * Preview of the new kinds never carries the tag (step 6).
 */
export async function countPathAttempts(svc: SupabaseClient, pathId: string): Promise<PathAttempts> {
  // A one-row page, not a HEAD request: a HEAD answer carries no error text.
  const tagged = exactCount(await svc.from("course_attempts").select("id", { count: "exact" }).eq("learning_path_id", pathId).limit(1));
  if (tagged === 0) return { tagged, byRole: 0 };
  const byRole = kindCount(
    await svc.from("course_attempts").select("id", { count: "exact" }).eq("learning_path_id", pathId).eq("preview_kind", "legacy_role").limit(1)
  );
  return { tagged, byRole };
}

/** A course, or one language of it, through its versions. */
type VersionScope = { column: "course_id" | "package_id"; id: string };

/** Every attempt on the scope's versions, whatever its context. */
const onVersions = (svc: SupabaseClient, scope: VersionScope) =>
  svc.from("course_attempts").select("id, course_versions!inner(id)", { count: "exact" }).eq(`course_versions.${scope.column}`, scope.id);

async function countByRole(svc: SupabaseClient, scope: VersionScope): Promise<number> {
  return kindCount(await onVersions(svc, scope).eq("preview_kind", "legacy_role").limit(1));
}

/** The by-role rows of a course. They refuse its delete (step 85), as its other attempts do. */
export function countKeptOnCourse(svc: SupabaseClient, courseId: string): Promise<number> {
  return countByRole(svc, { column: "course_id", id: courseId });
}

/** Which attempts refuse a language's delete, and how many; null when it has none. */
export type LanguageHeld = { by: "learner" | "by-role" | "preview"; count: number } | null;

/**
 * What a language still holds, in the order the route answers (step 85): real
 * attempts, then by-role rows, then whatever is left, which is Previews. The
 * last count names no kind, so no attempt of any kind goes unseen. On a
 * database without 0107 the first count holds every attempt, as before.
 */
export async function languageHeld(svc: SupabaseClient, packageId: string, versionIds: string[]): Promise<LanguageHeld> {
  const learner = await countLearnerAttempts(svc, versionIds);
  if (learner > 0) return { by: "learner", count: learner };
  const scope: VersionScope = { column: "package_id", id: packageId };
  const byRole = await countByRole(svc, scope);
  if (byRole > 0) return { by: "by-role", count: byRole };
  const left = exactCount(await onVersions(svc, scope).limit(1));
  return left > 0 ? { by: "preview", count: left } : null;
}

// ---------------------------------------------------------------------------
// Preview Reports (steps 84 and 99), the course part.
// ---------------------------------------------------------------------------

/** What a report read answers. `unavailable`: this database does not have 0107. `failed`: the read did not work. */
export type PreviewRead<T> = ({ state: "ok" } & T) | { state: "unavailable" } | { state: "failed" };
type ReadStop = { state: "unavailable" } | { state: "failed" };

/** The kinds a delete can reach (step 81). An earlier staff attempt is none of them. */
const DELETABLE_KINDS = ["course", "path_run", "journey_run"];
export const PREVIEWS_PER_PAGE = 25;
export const KEPT_PER_PAGE = 25;
/** A history row carries its deleted ids for the download, so a page holds few of them. */
export const DELETIONS_PER_PAGE = 10;
/** The newest previews the delete page's lists of testers and courses are made from: one read. */
export const CHOICE_ROWS = 1000;
/** The answers one preview's page shows: one read. */
export const ANSWERS_SHOWN = 500;

const COURSE_OF = "course_versions!inner(course_id, version_number, manifest_type, courses!course_versions_course_id_fkey(title, pass_required))";
const REPORT_COLUMNS =
  `id, user_id, course_version_id, status, completion_status, success_status, score, started_at, completed_at, last_activity_at, ${COURSE_OF}`;

type CourseEmbed = { title: string | null; pass_required?: boolean | null };
type VersionEmbed = { course_id: string; version_number: number; manifest_type: string; courses: CourseEmbed | CourseEmbed[] | null };
type ReportRow = {
  id: string;
  user_id: string;
  course_version_id: string;
  status: "in_progress" | "completed" | "failed" | "passed" | "abandoned";
  completion_status: "in_progress" | "completed";
  success_status: "unknown" | "passed" | "failed";
  score: number | string | null;
  started_at: string;
  completed_at: string | null;
  last_activity_at: string | null;
  cmi_data?: CmiData | null;
  course_versions: VersionEmbed | VersionEmbed[];
};
const one = <T>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

/** One course preview, as the reports show it. */
export type CoursePreview = {
  id: string;
  userId: string;
  courseId: string;
  courseTitle: string;
  version: number;
  startedAt: string;
  /** The last activity the attempt recorded, else its end or its start. */
  lastActivityAt: string;
  /** `closed`: a newer launch or a restart ended it before it was finished. */
  progress: "in_progress" | "completed" | "closed";
  result: "passed" | "failed" | null;
  /** 0 to 1. */
  score: number | null;
  /** From the start to the end; null while it is open. */
  seconds: number | null;
  /** Whether the course asks for a pass. */
  passRequired: boolean;
  /** Whether this preview would finish the course under that rule; null while it is open or when it was closed. */
  meetsRule: boolean | null;
};

/**
 * A preview judged by the one official rule (step 84, "Scoring"), on its own:
 * each preview is its own try-out, so an earlier one never decides a later
 * one. This file is the only caller of contextResult with a preview key.
 */
function previewOf(r: ReportRow): CoursePreview {
  const version = one(r.course_versions)!;
  const course = one(version.courses);
  const passRequired = course?.pass_required === true;
  const score = r.score === null ? null : Number(r.score);
  const key = contextKeyOf({ kind: "preview" });
  const judged = contextResult({
    key,
    attempts: [
      {
        id: r.id,
        course_version_id: r.course_version_id,
        context_kind: "preview",
        context_key: key,
        status: r.status,
        completion_status: r.completion_status,
        success_status: r.success_status,
        score,
        started_at: r.started_at,
        completed_at: r.completed_at,
        is_revision: false,
        learning_path_id: null,
        journey_enrollment_id: null,
        journey_day: null,
        journey_day_id: null,
        journey_version_id: null,
      },
    ],
    grants: [],
    policy: DEFAULT_POLICY,
    passRequired,
    now: new Date().toISOString(),
  });
  const progress = r.completion_status === "completed" ? "completed" : r.status === "abandoned" ? "closed" : "in_progress";
  const ms = r.completed_at ? Date.parse(r.completed_at) - Date.parse(r.started_at) : NaN;
  return {
    id: r.id,
    userId: r.user_id,
    courseId: version.course_id,
    courseTitle: course?.title ?? "Untitled course",
    version: version.version_number,
    startedAt: r.started_at,
    lastActivityAt: r.last_activity_at ?? r.completed_at ?? r.started_at,
    progress,
    result: r.success_status === "unknown" ? null : r.success_status,
    score,
    seconds: Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : null,
    passRequired,
    meetsRule: judged.stored ? judged.done : null,
  };
}

/** A read that did not answer rows. Only a missing column or table of 0107 is "not available here". */
function stopOf(what: string, error: PgError): ReadStop {
  if (isMissingColumn(error, "context_kind") || isMissingColumn(error, "preview_kind") || isMissingRelation(error, "preview_purge_log")) {
    return { state: "unavailable" };
  }
  console.warn("[preview] report read failed:", what, error?.code ?? "no rows");
  return { state: "failed" };
}
/** Runs a reader; anything it throws is a failed read. */
async function strictly<T>(what: string, read: () => Promise<PreviewRead<T>>): Promise<PreviewRead<T>> {
  try {
    return await read();
  } catch (e) {
    console.warn("[preview] report read failed:", what, e instanceof Error ? e.name : "unknown");
    return { state: "failed" };
  }
}

type PageAnswer = { data: unknown; count: number | null; error: PgError };
/**
 * One page of a list with its full count. A page past the end (PGRST103: rows
 * were deleted since the link was made) reads the first page instead.
 */
async function pageOf<R>(
  what: string,
  page: number,
  size: number,
  read: (from: number, to: number) => PromiseLike<PageAnswer>
): Promise<PreviewRead<{ rows: R[]; total: number; page: number }>> {
  let at = page;
  let res = await read((at - 1) * size, at * size - 1);
  if (at > 1 && (res.error?.code === "PGRST103" || (!res.error && Array.isArray(res.data) && res.data.length === 0))) {
    at = 1;
    res = await read(0, size - 1);
  }
  if (res.error || !Array.isArray(res.data) || typeof res.count !== "number") return stopOf(what, res.error);
  return { state: "ok", rows: res.data as R[], total: res.count, page: at };
}

/** The course previews of an organisation, newest first, all testers' (reading R9), one page. */
export function listCoursePreviews(
  svc: SupabaseClient,
  orgId: string,
  opts: { page: number; courseId?: string | null; userId?: string | null }
): Promise<PreviewRead<{ previews: CoursePreview[]; total: number; page: number }>> {
  return strictly("list", async () => {
    const res = await pageOf<ReportRow>("list", opts.page, PREVIEWS_PER_PAGE, (from, to) => {
      let q = svc
        .from("course_attempts")
        .select(REPORT_COLUMNS, { count: "exact" })
        .eq("organization_id", orgId)
        .eq("context_kind", "preview")
        .eq("preview_kind", "course");
      if (opts.courseId) q = q.eq("course_versions.course_id", opts.courseId);
      if (opts.userId) q = q.eq("user_id", opts.userId);
      return q.order("started_at", { ascending: false }).order("id").range(from, to);
    });
    return res.state === "ok" ? { state: "ok", previews: res.rows.map(previewOf), total: res.total, page: res.page } : res;
  });
}

export type PreviewDetail = {
  preview: CoursePreview;
  /** The statements stored; null for a SCORM course, which sends none. */
  statements: number | null;
  /** The answers stored, and the first of them in order. */
  answerCount: number;
  answers: Interaction[];
};

/** One course preview with what it stored; `preview` null when the organisation has no such course preview. */
export function readCoursePreview(
  svc: SupabaseClient,
  orgId: string,
  attemptId: string
): Promise<PreviewRead<{ detail: PreviewDetail | null }>> {
  return strictly("one preview", async () => {
    const { data, error } = await svc
      .from("course_attempts")
      .select(`${REPORT_COLUMNS}, cmi_data`)
      .eq("id", attemptId)
      .eq("organization_id", orgId)
      .eq("context_kind", "preview")
      .eq("preview_kind", "course")
      .limit(1);
    if (error || !Array.isArray(data)) return stopOf("one preview", error);
    const row = (data as unknown as ReportRow[])[0];
    if (!row) return { state: "ok", detail: null };
    const preview = previewOf(row);
    if (one(row.course_versions)!.manifest_type === "scorm12") {
      const answers = extractInteractionsFromCmi(row.cmi_data ?? {});
      return { state: "ok", detail: { preview, statements: null, answerCount: answers.length, answers: answers.slice(0, ANSWERS_SHOWN) } };
    }
    // xapi_statements has no organisation column: it is named on the attempt.
    const stored = (columns: string) =>
      svc
        .from("xapi_statements")
        .select(`${columns}, course_attempts!inner(organization_id)`, { count: "exact" })
        .eq("attempt_id", attemptId)
        .eq("course_attempts.organization_id", orgId);
    const [all, answered] = await Promise.all([
      stored("id").limit(1),
      stored("raw")
        .not("raw->object->definition->>interactionType", "is", null)
        .order("stored", { ascending: true })
        .order("id", { ascending: true })
        .limit(ANSWERS_SHOWN),
    ]);
    if (all.error || typeof all.count !== "number") return stopOf("statements", all.error);
    if (answered.error || typeof answered.count !== "number" || !Array.isArray(answered.data)) return stopOf("answers", answered.error);
    const raw = (answered.data as unknown as Array<{ raw: XapiStatement }>).map((s) => s.raw);
    return { state: "ok", detail: { preview, statements: all.count, answerCount: answered.count, answers: extractInteractionsFromXapi(raw) } };
  });
}

/** What the delete page offers: the testers and the courses that have previews, and the organisation's totals. */
export type PreviewChoices = {
  total: number;
  oldestAt: string | null;
  /** True when there are more previews than the lists were made from. */
  more: boolean;
  testers: Array<{ userId: string; count: number }>;
  courses: Array<{ courseId: string; title: string; count: number }>;
};

/** The previews a delete can reach, counted and grouped. */
export function readPreviewChoices(svc: SupabaseClient, orgId: string): Promise<PreviewRead<PreviewChoices>> {
  return strictly("choices", async () => {
    const deletable = (ascending: boolean, limit: number) =>
      svc
        .from("course_attempts")
        .select("id, user_id, started_at, course_versions!inner(course_id, courses!course_versions_course_id_fkey(title))", { count: "exact" })
        .eq("organization_id", orgId)
        .eq("context_kind", "preview")
        .in("preview_kind", DELETABLE_KINDS)
        .order("started_at", { ascending })
        .order("id")
        .limit(limit);
    const [newest, oldest] = await Promise.all([deletable(false, CHOICE_ROWS), deletable(true, 1)]);
    if (newest.error || !Array.isArray(newest.data) || typeof newest.count !== "number") return stopOf("choices", newest.error);
    if (oldest.error || !Array.isArray(oldest.data)) return stopOf("oldest", oldest.error);
    const rows = newest.data as unknown as Array<{ user_id: string; started_at: string; course_versions: VersionEmbed | VersionEmbed[] }>;
    const testers = new Map<string, number>();
    const courses = new Map<string, { title: string; count: number }>();
    for (const r of rows) {
      testers.set(r.user_id, (testers.get(r.user_id) ?? 0) + 1);
      const v = one(r.course_versions)!;
      courses.set(v.course_id, { title: one(v.courses)?.title ?? "Untitled course", count: (courses.get(v.course_id)?.count ?? 0) + 1 });
    }
    return {
      state: "ok",
      total: newest.count,
      oldestAt: (oldest.data as unknown as Array<{ started_at: string }>)[0]?.started_at ?? null,
      more: newest.count > rows.length,
      testers: [...testers].map(([userId, count]) => ({ userId, count })),
      courses: [...courses].map(([courseId, c]) => ({ courseId, ...c })).sort((a, b) => a.title.localeCompare(b.title)),
    };
  });
}

/** An earlier staff attempt (step 82): kept for good. No score, as it may be real work. */
export type KeptAttempt = { id: string; userId: string; courseTitle: string; startedAt: string };

/** The earlier staff attempts, newest first, one page. Nothing that deletes reads this list. */
export function listKeptStaffAttempts(
  svc: SupabaseClient,
  orgId: string,
  page: number
): Promise<PreviewRead<{ attempts: KeptAttempt[]; total: number; page: number }>> {
  return strictly("kept attempts", async () => {
    const res = await pageOf<ReportRow>("kept attempts", page, KEPT_PER_PAGE, (from, to) =>
      svc
        .from("course_attempts")
        .select("id, user_id, started_at, course_versions!inner(course_id, courses!course_versions_course_id_fkey(title))", { count: "exact" })
        .eq("organization_id", orgId)
        .eq("context_kind", "preview")
        .eq("preview_kind", "legacy_role")
        .order("started_at", { ascending: false })
        .order("id")
        .range(from, to)
    );
    if (res.state !== "ok") return res;
    const attempts = res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      courseTitle: one(one(r.course_versions)?.courses ?? null)?.title ?? "Untitled course",
      startedAt: r.started_at,
    }));
    return { state: "ok", attempts, total: res.total, page: res.page };
  });
}

/** One row of the deletion history (preview_purge_log). */
export type PreviewDeletion = {
  id: string;
  at: string;
  reason: "manual" | "product_delete";
  actorId: string;
  scope: Record<string, unknown>;
  counts: Record<string, number>;
  attemptIds: string[];
  runIds: string[];
  /** The previews that call set aside, by id. */
  keptIds: string[];
};
type LogRow = {
  id: string;
  ran_at: string;
  reason: PreviewDeletion["reason"];
  actor_user_id: string;
  scope: Record<string, unknown> | null;
  counts: Record<string, number> | null;
  attempt_ids: string[] | null;
  run_ids: string[] | null;
  excluded: Array<{ attempt_id?: string }> | null;
};
const LOG_COLUMNS = "id, ran_at, reason, actor_user_id, scope, counts, attempt_ids, run_ids, excluded";
const deletionOf = (r: LogRow): PreviewDeletion => ({
  id: r.id,
  at: r.ran_at,
  reason: r.reason,
  actorId: r.actor_user_id,
  scope: r.scope ?? {},
  counts: r.counts ?? {},
  attemptIds: r.attempt_ids ?? [],
  runIds: r.run_ids ?? [],
  keptIds: (r.excluded ?? []).flatMap((e) => (typeof e.attempt_id === "string" ? [e.attempt_id] : [])),
});

/** The organisation's deletion history, newest first, one page. */
export function listPreviewDeletions(
  svc: SupabaseClient,
  orgId: string,
  page: number
): Promise<PreviewRead<{ deletions: PreviewDeletion[]; total: number; page: number }>> {
  return strictly("history", async () => {
    const res = await pageOf<LogRow>("history", page, DELETIONS_PER_PAGE, (from, to) =>
      svc
        .from("preview_purge_log")
        .select(LOG_COLUMNS, { count: "exact" })
        .eq("organization_id", orgId)
        .order("ran_at", { ascending: false })
        .order("id")
        .range(from, to)
    );
    return res.state === "ok" ? { state: "ok", deletions: res.rows.map(deletionOf), total: res.total, page: res.page } : res;
  });
}

/** One audit row, for the result of the deletion that wrote it. */
export function readPreviewDeletion(svc: SupabaseClient, orgId: string, logId: string): Promise<PreviewRead<{ deletion: PreviewDeletion | null }>> {
  return strictly("audit row", async () => {
    const { data, error } = await svc.from("preview_purge_log").select(LOG_COLUMNS).eq("id", logId).eq("organization_id", orgId).limit(1);
    if (error || !Array.isArray(data)) return stopOf("audit row", error);
    const row = (data as unknown as LogRow[])[0];
    return { state: "ok", deletion: row ? deletionOf(row) : null };
  });
}

/** The titles of the organisation's courses with these ids; a deleted one is absent. "unreadable" when the read failed. */
export async function courseTitles(svc: SupabaseClient, orgId: string, courseIds: string[]): Promise<Map<string, string> | "unreadable"> {
  if (courseIds.length === 0) return new Map();
  try {
    const { data, error } = await svc.from("courses").select("id, title").eq("organization_id", orgId).in("id", courseIds);
    if (error || !Array.isArray(data)) return "unreadable";
    return new Map((data as Array<{ id: string; title: string }>).map((c) => [c.id, c.title]));
  } catch {
    return "unreadable";
  }
}

/** Whether a completion in this organisation has an address to send its CRM message to; null when it could not be read. The address itself is not read. */
export async function hasCompletionWebhook(svc: SupabaseClient, orgId: string): Promise<boolean | null> {
  try {
    const { data, error } = await svc
      .from("org_integration_settings")
      .select("organization_id")
      .eq("organization_id", orgId)
      .not("webhook_url", "is", null)
      .neq("webhook_url", "")
      .limit(1);
    return error || !Array.isArray(data) ? null : data.length > 0;
  } catch {
    return null;
  }
}
