import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { CHECK_FAILED } from "@/lib/auth/api-admin";
import { resolveOrgMembership } from "@/lib/auth/org-membership";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { sendNotification, welcomeOutcome, type WelcomeOutcome } from "@/lib/notifications/send";
import { openRun, unboundedBudget, type MailRun } from "@/lib/notifications/smtp-state";
import { originFromRequest } from "@/lib/http/origin";
import { checkQuota } from "@/lib/billing/enforce-quota";
import {
  GOVERNED_FIELDS,
  loadOrgGovernance,
  checkGovernedField,
  checkDepartmentInVertical,
} from "@/lib/org/field-options";
import {
  fetchHierarchyMembers,
  messagesOf,
  upsertSnapshot,
  validateManagerAssignment,
  type ManagerAssignment,
} from "@/lib/org/reporting-line";
import { expireLaunchTokensForMembers, logLaunchTokenExpiryFailed } from "@/lib/attempts/abandon";
import {
  ATTACH_REFUSED_MESSAGE,
  CHECK_UNAVAILABLE_MESSAGE,
  EMPLOYEE_ID_TAKEN_MESSAGE,
  attachRefused,
  isAlreadyRegistered,
  readAccounts,
  readMemberships,
} from "@/lib/users/attach-guard";

/**
 *   POST /api/users/bulk
 *   body: { orgSlug: string, csv: string }
 *
 * The CSV header row (case-insensitive) must include these columns; order
 * is flexible:
 *   first_name, last_name, unique_id, gender, status, dob, doj, email,
 *   username, password, phone, grade, designation, role, line_manager_id,
 *   indirect_manager_id, lms_role, node_id, city, state,
 *   team_name (optional — auto-creates the team in this org if missing,
 *              or adds to an existing team if name matches case-insensitively),
 *   business_vertical, branch, l3_manager_id, department
 *
 * Manager cells (L1/L2/L3, migration 0091) take an email or user id. The
 * reporting-line integrity rules apply per row (self-reference, a manager
 * who is not an active member, a cycle → row skipped; a chain mismatch →
 * noted in the row message). Rows are processed managers-first: a manager
 * referenced by email that is itself a row of this file is written before
 * the rows that point at them, whatever the file order. A manager column
 * that is ABSENT from the file leaves that level untouched (like
 * business_vertical/branch); a present-but-empty cell clears it.
 *
 * For every row:
 *   - If email already exists in auth.users -> existing user_id reused.
 *   - Else if password provided -> createUser (immediate password).
 *   - Else -> generateLink({ type: "invite" }) mints the activation link and
 *     Supabase Auth sends nothing; the organisation's own pipeline emails it
 *     (account_invite, below). The app never asks Supabase Auth to send
 *     (ADR 0029 section F; tests/unit/auth-mailer-calls.test.ts).
 *   - profile + membership are upserted.
 *   - An account that existed before the file is added only when it already
 *     has a row in this organisation, of any status; any other such row is
 *     skipped with the platform owner's sentence (ADR 0038). The rows of
 *     those accounts in every organisation are read once, before the first
 *     row; a failed read answers 503 and writes no row. The account list is
 *     read whole, page by page, before the first row; a list that cannot be
 *     read whole answers 503. A row whose address the sign-in service
 *     answers as already registered is skipped with the same sentence.
 *   - A row whose unique_id another member of this organisation holds, or an
 *     earlier row of the file took, is skipped before any account is made.
 *
 * After the loop, one call closes the open course launches of every person
 * whose row this upload last wrote inactive or suspended (ADR 0030 decision
 * 4; user ids in chunks of 150, never one call per row). If that fails the
 * rows stand; the answer adds `tokens_expired: false` and a note on each of
 * those rows.
 *
 * Returns { summary, results[] }.
 */

type Row = Partial<Record<string, string>>;
type ResultRow = {
  row: number;
  email: string;
  status: "created" | "updated" | "invited" | "skipped" | "error";
  message?: string;
  /** The welcome's outcome (ADR 0029 step 16); absent when no welcome was due. */
  email_outcome?: WelcomeOutcome;
  // #162: if the row had a team_name and we successfully added them
  // to that team, the team name is surfaced here so admins see
  // "added to Marketing" in the result UI.
  team_added?: string;
};

/** The existing accounts could not be read: nothing was made (ADR 0029, stage 2's one rule). */
const ACCOUNTS_UNREADABLE = "Could not read the existing accounts. Nothing was changed; try again.";
/** Who holds a super owner role here could not be read, so the rule could not be checked: no row was written. */
const ROLES_UNREADABLE = "Could not read the roles held in this organisation. Nothing was changed; try again.";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_LMS_ROLES = ["user", "data_analyst", "admin", "super_owner"] as const;
const VALID_STATUSES = ["active", "inactive", "suspended"] as const;
const VALID_GENDERS = ["male", "female", "other", "prefer_not_to_say"] as const;

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    orgSlug?: string;
    csv?: string;
  };
  const orgSlug = body.orgSlug?.trim();
  const csv = body.csv ?? "";
  if (!orgSlug || !csv) {
    return NextResponse.json(
      { error: "orgSlug and csv required" },
      { status: 400 }
    );
  }

  // ---- Caller auth + admin check ----
  const supabase = await createClient();
  const {
    data: { user: caller },
  } = await supabase.auth.getUser();
  if (!caller) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // ADR 0030: the org and the caller's role, from a membership that counts.
  const callerMem = await resolveOrgMembership<{
    id: string;
    name: string;
    slug: string;
    allowed_email_domains: string[] | null;
  }>(supabase, { slug: orgSlug }, caller.id, "id, name, slug, allowed_email_domains");
  if (callerMem === "unreadable") return NextResponse.json({ error: CHECK_FAILED }, { status: 503 });
  if (callerMem === "none") return NextResponse.json({ error: "Org not found" }, { status: 404 });
  const org = callerMem.org;
  const cr = callerMem.role;
  const canWrite = cr === "super_owner" || cr === "owner" || cr === "admin";
  if (!canWrite) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const isSuperOwner = cr === "super_owner" || cr === "owner";

  const allowedDomains = ((org.allowed_email_domains ?? []) as string[])
    .map((d) => d.toLowerCase().trim())
    .filter(Boolean);
  const enforceDomain = allowedDomains.length > 0;

  // ---- Parse CSV ----
  const rows = parseCsv(csv);
  if (rows.length === 0) {
    return NextResponse.json(
      { error: "CSV had no data rows" },
      { status: 400 }
    );
  }

  // ---- Service client + pre-fetch existing auth users (for email lookup) ----
  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
  // Whether each row's account is new decides whether an account and a
  // welcome are made, so a failed read is never "no accounts" (ADR 0029,
  // stage 2's one rule): no row is written and the answer is 503.
  const listed = await readAccounts(svc);
  if (!listed.ok) {
    return NextResponse.json({ error: ACCOUNTS_UNREADABLE }, { status: 503 });
  }
  const userIdByEmail = new Map<string, string>();
  for (const u of listed.accounts) {
    if (u.email) userIdByEmail.set(u.email.toLowerCase(), u.id);
  }
  // ADR 0038: the accounts that existed before this file (the loop adds the
  // accounts it makes to userIdByEmail), and the rows in every organisation
  // of those the file names, read once before the first row.
  const existedBeforeFile = new Set(userIdByEmail.values());
  const namedIds = new Set<string>();
  for (const r of rows) {
    const id = userIdByEmail.get((r.email ?? "").trim().toLowerCase());
    if (id) namedIds.add(id);
  }
  const ties = await readMemberships(svc, [...namedIds]);
  if (!ties.ok) {
    return NextResponse.json({ error: CHECK_UNAVAILABLE_MESSAGE }, { status: 503 });
  }
  /** The employee IDs this file has written so far, each with its account. */
  const takenInFile = new Map<string, string>();

  // Only a super owner (or a legacy owner) may change the row of a super
  // owner or a legacy owner here: the rule of the edit route
  // (app/api/users/[userId]/route.ts). For any other caller, the people who
  // hold those roles are read once, before any row; a failed read writes no
  // row.
  const superOwnerIds = new Set<string>();
  if (!isSuperOwner) {
    const { data: held, error: heldErr } = await svc
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", org.id)
      .in("role", ["super_owner", "owner"]);
    if (heldErr) {
      return NextResponse.json({ error: ROLES_UNREADABLE }, { status: 503 });
    }
    for (const m of (held ?? []) as Array<{ user_id: string }>) superOwnerIds.add(m.user_id);
  }

  // ---- Master-data governance (migration 0055), one load for all rows ----
  const gov = await loadOrgGovernance(svc, org.id as string);

  // Reporting-line snapshot (migration 0091) for per-row integrity checks;
  // each written row updates it in place. Rows are processed managers-first
  // (see managerFirstOrder) so a manager that is itself a row of this file
  // is already a member — or has already failed, in which case the rows
  // pointing at them are refused like any other non-member reference.
  const hierarchy = await fetchHierarchyMembers(svc, org.id as string);
  const order = managerFirstOrder(rows);

  // line_manager_id / indirect_manager_id / l3_manager_id cells accept a
  // user UUID or an email (resolved against auth users) — emails are what HR
  // exports carry, and the mandatory-manager rule makes raw UUIDs
  // impractical in CSVs.
  const resolveManager = (
    raw: string | undefined
  ): { id: string | null; error?: string } => {
    const v = (raw ?? "").trim();
    if (!v) return { id: null };
    if (v.includes("@")) {
      const id = userIdByEmail.get(v.toLowerCase());
      return id
        ? { id }
        : { id: null, error: `manager "${v}" not found` };
    }
    return { id: v };
  };

  // ---- Quota + suspension gate (parity with POST /api/users) ----
  // The single-user create path calls checkQuota; this loop previously did
  // not, letting an admin bypass the plan's seat cap and add users to a
  // suspended/cancelled tenant. Count distinct NEW emails (rows that will
  // consume a seat) and gate the whole upload on them.
  const prospectiveNewEmails = new Set<string>();
  for (const r of rows) {
    const e = (r.email ?? "").trim().toLowerCase();
    if (e && !userIdByEmail.has(e)) prospectiveNewEmails.add(e);
  }
  if (prospectiveNewEmails.size > 0) {
    const quota = await checkQuota(org.id as string, "users", prospectiveNewEmails.size);
    if (!quota.ok) {
      return NextResponse.json(
        { error: quota.message, reason: quota.reason },
        { status: 402 }
      );
    }
  }

  // ---- #162: Pre-fetch / batch-create teams referenced in the CSV ----
  // Collect unique team names (case-insensitive). One DB read for existing
  // teams + at most one INSERT for any missing ones, keeping the per-row
  // loop on a fixed team_id lookup.
  const teamIdByLowerName = new Map<string, string>();
  const teamsCreated: string[] = [];
  const requestedTeamNames = new Set<string>();
  for (const r of rows) {
    const n = r.team_name?.trim();
    if (n) requestedTeamNames.add(n);
  }
  if (requestedTeamNames.size > 0) {
    const { data: existingTeams } = await supabase
      .from("teams")
      .select("id, name")
      .eq("organization_id", org.id);
    for (const t of (existingTeams ?? []) as Array<{
      id: string;
      name: string;
    }>) {
      teamIdByLowerName.set(t.name.trim().toLowerCase(), t.id);
    }
    // Determine which team names aren't already present.
    const seenLower = new Set<string>();
    const toCreate: Array<{ organization_id: string; name: string }> = [];
    for (const name of requestedTeamNames) {
      const k = name.toLowerCase();
      if (seenLower.has(k)) continue;
      seenLower.add(k);
      if (!teamIdByLowerName.has(k)) {
        toCreate.push({ organization_id: org.id, name });
      }
    }
    if (toCreate.length > 0) {
      const { data: created, error: teamErr } = await svc
        .from("teams")
        .insert(toCreate)
        .select("id, name");
      if (teamErr) {
        return NextResponse.json(
          {
            error: `Failed to create one or more teams: ${teamErr.message}`,
          },
          { status: 500 }
        );
      }
      for (const t of (created ?? []) as Array<{
        id: string;
        name: string;
      }>) {
        teamIdByLowerName.set(t.name.trim().toLowerCase(), t.id);
        teamsCreated.push(t.name);
      }
    }
  }
  // Track pending team memberships to upsert in a single batch after
  // the per-row loop. (Each upsert is cheap but batching keeps the
  // loop tight and limits round-trips at scale.)
  const pendingTeamMemberships: Array<{ team_id: string; user_id: string }> =
    [];
  // ADR 0030 decision 4: each person's last written status and its row, for
  // the one launch-token expiry after the loop.
  const lastWritten = new Map<string, { status: string; row: number }>();

  const results: ResultRow[] = [];
  /** One run for the file's welcomes, opened at the first one. */
  let welcomeRun: MailRun | undefined;

  for (const i of order) {
    const r = rows[i];
    const rowNum = i + 1;
    const email = (r.email ?? "").trim().toLowerCase();

    // ---- Per-row validation ----
    const missing: string[] = [];
    if (!r.first_name?.trim()) missing.push("first_name");
    if (!email) missing.push("email");
    if (!r.unique_id?.trim()) missing.push("unique_id");
    if (!r.lms_role?.trim()) missing.push("lms_role");
    if (!r.node_id?.trim()) missing.push("node_id");
    if (missing.length > 0) {
      results.push({
        row: rowNum,
        email,
        status: "skipped",
        message: `missing: ${missing.join(", ")}`,
      });
      continue;
    }
    if (!EMAIL_RE.test(email)) {
      results.push({ row: rowNum, email, status: "skipped", message: "bad email" });
      continue;
    }
    if (enforceDomain) {
      const domain = email.split("@")[1] ?? "";
      if (!allowedDomains.includes(domain)) {
        results.push({
          row: rowNum,
          email,
          status: "skipped",
          message: `domain "${domain}" not in allowlist`,
        });
        continue;
      }
    }
    const lmsRoleRaw = r.lms_role!.trim().toLowerCase().replace(/\s+/g, "_");
    if (!VALID_LMS_ROLES.includes(lmsRoleRaw as (typeof VALID_LMS_ROLES)[number])) {
      results.push({
        row: rowNum,
        email,
        status: "skipped",
        message: `bad lms_role "${r.lms_role}"`,
      });
      continue;
    }
    const lmsRole = lmsRoleRaw as (typeof VALID_LMS_ROLES)[number];
    if (lmsRole === "super_owner" && !isSuperOwner) {
      results.push({
        row: rowNum,
        email,
        status: "skipped",
        message: "only super owners can grant super_owner",
      });
      continue;
    }
    // A super owner's row: refused as the edit route refuses it, before
    // anything is written for this person; the other rows go on.
    const heldId = userIdByEmail.get(email);
    if (heldId && superOwnerIds.has(heldId)) {
      results.push({
        row: rowNum,
        email,
        status: "skipped",
        message: "Only super owners can modify another super owner",
      });
      continue;
    }

    const statusRaw = (r.status?.trim().toLowerCase() ?? "active") as
      | "active"
      | "inactive"
      | "suspended";
    const status = VALID_STATUSES.includes(statusRaw) ? statusRaw : "active";

    const genderRaw = (r.gender?.trim().toLowerCase() ?? "") as
      | typeof VALID_GENDERS[number]
      | "";
    const gender =
      genderRaw && VALID_GENDERS.includes(genderRaw as typeof VALID_GENDERS[number])
        ? genderRaw
        : null;

    const password = (r.password ?? "").trim();
    const wantsInvite = password.length === 0;
    if (!wantsInvite && password.length < 8) {
      results.push({
        row: rowNum,
        email,
        status: "skipped",
        message: "password < 8 chars",
      });
      continue;
    }

    // ---- Master-data governance: only Super-Owner-defined values pass ----
    // CSV column "role" is the job_role/title field.
    const csvKeyByField = {
      designation: r.designation,
      node_id: r.node_id,
      job_role: r.role,
      city: r.city,
      state: r.state,
      business_vertical: r.business_vertical,
      branch: r.branch,
      department: r.department,
    } as const;
    const governedRow: Record<string, string | null> = {};
    let governanceError: string | null = null;
    for (const field of GOVERNED_FIELDS) {
      const check = checkGovernedField(gov, field, csvKeyByField[field]);
      if (!check.ok) {
        governanceError = check.error;
        break;
      }
      governedRow[field] = check.canonical;
    }
    if (governanceError) {
      results.push({
        row: rowNum,
        email,
        status: "skipped",
        message: governanceError,
      });
      continue;
    }

    // Managers: accept UUID or email; mandatory when the org requires them.
    // A column that is absent from the file (undefined) leaves that level
    // untouched — re-running last quarter's export must not wipe the L3s
    // set since, nor be refused for a mandatory level that is already set.
    const lm = resolveManager(r.line_manager_id);
    const ilm = resolveManager(r.indirect_manager_id);
    const l3m = resolveManager(r.l3_manager_id);
    if (lm.error || ilm.error || l3m.error) {
      results.push({
        row: rowNum,
        email,
        status: "skipped",
        message: lm.error ?? ilm.error ?? l3m.error,
      });
      continue;
    }
    const existingId = userIdByEmail.get(email) ?? null;
    const existingMem = existingId ? hierarchy.find((m) => m.user_id === existingId) : undefined;
    if (existingId && existedBeforeFile.has(existingId) && attachRefused(ties.byUser.get(existingId) ?? [], org.id as string)) {
      results.push({ row: rowNum, email, status: "skipped", message: ATTACH_REFUSED_MESSAGE });
      continue;
    }
    const managerNext: ManagerAssignment = {};
    if (r.line_manager_id !== undefined) managerNext.line_manager_id = lm.id;
    if (r.indirect_manager_id !== undefined) managerNext.indirect_manager_id = ilm.id;
    if (r.l3_manager_id !== undefined) managerNext.l3_manager_id = l3m.id;
    const effective = {
      line_manager_id: managerNext.line_manager_id !== undefined ? managerNext.line_manager_id : existingMem?.line_manager_id ?? null,
      indirect_manager_id: managerNext.indirect_manager_id !== undefined ? managerNext.indirect_manager_id : existingMem?.indirect_manager_id ?? null,
      l3_manager_id: managerNext.l3_manager_id !== undefined ? managerNext.l3_manager_id : existingMem?.l3_manager_id ?? null,
    };
    if (gov.requireManagers && (!effective.line_manager_id || !effective.indirect_manager_id || !effective.l3_manager_id)) {
      results.push({
        row: rowNum,
        email,
        status: "skipped",
        message: !effective.line_manager_id
          ? "Line Manager (L1) is required."
          : !effective.indirect_manager_id
            ? "Indirect Line Manager (L2) is required."
            : "L3 Manager is required.",
      });
      continue;
    }
    // Reporting-line integrity (0091). A brand-new account cannot be in
    // anyone's chain, so an existing id (or null) is enough for the cycle
    // check, and nothing has been written for this row yet.
    const managerCheck = validateManagerAssignment(hierarchy, existingId, managerNext);
    if (managerCheck.errors.length > 0) {
      results.push({
        row: rowNum,
        email,
        status: "skipped",
        message: messagesOf(managerCheck.errors).join(" "),
      });
      continue;
    }
    const managerNote = messagesOf(managerCheck.warnings).join(" ") || undefined;

    // An employee ID that another member of this organisation holds, or that
    // an earlier row of this file took, is refused before any account is made.
    const rowEmployeeId = r.unique_id!.trim();
    const takenBy = takenInFile.get(rowEmployeeId);
    if (
      (takenBy !== undefined && takenBy !== existingId) ||
      hierarchy.some((h) => (h.employee_id ?? "").trim() === rowEmployeeId && h.user_id !== existingId)
    ) {
      results.push({ row: rowNum, email, status: "skipped", message: EMPLOYEE_ID_TAKEN_MESSAGE });
      continue;
    }

    // ---- Find or create auth user ----
    let authUserId = userIdByEmail.get(email) ?? null;
    let createdThisRow: "created" | "invited" | null = null;
    let inviteTokenHash: string | null = null;
    if (!authUserId) {
      try {
        if (wantsInvite) {
          // Mint the invite link WITHOUT Supabase auto-sending; we email the
          // branded activation link via the tenant pipeline below.
          const { data: inv, error: invErr } =
            await svc.auth.admin.generateLink({ type: "invite", email });
          if (invErr || !inv?.user) {
            results.push(
              isAlreadyRegistered(invErr)
                ? { row: rowNum, email, status: "skipped", message: ATTACH_REFUSED_MESSAGE }
                : { row: rowNum, email, status: "error", message: invErr?.message ?? "invite failed" }
            );
            continue;
          }
          authUserId = inv.user.id;
          inviteTokenHash =
            (inv.properties as { hashed_token?: string }).hashed_token ?? null;
          createdThisRow = "invited";
        } else {
          const { data: created, error: createErr } =
            await svc.auth.admin.createUser({
              email,
              password,
              email_confirm: true,
            });
          if (createErr || !created?.user) {
            results.push(
              isAlreadyRegistered(createErr)
                ? { row: rowNum, email, status: "skipped", message: ATTACH_REFUSED_MESSAGE }
                : { row: rowNum, email, status: "error", message: createErr?.message ?? "create failed" }
            );
            continue;
          }
          authUserId = created.user.id;
          createdThisRow = "created";
        }
        userIdByEmail.set(email, authUserId);
      } catch (e) {
        results.push({
          row: rowNum,
          email,
          status: "error",
          message: e instanceof Error ? e.message : "unknown auth error",
        });
        continue;
      }
    }

    // ---- Upsert profile ----
    const username = (r.username?.trim() || email).toLowerCase();
    // NOTE: profiles PK is `id`, not `user_id` (Supabase starter schema).
    const profilePayload = {
      id: authUserId,
      email, // NOT NULL in profiles — must be set on insert
      first_name: r.first_name!.trim(),
      last_name: r.last_name?.trim() || null,
      username,
      gender,
      date_of_birth: r.dob?.trim() || null,
      phone: r.phone?.trim() || null,
    };
    const { error: profErr } = await svc
      .from("profiles")
      .upsert(profilePayload, { onConflict: "id" });
    if (profErr) {
      results.push({
        row: rowNum,
        email,
        status: "error",
        message: `profile: ${profErr.message}`,
      });
      continue;
    }

    // ---- Insert or update membership ----
    const pmQ = (cols: string) => svc.from("organization_members").select(cols).eq("organization_id", org.id).eq("user_id", authUserId).maybeSingle();
    let pmRes = await pmQ("user_id, business_vertical, department");
    if (pmRes.error && /department/.test(pmRes.error.message)) pmRes = await pmQ("user_id, business_vertical"); // pre-0096
    const priorMem = pmRes.data as { user_id: string; business_vertical?: string | null; department?: string | null } | null;
    let clearDepartment = false;
    {
      // 0096: the department must sit under the row's vertical (or the stored one when the file has no vertical column);
      // a vertical change that orphans the stored department clears it.
      const vertical = governedRow.business_vertical ?? priorMem?.business_vertical ?? null;
      const department = governedRow.department ?? priorMem?.department ?? null;
      if (department) {
        const dv = checkDepartmentInVertical(gov, department, vertical);
        if (!dv.ok) {
          if (governedRow.department) { results.push({ row: rowNum, email, status: "skipped", message: dv.error }); continue; }
          clearDepartment = true;
        } else if (governedRow.department) governedRow.department = dv.canonical;
      }
    }

    const memPayload: Record<string, unknown> = {
      organization_id: org.id,
      user_id: authUserId,
      role: lmsRole,
      employee_id: r.unique_id!.trim(),
      status,
      date_of_joining: r.doj?.trim() || null,
      grade: r.grade?.trim() || null,
      designation: governedRow.designation,
      job_role: governedRow.job_role,
      ...managerNext, // only the manager columns present in the file
      node_id: governedRow.node_id ?? r.node_id!.trim(),
      city: governedRow.city,
      state: governedRow.state,
      business_vertical: governedRow.business_vertical,
      branch: governedRow.branch,
      // 0096 deploy safety: only sent when set (and never cleared by bulk, like vertical / branch —
      // except when a vertical change orphans the stored department).
      ...(governedRow.department ? { department: governedRow.department } : clearDepartment ? { department: null } : {}),
    };
    // OPTIONAL governed fields are never CLEARED by bulk upload: a CSV
    // without these columns (or with empty cells) must preserve values
    // assigned via the UI — otherwise re-running last quarter's HR export
    // would silently wipe every member's vertical/branch. Clearing is an
    // explicit act done on the edit form.
    if (governedRow.business_vertical === null) delete memPayload.business_vertical;
    if (governedRow.branch === null) delete memPayload.branch;

    const memOp = priorMem
      ? svc
          .from("organization_members")
          .update(memPayload)
          .eq("organization_id", org.id)
          .eq("user_id", authUserId)
      : svc.from("organization_members").insert(memPayload);

    const { error: memErr } = await memOp;
    if (memErr) {
      results.push({
        row: rowNum,
        email,
        status: "error",
        message: `membership: ${memErr.message}`,
      });
      continue;
    }

    upsertSnapshot(hierarchy, { user_id: authUserId, status, ...effective });
    lastWritten.set(authUserId, { status, row: rowNum });
    takenInFile.set(rowEmployeeId, authUserId);

    let outcome: ResultRow["status"];
    if (createdThisRow === "invited") outcome = "invited";
    else if (createdThisRow === "created") outcome = "created";
    else outcome = priorMem ? "updated" : "created";

    // ---- #162: queue team membership if team_name was provided ----
    let teamAdded: string | undefined;
    const teamNameRaw = r.team_name?.trim();
    if (teamNameRaw) {
      const teamId = teamIdByLowerName.get(teamNameRaw.toLowerCase());
      if (teamId) {
        pendingTeamMemberships.push({
          team_id: teamId,
          user_id: authUserId,
        });
        teamAdded = teamNameRaw;
      }
    }

    // The welcome email for new accounts (none when we just updated
    // metadata), with its outcome on the row (ADR 0029 step 16). The file's
    // welcomes share one run: the 15-second wait and the stop rule, and
    // neither budget until pull request C cuts the file (rule T4).
    // ADR 0030 rule 10: only when the row just written is active (the org
    // counted for the caller above), so a row written inactive or suspended
    // gets no welcome, and its outcome says not_sent, inactive.
    let welcome: WelcomeOutcome | undefined;
    if (!priorMem && status !== "active") welcome = { status: "not_sent", class: "inactive" };
    if (!priorMem && status === "active") {
      welcomeRun ??= await openRun({ organizationId: org.id as string, budget: unboundedBudget(), db: svc });
      const origin = await originFromRequest();
      const learnerName =
        r.first_name!.trim() + (r.last_name ? " " + r.last_name.trim() : "");
      if (inviteTokenHash) {
        const base = (origin || "").replace(/\/$/, "");
        const link =
          `${base}/auth/callback?token_hash=${encodeURIComponent(inviteTokenHash)}` +
          `&type=invite&next=${encodeURIComponent(`/${orgSlug}/dashboard`)}`;
        welcome = welcomeOutcome(await sendNotification({
          organizationId: org.id,
          event: "account_invite",
          to: { user_id: authUserId, email },
          context: {
            learner_name: learnerName,
            learner_email: email,
            direct_link: link,
            portal_url: link,
            org_name: (org as { name: string }).name,
          },
        }, { run: welcomeRun }));
      } else {
        welcome = welcomeOutcome(await sendNotification({
          organizationId: org.id,
          event: "account_creation",
          to: { user_id: authUserId, email },
          context: {
            learner_name: learnerName,
            learner_email: email,
            username,
            login_id: email,
            password,
            org_name: (org as { name: string }).name,
            portal_url: origin
              ? `${origin}/${orgSlug}/dashboard`
              : "your learning portal",
          },
        }, { run: welcomeRun }));
      }
    }

    results.push({
      row: rowNum,
      email,
      status: outcome,
      ...(welcome ? { email_outcome: welcome } : {}),
      ...(managerNote ? { message: managerNote } : {}),
      ...(teamAdded ? { team_added: teamAdded } : {}),
    });
  }
  // Rows were processed managers-first; report them in file order.
  results.sort((a, b) => a.row - b.row);

  // ---- ADR 0030 decision 4: one expiry for every person left not active ----
  // Keyed on the status each person's row was last written with, so a later
  // row that sets them active again leaves their launches open.
  const deactivated = [...lastWritten].filter(([, w]) => w.status !== "active");
  let tokensExpired = true;
  if (deactivated.length > 0) {
    const userIds = deactivated.map(([id]) => id);
    const tokErr = await expireLaunchTokensForMembers(svc, org.id as string, userIds);
    if (tokErr) {
      tokensExpired = false;
      logLaunchTokenExpiryFailed("users/bulk POST", org.id as string, userIds, tokErr);
      const hit = new Set(deactivated.map(([, w]) => w.row));
      for (const r of results) {
        if (hit.has(r.row)) {
          r.message = `${r.message ? r.message + " · " : ""}open course launches not closed; each stops within 24 hours of its launch`;
        }
      }
    }
  }

  // ---- #162: flush queued team memberships in one batch ----
  let teamMembershipsAdded = 0;
  if (pendingTeamMemberships.length > 0) {
    // ignoreDuplicates so re-uploading a CSV that already added users
    // to a team is a no-op, not an error. The composite PK on
    // team_members (team_id, user_id) handles dedup.
    const { error: tmErr, count } = await svc
      .from("team_members")
      .upsert(pendingTeamMemberships, {
        onConflict: "team_id,user_id",
        ignoreDuplicates: true,
        count: "exact",
      });
    if (tmErr) {
      // Don't fail the whole upload — the user-creation half succeeded,
      // and admins can re-run for the team part. Flag in result rows
      // so they know.
      for (const r of results) {
        if (r.team_added) {
          r.message = `${r.message ? r.message + " · " : ""}team add failed: ${tmErr.message}`;
          delete r.team_added;
        }
      }
    } else {
      teamMembershipsAdded = count ?? pendingTeamMemberships.length;
    }
  }

  const summary = {
    total: rows.length,
    created: results.filter((r) => r.status === "created").length,
    invited: results.filter((r) => r.status === "invited").length,
    // ADR 0029 step 16: the welcomes, as their rows report them.
    emailed: results.filter((r) => r.email_outcome?.status === "sent").length,
    not_emailed: results.filter((r) => r.email_outcome && r.email_outcome.status !== "sent").length,
    updated: results.filter((r) => r.status === "updated").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    errored: results.filter((r) => r.status === "error").length,
    teams_created: teamsCreated.length,
    teams_created_names: teamsCreated,
    team_memberships_added: teamMembershipsAdded,
  };
  return NextResponse.json({ summary, results, ...(tokensExpired ? {} : { tokens_expired: false }) });
}

const KNOWN_COLS = [
  "first_name",
  "last_name",
  "unique_id",
  "gender",
  "status",
  "dob",
  "doj",
  "email",
  "username",
  "password",
  "phone",
  "grade",
  "designation",
  "role",
  "line_manager_id",
  "indirect_manager_id",
  "lms_role",
  "node_id",
  "city",
  "state",
  // #162: optional team assignment. If the named team exists in this
  // org, the user is added to it; otherwise the team is created
  // (idempotent — same team_name across multiple rows reuses the row
  // we just created).
  "team_name",
  // ORDER MATTERS for header-less CSVs (positional mapping): new columns
  // must APPEND so a legacy 21-column file keeps its old meaning — inserting
  // before team_name would silently parse team names as verticals.
  "business_vertical",
  "branch",
  // Explicit reporting line, level 3 (migration 0091).
  "l3_manager_id",
  // Department under the business vertical (migration 0096). Appended last.
  "department",
] as const;

/**
 * Processing order with managers before their reports (migration 0091): a
 * manager referenced by EMAIL that is itself a row of this file is visited
 * first (depth-first over the three manager cells), so by the time a report's
 * row is validated the manager's row has been written — or has failed, and
 * the reference is refused as a non-member like any other. Rows that
 * reference each other in a loop keep file order; the integrity check
 * decides. Returns row indexes.
 */
function managerFirstOrder(rows: Row[]): number[] {
  const idxByEmail = new Map<string, number>();
  rows.forEach((r, i) => {
    const e = (r.email ?? "").trim().toLowerCase();
    if (e && !idxByEmail.has(e)) idxByEmail.set(e, i);
  });
  const deps = (i: number): number[] => {
    const out: number[] = [];
    for (const k of ["line_manager_id", "indirect_manager_id", "l3_manager_id"] as const) {
      const v = (rows[i][k] ?? "").trim().toLowerCase();
      const j = v.includes("@") ? idxByEmail.get(v) : undefined;
      if (j !== undefined && j !== i) out.push(j);
    }
    return out;
  };
  const state: Array<0 | 1 | 2> = new Array(rows.length).fill(0);
  const order: number[] = [];
  for (let start = 0; start < rows.length; start++) {
    if (state[start] !== 0) continue;
    const stack: Array<{ i: number; deps: number[]; next: number }> = [{ i: start, deps: deps(start), next: 0 }];
    state[start] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (top.next < top.deps.length) {
        const d = top.deps[top.next++];
        if (state[d] === 0) {
          state[d] = 1;
          stack.push({ i: d, deps: deps(d), next: 0 });
        }
        continue;
      }
      state[top.i] = 2;
      order.push(top.i);
      stack.pop();
    }
  }
  return order;
}

function parseCsv(csv: string): Row[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  // Header detection: if first row contains "email" treat as headers.
  const first = lines[0].toLowerCase();
  const hasHeader = first.includes("email");
  const headers = hasHeader
    ? splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase())
    : (KNOWN_COLS as readonly string[]).slice();
  const data = hasHeader ? lines.slice(1) : lines;
  return data.map((line) => {
    const cells = splitCsvLine(line);
    const row: Row = {};
    for (let i = 0; i < headers.length; i++) {
      const key = headers[i];
      // A column the line does not reach stays undefined ("not provided"),
      // which is how a legacy, shorter header-less file keeps its trailing
      // columns (branch, l3_manager_id, …) untouched instead of cleared.
      if ((KNOWN_COLS as readonly string[]).includes(key) && cells[i] !== undefined) {
        row[key] = cells[i].trim();
      }
    }
    return row;
  });
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuote = !inQuote;
    } else if (ch === "," && !inQuote) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}
