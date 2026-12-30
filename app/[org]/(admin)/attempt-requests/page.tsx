import { redirect } from "next/navigation";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import { canManage } from "@/lib/auth/permissions";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { computeScoring, isCompletedAttempt, type ScorableAttempt } from "@/lib/scoring/policy";
import { resolvePolicies } from "@/lib/scoring/resolve";
import {
  fetchPassRequired,
  grantSnapshotForUsers,
  isMissingColumn,
  readPagedWithOptionalColumn,
  type GrantSnapshot,
  type PgError,
} from "@/lib/scoring/attempt-kind";
import { officialHistory, officialResultAt, type OfficialHistory } from "@/lib/scoring/official-history";
import { readWithContextFilter, withoutPreviews, type ContextFilterState } from "@/lib/scoring/context-read";
import { resultStands, type ContextPlace } from "@/lib/attempts/request-decision";
import { resolvedStepRule } from "@/lib/paths/progress";
import { fetchReferenceCodes } from "@/lib/reference-codes";
import { resolveEmails } from "@/lib/users/emails";
import { AttemptRequestsQueue, type AttemptRequestRow, type BulkCourse } from "./attempt-requests-queue";

export const dynamic = "force-dynamic";

/** One learning path of the organisation: its name, and its steps' own pass rules by course. */
type PathFacts = { id: string; name: string; active: boolean; steps: Map<string, boolean | null> };

export default async function AttemptRequestsPage({
  params,
}: {
  params: Promise<{ org: string }>;
}) {
  const { org: orgSlug } = await params;
  const { org, role } = await requireOrgAccess(orgSlug);
  if (!canManage(role)) {
    redirect(`/${orgSlug}/dashboard?denied=1`);
  }

  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  // All requests for the org, newest first. Fail-soft on a pre-0083 DB so the
  // page renders empty instead of 500ing before the migration lands.
  let raw: Array<{
    id: string;
    user_id: string;
    course_id: string;
    status: "pending" | "approved" | "rejected" | "expired";
    /** "restart": re-issued by a forced restart (0103, ADR 0014 step 8). */
    source: "request" | "bulk" | "manager" | "ticket" | "restart";
    reason: string | null;
    decision_note: string | null;
    decided_by: string | null;
    decided_at: string | null;
    expires_at: string | null;
    used_at: string | null;
    /** The retake this grant opened (0083); null while unused. */
    used_attempt_id?: string | null;
    created_at: string;
    /** 0085 — undefined before the migration. */
    attempts_used?: number | null;
    /** 0107, the product the row belongs to; undefined before the migration (one undivided context). */
    context_kind?: "individual" | "path" | "journey";
    context_key?: string;
    learning_path_id?: string | null;
  }> = [];
  try {
    // select("*") for deploy safety across the 0085 attempts_used column.
    const { data, error } = await svc
      .from("attempt_requests")
      .select("*")
      .eq("organization_id", org.id)
      .order("created_at", { ascending: false });
    if (!error) raw = (data ?? []) as typeof raw;
  } catch {
    /* pre-0083 */
  }

  const courseIds = [...new Set(raw.map((r) => r.course_id))];
  const userIds = [...new Set(raw.map((r) => r.user_id))];
  const deciderIds = [...new Set(raw.map((r) => r.decided_by).filter((x): x is string => !!x))];

  // Course titles + human-readable codes.
  const courseTitle = new Map<string, string>();
  if (courseIds.length) {
    const { data } = await svc.from("courses").select("id, title").in("id", courseIds);
    for (const c of (data ?? []) as Array<{ id: string; title: string }>) courseTitle.set(c.id, c.title);
  }
  const courseCodes = await fetchReferenceCodes(svc, "courses", courseIds);

  // Emails + names for learners and deciders.
  const emailMap = await resolveEmails(svc, [...userIds, ...deciderIds]);
  const nameByUser = new Map<string, string>();
  if (userIds.length) {
    const { data } = await svc.from("profiles").select("id, first_name, last_name").in("id", userIds);
    for (const p of (data ?? []) as Array<{ id: string; first_name: string | null; last_name: string | null }>) {
      const n = [p.first_name, p.last_name].filter(Boolean).join(" ").trim();
      if (n) nameByUser.set(p.id, n);
    }
  }

  // The organisation's learning paths, in one read (ADR 0024 step 37): the
  // name a path row's chip shows, the step's own pass rule its result is
  // judged by, and the paths a bulk grant can be made in. A database without
  // 0107 has no step rule, no path row and no path grant: no paths then.
  // After any other failed read a pending path row cannot be judged, so it
  // reads "History unavailable" and cannot be approved from here.
  const paths = new Map<string, PathFacts>();
  const { data: pathRows, error: pathErr } = await svc
    .from("learning_paths")
    .select("id, name, is_active, learning_path_courses(course_id, pass_required)")
    .eq("organization_id", org.id)
    .order("name");
  const pathsRead = !pathErr && pathRows != null;
  const pathsUnreadable = !pathsRead && !isMissingColumn(pathErr as PgError, "pass_required");
  if (pathsUnreadable) {
    console.warn(JSON.stringify({ event: "attempt_requests_paths_unreadable", org_id: org.id, code: pathErr?.code ?? "error" }));
  }
  for (const p of (pathRows ?? []) as unknown as Array<{
    id: string;
    name: string;
    is_active: boolean | null;
    learning_path_courses: Array<{ course_id: string; pass_required: boolean | null }> | null;
  }>) {
    paths.set(p.id, {
      id: p.id,
      name: p.name,
      active: p.is_active === true,
      steps: new Map((p.learning_path_courses ?? []).map((s) => [s.course_id, s.pass_required])),
    });
  }
  /** The product a row belongs to: its own context, the Individual course's on a database without 0107. */
  const contextOf = (r: { context_key?: string | null }) => r.context_key ?? "individual";
  const resultKey = (userId: string, courseId: string, contextKey: string) => `${userId}:${courseId}:${contextKey}`;

  // Per (learner, course, product context) across all versions: the live
  // official score/status (pending rows), whether that result stands (the
  // queue's confirmation box, ADR 0014 step 11 (4)), and the official-result
  // chain (ADR 0014 step 7), from which a decided row reads its request-time
  // result. One product's attempts never show in another's row (ADR 0024
  // step 37), as the routes decide it.
  const pct = (v: number | null) => (v !== null ? Math.round(v * 100) : null);
  type Current = {
    score: number | null;
    status: string | null;
    used: number;
    stands: boolean;
    history: OfficialHistory | null;
  };
  const current = new Map<string, Current>();
  /** Every attempt read, by its id: a grant names the retake it opened by id, whatever that attempt's context (note N9). */
  const attemptById = new Map<string, ScorableAttempt>();
  // The grant links are read strictly (ADR 0014:188): on a failed grant read,
  // a failed versions read or a failed attempts page (below), every decided
  // row reads "History unavailable" in place of its request-time result and
  // the queue disables Approve (the PATCH route stays the backstop); after a
  // failed grant read the live figures also use no retake ids for this render.
  let historyUnavailable = false;
  if (courseIds.length && userIds.length) {
    const { data: verRows, error: verErr } = await svc
      .from("course_versions")
      .select("id, course_id")
      .in("course_id", courseIds);
    // A failed versions read (or an answer with neither rows nor an error)
    // leaves no attempts to read, so the chain would be empty, not unread:
    // the history reads unavailable, as on a failed attempts page.
    if (verErr || !verRows) {
      historyUnavailable = true;
      console.warn(
        JSON.stringify({ event: "attempt_requests_versions_unreadable", org_id: org.id, code: verErr?.code ?? "error" })
      );
    }
    const verToCourse = new Map<string, string>();
    const verIds: string[] = [];
    for (const v of (verRows ?? []) as Array<{ id: string; course_id: string }>) {
      verToCourse.set(v.id, v.course_id);
      verIds.push(v.id);
    }
    const attByContext = new Map<string, ScorableAttempt[]>();
    if (verIds.length) {
      // The rows carry `status` and `is_revision` (the narrower-select
      // fallback, readPagedWithOptionalColumn: the first page decides the
      // column list for the rest), so an abandoned or a revision visit's row
      // never counts. A page with neither rows nor an error is an error
      // (nullIsError), never the end of the read. A preview never counts
      // either (ADR 0024 steps 49 and 80, P2-3): the read drops
      // `context_kind = 'preview'` rows, and on a database without 0107 the
      // filter's missing-column error reads today's select once
      // (readWithContextFilter, one decision for every page). The same
      // decision adds the row's context to the select; `context_kind` is
      // first, so it is the column a database without 0107 names.
      const ATTEMPT_COLUMNS = "id, user_id, course_version_id, status, score, started_at, completed_at, completion_status, success_status";
      type Row = ScorableAttempt & { user_id: string; course_version_id: string; context_key?: string | null };
      const previews: ContextFilterState = { applies: null };
      const attemptsRead = await readPagedWithOptionalColumn<Row>(
        "is_revision",
        (cols, from, to) =>
          readWithContextFilter(previews, (apply) =>
            withoutPreviews(
              svc
                .from("course_attempts")
                .select(apply ? `${cols}, context_kind, context_key` : cols)
                .in("course_version_id", verIds)
                .in("user_id", userIds),
              apply
            )
              .order("id")
              .range(from, to)
          ) as unknown as PromiseLike<{ data: Row[] | null; error: PgError }>,
        ATTEMPT_COLUMNS,
        { nullIsError: true }
      );
      // A failed attempts page leaves the lists partial, so the chain built
      // from them could be wrong: the history reads unavailable, as on a
      // failed grant read (ADR 0014:188).
      if (attemptsRead.error) {
        historyUnavailable = true;
        console.warn(
          JSON.stringify({ event: "attempt_requests_attempts_unreadable", org_id: org.id, code: attemptsRead.error.code ?? "error" })
        );
      }
      for (const a of attemptsRead.data) {
        const cid = verToCourse.get(a.course_version_id);
        if (!cid) continue;
        const key = resultKey(a.user_id, cid, contextOf(a));
        attByContext.set(key, [...(attByContext.get(key) ?? []), a]);
        attemptById.set(a.id, a);
      }
    }
    const policies = await resolvePolicies(svc, courseIds);
    const passRequired = await fetchPassRequired(svc, courseIds);
    let snapshots = new Map<string, GrantSnapshot>();
    try {
      snapshots = await grantSnapshotForUsers(svc, org.id, courseIds, userIds);
    } catch (e) {
      historyUnavailable = true;
      console.warn(
        JSON.stringify({ event: "attempt_requests_grants_unreadable", org_id: org.id, code: (e as { code?: string })?.code ?? "error" })
      );
    }
    // The pass rule of the row's own context: a path step's (its own, else the
    // course's), the course's for the Library. Null when there is none to
    // judge by: a journey day, or a path or step that is gone, which the
    // approval refuses by name.
    const ruleOf = (r: (typeof raw)[number]): boolean | null => {
      const course = passRequired.has(r.course_id);
      if (contextOf(r) === "individual") return course;
      const step = r.learning_path_id ? paths.get(r.learning_path_id)?.steps.get(r.course_id) : undefined;
      return step === undefined ? null : resolvedStepRule(step, course);
    };
    for (const r of raw) {
      const key = resultKey(r.user_id, r.course_id, contextOf(r));
      if (current.has(key)) continue;
      const list = attByContext.get(key) ?? [];
      // Every context's grants of the pair: a retake is known by the grant
      // that opened it, whatever that grant's own context (note N9).
      const snap = snapshots.get(`${r.user_id}:${r.course_id}`);
      const rule = ruleOf(r);
      const sc = computeScoring(list, policies.get(r.course_id)!, snap?.retakeIds ?? []);
      current.set(key, {
        score: pct(sc.officialScore),
        status: sc.officialStatus,
        used: sc.scoredAttempts,
        stands: !historyUnavailable && rule !== null && resultStands(sc, rule),
        history: historyUnavailable ? null : officialHistory(list, snap?.rows ?? []),
      });
    }
  }

  /** The retake a used grant opened, from its own row (ADR 0014 step 7: "Opened retake: <status, score>"). */
  const openedRetake = (attemptId: string): AttemptRequestRow["opened_retake"] => {
    const a = attemptById.get(attemptId);
    if (!a) return { attempt_id: attemptId, status: null, score: null };
    const status = isCompletedAttempt(a)
      ? a.success_status === "passed"
        ? "passed"
        : a.success_status === "failed"
          ? "failed"
          : "completed"
      : a.status === "abandoned"
        ? "reset"
        : "in_progress";
    return { attempt_id: attemptId, status, score: isCompletedAttempt(a) ? pct(a.score) : null };
  };

  const rows: AttemptRequestRow[] = raw.map((r) => {
    const cur = current.get(resultKey(r.user_id, r.course_id, contextOf(r))) ?? { score: null, status: null, used: 0, stands: false, history: null };
    // Attempts used when the request was made: the stored value is the truth for
    // the history (live scoring moves on after a grant); fall back to live for
    // pending rows and any row written before 0085.
    const used = typeof r.attempts_used === "number" ? r.attempts_used : cur.used;
    // A decided row shows the official result at request time (the chain
    // before created_at), never the live status (ADR 0014 step 7).
    const atRequest = r.status !== "pending" && cur.history ? officialResultAt(cur.history, r.created_at) : null;
    const place: ContextPlace | null = r.context_kind
      ? { kind: r.context_kind, path_name: (r.learning_path_id && paths.get(r.learning_path_id)?.name) || null }
      : null;
    return {
      id: r.id,
      place,
      status: r.status,
      source: r.source,
      reason: r.reason,
      decision_note: r.decision_note,
      decided_at: r.decided_at,
      decided_by_email: r.decided_by ? emailMap.get(r.decided_by) ?? null : null,
      expires_at: r.expires_at,
      used_at: r.used_at,
      created_at: r.created_at,
      user_id: r.user_id,
      learner_name: nameByUser.get(r.user_id) ?? null,
      learner_email: emailMap.get(r.user_id) ?? r.user_id.slice(0, 8),
      course_id: r.course_id,
      course_title: courseTitle.get(r.course_id) ?? "Untitled course",
      course_code: courseCodes.get(r.course_id) ?? null,
      current_score: cur.score,
      current_status: cur.status,
      attempts_used: used,
      request_time_result: atRequest ? { score: pct(atRequest.score), status: atRequest.status } : null,
      history_unavailable: historyUnavailable || (r.status === "pending" && r.context_kind === "path" && pathsUnreadable),
      result_stands: r.status === "pending" && cur.stands,
      opened_retake: r.status === "approved" && r.used_attempt_id ? openedRetake(r.used_attempt_id) : null,
    };
  });

  // Course list for the bulk-grant panel (all active modules in the org).
  const { data: allCourses } = await svc
    .from("courses")
    .select("id, title")
    .eq("organization_id", org.id)
    .order("title");
  const bulkCourses: BulkCourse[] = ((allCourses ?? []) as Array<{ id: string; title: string }>).map((c) => ({
    id: c.id,
    title: c.title,
    code: courseCodes.get(c.id) ?? null,
    paths: pathsRead ? [...paths.values()].filter((p) => p.active && p.steps.has(c.id)).map((p) => ({ id: p.id, name: p.name })) : null,
  }));

  return (
    <AttemptRequestsQueue
      rows={rows}
      courses={bulkCourses}
      orgSlug={orgSlug}
      orgName={org.name}
    />
  );
}
