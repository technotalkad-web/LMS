import { createHmac } from "crypto";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { fetchReferenceCodes } from "@/lib/reference-codes";
import { crmEnabled } from "./flag";
import { isMissingColumn, readWithOptionalColumn, type PgError } from "@/lib/scoring/attempt-kind";

/**
 * Completion webhook to the CRM (0071). Fired fail-isolated when an official
 * attempt completes, so the employee's record in the CRM updates without
 * polling.
 *
 * Delivery contract (document to the CRM team):
 *   POST <webhook_url>
 *   content-type: application/json
 *   x-ambak-event: course_completed
 *   x-ambak-signature: sha256=<hex hmac of the raw body, keyed by webhook_secret>
 *
 * Best-effort, 5s timeout, one attempt — the CRM can always reconcile via
 * GET /api/integrations/learner-summary. A failure here must NEVER affect
 * the learner's commit.
 *
 * Every content type (ADR 0015 step 4; SCORM since ADR 0024 step 28).
 * fireCompletionWebhookForAttempt is called by the statements route, the SCORM
 * commit route and the sweep of /api/cron/gamification-refresh when
 * lib/integrations/webhook-hold.ts decides to fire, and again with
 * `refireFrom` for the re-fire: when an attempt becomes passed after a
 * message that said not passed, one second message, `passed: true`, the same
 * `attempt_number`. So at most two messages go out per official attempt, and
 * the latch (`completion_webhook_at`) means "fired, and moved once by the
 * re-fire" rather than "fired once". The 0082 column comment ("Set once when
 * the CRM course_completed webhook is fired") is therefore stale on re-fired
 * rows; no migration is written for a comment.
 *
 * The scope and the terminal marker (ADR 0024 step 31).
 * `org_integration_settings.webhook_contexts` is `individual` (the default: one
 * message per Individual official completion) or `all` (one per product
 * context). webhookScope decides. An official completion outside the scope
 * sends nothing: `webhook_skip_reason = 'out_of_scope'` is written once, while
 * the latch and the marker are both null, the latch is not taken, and the
 * answer is false. A marker is terminal: a row that carries one answers false
 * at once, whatever the scope says later. The message names its context
 * (`context`, `context_attempt_number`); one that is not Individual sends
 * `attempt_number: null`, so it cannot be read as an Individual retake, and a
 * path message also carries `passed_ever`, `passed_by_rule` and
 * `done_recorded_at`. On a database without 0107 the row and the settings are
 * read as before, every row is in scope, no marker is written, and the payload
 * has none of these fields.
 *
 * The order (ADR 0015 step 4; the scope of ADR 0024 step 31). Every read comes
 * first: the payload row, the settings, the scope decision, then the reference
 * code, the organisation, member and profile, with the path step's facts or
 * the journey's program beside them. The compare-and-set on the latch comes
 * next, immediately before the POST. On a first fire, a failed payload-row,
 * settings, organisation, member, profile, step-facts or program read returns
 * false with the latch untouched, so the row stays a candidate for the next
 * request or the next sweep. A re-fire has no retry: a failed organisation,
 * member, profile, step-facts or program read still sends its message, with
 * that field blank and user_id in the payload, because `passed: true` must not
 * be lost for a blank field; a failed payload-row or settings read loses the
 * re-fire, and learner-summary stays authoritative. The reference code stays
 * fail-soft on both (course_code null, fetchReferenceCodes' own rule). The
 * latch is taken whether or not the organisation has a webhook URL, so a null
 * latch without a marker keeps meaning "the decision to fire was never taken"
 * and an organisation without a URL is not re-swept.
 *
 * The CRM switch (ADR 0033 step 3; lib/integrations/flag.ts) is read in the one
 * function that sends, after the latch. Off therefore behaves as an
 * organisation without a URL does: the completion takes its latch or its
 * marker and no request leaves. What has a latch or a marker is not sent when
 * the switch goes on later, with one exception: an attempt that becomes passed
 * only after that sends its second message (the re-fire above).
 *
 * A held row has neither, and it does wait for the sweep, switched off or on:
 * a completion with no result yet, or one whose writer call, or a read before
 * the latch, failed. The sweep takes at most SWEEP_MAX_FIRES (2) rows a run,
 * newest first, so a backlog can last many hours. If the switch goes on, and
 * the organisation has a URL, during a backlog, the rows still held ARE sent.
 * So before the switch goes on, the number of complete rows with neither a
 * latch nor a marker must be 0. Count rows the writer has not stamped yet and
 * rows held for less than 15 minutes too; leave out abandoned rows, previews,
 * revision visits and rows completed before the start dates in
 * lib/integrations/webhook-hold.ts, which keep both empty and are never sent.
 */

export type CompletionWebhookPayload = {
  event: "course_completed";
  organization: string; // org slug
  employee_id: string | null;
  email: string | null;
  user_id: string;
  course_id: string;
  /** Human-readable reference code (MOD0015), null before migration 0079. */
  course_code: string | null;
  course_title: string;
  score: number | null; // 0-100
  passed: boolean;
  completed_at: string; // ISO
  /** 1-based number of this completed attempt among the learner's attempts on the course; null on a path or journey message (context_attempt_number has it). */
  attempt_number: number | null;
  /** Always true: revision (practice) attempts never fire this webhook. */
  official: boolean;
  /** The product context the attempt was launched in (ADR 0024 step 31); absent before migration 0107. */
  context?: {
    kind: string;
    learning_path_id: string | null;
    journey_program_id: string | null;
    journey_enrollment_id: string | null;
    /** The day's identity. */
    journey_day_id: string | null;
    /** The day's number when the attempt was launched. */
    journey_day: number | null;
  };
  /** 1-based number of this completed attempt within its context; absent before migration 0107. */
  context_attempt_number?: number | null;
  /** Path messages only: the step was passed by some attempt, this one or an earlier one. */
  passed_ever?: boolean | null;
  /** Path messages only: the step satisfies its pass rule as it stands. */
  passed_by_rule?: boolean | null;
  /** Path messages only: when the step was first recorded as done. */
  done_recorded_at?: string | null;
};

/** An organisation's webhook settings row; null when the organisation has none. */
type WebhookSettings = { webhook_url: string | null; webhook_secret: string | null; webhook_contexts?: string | null };

/** The three path fields, when the caller already has them from the completion writer's answer. */
export type WebhookPathFacts = { passedEver: boolean | null; passedByRule: boolean | null; doneRecordedAt: string | null };

/**
 * ADR 0024 step 31: whether a completion of this context sends a message under
 * the organisation's `webhook_contexts`. Individual always does. A path or
 * journey completion does under `all` only: a missing settings row, a missing
 * column and an unknown value all read `individual`. A Preview never does.
 */
export function webhookScope(contextKind: string, webhookContexts: string | null | undefined): "in" | "out" {
  if (contextKind === "individual") return "in";
  return webhookContexts === "all" && (contextKind === "path" || contextKind === "journey") ? "in" : "out";
}

const ROW_COLUMNS =
  "organization_id, user_id, score, success_status, completed_at, course_versions(course_id, courses!course_versions_course_id_fkey(title))";
/** The row's context and marker (0107), read after the columns above. */
const CONTEXT_COLUMNS = ["context_kind", "learning_path_id", "journey_enrollment_id", "journey_day_id", "journey_day", "webhook_skip_reason"];
const SETTINGS_COLUMNS = "webhook_url, webhook_secret";

/**
 * Build and fire the completion webhook for an attempt from the database
 * alone (no request session): used by both routes that store a result and by
 * the sweep. Caller has already decided the attempt is OFFICIAL. With `refireFrom` this
 * is the re-fire of ADR 0015 step 4: the latch moves only if it still holds
 * the value the caller read before its batch. `pathFacts` spares a path message
 * its read of the step's facts; it is ignored on any other row.
 *
 * Returns true when this call took the latch and handed the message to the
 * dispatch (on a database without 0082, where the latch update answers a
 * missing column, a first fire falls through to the dispatch and also returns
 * true); false when it did not take the latch (another caller holds it, or a
 * read failed before it, or the row carries a marker or is out of the
 * organisation's scope, or the latch update answered any other error, or a
 * re-fire's compare-and-set errored).
 */
export async function fireCompletionWebhookForAttempt(
  attemptId: string,
  attemptNumber: number | null,
  opts?: { refireFrom?: string; pathFacts?: WebhookPathFacts }
): Promise<boolean> {
  try {
    const svc = createServiceClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } }
    );
    // Deploy-safety: do NOT embed reference_code (0079) here — on a pre-0079
    // database that column is absent and the whole query would error, so
    // supabase-js returns {data:null} and the webhook would be silently
    // dropped. Select only long-standing columns; resolve the code fail-soft
    // with fetchReferenceCodes.
    const readRow = (columns: string): PromiseLike<{ data: unknown; error: PgError }> =>
      svc.from("course_attempts").select(columns).eq("id", attemptId).maybeSingle();
    let { data: row, error: rowErr } = await readRow(`${ROW_COLUMNS}, ${CONTEXT_COLUMNS.join(", ")}`);
    // A database without 0107: today's select, no context and no marker.
    const hasContext = !CONTEXT_COLUMNS.some((c) => isMissingColumn(rowErr, c));
    if (!hasContext) ({ data: row, error: rowErr } = await readRow(ROW_COLUMNS));
    if (rowErr) {
      console.warn("[integrations] completion webhook (attempt) row fetch failed:", rowErr.message);
      return false;
    }
    const r = row as {
      organization_id: string;
      user_id: string;
      score: number | null;
      success_status: string | null;
      completed_at: string | null;
      course_versions?: {
        course_id: string;
        courses?: { title?: string } | Array<{ title?: string }>;
      } | Array<{ course_id: string; courses?: { title?: string } | Array<{ title?: string }> }>;
      context_kind: string;
      learning_path_id: string | null;
      journey_enrollment_id: string | null;
      journey_day_id: string | null;
      journey_day: number | null;
      webhook_skip_reason: string | null;
    } | null;
    if (!r) return false;
    // ADR 0024 step 31: a marker is terminal.
    if (hasContext && r.webhook_skip_reason) return false;
    // The settings are read here, before the latch, and handed to the
    // dispatch, so a failed settings read leaves the latch untouched. A
    // missing settings row is data null with no error: the latch is still
    // taken below.
    const readSettings = (columns: string): PromiseLike<{ data: unknown; error: PgError }> =>
      svc.from("org_integration_settings").select(columns).eq("organization_id", r.organization_id).maybeSingle();
    const { data: settingsRow, error: settingsErr } = hasContext
      ? await readWithOptionalColumn("webhook_contexts", readSettings, SETTINGS_COLUMNS)
      : await readSettings(SETTINGS_COLUMNS);
    if (settingsErr) {
      console.warn("[integrations] completion webhook (attempt) settings read failed:", settingsErr.message);
      return false;
    }
    const cfg = settingsRow as WebhookSettings | null;
    if (hasContext && webhookScope(r.context_kind, cfg?.webhook_contexts) === "out") {
      // ADR 0024 step 31: the terminal marker, only while no message was sent
      // and no other marker stands. A failed write leaves the row to the sweep.
      const { error: markErr } = await svc
        .from("course_attempts")
        .update({ webhook_skip_reason: "out_of_scope" })
        .eq("id", attemptId)
        .is("webhook_skip_reason", null)
        .is("completion_webhook_at", null);
      if (markErr) console.warn("[integrations] completion webhook (attempt) out_of_scope marker failed:", attemptId, markErr.code);
      return false;
    }
    const contextKind = hasContext ? r.context_kind : null;
    const cv = Array.isArray(r.course_versions) ? r.course_versions[0] : r.course_versions;
    const course = cv ? (Array.isArray(cv.courses) ? cv.courses[0] : cv.courses) : undefined;
    const courseCode = cv?.course_id ? (await fetchReferenceCodes(svc, "courses", [cv.course_id])).get(cv.course_id) ?? null : null;
    const noRead = Promise.resolve({ data: null, error: null });
    const [
      { data: orgRow, error: orgErr },
      { data: memRow, error: memErr },
      { data: prof, error: profErr },
      { data: stepRow, error: stepErr },
      { data: enrRow, error: enrErr },
    ] = await Promise.all([
      svc.from("organizations").select("slug").eq("id", r.organization_id).maybeSingle(),
      svc.from("organization_members").select("employee_id").eq("organization_id", r.organization_id).eq("user_id", r.user_id).maybeSingle(),
      svc.from("profiles").select("email").eq("id", r.user_id).maybeSingle(),
      contextKind === "path" && !opts?.pathFacts
        ? svc
            .from("v_path_step_status")
            .select("passed_ever, passed_by_rule, done_recorded_at")
            .eq("path_id", r.learning_path_id)
            .eq("user_id", r.user_id)
            .eq("course_id", cv?.course_id)
            .maybeSingle()
        : noRead,
      contextKind === "journey"
        ? svc.from("journey_enrollments").select("program_id").eq("id", r.journey_enrollment_id).maybeSingle()
        : noRead,
    ]);
    // ADR 0015 step 4. A first fire is retried, so a failed read stops it here
    // with the latch untouched. A re-fire is not: it goes on with the field
    // blank, because `passed: true` must not be lost for a blank field.
    const identityErr = orgErr ?? memErr ?? profErr;
    if (identityErr) {
      console.warn("[integrations] completion webhook (attempt) organisation, member or profile read failed:", identityErr.message);
      if (!opts?.refireFrom) return false;
    }
    const contextErr = stepErr ?? enrErr;
    if (contextErr) {
      console.warn("[integrations] completion webhook (attempt) step facts or program read failed:", contextErr.message);
      if (!opts?.refireFrom) return false;
    }
    // No row in the view (the learner or the step has left the path) reads as
    // the writer reads it: not passed, never recorded. A failed read is null.
    const step = stepRow as { passed_ever: boolean | null; passed_by_rule: boolean | null; done_recorded_at: string | null } | null;
    const pathFacts: WebhookPathFacts =
      opts?.pathFacts ??
      (stepErr
        ? { passedEver: null, passedByRule: null, doneRecordedAt: null }
        : { passedEver: step?.passed_ever ?? false, passedByRule: step?.passed_by_rule ?? false, doneRecordedAt: step?.done_recorded_at ?? null });
    const payload: CompletionWebhookPayload = {
      event: "course_completed",
      organization: (orgRow as { slug?: string } | null)?.slug ?? "",
      employee_id: (memRow as { employee_id?: string | null } | null)?.employee_id ?? null,
      email: (prof as { email?: string | null } | null)?.email ?? null,
      user_id: r.user_id,
      course_id: cv?.course_id ?? "",
      course_code: courseCode,
      course_title: course?.title ?? "",
      score: typeof r.score === "number" ? Math.round(r.score * 100) : null,
      passed: r.success_status === "passed",
      completed_at: r.completed_at ?? new Date().toISOString(),
      attempt_number: contextKind === null || contextKind === "individual" ? attemptNumber : null,
      official: true,
      ...(contextKind !== null
        ? {
            context: {
              kind: contextKind,
              learning_path_id: r.learning_path_id,
              journey_program_id: (enrRow as { program_id?: string | null } | null)?.program_id ?? null,
              journey_enrollment_id: r.journey_enrollment_id,
              journey_day_id: r.journey_day_id,
              journey_day: r.journey_day,
            },
            context_attempt_number: attemptNumber,
          }
        : {}),
      ...(contextKind === "path"
        ? {
            passed_ever: pathFacts.passedEver,
            passed_by_rule: pathFacts.passedByRule,
            done_recorded_at: pathFacts.doneRecordedAt,
          }
        : {}),
    };
    // Single-fire latch (0082), taken last, immediately before the dispatch
    // (ADR 0015 step 4): the cmi5/xAPI route can't serialize the content
    // package's concurrent statement POSTs the way the SCORM runtime
    // serializes commits, so two requests could both decide to fire. An
    // atomic update on completion_webhook_at lets exactly one caller win:
    // null -> now() for a first fire; for the re-fire, a compare-and-set on
    // the value the caller read before its batch, so of two requests that see
    // the same change to passed exactly one moves the latch and fires. The
    // latch therefore records "fired, and moved once by the re-fire"; the
    // 0082 column comment ("Set once ...") is stale on re-fired rows. One
    // chain, one write site. Fail-soft for one case only (ADR 0015 steps 2 and
    // 4): on a pre-0082 database the update answers a missing column and a
    // first fire falls through to firing, the same at-most-once-ish behaviour
    // as before. Any other error answers false: no POST, the latch null, the
    // row retried, because a null latch re-arms the `terminated` branch and the
    // sweep, so a fall-through would repeat the message on each later request
    // and run. A re-fire never falls through. The residual: a PATCH that
    // applied and whose response was lost gives no message and a set latch, the
    // same class as a cut between the compare-and-set and the POST, and
    // learner-summary stays authoritative. A first fire also asks for a null
    // marker (ADR 0024 step 31): the sweep or the completion writer may have
    // marked the row since it was read above, and a marker is terminal. The
    // re-fire keeps to its compare-and-set: nothing would send it later.
    let latchQuery = svc.from("course_attempts").update({ completion_webhook_at: new Date().toISOString() }).eq("id", attemptId);
    latchQuery = opts?.refireFrom
      ? latchQuery.eq("completion_webhook_at", opts.refireFrom)
      : latchQuery.is("completion_webhook_at", null);
    if (hasContext && !opts?.refireFrom) latchQuery = latchQuery.is("webhook_skip_reason", null);
    const latch = await latchQuery.select("id");
    if (latch.error) {
      if (opts?.refireFrom || !isMissingColumn(latch.error, "completion_webhook_at")) {
        console.warn("[integrations] completion webhook (attempt) latch update failed:", attemptId, latch.error.code);
        return false;
      }
    } else if ((latch.data?.length ?? 0) === 0) {
      // Column exists and another request already latched (or moved) it → it fires; or the row was marked since the read; we stop.
      return false;
    }
    await fireCompletionWebhook(payload, cfg);
    return true;
  } catch (e) {
    console.warn("[integrations] completion webhook (attempt) failed:", e);
    return false;
  }
}

/** The POST itself; nothing while the CRM is switched off. `cfg` is the organisation's settings row as the caller read it; null when it has none. */
async function fireCompletionWebhook(payload: CompletionWebhookPayload, cfg: WebhookSettings | null): Promise<void> {
  if (!crmEnabled()) return;
  try {
    const url = cfg?.webhook_url?.trim();
    // https only — except loopback, so integration tests can run a local
    // listener. Never plain http to a real host.
    const allowed =
      !!url &&
      (/^https:\/\//i.test(url) ||
        /^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(url));
    if (!allowed) return;

    const body = JSON.stringify(payload);
    const signature = cfg?.webhook_secret
      ? `sha256=${createHmac("sha256", cfg.webhook_secret).update(body).digest("hex")}`
      : "";

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ambak-event": payload.event,
          ...(signature ? { "x-ambak-signature": signature } : {}),
        },
        body,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    console.warn("[integrations] completion webhook failed:", e);
  }
}
