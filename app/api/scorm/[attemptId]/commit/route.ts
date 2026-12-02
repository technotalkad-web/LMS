import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveOrgMembership } from "@/lib/auth/org-membership";
import { ensureEngineVersion, updateAttemptFailSoft } from "@/lib/courses/progress";
import { outcomeFinalVerdict, type OutcomeFinalVerdict } from "@/lib/courses/engine-version";
import { attemptAbandonedResponse } from "@/lib/attempts/abandon";
import { fetchReferenceCodes } from "@/lib/reference-codes";
import { classifyAttempt } from "@/lib/scoring/attempt-kind";
import { readWithContextFilter, withoutPreviews, type ContextFilterState } from "@/lib/scoring/context-read";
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
import { logNotQueued, sendNotification, type SendArgs } from "@/lib/notifications/send";
import { openRun } from "@/lib/notifications/smtp-state";
import { attemptKey, queueMail, type OutboxMail } from "@/lib/notifications/outbox";
import { createClient as createServiceClient, type SupabaseClient } from "@supabase/supabase-js";
import { originFromRequest } from "@/lib/http/origin";
import { fireCompletionWebhook } from "@/lib/integrations/webhook";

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
 * included. The answer carries the row's values, so no webhook and no email fire;
 * classification and both RPCs run as for any commit. Under any other verdict the
 * one-time upgrade stays, logged, and on `unknown` or `unreadable` also recorded.
 * The `is_revision` branch comes first.
 *
 * ADR 0024 step 60 (phase 2, P2-5 item 5): a Preview's row (`context_kind =
 * 'preview'`) is written as any learner's row is, and is never official: the
 * commit ends after the write, before classification, so no RPC (points, streak,
 * journey credit), no completion email, no CRM webhook and no path completion is
 * made for it. The row comes from the select("*") above, so on a database
 * without 0107 the key is absent and every row reads as today's. Phase 3's
 * writer replaces the check with its own answer, which says the same.
 *
 * Completion mail (migration 0118, the tenant mail waiting list): the course's
 * mail and one for each learning path this commit finished are put on the
 * waiting list in one insert, after the attempt, the points, the journey
 * credit, the webhook and the path reads, and nothing here waits for a send;
 * the list's drain sends them. Each mail's key is
 * `attempt:<attempt id>:<event>:<course or path id>`, so a second commit of
 * the same attempt queues nothing more. One run of the organisation's mail is
 * opened for them (its three reads). A mail the run's own gate refuses (no
 * SMTP set up, a pause, settings that could not be read) is not queued: it
 * goes through the run as it did before the list, which records it and sends
 * nothing. On a database without the list the mail is sent here, last, as
 * before it. Any other failed insert sends nothing, logs the attempt's id
 * and a code, never an address, and writes one failed notification_log row
 * for each mail it did not take (queue_unwritable), in one insert, while the
 * run can still make a call.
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
        /** 0107 (ADR 0024); undefined on a database without it. */
        context_kind?: string | null;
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
    // a change: no justCompleted, no justPassed, and the echo is the row's.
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

  // ADR 0014 step 4: a revision visit's commit ends here: no classification,
  // no RPC, no milestone, no webhook, no email. The answer carries the row's
  // values, which this commit did not change.
  if (decision.revisionOnly) {
    return NextResponse.json({
      ok: true,
      completion_status: currentCompletion ?? "in_progress",
      success_status: currentSuccess ?? "unknown",
      status: currentStatus ?? "in_progress",
      score: a.score ?? null,
    });
  }

  // ADR 0024 step 60 (P2-5 item 5): a Preview is never official, so its commit
  // ends here, after its own row is written: no classification, no RPC, no
  // milestone, no webhook, no email, no path completion. The answer is the
  // write's, as for any learner.
  if (a.context_kind === "preview") {
    return NextResponse.json({
      ok: true,
      completion_status,
      success_status,
      status,
      score,
    });
  }

  // 0081 revision rule: once the attempt is complete, decide whether it is
  // the learner's OFFICIAL attempt (inside the scoring window) or a revision
  // run. Only official completions move journey days, XP and the CRM
  // webhook; a revision run changes nothing but its own row.
  const nowComplete = completion_status === "completed" || success_status === "passed";
  let kind: Awaited<ReturnType<typeof classifyAttempt>> = null;
  if (nowComplete) {
    try {
      kind = await classifyAttempt(svc, attemptId);
    } catch (e) {
      console.warn("[scorm/commit] attempt classification failed (treated as official):", e);
    }
  }
  // A revision visit's row is never an official run (ADR 0014 step 4; it
  // returned above, and the gate says so again).
  const officialRun = a.is_revision !== true && (!nowComplete || !kind || kind.official);

  // Gamification engine: one fail-isolated RPC on EVERY commit (it self-detects
  // completion from the row just written, dedupes via unique keys, and updates
  // streak/XP/badges). A failure here must never fail the learner's commit.
  if (officialRun) {
    try {
      await svc.rpc("gamification_record_activity", { p_attempt_id: attemptId });
      // Yoddha journey (0058): credits the tagged day; no-ops for untagged
      // attempts and on databases without the function yet.
      await svc.rpc("journey_record_completion", { p_attempt_id: attemptId });
    } catch (e) {
      console.warn("[scorm/commit] gamification failed:", e);
    }
  }

  // If this commit transitioned the attempt to completed/passed, fire the
  // milestone notification once. Compare against previous values.
  const justCompleted =
    currentCompletion !== "completed" && completion_status === "completed";
  const justPassed =
    currentSuccess !== "passed" && success_status === "passed";
  if ((justCompleted || justPassed) && officialRun) {
    await (async () => {
      try {
        const { data: row } = await svc
          .from("course_attempts")
          .select(
            // Disambiguate the embed: course_versions <-> courses has TWO FKs
            // (course_versions.course_id and courses.current_version_id), so an
            // unqualified courses(...) embed errors out ("more than one
            // relationship found") and silently skipped the completion email.
            "organization_id, course_version_id, course_versions(course_id, courses!course_versions_course_id_fkey(title)), score"
          )
          .eq("id", attemptId)
          .maybeSingle();
        const r = row as
          | {
              organization_id?: string;
              course_versions?: {
                course_id?: string;
                courses?: { title?: string } | { title?: string }[];
              };
              score?: number | null;
            }
          | null;
        const orgId = r?.organization_id;
        const courseTitle = (() => {
          const c = r?.course_versions?.courses;
          if (!c) return undefined;
          if (Array.isArray(c)) return c[0]?.title;
          return c.title;
        })();
        if (!orgId) return;
        const { data: orgRow } = await svc
          .from("organizations")
          .select("name, slug")
          .eq("id", orgId)
          .maybeSingle();
        const portalBase = await originFromRequest();

        // CRM completion webhook (0071) — fail-isolated inside this already
        // fail-isolated block; the employee's CRM record updates in
        // near-real-time without polling.
        try {
          const { data: memRow } = await svc
            .from("organization_members")
            .select("employee_id")
            .eq("organization_id", orgId)
            .eq("user_id", user.id)
            .maybeSingle();
          const webhookCourseId = r?.course_versions?.course_id ?? "";
          const courseCodes = await fetchReferenceCodes(svc, "courses", [webhookCourseId]);
          await fireCompletionWebhook(orgId, {
            event: "course_completed",
            organization: (orgRow as { slug?: string } | null)?.slug ?? "",
            employee_id:
              (memRow as { employee_id?: string | null } | null)?.employee_id ?? null,
            email: user.email ?? null,
            user_id: user.id,
            course_id: webhookCourseId,
            course_code: courseCodes.get(webhookCourseId) ?? null,
            course_title: courseTitle ?? "",
            score: typeof r?.score === "number" ? Math.round(r.score * 100) : null,
            passed: justPassed || success_status === "passed",
            completed_at: new Date().toISOString(),
            attempt_number: kind?.attemptNumber ?? null,
            official: true,
          });
        } catch (e) {
          console.warn("[scorm/commit] CRM webhook failed:", e);
        }
        // The completion mail. The attempt, the points, the journey credit and
        // the webhook are all written above, and nothing below waits for a
        // send. One run of the organisation's mail for every mail of this
        // commit, opened as a single send opens its own (no request budget).
        const run = await openRun({ organizationId: orgId, db: svc });
        const orgName = (orgRow as { name?: string } | null)?.name ?? "your org";
        const dashboard = portalBase
          ? `${portalBase}/${(orgRow as { slug?: string } | null)?.slug ?? ""}/dashboard`
          : "";
        const learner = { user_id: user.id, email: user.email ?? "" };
        const courseContext = {
          learner_name: user.email ?? "Learner",
          learner_email: user.email ?? undefined,
          course_name: courseTitle ?? "the course",
          org_name: orgName,
          score:
            typeof r?.score === "number"
              ? `Final score: ${Math.round(r.score * 100)}%.`
              : "",
          portal_url: dashboard,
        };
        const pathContext = {
          learner_name: user.email ?? "Learner",
          learner_email: user.email ?? undefined,
          org_name: orgName,
          portal_url: dashboard,
          direct_link: dashboard,
        };

        // ---- Did this completion close out a learning path? -----------
        // A path read that fails leaves the list empty: the course's mail is
        // queued all the same.
        const courseId = r?.course_versions?.course_id ?? null;
        let finished: FinishedPath[] = [];
        if (courseId) {
          try {
            finished = await finishedPathsOf(svc, user.id, orgId, courseId);
          } catch (e) {
            console.warn("[scorm/commit] path completion read failed:", e);
          }
        }

        // A completion mail through the run, as before the waiting list. The
        // run's gate decides it as it always has, and writes its row.
        const sendCourse = () =>
          sendNotification(
            { organizationId: orgId, event: "asset_completion", to: learner, context: courseContext },
            { run }
          );
        const sendPath = (p: FinishedPath) =>
          sendNotification(
            { organizationId: orgId, event: "path_completion", to: learner, context: { ...pathContext, path_name: p.name, path_id: p.id } },
            { run }
          );

        // One insert: the course's mail first, then each finished path's. A
        // learner with no address cannot wait on the list, so their mail
        // goes as it did before it.
        const answer = learner.email
          ? await queueMail(run, [
              {
                event: "asset_completion",
                to: learner,
                context: courseContext,
                key: attemptKey(attemptId, "asset_completion", courseId ?? courseVersionId),
              },
              ...finished.map((p): OutboxMail => ({
                event: "path_completion",
                to: learner,
                context: { ...pathContext, path_name: p.name, path_id: p.id },
                key: attemptKey(attemptId, "path_completion", p.id),
              })),
            ])
          : null;

        if (!answer || answer.kind === "missing") {
          // No waiting list on this database: sent here, last, as before it.
          await sendCourse();
          for (const p of finished) await sendPath(p);
          return;
        }
        const notQueued = new Map<string, number>();
        const notTaken: Array<{ args: SendArgs; error: string }> = [];
        for (const [k, q] of answer.results.entries()) {
          // Queued, or already waiting under its key: the drain sends it.
          if (q.status === "queued" || q.status === "duplicate") continue;
          if (q.status === "refused") {
            // Not for the list (no SMTP set up, a pause, settings that could
            // not be read): the same gate refuses it on the run, so no send
            // starts, and its row and the not-sent alert are written as
            // before the list.
            if (k === 0) await sendCourse();
            else await sendPath(finished[k - 1]);
            continue;
          }
          // The list did not take it: nothing is sent.
          notQueued.set(q.status, (notQueued.get(q.status) ?? 0) + 1);
          notTaken.push({
            args:
              k === 0
                ? { organizationId: orgId, event: "asset_completion", to: learner, context: courseContext }
                : { organizationId: orgId, event: "path_completion", to: learner, context: { ...pathContext, path_name: finished[k - 1].name, path_id: finished[k - 1].id } },
            error: q.error,
          });
        }
        for (const [code, count] of notQueued) {
          console.warn(JSON.stringify({ event: COMPLETION_NOT_QUEUED_EVENT, attempt_id: attemptId, code, count }));
        }
        // No administrator reads this answer: each mail not taken gets one failed log row, in one insert.
        await logNotQueued(run, notTaken);
      } catch (e) {
        console.warn("[scorm/commit] notify failed:", e);
      }
    })();
  }

  return NextResponse.json({
    ok: true,
    completion_status,
    success_status,
    status,
    score,
  });
}

/**
 * ADR 0010 refusal body: the error code, the attempt's manifest_type for a
 * 409 (that string only, no ids) and a fixed message.
 */
function runtimeRefusalResponse(r: CommitRuntimeRefusal) {
  const { status, ...body } = r;
  return NextResponse.json(body, { status });
}

/** The fixed log line of a completion mail the waiting list did not take: the attempt's id, a code and a count, never an address. */
const COMPLETION_NOT_QUEUED_EVENT = "completion_mail_not_queued";

type FinishedPath = { id: string; name: string };

/**
 * The learning paths this learner has now finished within the path, each
 * with its name: the paths that hold the course, those the learner is
 * assigned to (directly, by a team of the organisation, or organisation-wide),
 * and of those the ones whose every course has a completed or passed attempt
 * launched from within that path. Empty when any step finds nothing; a read
 * that fails reads as nothing, as before.
 */
async function finishedPathsOf(
  svc: SupabaseClient,
  userId: string,
  orgId: string,
  courseId: string
): Promise<FinishedPath[]> {
  // Find paths containing this course.
  const { data: stepRows } = await svc
    .from("learning_path_courses")
    .select("path_id")
    .eq("course_id", courseId);
  const candidatePathIds = (stepRows ?? []).map(
    (s) => s.path_id as string
  );
  if (candidatePathIds.length === 0) return [];

  // Which of those paths is this user actually assigned to?
  // Reuse the assignment-expansion: direct, team, or org-wide.
  const { data: teamRows2 } = await svc
    .from("team_members")
    .select("team_id, teams!inner(organization_id)")
    .eq("user_id", userId);
  const teamIds = ((teamRows2 ?? []) as Array<{
    team_id: string;
    teams:
      | { organization_id: string }
      | Array<{ organization_id: string }>;
  }>)
    .filter((tr) => {
      const t = Array.isArray(tr.teams) ? tr.teams[0] : tr.teams;
      return t?.organization_id === orgId;
    })
    .map((tr) => tr.team_id);

  const { data: paRows } = await svc
    .from("learning_path_assignments")
    .select("path_id, assignee_type, user_id, team_id")
    .in("path_id", candidatePathIds);
  const assignedPathIds = new Set(
    ((paRows ?? []) as Array<{
      path_id: string;
      assignee_type: "user" | "team" | "org";
      user_id: string | null;
      team_id: string | null;
    }>)
      .filter(
        (a) =>
          (a.assignee_type === "user" && a.user_id === userId) ||
          a.assignee_type === "org" ||
          (a.assignee_type === "team" &&
            a.team_id &&
            teamIds.includes(a.team_id))
      )
      .map((a) => a.path_id)
  );
  if (assignedPathIds.size === 0) return [];

  // For each assigned path, check whether the user has completed
  // every course in it.
  const { data: allSteps } = await svc
    .from("learning_path_courses")
    .select("path_id, course_id")
    .in("path_id", Array.from(assignedPathIds));
  const stepsByPath = new Map<string, string[]>();
  for (const s of (allSteps ?? []) as Array<{
    path_id: string;
    course_id: string;
  }>) {
    const arr = stepsByPath.get(s.path_id) ?? [];
    arr.push(s.course_id);
    stepsByPath.set(s.path_id, arr);
  }
  const allCourseIds = Array.from(
    new Set(Array.from(stepsByPath.values()).flat())
  );
  const { data: vRows } = await svc
    .from("course_versions")
    .select("id, course_id")
    .in("course_id", allCourseIds);
  const verToCourse = new Map(
    ((vRows ?? []) as Array<{ id: string; course_id: string }>).map(
      (v) => [v.id, v.course_id]
    )
  );
  const verIds = Array.from(verToCourse.keys());
  // ADR 0024 P2-5 item 5b: a Preview never completes a path step, so the
  // read drops `context_kind = 'preview'` rows (a by-role row the 0107
  // paste labelled keeps its path tag). On a database without 0107 the
  // filter's missing-column error reads today's select once
  // (readWithContextFilter). Phase 3's writer replaces this read.
  const previews: ContextFilterState = { applies: null };
  const { data: aRows } = verIds.length
    ? await readWithContextFilter(previews, (apply) =>
        withoutPreviews(
          svc
            .from("course_attempts")
            .select(
              "course_version_id, completion_status, success_status, learning_path_id"
            )
            .eq("user_id", userId)
            .in("course_version_id", verIds),
          apply
        )
      )
    : { data: [] };
  // Path completion counts ONLY attempts launched from WITHIN the path
  // (learning_path_id === that path). A standalone completion of the same
  // module does not retroactively advance a path. (Product decision L2.)
  // Done-courses are keyed per path.
  const doneByPath = new Map<string, Set<string>>();
  for (const a of (aRows ?? []) as Array<{
    course_version_id: string;
    completion_status: string;
    success_status: string;
    learning_path_id: string | null;
  }>) {
    if (!a.learning_path_id) continue;
    if (
      a.completion_status === "completed" ||
      a.success_status === "passed"
    ) {
      const cid = verToCourse.get(a.course_version_id);
      if (!cid) continue;
      const set = doneByPath.get(a.learning_path_id) ?? new Set<string>();
      set.add(cid);
      doneByPath.set(a.learning_path_id, set);
    }
  }

  // Resolve names for any path the user has now finished within-path.
  const finishedPathIds = Array.from(assignedPathIds).filter((pid) => {
    const steps = stepsByPath.get(pid) ?? [];
    const done = doneByPath.get(pid) ?? new Set<string>();
    return steps.length > 0 && steps.every((cid) => done.has(cid));
  });
  if (finishedPathIds.length === 0) return [];

  const { data: pathNameRows } = await svc
    .from("learning_paths")
    .select("id, name")
    .in("id", finishedPathIds);
  return ((pathNameRows ?? []) as Array<{ id: string; name: string }>).map((p) => ({ id: p.id, name: p.name }));
}
