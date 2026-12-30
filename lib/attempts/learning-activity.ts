import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The call of the SQL completion writer, record_learning_activity (ADR 0024
 * steps 12 and 28; migration 0107). One call per stored result pays the
 * points and the streak, credits the journey day, writes the path's step
 * facts and completion, claims the completion message and stamps the row; its
 * answer says whether the attempt is official and which messages to send.
 *
 *   parseWriterAnswer()       the answer, read strictly. Pure.
 *   recordLearningActivity()  the call and the parse. Never throws.
 *   recordLearningActivityInRequest()
 *                             the call of the two routes that store a result:
 *                             made once more when it failed. Never throws.
 *
 * Fail-closed. Only an `answered` with `official` true makes an attempt
 * official. A call that fails, and an answer that is not exactly the
 * writer's shape, are `failed`: not official, no attempt number, no message.
 * They are never read as "not official" either: that is a decision the hold
 * sweep records for good, and `failed` is only the absence of an answer. The
 * learner's result is already stored by then; the next commit or statement of
 * the attempt, or the retry sweep, calls the writer again.
 *
 * The two argument forms. The function exists as (uuid) and (uuid, boolean),
 * and PostgREST picks by the argument names it is given:
 *   - the routes' form names p_attempt_id only: both branches, the daily
 *     points and the completion;
 *   - the retry form (`retry: true`) adds p_activity false: the completion
 *     branch only, as the SQL sweep calls it, so a retry never pays a day's
 *     activity.
 *
 * The second call of a route (never of the sweep). The request that changes a
 * result is the only one that can send its second webhook message (ADR 0015
 * step 4) and its result note, so a failed call there would lose both. One
 * more call, on any `failed` and never on a `skipped`, narrows that. It is
 * the routes' form again, and it is safe whatever the first one did:
 *   - it did nothing, or was rolled back: the second does all of it;
 *   - it did its work and only its answer was lost: the points have their
 *     keys and the day's streak stands, the row's stamp equals its signature,
 *     so the completion branch does not run again, and the answer still says
 *     whether the attempt is official. Its `notices` are then EMPTY: only the
 *     call that claimed a message returns it. That one completion mail is
 *     never sent (its claim keeps a null sent_at); the webhook goes.
 * When both fail, the request ends as it does for any failed call.
 *
 * `attemptNumber` is the context's completion order, null for a row that is
 * not complete. It exists only in this answer (note N13): the scoring view's
 * official_attempt_number is a policy setting, not this number.
 *
 * A database without 0107 answers PGRST202, which is `failed` with that
 * code: nothing is credited there (step 72 allows no fallback).
 *
 * Each failed call writes one log line with the attempt's id and a code, never
 * the error's text; two lines of one request mean that both calls failed. A
 * `skipped` answer is the writer's ordinary word for a row it does not serve
 * (a Preview's every save is one) and is not logged.
 *
 * No next/* import and no runtime Supabase import, so unit tests load this
 * file; the client, a service-role one, is passed in.
 */

/** One completion message the writer claimed in this call: at most one call ever gets it. */
export type WriterNotice = {
  id: string;
  productKind: "individual" | "path" | "journey";
  /** The course, the path, or the journey enrolment. */
  instanceId: string;
  eventType: "asset_completion" | "path_completion" | "journey_completion";
};

export type WriterSkip = "no_attempt" | "preview" | "revision" | "abandoned";

export type WriterAnswer =
  | {
      kind: "answered";
      /** Whether the activity branch ran. */
      activity: boolean;
      /** True only for a complete row that is its context's official attempt. */
      official: boolean;
      attemptNumber: number | null;
      context: {
        kind: string;
        learningPathId: string | null;
        journeyEnrollmentId: string | null;
        journeyDay: number | null;
        journeyDayId: string | null;
      };
      done: boolean;
      /** The three path fields are null for a row that is not a path's. */
      passedEver: boolean | null;
      passedByRule: boolean | null;
      doneRecordedAt: string | null;
      journeyCredited: boolean;
      journeyCompleted: boolean;
      pathCompleted: boolean;
      notices: WriterNotice[];
    }
  | { kind: "skipped"; reason: WriterSkip }
  /** The call's error code, "thrown", "unknown" (an error with no code) or UNREADABLE. */
  | { kind: "failed"; code: string };

export const WRITER_FUNCTION = "record_learning_activity";
/** The code of an answer that is not the writer's shape. */
export const UNREADABLE = "unreadable";
/** The fixed log line of a writer call that gave no usable answer. */
export const WRITER_FAILED_EVENT = "learning_activity_failed";

const SKIPS: readonly string[] = ["no_attempt", "preview", "revision", "abandoned"] satisfies WriterSkip[];

/** The one message of each product: the writer never pairs them otherwise. */
const EVENT_OF: Record<WriterNotice["productKind"], WriterNotice["eventType"]> = {
  individual: "asset_completion",
  path: "path_completion",
  journey: "journey_completion",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const isBool = (v: unknown): v is boolean => typeof v === "boolean";
const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
/** The writer writes every key, null where it has no value: an absent key is not a null. */
const orNull = <T>(v: unknown, is: (x: unknown) => x is T): v is T | null => v === null || is(v);

function parseNotice(v: unknown): WriterNotice | null {
  if (!isObject(v) || !isUuid(v.id) || !isUuid(v.instance_id)) return null;
  const kind = v.product_kind;
  if (kind !== "individual" && kind !== "path" && kind !== "journey") return null;
  if (v.event_type !== EVENT_OF[kind]) return null;
  return { id: v.id, productKind: kind, instanceId: v.instance_id, eventType: EVENT_OF[kind] };
}

/**
 * The writer's answer, read strictly: every key this type names must be there
 * with the writer's own type, or the whole answer is `failed`, UNREADABLE.
 * Keys it does not name (`xp`, and any a later migration adds) are ignored.
 */
export function parseWriterAnswer(data: unknown): WriterAnswer {
  const unreadable: WriterAnswer = { kind: "failed", code: UNREADABLE };
  if (!isObject(data)) return unreadable;
  if ("skipped" in data) {
    const reason = data.skipped;
    return typeof reason === "string" && SKIPS.includes(reason) ? { kind: "skipped", reason: reason as WriterSkip } : unreadable;
  }

  const { activity, official, attempt_number: attemptNumber, context, done } = data;
  const { passed_ever: passedEver, passed_by_rule: passedByRule, done_recorded_at: doneRecordedAt } = data;
  const { journey_credited: journeyCredited, journey_completed: journeyCompleted, path_completed: pathCompleted } = data;
  if (!isBool(activity) || !isBool(official) || !isBool(done)) return unreadable;
  if (!isBool(journeyCredited) || !isBool(journeyCompleted) || !isBool(pathCompleted)) return unreadable;
  if (!orNull(attemptNumber, isWhole) || (attemptNumber !== null && attemptNumber < 1)) return unreadable;
  if (!orNull(passedEver, isBool) || !orNull(passedByRule, isBool)) return unreadable;
  if (!orNull(doneRecordedAt, (v): v is string => typeof v === "string")) return unreadable;

  if (!isObject(context) || typeof context.kind !== "string" || context.kind === "") return unreadable;
  const { learning_path_id: learningPathId, journey_enrollment_id: journeyEnrollmentId, journey_day: journeyDay, journey_day_id: journeyDayId } = context;
  if (!orNull(learningPathId, isUuid) || !orNull(journeyEnrollmentId, isUuid) || !orNull(journeyDayId, isUuid)) return unreadable;
  if (!orNull(journeyDay, isWhole)) return unreadable;

  if (!Array.isArray(data.notices)) return unreadable;
  const notices: WriterNotice[] = [];
  for (const n of data.notices) {
    const notice = parseNotice(n);
    if (!notice) return unreadable;
    notices.push(notice);
  }

  return {
    kind: "answered",
    activity,
    official,
    attemptNumber,
    context: { kind: context.kind, learningPathId, journeyEnrollmentId, journeyDay, journeyDayId },
    done,
    passedEver,
    passedByRule,
    doneRecordedAt,
    journeyCredited,
    journeyCompleted,
    pathCompleted,
    notices,
  };
}

/** One call of the writer for an attempt whose row is already stored. See the header for the two forms. */
export async function recordLearningActivity(svc: SupabaseClient, attemptId: string, opts: { retry?: boolean } = {}): Promise<WriterAnswer> {
  let answer: WriterAnswer;
  try {
    const args = opts.retry ? { p_attempt_id: attemptId, p_activity: false } : { p_attempt_id: attemptId };
    const { data, error } = await svc.rpc(WRITER_FUNCTION, args);
    // A request that never got an answer comes back as an error with an empty code.
    answer = error ? { kind: "failed", code: error.code || "unknown" } : parseWriterAnswer(data);
  } catch {
    answer = { kind: "failed", code: "thrown" };
  }
  if (answer.kind === "failed") {
    console.warn(JSON.stringify({ event: WRITER_FAILED_EVENT, attempt_id: attemptId, code: answer.code }));
  }
  return answer;
}

/** The routes' call: once, and once more when it failed. See the header for what the second one can and cannot bring back. */
export async function recordLearningActivityInRequest(svc: SupabaseClient, attemptId: string): Promise<WriterAnswer> {
  const first = await recordLearningActivity(svc, attemptId);
  return first.kind === "failed" ? recordLearningActivity(svc, attemptId) : first;
}
