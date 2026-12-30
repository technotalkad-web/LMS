import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveOrgMembership } from "@/lib/auth/org-membership";
import { ensureEngineVersion, updateAttemptFailSoft } from "@/lib/courses/progress";
import { outcomeFinalVerdict, type OutcomeFinalVerdict } from "@/lib/courses/engine-version";
import { attemptAbandonedResponse } from "@/lib/attempts/abandon";
import { recordLearningActivityInRequest } from "@/lib/attempts/learning-activity";
import { isCompletedAttempt } from "@/lib/scoring/policy";
import {
  commitRuntimeRefusal,
  deriveAttemptStatus,
  deriveCompletionStatus,
  deriveSuccessStatus,
  deriveScore,
  type CmiData,
  type CommitRuntimeRefusal,
} from "@/lib/scorm/types";
import { commitDecision } from "@/lib/scorm/commit-decision";
import { appliedCommitRecord, frozenCommit } from "@/lib/scorm/commit-decision";
import { queueCompletionNotices } from "@/lib/notifications/completion-notices";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { originFromRequest } from "@/lib/http/origin";
import { fireCompletionWebhookForAttempt } from "@/lib/integrations/webhook";
import { decideCompletionWebhook, normalizeSuccess } from "@/lib/integrations/webhook-hold";

/**
 *   POST /api/scorm/{attemptId}/commit
 *   body: { cmi: { ... }, finished: boolean }
 *
 * Persists the CMI snapshot, derives BOTH axes:
 *   - completion_status: did the learner finish the course?
 *   - success_status:    did they pass the assessment?
 *
 * Plus the legacy single-axis `status` for backward compatibility.
 *
 * The route authorises (the learner's session, and the read below is on
 * their RLS client: own attempts only); the service client writes, filtered
 * on id + user_id + status <> 'abandoned' (ADR 0009 step 4: attempt rows are
 * written by the server only).
 * Terminal values are never downgraded by a later commit (e.g. an unload
 * beacon arriving after LMSFinish must not erase a completed attempt).
 * An abandoned attempt is terminal for good: 410 `{error:"attempt_abandoned"}`
 * and nothing is written (ALDS step 0, P4); an unknown attempt is 404.
 *
 * ADR 0010: this route writes only SCORM attempts (`course_versions.
 * manifest_type = 'scorm12'`). A cmi5 or xAPI attempt is refused with 409
 * `{error:"wrong_runtime", manifest_type}` before any derivation, and nothing
 * is written: those attempts are written at runtime only by the token-bound
 * xAPI statements and State routes. When the attempt or its version type
 * cannot be read, the answer is 503 `{error:"attempt_unreadable"}` and
 * nothing is written; this replaces the former write made without the read.
 * What a 503 costs the runtime (scorm-runtime.tsx makes one fetch per save
 * and shows "error" on any non-2xx, with no retry):
 *   - a failed mid-course save is resent in full by the next LMSCommit;
 *   - a failed final LMSFinish save is not resent: SCORM 1.2 content calls
 *     nothing after LMSFinish, and the unload beacon sends finished=false and
 *     does not fire on the in-app Exit link;
 *   - a 503 from a missing version embed lasts as long as its cause: a
 *     learner removed from the organisation mid-session still reads their
 *     own attempt but no longer its version (RLS), so every later save of
 *     that session is 503 until they are added back.
 * A malformed (non-UUID) attempt id fails the read, so it is a 503 as well.
 * Order of answers: 401, 400 (invalid JSON), 503 (read error), 404, 410,
 * 503 or 409 (runtime type), then derive and write.
 *
 * ADR 0014 step 4 (lib/scorm/commit-decision.ts): on a revision visit's row
 * (is_revision) only `cmi_data` and `last_activity_at` are written and the
 * commit ends after the write (410/400/200 as for any commit); on every
 * other row `completed_at` is stamped at the change to complete and only
 * then, so a mid-way LMSFinish no longer stamps it.
 *
 * ADR 0017 step 9 (decision 3b, broad): on a row that is `failed`, the version's
 * engine verdict is read before the decision. Under `final` the row freezes at the
 * official fail: every later commit writes `last_activity_at` and, when it carries
 * a pass or another score, the `ignored_pass` record, and nothing else, `cmi_data`
 * included. The answer carries the row's values, so the commit changes no result
 * and fires no webhook; the completion writer is called as for any commit. Under
 * any other verdict the one-time upgrade stays, logged, and on `unknown` or
 * `unreadable` also recorded. The `is_revision` branch comes first.
 *
 * ADR 0024 phase 3 (steps 28, 30 and 32): once the row is written, every side
 * effect comes from ONE call of the SQL completion writer
 * (lib/attempts/learning-activity.ts). It pays the points and the streak,
 * credits the journey day, completes the path, claims the completion message,
 * and says whether the attempt is official. It is called on every commit but a
 * revision visit's, a frozen row's included, because the day's points are paid
 * there. In this order, and none of it can change the answer or the saved row:
 *   1. the writer. A Preview's row, which is written as any learner's is, is
 *      skipped by it and nothing below runs. A call that fails, or an answer
 *      that cannot be read, is made once more. When that fails too the attempt
 *      is never official: no mail and no webhook in this request. The next
 *      commit calls the writer again, and the completion sweep repairs
 *      everything but the mail and the second message of a pass that this
 *      commit stored after a message that said not passed;
 *   2. the mail of the notice the writer claimed
 *      (lib/notifications/completion-notices.ts), at most one. It goes before
 *      the webhook because nothing retries a mail, while a message with no
 *      latch is sent later by the hold sweep;
 *   3. the CRM webhook, on the rules of the cmi5 route
 *      (decideCompletionWebhook) and the same latch. A SCORM completion always
 *      carries its result, so it fires at once; a pass after a message that
 *      said not passed fires once more; a complete row with no message and no
 *      change is left to the sweep. So at most two messages go for an attempt.
 *      A row that carries a webhook_skip_reason makes no webhook call.
 * On a database without 0107 the writer is missing: the row is saved and
 * nothing else happens (step 72 allows no fallback).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ attemptId: string }> }
) {
  const { attemptId } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let payload: { cmi?: CmiData; finished?: boolean };
  try {
    payload = (await request.json()) as typeof payload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const cmi = (payload.cmi ?? {}) as CmiData;
  const finished = Boolean(payload.finished);

  // Load current state + mastery threshold.
  const { data: attempt, error: readErr } = await supabase
    .from("course_attempts")
    .select(
      "*, course_versions(id, manifest_data, manifest_type, launch_url, storage_prefix, storage_driver)"
    )
    .eq("id", attemptId)
    .eq("user_id", user.id)
    .maybeSingle();
  // ADR 0010 step 4 (i): a failed READ writes nothing. Without the row the
  // route knows neither the attempt's runtime nor its status.
  if (readErr) {
    console.error("[scorm/commit] attempt read failed:", readErr.message);
    return runtimeRefusalResponse(commitRuntimeRefusal(undefined)!);
  }

  const a = attempt as
    | {
        status?: string;
        completion_status?: string;
        success_status?: string;
        completed_at?: string | null;
        score?: number | null;
        /** 0103 (ADR 0014); undefined on a database without it. */
        is_revision?: boolean | null;
        /** 0104 (ADR 0017); undefined on a database without it. */
        ignored_pass?: unknown;
        /** 0082; undefined on a database without it, which the webhook decision tells from null. */
        completion_webhook_at?: string | null;
        /** 0107 (ADR 0024); undefined on a database without it. */
        webhook_skip_reason?: string | null;
        organization_id?: string;
        course_version_id?: string;
        course_versions?: {
          id: string;
          manifest_data?: { masteryScore?: number | null };
          manifest_type?: string | null;
          launch_url?: string | null;
          storage_prefix?: string | null;
          storage_driver?: string | null;
        } | null;
      }
    | null;
  // (ii) only a clean "no such attempt for this user" is a 404.
  if (!a) {
    return NextResponse.json({ error: "attempt_not_found" }, { status: 404 });
  }
  // ADR 0030: the attempt is the caller's; their membership in its org must
  // still count (active, in an org that is not deleted). Otherwise nothing
  // is written and the attempt is left as it is: 403 no_access, or 503 when
  // the check cannot be read.
  const access = a.organization_id
    ? await resolveOrgMembership(supabase, { id: a.organization_id }, user.id)
    : "unreadable";
  if (access === "unreadable") {
    console.error(`[scorm/commit] membership check unreadable for attempt ${attemptId}`);
    return NextResponse.json({ error: "access_unreadable" }, { status: 503 });
  }
  if (access === "none") {
    return NextResponse.json({ error: "no_access" }, { status: 403 });
  }
  // ALDS step 0 (P4): abandoned is terminal — a stale tab's commit or unload
  // beacon must never write to (and so revive) an abandoned attempt.
  if (a?.status === "abandoned") return attemptAbandonedResponse();
  // (iii) ADR 0010: SCORM attempts only. 409 for a known non-SCORM type, 503
  // when the version embed is missing or its type empty; nothing is written.
  const refusal = commitRuntimeRefusal(a.course_versions?.manifest_type);
  if (refusal) {
    if (refusal.status === 503) {
      console.error(`[scorm/commit] version type unreadable for attempt ${attemptId}`);
    }
    return runtimeRefusalResponse(refusal);
  }

  // ADR 0009 step 4: the write goes through the service client; the
  // user_id filter (mandatory here) keeps it to the caller's own attempt.
  // ADR 0017 step 5: the engine verdict's lazy read writes manifest_data with it.
  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  const currentStatus = a?.status;
  const currentCompletion = a?.completion_status;
  const currentSuccess = a?.success_status;
  const alreadyCompletedAt = a?.completed_at;
  const masteryScore =
    typeof a?.course_versions?.manifest_data?.masteryScore === "number"
      ? a.course_versions.manifest_data.masteryScore
      : null;

  const derivedCompletion = deriveCompletionStatus(cmi, finished);
  const derivedSuccess = deriveSuccessStatus(cmi, finished, masteryScore);
  const derivedStatus = deriveAttemptStatus(cmi, finished, masteryScore);

  // Never downgrade. Once an attempt is completed/passed/failed a later
  // beacon with finished=false must leave the terminal values alone.
  let completion_status: string | null | undefined =
    currentCompletion === "completed" && derivedCompletion === "in_progress"
      ? currentCompletion
      : derivedCompletion;

  // Non-downgrade: a `passed` attempt is terminal — never let a later commit
  // (a stray unload beacon, a re-run SCO emitting `failed`, or an `unknown`
  // derivation) pull it back to failed/unknown. `failed` is held only against
  // an `unknown` derivation — an actual later `passed` may still upgrade it,
  // unless the engine verdict below freezes the row.
  let success_status: string | null | undefined =
    currentSuccess === "passed"
      ? "passed"
      : currentSuccess === "failed" && derivedSuccess === "unknown"
        ? "failed"
        : derivedSuccess;

  const terminal: Array<string | undefined> = ["passed", "failed", "completed", "abandoned"];
  let status: string | null | undefined =
    currentStatus === "passed" && derivedStatus !== "passed"
      ? "passed"
      : terminal.includes(currentStatus) && derivedStatus === "in_progress"
        ? (currentStatus as typeof derivedStatus)
        : derivedStatus;

  let score = deriveScore(cmi);
  const nowIso = new Date().toISOString();

  // ADR 0017 steps 5 and 9: every commit on a failed row needs the verdict, the
  // freeze covers commits that carry no pass too. Cached after the first read.
  // A revision visit's row never reaches it: R-5 runs first.
  let engineRead: Awaited<ReturnType<typeof ensureEngineVersion>> | null = null;
  let verdict: OutcomeFinalVerdict | null = null;
  if (currentSuccess === "failed" && a.is_revision !== true) {
    engineRead = await ensureEngineVersion(svc, a.course_versions);
    verdict = outcomeFinalVerdict({ stamp: engineRead.stamp, readError: engineRead.error });
  }

  // ADR 0014 step 4 (lib/scorm/commit-decision.ts): R-5 on a revision
  // visit's row, ADR 0017's freeze, and the completed_at rule on every other row.
  const decision = commitDecision({
    current: { completion_status: currentCompletion, success_status: currentSuccess },
    derived: { completion_status, success_status },
    finished,
    isRevision: a.is_revision,
    alreadyCompletedAt,
    now: nowIso,
    outcomeFinal: verdict === "final",
  });

  const courseVersionId = a.course_versions?.id ?? a.course_version_id ?? "";
  const lessonStatus = cmi["cmi.core.lesson_status"];
  const frozen = decision.frozen
    ? frozenCommit({
        derivedSuccess,
        lessonStatus,
        score,
        row: a,
        courseVersionId,
        engineVersion: engineRead?.stamp ?? null,
        now: nowIso,
      })
    : null;
  if (frozen) {
    // From here on the route reads the row's values, so nothing downstream sees
    // a change, and the echo is the row's.
    ({ completion_status, success_status, status, score } = frozen.echo);
    if (frozen.event) {
      console.warn(
        JSON.stringify({
          attempt_id: attemptId,
          statement_id: null,
          runtime: "scorm12",
          engine_version: engineRead?.stamp ?? null,
          ...frozen.event,
        })
      );
    }
  }

  // A revision visit's row records nothing: `cmi_data` (the SCO's own map,
  // re-seeded from the official attempt at every launch) and the activity
  // stamp only; no status, completion, success, score, progress or
  // completed_at. A frozen row records less: see frozenCommit.
  const update: Record<string, unknown> = frozen
    ? frozen.update
    : decision.revisionOnly
      ? { cmi_data: cmi, last_activity_at: nowIso }
      : {
          cmi_data: cmi,
          status,
          completion_status,
          success_status,
          // Activity signal for streaks/"most active" (gamification): started_at is
          // only set at launch, so resumes would otherwise be invisible.
          last_activity_at: nowIso,
        };
  // ADR 0017 step 6: the one-time upgrade happens here, so it is logged, and it
  // goes on the row when a stamp may exist and could not be read.
  if (verdict && !frozen && currentSuccess === "failed" && success_status === "passed") {
    console.warn(
      JSON.stringify({
        event: "pass_upgraded",
        attempt_id: attemptId,
        statement_id: null,
        runtime: "scorm12",
        engine_version: engineRead?.stamp ?? null,
        reason: verdict,
        ...(engineRead?.error ? { error: engineRead.error } : {}),
      })
    );
    if (verdict === "unknown" || verdict === "unreadable") {
      update.ignored_pass = appliedCommitRecord({
        lessonStatus,
        score,
        row: a,
        courseVersionId,
        engineVersion: engineRead?.stamp ?? null,
        reason: verdict,
        error: engineRead?.error,
        now: nowIso,
      });
    }
  }
  if (!decision.revisionOnly && !frozen) {
    if (score !== null) update.score = score;
    // 0075 progress: 100 on completion; otherwise SCORM 2004's
    // cmi.progress_measure (0..1) when the package reports it. Plain SCORM 1.2
    // has no progress signal — leave it null (UI shows status only).
    let pct: number | null = null;
    if (completion_status === "completed") pct = 100;
    else {
      const pm = cmi["cmi.progress_measure"];
      const n = typeof pm === "string" && pm !== "" ? parseFloat(pm) : NaN;
      if (Number.isFinite(n)) pct = Math.min(99, Math.max(0, Math.round(n <= 1 ? n * 100 : n)));
    }
    const cur = typeof (a as { progress_pct?: unknown } | null)?.progress_pct === "number"
      ? ((a as { progress_pct: number }).progress_pct)
      : null;
    if (pct !== null && (cur === null || pct > cur)) update.progress_pct = pct;
    // completed_at is stamped at the change to complete and only then (a
    // mid-way LMSFinish no longer stamps it; no backfill).
    if (decision.stampCompletedAt) update.completed_at = decision.completedAt;
  }

  // Conditional on status <> 'abandoned' (P4): abandoned since the read
  // above (a language switch in another tab) → 410, nothing written.
  const error = await updateAttemptFailSoft(svc, attemptId, update, { userId: user.id });

  if (error?.abandoned) return attemptAbandonedResponse();
  if (error) {
    console.error("[scorm/commit] update failed:", error.message);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // ADR 0014 step 4: a revision visit's commit ends here: no writer call, no
  // email, no webhook. The answer carries the row's values, which this commit
  // did not change.
  if (decision.revisionOnly) {
    return NextResponse.json({
      ok: true,
      completion_status: currentCompletion ?? "in_progress",
      success_status: currentSuccess ?? "unknown",
      status: currentStatus ?? "in_progress",
      score: a.score ?? null,
    });
  }

  // ADR 0024 phase 3 (see the header): the writer, then the mail, then the
  // webhook. A skipped or failed answer ends here: no mail and no webhook.
  const writer = await recordLearningActivityInRequest(svc, attemptId);
  if (writer.kind === "answered") {
    if (writer.notices.length > 0) {
      await failSoft(attemptId, "mail", async () => {
        await queueCompletionNotices(svc, {
          attemptId,
          organizationId: a.organization_id ?? "",
          userId: user.id,
          learnerEmail: user.email ?? "",
          // The row's score: this commit's, or the one it left in place.
          score: score ?? a.score ?? null,
          notices: writer.notices,
          portalBase: await originFromRequest().catch(() => ""),
        });
      });
    }
    // A marker is terminal: that row's message is never sent.
    if (!a.webhook_skip_reason) {
      await failSoft(attemptId, "webhook", async () => {
        const before = {
          complete: isCompletedAttempt(a),
          successStatus: normalizeSuccess(a.success_status),
          webhookAt: a.completion_webhook_at,
        };
        const after = {
          complete: isCompletedAttempt({ completion_status, success_status }),
          successStatus: normalizeSuccess(success_status),
        };
        const message = decideCompletionWebhook({
          official: writer.official || !after.complete,
          before,
          after,
          batch: { completingStatementCarriedSuccess: true, terminated: false },
        });
        const pathFacts =
          writer.context.kind === "path"
            ? { passedEver: writer.passedEver, passedByRule: writer.passedByRule, doneRecordedAt: writer.doneRecordedAt }
            : undefined;
        if (message === "fire") {
          await fireCompletionWebhookForAttempt(attemptId, writer.attemptNumber, { pathFacts });
        } else if (message === "refire" && typeof before.webhookAt === "string") {
          console.warn(JSON.stringify({ event: "webhook_refired", attempt_id: attemptId }));
          await fireCompletionWebhookForAttempt(attemptId, writer.attemptNumber, { refireFrom: before.webhookAt, pathFacts });
        } else if (message === "hold") {
          console.warn(JSON.stringify({ event: "webhook_held", attempt_id: attemptId }));
        }
      });
    }
  }

  return NextResponse.json({
    ok: true,
    completion_status,
    success_status,
    status,
    score,
  });
}

/** A step after the save: whatever it throws, the next step runs and the learner's answer stands. */
async function failSoft(attemptId: string, step: "mail" | "webhook", run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (e) {
    console.warn(JSON.stringify({ event: "completion_step_failed", attempt_id: attemptId, step, error: e instanceof Error ? e.name : "unknown" }));
  }
}

/**
 * ADR 0010 refusal body: the error code, the attempt's manifest_type for a
 * 409 (that string only, no ids) and a fixed message.
 */
function runtimeRefusalResponse(r: CommitRuntimeRefusal) {
  const { status, ...body } = r;
  return NextResponse.json(body, { status });
}
