import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { CHECK_FAILED } from "@/lib/auth/api-admin";
import { resolveOrgMembership } from "@/lib/auth/org-membership";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { originFromRequest } from "@/lib/http/origin";
import {
  ADMIN_ROLES,
  expiryFromDays,
  notifyLearnerOfDecision,
} from "@/lib/attempts/requests";
import {
  OVERRIDE_NOTE_MAX,
  REQUEST_MESSAGES,
  approvalDecision,
  resultStands,
} from "@/lib/attempts/request-decision";
import {
  CONTEXT_MESSAGES,
  ROW_CONTEXT_COLUMNS,
  contextOfRow,
  readPathStepRule,
  readRecordsInContext,
  type ContextRow,
} from "@/lib/attempts/request-context";
import { isMissingColumn, type PgError } from "@/lib/scoring/attempt-kind";
import { isMissingContextColumn } from "@/lib/scoring/context-read";
import { resolveEmailsStrict } from "@/lib/users/emails";
import { recordRecipientsUnreadable } from "@/lib/notifications/smtp-state";
import { RECIPIENTS_UNREADABLE } from "@/lib/notifications/send";

/**
 *   PATCH /api/attempt-requests/{id}?orgSlug=acme
 *   body: { action: "approve" | "reject", note?, expires_in_days?, override_passed? }
 *
 * Admin decides one pending request. Approve turns the row into a GRANT the
 * learner's next launch consumes (status=approved, expires_at set); reject
 * closes it. Writes run on the service-role client after the admin check, and
 * the learner is emailed in the background.
 *
 * ADR 0014 step 11 (3): an approval first computes the learner's official
 * result from strict reads (the versions, the attempts, the grants, the
 * module's pass mark; any error answers 503). No official result yet, or a
 * granted retake still in progress, answers 409. When the result stands
 * (passed, or completed on a module without a pass mark), approval needs
 * `override_passed: true` and a reason of 3 to 2000 characters, stored
 * whole in decision_note, and the same update sets override_confirmed (the
 * marker consume_grant's `stands` refusal reads); a database without that
 * column refuses with 503, never an approval without the marker.
 *
 * ADR 0024 step 37: the request is decided in its own product context, read
 * from the stored row and never from this request's body or address
 * (contextOfRow, lib/attempts/request-context.ts). The official result is
 * that context's alone (readRecordsInContext; a Preview is never one), and
 * for a path row the pass rule is the step's. A path row whose path is
 * inactive, or whose course left the path, is not approved (409): the grant
 * could not be used. It can still be rejected. On a database without 0107
 * every row is Individual and is decided as before.
 */
const REQUEST_COLUMNS = "id, organization_id, course_id, user_id, status";
type RequestRow = ContextRow & { id: string; organization_id: string; course_id: string; user_id: string; status: string };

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

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const orgSlug = new URL(request.url).searchParams.get("orgSlug");
  if (!orgSlug) return NextResponse.json({ error: "orgSlug required" }, { status: 400 });

  const body = (await request.json().catch(() => ({}))) as {
    action?: "approve" | "reject";
    note?: string;
    expires_in_days?: number | null;
    override_passed?: boolean;
  };
  if (body.action !== "approve" && body.action !== "reject") {
    return NextResponse.json({ error: "action must be approve or reject" }, { status: 400 });
  }
  // A reject and a plain approve store the note cut to 2000 characters, as
  // before. The override path (ADR 0014 step 11 (3)) reads the untruncated
  // note; whether the approval is on that path is known only after the reads.
  const noteFull = (body.note ?? "").trim();
  const note = noteFull.slice(0, 2000) || null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // ADR 0030: the org and the caller's role, from a membership that counts.
  const caller = await resolveOrgMembership<{ id: string; name: string }>(supabase, { slug: orgSlug }, user.id, "id, name");
  if (caller === "unreadable") return NextResponse.json({ error: CHECK_FAILED }, { status: 503 });
  if (caller === "none") return NextResponse.json({ error: "Org not found" }, { status: 404 });
  const org = caller.org;
  if (!ADMIN_ROLES.includes(normalizeRole(caller.role) as (typeof ADMIN_ROLES)[number])) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const s = svc();
  // Load the request and confirm it's a pending one in THIS org.
  // Its context comes with it; a database without 0107 has Individual rows only.
  const readRow = (columns: string) =>
    s.from("attempt_requests").select(columns).eq("id", id).maybeSingle() as unknown as PromiseLike<{ data: RequestRow | null; error: PgError }>;
  let rowRead = await readRow(`${REQUEST_COLUMNS}, ${ROW_CONTEXT_COLUMNS}`);
  if (rowRead.error && isMissingContextColumn(rowRead.error)) rowRead = await readRow(REQUEST_COLUMNS);
  // A row that cannot be read is not "not found". An id that is not a uuid (22P02) names no row.
  if (rowRead.error && rowRead.error.code !== "22P02") return NextResponse.json({ error: CHECK_FAILED }, { status: 503 });
  const reqRow = rowRead.data;
  if (!reqRow || reqRow.organization_id !== org.id) {
    return NextResponse.json({ error: "Request not found" }, { status: 404 });
  }
  if (reqRow.status !== "pending") {
    return NextResponse.json({ error: "This request has already been decided." }, { status: 409 });
  }

  // ADR 0014 step 11 (3): the approval rule, on the learner's official result
  // in the row's own context.
  let override = false;
  const stored = contextOfRow(reqRow);
  let pathName: string | null | undefined;
  if (body.action === "approve") {
    const unreadable = (read: string) => {
      console.warn(JSON.stringify({ event: "attempt_request_records_unreadable", request_id: id, read }));
      return NextResponse.json({ error: "records_unreadable" }, { status: 503 });
    };
    if (!stored) return unreadable("context");
    // No request is made on a journey day yet, and its rule is not read here.
    if (!stored.context) return NextResponse.json({ error: CONTEXT_MESSAGES.journey }, { status: 409 });
    let passRequired: boolean;
    if (stored.context.kind === "path") {
      const rule = await readPathStepRule(s, org.id, stored.context.pathId, reqRow.course_id);
      if (!rule.ok) {
        return rule.reason === "path_unavailable" || rule.reason === "not_a_step"
          ? NextResponse.json({ error: CONTEXT_MESSAGES.path_closed }, { status: 409 })
          : unreadable("path_step");
      }
      passRequired = rule.passRequired;
      pathName = rule.pathName;
    } else {
      // The module's pass mark (0081), error-checked: a database without the
      // column has no pass mark; any other error is a 503.
      const { data: courseRow, error: courseErr } = await s
        .from("courses")
        .select("pass_required")
        .eq("id", reqRow.course_id)
        .maybeSingle();
      if (courseErr && !isMissingColumn(courseErr, "pass_required")) return unreadable("course");
      passRequired = !courseErr && (courseRow as { pass_required?: boolean | null } | null)?.pass_required === true;
    }
    const records = await readRecordsInContext(s, { userId: reqRow.user_id, courseId: reqRow.course_id, key: stored.key, passRequired });
    if (!records.ok) return unreadable(records.reason);
    const { scoring, officialRows: attempts } = records.result;
    const stands = resultStands(scoring, passRequired);
    // 3 to 2000 characters on the override path only; the
    // queue's textarea stops at 2000, so this answers an API caller.
    if (stands && noteFull.length > OVERRIDE_NOTE_MAX) {
      return NextResponse.json({ error: "note must be at most 2000 characters" }, { status: 400 });
    }
    const decision = approvalDecision({
      scoring,
      attempts,
      passRequired,
      overridePassed: body.override_passed === true,
      note: noteFull,
    });
    if (decision === "no_official_result") {
      return NextResponse.json({ error: REQUEST_MESSAGES.no_official_result }, { status: 409 });
    }
    if (decision === "retake_live") {
      return NextResponse.json({ error: REQUEST_MESSAGES.retake_live }, { status: 409 });
    }
    if (decision === "needs_override") {
      const text =
        scoring.officialStatus === "completed" ? REQUEST_MESSAGES.needs_override_completed : REQUEST_MESSAGES.needs_override_passed;
      return NextResponse.json({ error: text }, { status: 409 });
    }
    override = decision === "approve_with_override";
  }

  const nowIso = new Date().toISOString();
  const expiresAt = body.action === "approve" ? expiryFromDays(body.expires_in_days) : null;
  // The override approval stores the reason whole (3-2000 characters) and
  // sets the marker in the same statement, so it is never approved without it.
  const decisionNote = override ? noteFull : note;
  const { data: updated, error } = await s
    .from("attempt_requests")
    .update({
      status: body.action === "approve" ? "approved" : "rejected",
      decided_by: user.id,
      decision_note: decisionNote,
      decided_at: nowIso,
      expires_at: expiresAt,
      ...(override ? { override_confirmed: true } : {}),
    })
    .eq("id", id)
    .eq("status", "pending") // single-decide guard under concurrency
    .select("id")
    .maybeSingle();
  if (error) {
    if (override && isMissingColumn(error, "override_confirmed")) {
      console.warn(JSON.stringify({ event: "schema_missing", column: "override_confirmed", request_id: id }));
      return NextResponse.json({ error: "schema_missing" }, { status: 503 });
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (!updated) {
    return NextResponse.json({ error: "This request has already been decided." }, { status: 409 });
  }

  // Email the learner. The decision is saved: a failed read of their
  // address mails nothing and records the skip (ADR 0029). The answer
  // carries the mail's outcome for the administrator at the screen (rule
  // T4): emailed or not, or nobody emailed because it could not be read.
  // A path row's mail names and links its path. An approval has read the name
  // with the step's rule; a reject reads it here, and a name that cannot be
  // read is logged and left out.
  const path = stored?.context?.kind === "path" ? stored.context : null;
  const readName = async () => {
    if (!path || pathName !== undefined) return pathName ?? null;
    const { data, error } = await s.from("learning_paths").select("name").eq("id", path.pathId).eq("organization_id", org.id).maybeSingle();
    if (error) console.warn(JSON.stringify({ event: "attempt_decision_path_name_unreadable", path_id: path.pathId, code: error.code ?? null }));
    return (data as { name?: string | null } | null)?.name ?? null;
  };
  const [{ data: course }, emailMap, origin, name] = await Promise.all([
    s.from("courses").select("title").eq("id", reqRow.course_id).maybeSingle(),
    resolveEmailsStrict(s, [reqRow.user_id]),
    originFromRequest(),
    readName(),
  ]);
  if (emailMap === "unreadable") {
    await recordRecipientsUnreadable("attempt-decision", org.id as string);
    return NextResponse.json({ ok: true, email: RECIPIENTS_UNREADABLE });
  }
  const email = await notifyLearnerOfDecision(s, {
    orgId: org.id as string,
    orgName: (org.name as string) ?? "your org",
    orgSlug,
    origin,
    courseId: reqRow.course_id,
    courseTitle: (course?.title as string) ?? "a course",
    place: path ? { ...path, name } : stored && !stored.context ? { kind: "journey" } : { kind: "individual" },
    learner: { id: reqRow.user_id, email: emailMap.get(reqRow.user_id) ?? "" },
    approved: body.action === "approve",
    note: decisionNote,
    expiresAt,
  });

  return NextResponse.json({ ok: true, email });
}
