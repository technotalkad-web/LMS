/**
 * The product context of an extra official attempt (ADR 0024 steps 37 and
 * 38): who may ask for one or be granted one, for the Individual course or
 * for one learning path, and what a request or grant row carries for it. The
 * three request routes, the named grant (grantExtraAttempts) and the forced
 * restart's re-issue share this file, so no writer decides a context by
 * itself.
 *
 *   parseRequestContext()  - a request body's `context`: absent is the
 *                            Individual course; a path; a journey day and a
 *                            Preview are refused, before anything is read.
 *   contextInsertTags()    - the columns an attempt_requests insert names.
 *                            None for the Individual course, so the insert
 *                            works on a database without 0107, whose rows
 *                            all are Individual.
 *   contextOfRow()         - the context a stored row (a request, or the
 *                            attempt a forced restart reset) carries.
 *   readPathStepRule()     - the path is this organisation's and active, the
 *                            course is one of its steps, and the step's pass
 *                            rule; else a refusal.
 *   readRecordsInContext() - the learner's official result in one context
 *                            (readContextResult), refused for a path on a
 *                            database without 0107.
 *   inRequestContext()     - the same context as a filter, for the reads and
 *                            updates that name many learners at once.
 *   closeLapsedGrants()    - the lapsed grants that still hold the one open
 *                            place of a context, closed by the writer that
 *                            needs it.
 *
 * One product's result never decides another's grant: every read here is
 * bounded by the context's key. A granted retake is still known by its
 * grant's `used_attempt_id`, whatever that grant's own context (note N9).
 *
 * A path id in a learner's body is a claim only. This file says whether the
 * path exists for the organisation, never whether the learner holds it: that
 * is lib/attempts/launch-context.ts contextEntitlement()'s, on one
 * launch_context call.
 *
 * No next/* and no Supabase runtime import, so every branch is unit-tested
 * with a stub client (tests/unit/request-context.test.ts).
 */
import { parseSwitchContext } from "@/lib/courses/slot-routing";
import type { WireContext } from "@/lib/attempts/request-decision";
import { resolvedStepRule } from "@/lib/paths/progress";
import { isSchemaMissing, type PgError } from "@/lib/scoring/attempt-kind";
import { contextKeyOf, type ContextResult } from "@/lib/scoring/context";
import {
  readContextResult,
  readWithContextFilter,
  type ContextFilterState,
  type ReadContextAttempt,
  type ReadContextGrant,
} from "@/lib/scoring/context-read";

// Supabase's builder generics get "excessively deep" when threaded through
// helpers; the calls here are simple enough that a loose client is safer.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

/**
 * The refusals of a request or a grant in a product context, in one place.
 * The shared refusals of ADR 0014 step 11 stay in REQUEST_MESSAGES
 * (lib/attempts/request-decision.ts).
 */
export const CONTEXT_MESSAGES = {
  /** To the learner. */
  not_enrolled: "You are not enrolled in this learning path for this course.",
  open_request_in_path: "You already have an open attempt request for this course in this learning path.",
  journey: "Extra attempts for journey days are not available yet.",
  preview: "Extra attempts are not available in a preview.",
  malformed: "Unknown learning context.",
  not_available_yet: "Extra attempts in a learning path are not available yet. Please try again later.",
  /** To the administrator. */
  path_closed: "This learning path or step is no longer active. Reject the request instead.",
  not_a_step: "This course is not a step of an active learning path in this organisation.",
} as const;

/** A context an extra attempt can be asked for in: the Individual course, or one path. Ids in lower case. */
export type RequestContext = { kind: "individual" } | { kind: "path"; pathId: string };

export type RequestContextParse =
  | { ok: true; context: RequestContext }
  | { ok: false; reason: "journey" | "preview" | "malformed" };

/**
 * The body's `context`, in the form the language switch already takes
 * (parseSwitchContext, step 27): absent or null is the Individual course,
 * `{kind: "individual"}`, or `{kind: "path", path_id}`. A journey day, in any
 * form, is refused by name: extra attempts there are not built yet.
 */
export function parseRequestContext(raw: unknown): RequestContextParse {
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw) && (raw as Record<string, unknown>).kind === "journey") {
    return { ok: false, reason: "journey" };
  }
  const parsed = parseSwitchContext(raw);
  if (!parsed.ok) return parsed;
  if (parsed.context.kind === "journey") return { ok: false, reason: "journey" };
  return { ok: true, context: parsed.context };
}

/**
 * The context a request or a grant was decided in, as the routes answer it
 * and in the form their body takes it: a caller that misnames the field, so
 * that it reads as absent, sees "individual" come back.
 */
export function wireContext(context: RequestContext): WireContext {
  return context.kind === "path" ? { kind: "path", path_id: context.pathId } : { kind: "individual" };
}

/** The context columns of an attempt_requests insert (0107 section 1m). Individual names none. */
export type ContextTags =
  | Record<string, never>
  | { context_kind: "path"; learning_path_id: string }
  | { context_kind: "journey"; journey_enrollment_id: string; journey_day: number; journey_day_id: string };

export function contextInsertTags(context: RequestContext): ContextTags {
  return context.kind === "path" ? { context_kind: "path", learning_path_id: context.pathId } : {};
}

/**
 * The columns that say which context a stored row belongs to, on
 * attempt_requests and on course_attempts alike (0107). `context_kind` is
 * first, so a database without 0107 names it in its missing-column error
 * (isMissingContextColumn).
 */
export const ROW_CONTEXT_COLUMNS = "context_kind, learning_path_id, journey_enrollment_id, journey_day, journey_day_id";

export type ContextRow = {
  context_kind?: string | null;
  learning_path_id?: string | null;
  journey_enrollment_id?: string | null;
  journey_day?: number | null;
  journey_day_id?: string | null;
};

export type StoredContext = {
  /** The row's context_key (contextKeyOf, the generated column's twin). */
  key: string;
  /** What a new request row of the same context carries. */
  tags: ContextTags;
  /** Null for a journey day: no extra attempt is decided there yet. */
  context: RequestContext | null;
};

/**
 * The context of a stored row. A row read without its context columns (a
 * database without 0107) is Individual, as 0107 labels every earlier row.
 * Null when no request row can carry the context: a Preview, or tags that do
 * not make a context.
 */
export function contextOfRow(row: ContextRow): StoredContext | null {
  try {
    if (row.context_kind === undefined || row.context_kind === "individual") {
      return { key: contextKeyOf({ kind: "individual" }), tags: {}, context: { kind: "individual" } };
    }
    if (row.context_kind === "path") {
      const key = contextKeyOf({ kind: "path", pathId: row.learning_path_id ?? "" });
      const context: RequestContext = { kind: "path", pathId: (row.learning_path_id as string).toLowerCase() };
      return { key, tags: contextInsertTags(context), context };
    }
    if (row.context_kind === "journey" && typeof row.journey_day === "number") {
      const enrollmentId = row.journey_enrollment_id ?? "";
      const dayId = row.journey_day_id ?? "";
      return {
        key: contextKeyOf({ kind: "journey", enrollmentId, dayId }),
        tags: { context_kind: "journey", journey_enrollment_id: enrollmentId, journey_day: row.journey_day, journey_day_id: dayId },
        context: null,
      };
    }
    return null;
  } catch {
    // contextKeyOf: an id that is missing or is not a uuid.
    return null;
  }
}

/**
 * Where a request or a grant is used, for the mails about it: the Individual
 * course, a path (its name null when it could not be read), or a journey.
 */
export type RequestPlace = { kind: "individual" } | { kind: "path"; pathId: string; name: string | null } | { kind: "journey" };

export type PathStepRule =
  /** `pathName` comes with the path's own read, for the chip and the mails: it goes to administrators and to the learner of the request only. */
  | { ok: true; passRequired: boolean; pathName: string | null }
  /**
   * `path_unavailable`: not this organisation's path, or not active.
   * `not_a_step`: the course is not one of its steps. `no_context_schema`: a
   * database without 0107. `unreadable`: any other failed read.
   */
  | { ok: false; reason: "path_unavailable" | "not_a_step" | "no_context_schema" | "unreadable" };

/** The most calls readPathStepRule makes. */
export const PATH_STEP_RULE_CALLS = 3;

/**
 * May an extra attempt on `courseId` be decided in this path, and by which
 * pass rule: the step's own when it is set, else the course's
 * (resolvedStepRule). Strict, so the course's rule never stands in for a
 * step's that could not be read: a database without the step's rule (0107)
 * is refused, not read as "no rule". `countCall` is called before each call
 * (the rule of the request budget).
 */
export async function readPathStepRule(
  svc: AnyClient,
  orgId: string,
  pathId: string,
  courseId: string,
  countCall?: () => unknown
): Promise<PathStepRule> {
  const failed = (error: PgError): PathStepRule => ({ ok: false, reason: isSchemaMissing(error) ? "no_context_schema" : "unreadable" });
  try {
    countCall?.();
    const path: { data: { name?: string | null; is_active: boolean | null } | null; error: PgError } = await svc
      .from("learning_paths")
      .select("id, name, is_active")
      .eq("id", pathId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (path.error) return failed(path.error);
    if (!path.data || path.data.is_active !== true) return { ok: false, reason: "path_unavailable" };
    const pathName = path.data.name ?? null;
    countCall?.();
    const step: { data: { pass_required: boolean | null } | null; error: PgError } = await svc
      .from("learning_path_courses")
      .select("course_id, pass_required")
      .eq("path_id", pathId)
      .eq("course_id", courseId)
      .maybeSingle();
    if (step.error) return failed(step.error);
    if (!step.data) return { ok: false, reason: "not_a_step" };
    if (typeof step.data.pass_required === "boolean") return { ok: true, passRequired: step.data.pass_required, pathName };
    countCall?.();
    const course: { data: { pass_required: boolean | null } | null; error: PgError } = await svc
      .from("courses")
      .select("pass_required")
      .eq("id", courseId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (course.error) return failed(course.error);
    if (!course.data) return { ok: false, reason: "not_a_step" };
    return { ok: true, passRequired: resolvedStepRule(step.data.pass_required, course.data.pass_required), pathName };
  } catch {
    return { ok: false, reason: "unreadable" };
  }
}

/** The most calls readContextResult makes for one learner and course: the versions, three forms of the attempts read, the grants. */
export const RECORDS_CALLS = 5;

export type ContextRecords =
  | {
      ok: true;
      result: ContextResult<ReadContextAttempt, ReadContextGrant>;
      /** False on a database without 0107: an update must then name no context column. */
      contextColumns: boolean;
    }
  | { ok: false; reason: string };

/**
 * The learner's official result on a course in one context, from strict reads
 * (readContextResult). On a database without 0107 that reader answers the
 * course's undivided rows for whatever key it is given, which is right for
 * the Individual course only: any other context is refused here.
 */
export async function readRecordsInContext(
  svc: AnyClient,
  i: { userId: string; courseId: string; key: string; passRequired: boolean }
): Promise<ContextRecords> {
  const read = await readContextResult(svc, i);
  if (!read.ok) return { ok: false, reason: read.reason };
  if (!read.contextColumns && i.key !== "individual") return { ok: false, reason: "no_context_schema" };
  return { ok: true, result: read.result, contextColumns: read.contextColumns };
}

/**
 * One context's rows of course_attempts or attempt_requests, as a filter. The
 * Individual filter is applied when `apply` is true: the caller reads through
 * readWithContextFilter or individualContextOnly, whose one fallback reads
 * today's rows on a database without 0107. A path's key is always applied, so
 * a database without the column answers an error and never another product's
 * rows.
 */
export function inRequestContext<Q>(query: Q, context: RequestContext, apply: boolean): Q {
  return atContextKey(query, contextKeyOf(context), apply);
}

/** inRequestContext by a stored row's key, so a journey day's too. */
function atContextKey<Q>(query: Q, key: string, apply: boolean): Q {
  const q = query as unknown as { eq: (column: string, value: string) => Q };
  if (key !== "individual") return q.eq("context_key", key);
  return apply ? q.eq("context_kind", "individual") : query;
}

/**
 * Close these learners' lapsed grants on the course in one context, so that a
 * new request or grant can be made there. A lapsed grant is approved, never
 * used and past its `expires_at` (consume_grant answers `expired` for it): it
 * opens nothing, but the one-open index still counts it, because an index
 * cannot read the clock. Every writer that needs the place calls this just
 * before it reads the open rows or inserts.
 *
 * The one update states the whole rule, so a grant that is live, without an
 * end date, used, or used by another request at the same moment is never
 * closed, and two callers at once close each row once. Answers how many it
 * closed, or null when the update failed: the place may then still be held,
 * and the index refuses the caller's insert. An older status CHECK (23514)
 * has no `expired`: known, so not logged. `countCall` is called before each
 * call.
 */
export async function closeLapsedGrants(
  svc: AnyClient,
  i: { orgId: string; courseId: string; userIds: readonly string[]; key: string },
  state: ContextFilterState,
  countCall?: () => unknown
): Promise<number | null> {
  const { data, error }: { data: unknown[] | null; error: PgError } = await readWithContextFilter(state, (apply) => {
    countCall?.();
    return atContextKey(
      svc
        .from("attempt_requests")
        .update({ status: "expired" })
        .eq("organization_id", i.orgId)
        .eq("course_id", i.courseId)
        .in("user_id", i.userIds)
        .eq("status", "approved")
        .is("used_at", null)
        .lt("expires_at", new Date().toISOString()),
      i.key,
      apply
    ).select("id");
  });
  if (!error) return data?.length ?? 0;
  if (error.code !== "23514") console.warn(JSON.stringify({ event: "lapsed_grants_not_closed", course_id: i.courseId, code: error.code ?? null }));
  return null;
}
