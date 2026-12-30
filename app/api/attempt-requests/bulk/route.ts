import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { CHECK_FAILED } from "@/lib/auth/api-admin";
import { countingMemberIds, resolveOrgMembership } from "@/lib/auth/org-membership";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { originFromRequest } from "@/lib/http/origin";
import { computeScoring, type ScorableAttempt } from "@/lib/scoring/policy";
import { resolvePolicy } from "@/lib/scoring/resolve";
import {
  fetchPassRequired,
  grantSnapshotForUsers,
  readPagedWithOptionalColumn,
  type GrantSnapshot,
  type PgError,
} from "@/lib/scoring/attempt-kind";
import { individualContextOnly, readWithContextFilter, type ContextFilterState } from "@/lib/scoring/context-read";
import { contextKeyOf } from "@/lib/scoring/context";
import { bulkEligibility } from "@/lib/attempts/request-decision";
import { CONTEXT_MESSAGES, closeLapsedGrants, contextInsertTags, inRequestContext, parseRequestContext, readPathStepRule, wireContext, type RequestPlace } from "@/lib/attempts/request-context";
import { resolveEmailsStrict } from "@/lib/users/emails";
import { MIDDLEWARE_CALLS, countCalls, openRun, recordRecipientsUnreadable, requestBudget, spendCalls } from "@/lib/notifications/smtp-state";
import { RECIPIENTS_UNREADABLE, addMailOutcome, mailCounts, type MailCounts, type MailOutcome } from "@/lib/notifications/send";
import {
  ADMIN_ROLES,
  expiryFromDays,
  notifyLearnerOfDecision,
} from "@/lib/attempts/requests";

/**
 *   POST /api/attempt-requests/bulk?orgSlug=acme
 *   body: { courseId, expires_in_days?, context? }
 *
 * Grant one extra official attempt to EVERY learner who has an official
 * result on this module and did not pass — no individual request needed.
 * Each grant is an approved `source='bulk'` row the learner's next launch
 * consumes. Learners who already hold an open request or an unused grant are
 * skipped (the partial unique index would reject a second one; a grant that
 * lapsed unused is closed first and holds nobody back), and so are
 * learners whose granted retake is still in progress (ADR 0014 step 11 (5),
 * counted in `skipped_live_retake`). A learner who passed is never granted
 * here: they ask from the course page and the admin approves with the
 * confirmation. Every read is error-checked (the versions, the attempts, the
 * grants, the open requests): any error answers 503 and nothing is inserted.
 *
 * ADR 0024 step 37: the grants are for one product context
 * (lib/attempts/request-context.ts): `context` absent is the Individual
 * course; `{kind: "path", path_id}` is a step of that learning path, which
 * must be this organisation's, active and hold the course. The attempts, the
 * open rows and the pass rule are that context's, and the rows inserted
 * carry it, so a learner who failed the step only is not granted a Library
 * retry, nor the reverse, and an open row elsewhere holds nobody back. A
 * Preview is in no such context. The learners come from the context's own
 * attempt rows; whether one still holds the path is not read here for each
 * of them: a grant is used only by a launch the resolver admits to that
 * path. This route scores many learners, so it pages the rows itself
 * instead of reading each learner through readContextResult.
 *
 * On a database without 0107 the Individual filter's missing-column error
 * reads today's rows once (individualContextOnly), and a path answers 503;
 * any other error answers 503 and nothing is inserted.
 */
/** `status` is a 0002 column; only `is_revision` (0103) can be missing (the narrower-select fallback). */
const ATTEMPT_COLUMNS = "id, user_id, status, score, started_at, completed_at, completion_status, success_status";
function svc() {
  return createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

function normalizeRole(raw: string | null | undefined): string {
  if (raw === "owner") return "super_owner";
  if (raw === "member") return "user";
  return raw ?? "";
}

export async function POST(request: Request) {
  // ADR 0029 rule FP2: the request's one budget, counted from its first
  // call (the middleware's), each call where it is made, every page and
  // fallback included, so the mail is sized on the calls really made.
  const budget = requestBudget({ spent: MIDDLEWARE_CALLS });
  const orgSlug = new URL(request.url).searchParams.get("orgSlug");
  if (!orgSlug) return NextResponse.json({ error: "orgSlug required" }, { status: 400 });
  const body = (await request.json().catch(() => ({}))) as {
    courseId?: string;
    expires_in_days?: number | null;
    /** ADR 0024 step 37: the product the grants are for; parseRequestContext reads it. */
    context?: unknown;
  };
  const parsed = parseRequestContext(body.context);
  if (!parsed.ok) return NextResponse.json({ error: CONTEXT_MESSAGES[parsed.reason] }, { status: 400 });
  const context = parsed.context;
  if (!body.courseId) return NextResponse.json({ error: "courseId required" }, { status: 400 });

  const supabase = await createClient();
  spendCalls(budget, 1);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // ADR 0030: the org and the caller's role, from a membership that counts.
  // Two calls: the organisation by its slug, then the caller's member row.
  spendCalls(budget, 2);
  const caller = await resolveOrgMembership<{ id: string; name: string }>(supabase, { slug: orgSlug }, user.id, "id, name");
  if (caller === "unreadable") return NextResponse.json({ error: CHECK_FAILED }, { status: 503 });
  if (caller === "none") return NextResponse.json({ error: "Org not found" }, { status: 404 });
  const org = caller.org;
  if (!ADMIN_ROLES.includes(normalizeRole(caller.role) as (typeof ADMIN_ROLES)[number])) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const s = svc();
  spendCalls(budget, 1);
  const { data: course } = await s
    .from("courses")
    .select("id, title")
    .eq("id", body.courseId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!course) return NextResponse.json({ error: "Course not found" }, { status: 404 });

  // ADR 0014 step 11 (5): every read before the insert fails closed.
  const unreadable = (read: string) => {
    console.warn(JSON.stringify({ event: "bulk_grant_records_unreadable", course_id: course.id, read }));
    return NextResponse.json({ error: "records_unreadable" }, { status: 503 });
  };

  // A path: this organisation's, active, with the course on it, and its step's pass rule.
  let stepRule: boolean | null = null;
  let place: RequestPlace = { kind: "individual" };
  if (context.kind === "path") {
    const rule = await readPathStepRule(s, org.id, context.pathId, course.id, countCalls(budget));
    if (!rule.ok) {
      if (rule.reason === "unreadable") return unreadable("path_step");
      if (rule.reason === "no_context_schema") return NextResponse.json({ error: CONTEXT_MESSAGES.not_available_yet }, { status: 503 });
      return NextResponse.json({ error: CONTEXT_MESSAGES.not_a_step }, { status: 404 });
    }
    stepRule = rule.passRequired;
    place = { ...context, name: rule.pathName };
  }

  // All version ids of the module (scoring spans versions/languages).
  spendCalls(budget, 1);
  const { data: verRows, error: verErr } = await s
    .from("course_versions")
    .select("id")
    .eq("course_id", course.id);
  if (verErr || !verRows) return unreadable("versions");
  const verIds = (verRows as Array<{ id: string }>).map((v) => v.id);
  if (verIds.length === 0) {
    return NextResponse.json({ ok: true, context: wireContext(context), granted: 0, skipped: 0, skipped_live_retake: 0, failed_total: 0 });
  }

  // Every attempt on those versions, paginated, grouped by learner. The rows
  // carry `status` and `is_revision` (the narrower-select fallback,
  // readPagedWithOptionalColumn: the first page decides the column list for
  // the rest), so an abandoned or a revision visit's row never counts and a
  // live retake is seen. Any failed page, or a page with neither rows nor an
  // error, answers 503. Only the context's rows are read (the header), one
  // decision for every page of this request. Each call is counted where it
  // is built.
  type Att = ScorableAttempt & { user_id: string };
  const inContext: ContextFilterState = { applies: null };
  const attemptsRead = await readPagedWithOptionalColumn<Att>(
    "is_revision",
    individualContextOnly<Att>(inContext, (cols, from, to, apply) => {
      spendCalls(budget, 1);
      return inRequestContext(s.from("course_attempts").select(cols).eq("organization_id", org.id).in("course_version_id", verIds), context, apply)
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: Att[] | null; error: PgError }>;
    }),
    ATTEMPT_COLUMNS,
    { nullIsError: true }
  );
  if (attemptsRead.error) return unreadable("attempts");
  const attempts = attemptsRead.data;
  const byUser = new Map<string, Att[]>();
  for (const a of attempts) byUser.set(a.user_id, [...(byUser.get(a.user_id) ?? []), a]);
  const userIds = [...byUser.keys()];
  if (userIds.length === 0) {
    return NextResponse.json({ ok: true, context: wireContext(context), granted: 0, skipped: 0, skipped_live_retake: 0, failed_total: 0 });
  }

  // One call each: the policy of one course, and its pass mark (a path's step has its own, above).
  spendCalls(budget, 1);
  const policy = await resolvePolicy(s, course.id);
  let passRequired = stepRule === true;
  if (stepRule === null) {
    spendCalls(budget, 1);
    passRequired = (await fetchPassRequired(s, [course.id])).has(course.id);
  }
  let snapshots: Map<string, GrantSnapshot>;
  try {
    snapshots = await grantSnapshotForUsers(s, org.id, [course.id], userIds, undefined, countCalls(budget));
  } catch {
    return unreadable("grants");
  }

  // "Failed" = the official attempt exists and did not pass (a failed verdict,
  // or — on a pass-required module — anything short of a pass), and no
  // granted retake is live (bulkEligibility, the rule's one definition).
  const failedUserIds: string[] = [];
  let skippedLiveRetake = 0;
  const usedByUser = new Map<string, number>(); // 0085: completed official attempts at grant time
  for (const uid of userIds) {
    const list = byUser.get(uid)!;
    const sc = computeScoring(list, policy, snapshots.get(`${uid}:${course.id}`)?.retakeIds ?? []);
    const verdict = bulkEligibility({ scoring: sc, attempts: list, passRequired });
    if (verdict === "retake_live") skippedLiveRetake++;
    if (verdict !== "grant") continue;
    failedUserIds.push(uid);
    usedByUser.set(uid, sc.scoredAttempts);
  }
  if (failedUserIds.length === 0) {
    return NextResponse.json({ ok: true, context: wireContext(context), granted: 0, skipped: 0, skipped_live_retake: skippedLiveRetake, failed_total: 0 });
  }

  // A grant that lapsed unused still holds the one open place of this
  // context: closed first. When that fails the read below still shows it and
  // the learner is skipped, never granted.
  await closeLapsedGrants(
    s,
    { orgId: org.id, courseId: course.id, userIds: failedUserIds, key: contextKeyOf(context) },
    inContext,
    countCalls(budget)
  );

  // Skip learners who already hold an OPEN row (pending, or approved+unused)
  // in this context — the partial unique index enforces one open row per
  // learner and context anyway.
  const { data: openRows, error: openErr } = await readWithContextFilter(inContext, (apply) => {
    spendCalls(budget, 1);
    return inRequestContext(
      s.from("attempt_requests").select("user_id, status, used_at").eq("course_id", course.id).in("user_id", failedUserIds),
      context,
      apply
    );
  });
  if (openErr || !openRows) return unreadable("open requests");
  const alreadyOpen = new Set<string>();
  for (const r of openRows as Array<{ user_id: string; status: string; used_at: string | null }>) {
    if (r.status === "pending" || (r.status === "approved" && r.used_at === null)) alreadyOpen.add(r.user_id);
  }
  const grantTo = failedUserIds.filter((uid) => !alreadyOpen.has(uid));
  if (grantTo.length === 0) {
    return NextResponse.json({
      ok: true,
      context: wireContext(context),
      granted: 0,
      skipped: failedUserIds.length,
      skipped_live_retake: skippedLiveRetake,
      failed_total: failedUserIds.length,
    });
  }

  const nowIso = new Date().toISOString();
  const expiresAt = expiryFromDays(body.expires_in_days);
  // 0085: attempts_used records the learner's completed official attempts at
  // grant time ("Nth attempt failed → granting (N+1)th"), kept for the history
  // and reports.
  const baseRows = grantTo.map((uid) => ({
    organization_id: org.id,
    course_id: course.id,
    user_id: uid,
    status: "approved",
    source: "bulk",
    decided_by: user.id,
    decided_at: nowIso,
    expires_at: expiresAt,
    ...contextInsertTags(context),
  }));
  const rows = baseRows.map((r, i) => ({ ...r, attempts_used: usedByUser.get(grantTo[i]) ?? null }));
  spendCalls(budget, 1);
  let { data: insertedRows, error: insErr } = await s
    .from("attempt_requests")
    .insert(rows)
    .select("user_id");
  // Fail-soft before 0085 lands: retry without the new column.
  if (insErr && (insErr as { code?: string }).code === "42703") {
    spendCalls(budget, 1);
    ({ data: insertedRows, error: insErr } = await s
      .from("attempt_requests")
      .insert(baseRows)
      .select("user_id"));
  }
  if (insErr) return NextResponse.json({ error: insErr.message }, { status: 400 });
  const grantedIds = ((insertedRows ?? []) as Array<{ user_id: string }>).map((r) => r.user_id);

  // Notify each granted learner. ADR 0030 rule 10: only those whose
  // membership counts, read once for all of them. A failed read of them or
  // of their addresses mails nobody and records the skip (ADR 0029); the
  // grants stand either way. The mails share one run (rule T4), and the
  // answer says how many were emailed and not, or that nobody was because
  // the recipients could not be read (`email`; absent when none was granted).
  // The addresses: one call for each 150 learners.
  if (grantedIds.length > 0) spendCalls(budget, Math.ceil(grantedIds.length / 150));
  const [emailMap, origin, counting] = grantedIds.length > 0
    ? await Promise.all([
        resolveEmailsStrict(s, grantedIds),
        originFromRequest(),
        countingMemberIds(s, org.id as string, undefined, countCalls(budget)),
      ])
    : [new Map<string, string>(), "", new Set<string>()] as const;
  let email: MailOutcome | undefined;
  if (counting === "unreadable" || emailMap === "unreadable") {
    await recordRecipientsUnreadable("attempt-requests/bulk", org.id as string);
    email = RECIPIENTS_UNREADABLE;
  } else if (grantedIds.some((uid) => counting.has(uid))) {
    const run = await openRun({ organizationId: org.id as string, budget, db: s });
    let mailed: MailCounts = mailCounts([]);
    for (const uid of grantedIds) {
      const one = await notifyLearnerOfDecision(s, {
        orgId: org.id as string,
        orgName: (org.name as string) ?? "your org",
        orgSlug,
        origin,
        courseId: course.id as string,
        courseTitle: (course.title as string) ?? "a course",
        place,
        learner: { id: uid, email: emailMap.get(uid) ?? "" },
        approved: true,
        note: null,
        expiresAt,
        counting,
        run,
      });
      mailed = addMailOutcome(mailed, one);
    }
    email = mailed;
  } else if (grantedIds.length > 0) {
    email = mailCounts([]);
  }

  return NextResponse.json({
    ok: true,
    context: wireContext(context),
    granted: grantedIds.length,
    skipped: failedUserIds.length - grantedIds.length,
    skipped_live_retake: skippedLiveRetake,
    failed_total: failedUserIds.length,
    ...(email ? { email } : {}),
  });
}
