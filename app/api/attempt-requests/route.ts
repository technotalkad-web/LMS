import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { CHECK_FAILED } from "@/lib/auth/api-admin";
import { resolveOrgMembership } from "@/lib/auth/org-membership";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { originFromRequest } from "@/lib/http/origin";
import { notifyAdminsOfRequest } from "@/lib/attempts/requests";
import { REQUEST_MESSAGES, requestDecision } from "@/lib/attempts/request-decision";
import {
  CONTEXT_MESSAGES,
  RECORDS_CALLS,
  closeLapsedGrants,
  contextInsertTags,
  parseRequestContext,
  readPathStepRule,
  readRecordsInContext,
  wireContext,
} from "@/lib/attempts/request-context";
import { contextEntitlement, type LaunchContextFacts } from "@/lib/attempts/launch-context";
import { isSchemaMissing } from "@/lib/scoring/attempt-kind";
import { contextKeyOf } from "@/lib/scoring/context";
import { MIDDLEWARE_CALLS, countCalls, requestBudget, spendCalls } from "@/lib/notifications/smtp-state";

/**
 *   POST /api/attempt-requests   body: { orgSlug, courseId, reason, context? }
 *
 * A learner asks for another official attempt at a module whose official
 * result exists, passed or not (ADR 0014 step 11, Q2: a learner who passed
 * may ask; the admin approves with a confirmation and a reason). The route
 * checks what the course page checks (requestDecision, one function), with
 * the service client and strict reads (the versions, the attempts, the
 * grants): any read error answers 503 and nothing is inserted; no official
 * result yet, or a granted retake still in progress, answers 409. The row is
 * inserted on the service-role client after the session check
 * (attempt_requests has read-only RLS). The partial unique index allows
 * only one OPEN request per learner, course and context, so a duplicate
 * returns a friendly 409 rather than a constraint error; a grant that lapsed
 * unused there is closed first, so it never blocks a new request. Admins are emailed
 * in the background.
 *
 * ADR 0024 step 37: the attempt is asked for in one product context
 * (lib/attempts/request-context.ts). `context` absent is the Individual
 * course; `{kind: "path", path_id}` is a step of that learning path. The
 * path id is a claim: the learner is the session's user, the organisation is
 * the one their membership resolves, and the path is theirs only when the
 * entitlement rows of the launch's resolver say so, read from one
 * launch_context call. Then the official result is that context's alone
 * (readRecordsInContext), so a result in one product never opens or closes a
 * request in another, and a Preview is never one. A journey day or a Preview
 * is refused before anything is read. The answer says the context decided, in
 * the body's own form (wireContext), as the bulk grant's does. On a database without 0107 the
 * Individual request works as before (its insert names no context column)
 * and a path request answers 503 and writes nothing.
 *
 * ADR 0029 rule FP2: the request's one budget starts with the request and
 * counts from its first call (the middleware's), each call where it is
 * made, fallbacks included, so the administrators' mail is sized on the
 * calls really made (notifyAdminsOfRequest). Its 45 seconds start there too.
 */
function svc() {
  return createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

export async function POST(request: Request) {
  const budget = requestBudget({ spent: MIDDLEWARE_CALLS });
  const body = (await request.json().catch(() => ({}))) as {
    orgSlug?: string;
    courseId?: string;
    reason?: string;
    /** ADR 0024 step 37: the product the attempt is asked for in; parseRequestContext reads it. */
    context?: unknown;
  };
  const parsed = parseRequestContext(body.context);
  if (!parsed.ok) return NextResponse.json({ error: CONTEXT_MESSAGES[parsed.reason] }, { status: 400 });
  const context = parsed.context;
  if (!body.orgSlug || !body.courseId) {
    return NextResponse.json({ error: "orgSlug and courseId are required" }, { status: 400 });
  }
  const reason = (body.reason ?? "").trim();
  if (reason.length < 3) {
    return NextResponse.json({ error: "Please add a short reason for your request." }, { status: 400 });
  }
  if (reason.length > 2000) {
    return NextResponse.json({ error: "Reason is too long." }, { status: 400 });
  }

  const supabase = await createClient();
  spendCalls(budget, 1);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // The caller must hold a membership in this org that counts (ADR 0030):
  // anything else is answered as a signed-in non-member is. Two calls: the
  // organisation by its slug, then the caller's member row.
  spendCalls(budget, 2);
  const membership = await resolveOrgMembership<{ id: string; name: string }>(
    supabase,
    { slug: body.orgSlug },
    user.id,
    "id, name"
  );
  if (membership === "unreadable") return NextResponse.json({ error: CHECK_FAILED }, { status: 503 });
  if (membership === "none") return NextResponse.json({ error: "Org not found" }, { status: 404 });
  const org = membership.org;

  // The course must belong to this org.
  spendCalls(budget, 1);
  const { data: course } = await supabase
    .from("courses")
    .select("id, title")
    .eq("id", body.courseId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!course) return NextResponse.json({ error: "Course not found" }, { status: 404 });

  const s = svc();
  const unreadable = (read: string) => {
    console.warn(JSON.stringify({ event: "attempt_request_records_unreadable", course_id: course.id, read }));
    return NextResponse.json({ error: "records_unreadable" }, { status: 503 });
  };
  const refused = (reason: string, error: string, status: number) => {
    console.warn(JSON.stringify({ event: "attempt_request_refused", kind: context.kind, course_id: course.id, reason }));
    return NextResponse.json({ error }, { status });
  };

  // ADR 0024 step 37: the path is the learner's only when the entitlement
  // rows of the launch's resolver say so, for this user, organisation and
  // course; then the step's own pass rule. The Individual request needs no
  // pass rule: requestDecision reads none.
  let passRequired = false;
  let pathName: string | null = null;
  if (context.kind === "path") {
    spendCalls(budget, 1);
    const { data: lc, error: lcErr } = await s.rpc("launch_context", {
      p_user: user.id,
      p_org: org.id,
      p_course: course.id,
      p_path: context.pathId,
      p_enrollment: null,
      p_day_id: null,
      p_day: null,
    });
    if (lcErr) return isSchemaMissing(lcErr) ? refused("no_context_schema", CONTEXT_MESSAGES.not_available_yet, 503) : unreadable("launch_context");
    const facts = lc as LaunchContextFacts | null;
    if (!facts || typeof facts !== "object" || facts.v !== 1) return unreadable("launch_context");
    const entitlement = contextEntitlement({ courseId: course.id, context, facts, now: new Date().toISOString() });
    if (!entitlement.held) return refused(entitlement.reason, CONTEXT_MESSAGES.not_enrolled, 400);
    const rule = await readPathStepRule(s, org.id, context.pathId, course.id, countCalls(budget));
    if (!rule.ok) {
      if (rule.reason === "unreadable") return unreadable("path_step");
      if (rule.reason === "no_context_schema") return refused(rule.reason, CONTEXT_MESSAGES.not_available_yet, 503);
      return refused(rule.reason, CONTEXT_MESSAGES.not_enrolled, 400);
    }
    passRequired = rule.passRequired;
    pathName = rule.pathName;
  }

  // ADR 0014 step 11 (2): the learner's official result in this context, from
  // strict reads made before the insert. Any error answers 503: the request
  // is never decided on a guess. The reader has no counter of its own, so
  // its most calls are counted before it runs.
  spendCalls(budget, RECORDS_CALLS);
  const records = await readRecordsInContext(s, { userId: user.id, courseId: course.id, key: contextKeyOf(context), passRequired });
  if (!records.ok) return unreadable(records.reason);
  const { scoring, officialRows: attempts } = records.result;
  const decision = requestDecision({ scoring, attempts });
  if (decision === "no_official_result") {
    return NextResponse.json({ error: REQUEST_MESSAGES.no_official_result }, { status: 409 });
  }
  if (decision === "retake_live") {
    return NextResponse.json({ error: REQUEST_MESSAGES.retake_live }, { status: 409 });
  }

  // A grant that lapsed unused still holds the one open place of this
  // context: closed first, or the insert below would be refused for it. When
  // the update fails the insert is refused as before (409).
  await closeLapsedGrants(
    s,
    { orgId: org.id, courseId: course.id, userIds: [user.id], key: contextKeyOf(context) },
    { applies: null },
    countCalls(budget)
  );

  spendCalls(budget, 1);
  const { data: inserted, error } = await s
    .from("attempt_requests")
    .insert({
      organization_id: org.id,
      course_id: course.id,
      user_id: user.id,
      status: "pending",
      source: "request",
      reason,
      // Nothing for the Individual course: 0107 labels the row itself.
      ...contextInsertTags(context),
    })
    .select("id")
    .maybeSingle();

  if (error) {
    // 23505 = the partial unique index: an open request/grant already exists in this context.
    if ((error as { code?: string }).code === "23505") {
      return NextResponse.json(
        { error: context.kind === "path" ? CONTEXT_MESSAGES.open_request_in_path : "You already have an open attempt request for this course." },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // 0085: record the learner's completed OFFICIAL attempts at request time, so
  // the admin sees "Nth attempt failed → Requesting (N+1)th attempt" and the
  // history/reports keep that context, from the scoring above (no second
  // read). Best-effort: a pre-0085 database must never fail the learner's
  // request.
  try {
    if (inserted?.id) {
      spendCalls(budget, 1);
      await s.from("attempt_requests").update({ attempts_used: scoring.scoredAttempts }).eq("id", inserted.id);
    }
  } catch (e) {
    console.warn("[attempt-requests] attempts_used not recorded (request still created):", e);
  }

  // Tell the admins (background; a mail failure never fails the request).
  const origin = await originFromRequest();
  spendCalls(budget, 1);
  const { data: profile } = await s
    .from("profiles")
    .select("first_name, last_name")
    .eq("id", user.id)
    .maybeSingle();
  const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(" ").trim() || null;
  await notifyAdminsOfRequest(s, {
    orgId: org.id as string,
    orgName: (org.name as string) ?? "your org",
    orgSlug: body.orgSlug,
    origin,
    courseTitle: (course.title as string) ?? "a course",
    place: context.kind === "path" ? { ...context, name: pathName } : context,
    learnerEmail: user.email ?? "",
    learnerName: name,
    reason,
    budget,
  });

  return NextResponse.json({ ok: true, id: inserted?.id ?? null, context: wireContext(context) });
}
