import { NextResponse } from "next/server";
import { loadOrgGovernance } from "@/lib/org/field-options";
import { checkScopeTarget, ensureScopeGroups } from "@/lib/org/scope-groups";
import { describeScopes, loadScopesFor, scopeLabel, scopesCover, type ScopePair } from "@/lib/content/scopes";
import { createClient } from "@/lib/supabase/server";
import { CHECK_FAILED } from "@/lib/auth/api-admin";
import { countingMemberIds, resolveOrgMembership } from "@/lib/auth/org-membership";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { resolveEmailsStrict } from "@/lib/users/emails";
import { RECIPIENTS_UNREADABLE, mailCounts, sendMany, type MailOutcome } from "@/lib/notifications/send";
import { ADMIN_REQUEST_OWN_CALLS, countCalls, openRun, recordRecipientsUnreadable, requestBudget, spendCalls } from "@/lib/notifications/smtp-state";
import { originFromRequest } from "@/lib/http/origin";
import { assigneeRecipientsStrict } from "@/lib/org/groups";
import { convertSelfEnrolments, rescheduleAssignments, writeAssignmentRows } from "@/lib/assignments/direct";

/**
 *   POST /api/assignments
 *   body: {
 *     orgSlug, courseId,
 *     assignToOrg?, userIds?, teamIds?, groupIds?,
 *     dueAt?, releaseAt?
 *   }
 *
 * releaseAt (scheduled release) is the "available from" moment: the assignment
 * is visible to the learner as "Coming soon" but can't be launched until then.
 * Clients send a full ISO string (converted from the admin's local time in the
 * browser). Re-assigning an existing assignee UPDATES due_at/release_at rather
 * than silently no-op'ing on the unique-index conflict, and a learner's own
 * self-enrolment (source 'self', ADR 0024 step 24) becomes an assignment.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    orgSlug?: string;
    courseId?: string;
    assignToOrg?: boolean;
    userIds?: string[];
    teamIds?: string[];
    groupIds?: string[];
    /** 0096: assign to a Vertical / Department — each pair becomes a system group assignment. */
    scopes?: Array<{ vertical?: string; department?: string | null }>;
    dueAt?: string | null;
    releaseAt?: string | null;
  };

  if (!body.orgSlug || !body.courseId) {
    return NextResponse.json(
      { error: "orgSlug and courseId required" },
      { status: 400 }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // ADR 0030: the org and the caller's role, from a membership that counts.
  const membership = await resolveOrgMembership<{ id: string; name: string }>(
    supabase,
    { slug: body.orgSlug },
    user.id,
    "id, name"
  );
  if (membership === "unreadable") return NextResponse.json({ error: CHECK_FAILED }, { status: 503 });
  if (membership === "none") return NextResponse.json({ error: "Org not found" }, { status: 404 });
  const org = membership.org;
  const callerRole = membership.role;
  const canWrite =
    callerRole === "super_owner" ||
    callerRole === "owner" || // legacy compat
    callerRole === "admin";
  if (!canWrite) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: course } = await supabase
    .from("courses")
    .select("id, organization_id")
    .eq("id", body.courseId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!course) {
    return NextResponse.json({ error: "Course not found" }, { status: 404 });
  }

  const dueAt =
    body.dueAt && body.dueAt.trim() ? new Date(body.dueAt).toISOString() : null;

  let releaseAt: string | null = null;
  if (body.releaseAt && body.releaseAt.trim()) {
    const parsed = new Date(body.releaseAt);
    if (Number.isNaN(parsed.getTime())) {
      return NextResponse.json(
        { error: "releaseAt must be an ISO datetime" },
        { status: 400 }
      );
    }
    releaseAt = parsed.toISOString();
  }
  if (dueAt && releaseAt && new Date(dueAt).getTime() < new Date(releaseAt).getTime()) {
    return NextResponse.json(
      { error: "Due date can't be earlier than the release date" },
      { status: 400 }
    );
  }

  type Row = {
    course_id: string;
    organization_id: string;
    assignee_type: "user" | "org" | "team" | "group";
    user_id: string | null;
    team_id: string | null;
    // Optional so pre-0069 databases never see the column on non-group rows.
    group_id?: string | null;
    due_at: string | null;
    release_at: string | null;
    assigned_by: string;
  };
  const rows: Row[] = [];

  // Tenant guard: keep only assignees that actually belong to this org. The
  // rows are inserted and the assignees are then emailed via the service-role
  // notifier, so unvalidated user_ids/team_ids would leak assignments + PII to
  // another tenant's users. A failed check read answers 503 and writes
  // nothing, so no named assignee is dropped silently.
  const checkFailed = () =>
    NextResponse.json(
      { error: "Could not check the assignees. Nothing was assigned; try again." },
      { status: 503 }
    );
  const reqUserIds = (body.userIds ?? []).filter(Boolean);
  const reqTeamIds = (body.teamIds ?? []).filter(Boolean);
  const reqGroupIds = (body.groupIds ?? []).filter(Boolean);
  let validUserIds: string[] = [];
  let validTeamIds: string[] = [];
  let validGroupIds: string[] = [];
  if (reqUserIds.length) {
    const { data: m, error: mErr } = await supabase
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", org.id)
      .in("user_id", reqUserIds);
    if (mErr) return checkFailed();
    validUserIds = ((m ?? []) as Array<{ user_id: string }>).map((r) => r.user_id);
  }
  if (reqTeamIds.length) {
    const { data: t, error: tErr } = await supabase
      .from("teams")
      .select("id")
      .eq("organization_id", org.id)
      .in("id", reqTeamIds);
    if (tErr) return checkFailed();
    validTeamIds = ((t ?? []) as Array<{ id: string }>).map((r) => r.id);
  }
  if (reqGroupIds.length) {
    const { data: g, error: gErr } = await supabase
      .from("org_groups")
      .select("id")
      .eq("organization_id", org.id)
      .in("id", reqGroupIds);
    if (gErr) return checkFailed();
    validGroupIds = ((g ?? []) as Array<{ id: string }>).map((r) => r.id);
  }


  // ---- Assign to a Vertical / Department (0096, decision 18): each pair maps
  // to a system-managed dynamic group. Decision 20: warn, never block, when
  // the content's mapping does not cover the target.
  const warnings: string[] = [];
  const reqScopes = Array.isArray(body.scopes) ? body.scopes : [];
  if (reqScopes.length > 20) return NextResponse.json({ error: "At most 20 vertical / department targets per call" }, { status: 400 });
  const scopeTargets: ScopePair[] = [];
  if (reqScopes.length) {
    const gov = await loadOrgGovernance(supabase, org.id);
    for (const raw of reqScopes) {
      const t = checkScopeTarget(gov, raw);
      if (!t.ok) return NextResponse.json({ error: t.error }, { status: 400 });
      scopeTargets.push(t.pair);
    }
    // One read of the pairs' groups, not one per pair (ADR 0029 gate G3).
    for (const g of await ensureScopeGroups(supabase, org.id, scopeTargets, user.id)) {
      if ("error" in g) {
        const msg = /system_key|does not exist|schema cache/.test(g.error) ? "Assigning to a vertical / department needs migration 0096" : g.error;
        return NextResponse.json({ error: msg }, { status: 400 });
      }
      if (!validGroupIds.includes(g.id)) validGroupIds.push(g.id);
    }
  }
  {
    const mapping = await loadScopesFor(supabase, org.id, "course", course.id);
    if (mapping.common || mapping.pairs.length) {
      for (const pair of scopeTargets) {
        if (!scopesCover(mapping, pair)) warnings.push(`${scopeLabel(pair)} is outside this course's mapping (${describeScopes(mapping)}).`);
      }
      if (validUserIds.length) {
        const { data: mm } = await supabase
          .from("organization_members")
          .select("user_id, business_vertical, department")
          .eq("organization_id", org.id)
          .in("user_id", validUserIds);
        const outside = ((mm ?? []) as Array<{ user_id: string; business_vertical: string | null; department: string | null }>)
          .filter((m) => !m.business_vertical || !scopesCover(mapping, { vertical: m.business_vertical, department: m.department }));
        if (outside.length) warnings.push(`${outside.length} of ${validUserIds.length} named ${outside.length === 1 ? "person is" : "people are"} outside this course's mapping (${describeScopes(mapping)}).`);
      }
    }
  }

  if (body.assignToOrg) {
    rows.push({
      course_id: course.id,
      organization_id: org.id,
      assignee_type: "org",
      user_id: null,
      team_id: null,
      due_at: dueAt,
      release_at: releaseAt,
      assigned_by: user.id,
    });
  }
  for (const uid of validUserIds) {
    rows.push({
      course_id: course.id,
      organization_id: org.id,
      assignee_type: "user",
      user_id: uid,
      team_id: null,
      due_at: dueAt,
      release_at: releaseAt,
      assigned_by: user.id,
    });
  }
  for (const tid of validTeamIds) {
    rows.push({
      course_id: course.id,
      organization_id: org.id,
      assignee_type: "team",
      user_id: null,
      team_id: tid,
      due_at: dueAt,
      release_at: releaseAt,
      assigned_by: user.id,
    });
  }
  for (const gid of validGroupIds) {
    rows.push({
      course_id: course.id,
      organization_id: org.id,
      assignee_type: "group",
      user_id: null,
      team_id: null,
      group_id: gid,
      due_at: dueAt,
      release_at: releaseAt,
      assigned_by: user.id,
    });
  }

  if (rows.length === 0) {
    return NextResponse.json(
      { error: "No assignees specified" },
      { status: 400 }
    );
  }

  const inserted: unknown[] = [];
  let rescheduled = 0;
  /** Learners whose direct row was already there: each may be their own self-enrolment (converted below). */
  const alreadyUserIds: string[] = [];
  /** The rows already there (the unique index), for their new dates. */
  const already: Row[] = [];
  // The rows in one insert per 150 (ADR 0029 gate G3: one insert per named
  // learner passed the platform's 50 calls from 11 learners on); each row's
  // outcome is what its own insert answered, and the first error other than
  // a duplicate answers 400, as before. select("*") for 0069 deploy safety
  // (group_id).
  const SELECT_COLS = "*";
  const written = await writeAssignmentRows(supabase, "course_assignments", { column: "course_id", id: course.id }, rows, SELECT_COLS, { stopAtError: true });
  if (written.error) {
    return NextResponse.json({ error: written.error.message }, { status: 400 });
  }
  written.outcomes.forEach((o, i) => {
    if (o.kind === "inserted") inserted.push(o.data);
    if (o.kind !== "duplicate") return;
    const row = rows[i];
    if (row.assignee_type === "user" && row.user_id) alreadyUserIds.push(row.user_id);
    already.push(row);
  });
  // Already assigned (unique index). Re-assigning is how an admin changes
  // the schedule, so apply the new dates instead of silently doing nothing:
  // one update per assignee type, with each row's own filters. No
  // notification: the learner was already told about this assignment.
  if (already.length > 0 && !(dueAt === null && releaseAt === null)) {
    const dated = await rescheduleAssignments(supabase, "course_assignments", { column: "course_id", id: course.id, orgId: org.id }, already, { due_at: dueAt, release_at: releaseAt });
    if (dated.error) {
      return NextResponse.json({ error: dated.error.message ?? "Could not update the dates" }, { status: 400 });
    }
    rescheduled = dated.updated;
  }

  // ADR 0024 step 24 (P2-6 item 2): a learner who only pressed Start on an
  // "Everyone" course holds a self row; this assignment converts it (source
  // 'admin', assigned_by this admin; the dates were written above). An admin
  // row is untouched. Without 0107's column today's handling above was all
  // of it. No email: the learner is told of rows inserted now, as before.
  const conversion = await convertSelfEnrolments(
    supabase, "course_assignments",
    { orgId: org.id, column: "course_id", id: course.id, userIds: alreadyUserIds },
    { assignedBy: user.id }
  );
  if (conversion.error) {
    return NextResponse.json({ error: conversion.error.message ?? "Could not convert a self-enrolment" }, { status: 400 });
  }

  // Assignment mail (ADR 0029 rule T4): one run, within this request's
  // budgets. The answer says how many were emailed and how many were not.
  // A failed read of the recipients is never "nobody": the save stands,
  // nobody is emailed, the skip is recorded and the answer says so.
  let email: MailOutcome | null = null;
  if (inserted.length > 0) {
    email = await (async (): Promise<MailOutcome | null> => {
      try {
        const svc = createServiceClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.SUPABASE_SERVICE_ROLE_KEY!,
          { auth: { persistSession: false } }
        );
        const budget = requestBudget({ spent: ADMIN_REQUEST_OWN_CALLS });
        // Course title
        spendCalls(budget, 1);
        const { data: courseRow } = await svc
          .from("courses")
          .select("title, id")
          .eq("id", course.id)
          .maybeSingle();
        const courseTitle = (courseRow as { title?: string } | null)?.title ?? "a course";

        // ADR 0030 rule 10: the organisation mails only members that count
        // (active, in an organisation that is not deleted). One read of them
        // for this request: it is the org-wide audience and the filter on
        // every other one.
        const counting = await countingMemberIds(svc, org.id, undefined, countCalls(budget));
        if (counting === "unreadable") {
          await recordRecipientsUnreadable("assignments", org.id);
          return RECIPIENTS_UNREADABLE;
        }

        // The recipients: only the rows ACTUALLY inserted, so a
        // re-assignment that hit a 23505 duplicate (already assigned) doesn't
        // re-email that learner. A team or group read that fails mails nobody.
        const recipients = await assigneeRecipientsStrict(
          svc,
          org.id,
          inserted as Array<{ assignee_type: string; user_id: string | null; team_id: string | null; group_id?: string | null }>,
          counting,
          countCalls(budget)
        );
        if (recipients === "unreadable") {
          await recordRecipientsUnreadable("assignments", org.id);
          return RECIPIENTS_UNREADABLE;
        }
        if (recipients.size === 0) return mailCounts([]);

        // Addresses (indexed via profiles), strict: a failed read is never "no address".
        spendCalls(budget, Math.ceil(recipients.size / 150));
        const emailById = await resolveEmailsStrict(svc, recipients);
        if (emailById === "unreadable") {
          await recordRecipientsUnreadable("assignments", org.id);
          return RECIPIENTS_UNREADABLE;
        }

        const portalBase = await originFromRequest();
        const directLink = portalBase
          ? `${portalBase}/${body.orgSlug}/courses/${course.id}/launch`
          : `/${body.orgSlug}/courses/${course.id}/launch`;
        // Scheduled release rides along in the {Due_Date} slot so admins get
        // the "available from" line without a new template token.
        const dueLine = [
          releaseAt
            ? `Available from ${new Date(releaseAt).toISOString().slice(0, 10)}.`
            : "",
          dueAt ? `Due ${new Date(dueAt).toISOString().slice(0, 10)}.` : "",
        ]
          .filter(Boolean)
          .join(" ") || "No due date."; // an empty value would leave the literal {Due_Date} token in the email

        const people = [...recipients].flatMap((uid) => {
          const address = emailById.get(uid);
          return address ? [{ uid, email: address }] : [];
        });
        const run = await openRun({ organizationId: org.id, budget, db: svc });
        const results = await sendMany(run, people, (p) => ({
          event: "asset_assignment",
          to: { user_id: p.uid, email: p.email },
          context: {
            learner_name: p.email,
            learner_email: p.email,
            course_name: courseTitle,
            course_id: course.id,
            org_name: (org as { name?: string } | null)?.name ?? "your org",
            direct_link: directLink,
            due_date: dueLine,
          },
        }), { deliver: "first_group" });
        return mailCounts(results, recipients.size - people.length);
      } catch (e) {
        console.warn(JSON.stringify({ event: "assignment_mail_failed", site: "assignments", org_id: org.id, error: e instanceof Error ? e.name : "unknown" }));
        return null;
      }
    })();
  }

  return NextResponse.json({
    assigned: inserted.length,
    rescheduled,
    assignments: inserted,
    warnings,
    email,
  });
}
