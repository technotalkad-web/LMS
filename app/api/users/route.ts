import { NextResponse } from "next/server";
import { originFromRequest } from "@/lib/http/origin";
import { createClient } from "@/lib/supabase/server";
import { CHECK_FAILED } from "@/lib/auth/api-admin";
import { resolveOrgMembership } from "@/lib/auth/org-membership";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { sendNotification, welcomeOutcome, type WelcomeOutcome } from "@/lib/notifications/send";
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
  validateManagerAssignment,
} from "@/lib/org/reporting-line";
import {
  expireLaunchTokensForMembers,
  logLaunchTokenExpiryFailed,
  LAUNCH_TOKENS_NOT_EXPIRED,
} from "@/lib/attempts/abandon";
import {
  ATTACH_REFUSED_CODE,
  ATTACH_REFUSED_MESSAGE,
  CHECK_UNAVAILABLE_MESSAGE,
  EMPLOYEE_ID_TAKEN_MESSAGE,
  attachRefused,
  findAccountByEmail,
  isAlreadyRegistered,
  readMemberships,
} from "@/lib/users/attach-guard";

/**
 *   POST /api/users
 *   body: see CreateUserBody below.
 *
 * Creates a brand-new user OR adds an existing-by-email user to this org.
 * An existing account is added only when it already has a row in this
 * organisation, of any status; any other existing account is added by the
 * platform owner (409 platform_owner_must_add, ADR 0038). The account is
 * looked up in the whole account list, page by page; a list that cannot be
 * read whole answers 503. When the sign-in service answers that the address
 * already has an account, the answer is the same 409. An employee ID
 * that another member of this organisation holds is refused (409) before
 * any account is made.
 * If `password` is provided, the account is provisioned immediately.
 * If `password` is blank, the system auto-generates one and sends a
 * Supabase magic-link invitation email so the user can set their own.
 *
 * A row written inactive or suspended also closes that person's open course
 * launches in this organisation (ADR 0030 decision 4). If that fails the
 * write stands; the answer adds `tokens_expired: false` and a line in
 * `warnings`.
 */

type CreateUserBody = {
  orgSlug: string;
  // Personal
  first_name: string;
  last_name?: string;
  username?: string;
  email: string;
  password?: string;
  gender?: "male" | "female" | "other" | "prefer_not_to_say" | "";
  date_of_birth?: string;
  phone?: string;
  // Org context
  employee_id: string;
  status?: "active" | "inactive" | "suspended";
  date_of_joining?: string;
  grade?: string;
  designation?: string;
  job_role?: string;
  line_manager_id?: string;
  indirect_manager_id?: string;
  l3_manager_id?: string;
  lms_role: "user" | "data_analyst" | "admin" | "super_owner";
  node_id: string;
  city?: string;
  state?: string;
  business_vertical?: string;
  department?: string;
  branch?: string;
};

/** The existing accounts could not be read: nothing was made (ADR 0029, stage 2's one rule). */
const ACCOUNTS_UNREADABLE = "Could not read the existing accounts. Nothing was changed; try again.";
/** The person's row here could not be read, so the super owner rule could not be checked: nothing was written. */
const ROLES_UNREADABLE = "Could not read the roles held in this organisation. Nothing was changed; try again.";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_LMS_ROLES = ["user", "data_analyst", "admin", "super_owner"] as const;
const VALID_STATUSES = ["active", "inactive", "suspended"] as const;
const VALID_GENDERS = ["male", "female", "other", "prefer_not_to_say"] as const;

function randomPassword(): string {
  // 24 chars, mixed alphanumeric. Strong enough as a one-time bootstrap;
  // the user will reset it via the invite link.
  const alphabet =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Partial<CreateUserBody>;

  // ---- Required-field validation ----
  const missing: string[] = [];
  if (!body.orgSlug) missing.push("orgSlug");
  if (!body.first_name?.trim()) missing.push("first_name");
  if (!body.email?.trim()) missing.push("email");
  if (!body.employee_id?.trim()) missing.push("employee_id");
  if (!body.lms_role) missing.push("lms_role");
  if (!body.node_id?.trim()) missing.push("node_id");
  if (missing.length > 0) {
    return NextResponse.json(
      { error: `Missing required fields: ${missing.join(", ")}` },
      { status: 400 }
    );
  }
  const email = body.email!.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "Invalid email format" }, { status: 400 });
  }
  if (!VALID_LMS_ROLES.includes(body.lms_role as (typeof VALID_LMS_ROLES)[number])) {
    return NextResponse.json({ error: "Invalid lms_role" }, { status: 400 });
  }
  const status =
    body.status && VALID_STATUSES.includes(body.status as (typeof VALID_STATUSES)[number])
      ? body.status
      : "active";
  const gender =
    body.gender && VALID_GENDERS.includes(body.gender as (typeof VALID_GENDERS)[number])
      ? body.gender
      : null;

  const password = body.password?.trim() || "";
  const wantsInvite = password.length === 0;
  if (!wantsInvite && password.length < 8) {
    return NextResponse.json(
      { error: "Password must be at least 8 characters" },
      { status: 400 }
    );
  }

  // ---- Auth: caller must be admin in this org ----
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
  }>(supabase, { slug: body.orgSlug! }, caller.id, "id, name, slug, allowed_email_domains");
  if (callerMem === "unreadable") {
    return NextResponse.json({ error: CHECK_FAILED }, { status: 503 });
  }
  if (callerMem === "none") {
    return NextResponse.json({ error: "Organization not found" }, { status: 404 });
  }
  const org = callerMem.org;
  const cr = callerMem.role;
  const canWrite =
    cr === "super_owner" || cr === "owner" || cr === "admin";
  if (!canWrite) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (body.lms_role === "super_owner" && cr !== "super_owner" && cr !== "owner") {
    return NextResponse.json(
      { error: "Only super owners can appoint other super owners" },
      { status: 403 }
    );
  }

  // ---- Plan/quota enforcement (Phase 10b) ----
  const quota = await checkQuota(org.id as string, "users");
  if (!quota.ok) {
    return NextResponse.json({ error: quota.message, reason: quota.reason }, { status: 402 });
  }

  // ---- Domain restriction ----
  const allowed = ((org.allowed_email_domains ?? []) as string[])
    .map((d) => d.toLowerCase().trim())
    .filter(Boolean);
  if (allowed.length > 0) {
    const domain = email.split("@")[1] ?? "";
    if (!allowed.includes(domain)) {
      return NextResponse.json(
        {
          error: `Email domain "${domain}" is not allowed. Allowed: ${allowed.join(", ")}`,
        },
        { status: 400 }
      );
    }
  }

  // ---- Service-role client for admin auth operations ----
  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  // ---- Master-data governance (migration 0055) ----
  // Fields whose master list the Super Owner has populated are mandatory and
  // restricted to the listed values; matches are canonicalized. Manager
  // fields are mandatory when the org's toggle is on.
  const gov = await loadOrgGovernance(svc, org.id as string);
  const governed: Record<string, string | null> = {};
  for (const field of GOVERNED_FIELDS) {
    const check = checkGovernedField(gov, field, body[field]);
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 400 });
    }
    governed[field] = check.canonical;
  }
  // 0096: a department must be one defined under the member's own vertical.
  {
    const dv = checkDepartmentInVertical(gov, governed.department, governed.business_vertical);
    if (!dv.ok) return NextResponse.json({ error: dv.error }, { status: 400 });
    governed.department = dv.canonical;
  }
  if (gov.requireManagers) {
    if (!body.line_manager_id?.trim()) {
      return NextResponse.json(
        { error: "Line Manager (L1) is required." },
        { status: 400 }
      );
    }
    if (!body.indirect_manager_id?.trim()) {
      return NextResponse.json(
        { error: "Indirect Line Manager (L2) is required." },
        { status: 400 }
      );
    }
    if (!body.l3_manager_id?.trim()) {
      return NextResponse.json(
        { error: "L3 Manager is required." },
        { status: 400 }
      );
    }
  }

  // ---- Reporting-line integrity (migration 0091) ----
  // Managers must be active members of this org and never the person
  // themselves; a chain mismatch only warns. Checked before any write.
  const managerNext = {
    line_manager_id: body.line_manager_id?.trim() || null,
    indirect_manager_id: body.indirect_manager_id?.trim() || null,
    l3_manager_id: body.l3_manager_id?.trim() || null,
  };
  const hierarchy = await fetchHierarchyMembers(svc, org.id as string);
  const managerCheck = validateManagerAssignment(hierarchy, null, managerNext);
  if (managerCheck.errors.length > 0) {
    return NextResponse.json(
      { error: messagesOf(managerCheck.errors).join(" ") },
      { status: 400 }
    );
  }

  // ---- Find or create the auth.user ----
  let authUserId: string | null = null;
  let didInvite = false;
  // For invited (no-password) users we mint the activation link here via
  // generateLink (which creates the user but does NOT send anything), then
  // email it ourselves through the tenant's branded pipeline below.
  let inviteTokenHash: string | null = null;

  // Look up by email first. Whether the account is new decides whether an
  // account and a welcome are made, so a failed read is never "no account"
  // (ADR 0029, stage 2's one rule): nothing is made and the answer is 503.
  const lookup = await findAccountByEmail(svc, email);
  if (!lookup.ok) {
    return NextResponse.json({ error: ACCOUNTS_UNREADABLE }, { status: 503 });
  }
  const found = lookup.account;

  // ADR 0038: an existing account is added only when it already has a row
  // in this organisation, of any status. The read covers every
  // organisation; a failed read writes nothing.
  if (found) {
    const ties = await readMemberships(svc, [found.id]);
    if (!ties.ok) {
      return NextResponse.json({ error: CHECK_UNAVAILABLE_MESSAGE }, { status: 503 });
    }
    if (attachRefused(ties.byUser.get(found.id) ?? [], org.id as string)) {
      return NextResponse.json(
        { error: ATTACH_REFUSED_MESSAGE, code: ATTACH_REFUSED_CODE },
        { status: 409 }
      );
    }
  }
  // An employee ID that another member of this organisation holds, of any
  // status, is refused before any account is made.
  const employeeId = body.employee_id!.trim();
  if (hierarchy.some((h) => (h.employee_id ?? "").trim() === employeeId && h.user_id !== found?.id)) {
    return NextResponse.json({ error: EMPLOYEE_ID_TAKEN_MESSAGE }, { status: 409 });
  }

  if (found) {
    authUserId = found.id;
  } else if (wantsInvite) {
    // Create the auth row + mint an invite link WITHOUT Supabase auto-sending.
    const { data: inv, error: invErr } = await svc.auth.admin.generateLink({
      type: "invite",
      email,
    });
    if (invErr || !inv?.user) {
      if (isAlreadyRegistered(invErr)) {
        return NextResponse.json(
          { error: ATTACH_REFUSED_MESSAGE, code: ATTACH_REFUSED_CODE },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: invErr?.message ?? "Could not invite user" },
        { status: 400 }
      );
    }
    authUserId = inv.user.id;
    inviteTokenHash =
      (inv.properties as { hashed_token?: string }).hashed_token ?? null;
    didInvite = true;
  } else {
    const { data: created, error: createErr } = await svc.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (createErr || !created?.user) {
      if (isAlreadyRegistered(createErr)) {
        return NextResponse.json(
          { error: ATTACH_REFUSED_MESSAGE, code: ATTACH_REFUSED_CODE },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: createErr?.message ?? "Could not create user" },
        { status: 400 }
      );
    }
    authUserId = created.user.id;
  }

  if (!authUserId) {
    return NextResponse.json({ error: "Could not provision user" }, { status: 500 });
  }

  // An existing account may already sit in someone's chain: re-run the
  // self-reference / cycle checks with its id. Nothing has been written yet
  // on this path (`found`), so a 400 here is clean.
  let managerWarnings = messagesOf(managerCheck.warnings);
  if (found) {
    const recheck = validateManagerAssignment(hierarchy, authUserId, managerNext);
    if (recheck.errors.length > 0) {
      return NextResponse.json(
        { error: messagesOf(recheck.errors).join(" ") },
        { status: 400 }
      );
    }
    managerWarnings = messagesOf(recheck.warnings);
  }

  // Only a super owner (or a legacy owner) may change the row of a super
  // owner or a legacy owner here: the rule and the answer of the edit route
  // (app/api/users/[userId]/route.ts). Read before anything is written for
  // this person; a failed read writes nothing.
  if (found && cr !== "super_owner" && cr !== "owner") {
    const { data: heldRow, error: heldErr } = await svc
      .from("organization_members")
      .select("role")
      .eq("organization_id", org.id)
      .eq("user_id", authUserId)
      .maybeSingle();
    if (heldErr) {
      return NextResponse.json({ error: ROLES_UNREADABLE }, { status: 503 });
    }
    const heldRole = (heldRow as { role?: string } | null)?.role;
    if (heldRole === "super_owner" || heldRole === "owner") {
      return NextResponse.json(
        { error: "Only super owners can modify another super owner" },
        { status: 403 }
      );
    }
  }

  // ---- Upsert the profile (global, per-user) ----
  const username = body.username?.trim() || email;
  // When the admin let us auto-generate the password (wantsInvite = true)
  // OR didn't supply one and we synthesized a temp, force first-login
  // password change. Existing accounts (found) preserve their current flag.
  const mustChangePassword = wantsInvite && !found;
  // NOTE: `profiles` uses `id` as the PK (Supabase starter schema), NOT
  // `user_id`. Keep in sync with lib/auth/must-change-password.ts and
  // app/api/super/tenants/[id]/admins/route.ts.
  const profilePayload = {
    id: authUserId,
    email, // NOT NULL in profiles — must be set on insert
    first_name: body.first_name!.trim(),
    last_name: body.last_name?.trim() || null,
    username,
    gender,
    date_of_birth: body.date_of_birth?.trim() || null,
    phone: body.phone?.trim() || null,
    must_change_password: mustChangePassword,
  };
  const { error: profileErr } = await svc
    .from("profiles")
    .upsert(profilePayload, { onConflict: "id" });
  if (profileErr) {
    return NextResponse.json(
      { error: `Profile write failed: ${profileErr.message}` },
      { status: 400 }
    );
  }

  // ---- Insert the membership (per-org) ----
  // Check if the user is already a member — if so, update; otherwise insert.
  const { data: priorMem } = await svc
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", org.id)
    .eq("user_id", authUserId)
    .maybeSingle();

  const membershipPayload = {
    organization_id: org.id,
    user_id: authUserId,
    role: body.lms_role,
    employee_id: body.employee_id!.trim(),
    status,
    date_of_joining: body.date_of_joining?.trim() || null,
    grade: body.grade?.trim() || null,
    designation: governed.designation,
    job_role: governed.job_role,
    line_manager_id: managerNext.line_manager_id,
    indirect_manager_id: managerNext.indirect_manager_id,
    l3_manager_id: managerNext.l3_manager_id,
    node_id: governed.node_id ?? body.node_id!.trim(),
    city: governed.city,
    state: governed.state,
    business_vertical: governed.business_vertical,
    branch: governed.branch,
    // 0096 deploy safety: only sent when set, so a pre-migration database still creates users.
    ...(governed.department ? { department: governed.department } : {}),
  };

  const memOp = priorMem
    ? svc
        .from("organization_members")
        .update(membershipPayload)
        .eq("organization_id", org.id)
        .eq("user_id", authUserId)
    : svc.from("organization_members").insert(membershipPayload);

  const { error: memErr } = await memOp;
  if (memErr) {
    return NextResponse.json(
      { error: /department/.test(memErr.message) ? "Departments need migration 0096 on this database." : `Membership write failed: ${memErr.message}` },
      { status: 400 }
    );
  }

  // ADR 0030 decision 4: a row left in a status other than active ends the
  // person's open launches here, after the row is written.
  let tokensExpired = true;
  if (status !== "active") {
    const tokErr = await expireLaunchTokensForMembers(svc, org.id, [authUserId]);
    if (tokErr) {
      tokensExpired = false;
      logLaunchTokenExpiryFailed("users POST", org.id, [authUserId], tokErr);
      managerWarnings = [...managerWarnings, LAUNCH_TOKENS_NOT_EXPIRED];
    }
  }

  // The welcome / account-creation email. ADR 0029 (section C, step 16):
  // the request waits for the send and the answer carries its outcome.
  // ADR 0030 rule 10: only when the row just written is active (the org
  // counted for the caller above), so a person added as inactive or
  // suspended gets no welcome, and the outcome says not_sent, inactive
  // (no row is written and the SMTP state does not move).
  let welcome: WelcomeOutcome | null = null;
  if (!priorMem && status !== "active") welcome = { status: "not_sent", class: "inactive" };
  if (!priorMem && status === "active") {
    // Use the request-origin helper (see #146 for the full sweep).
    const origin = await originFromRequest();
    const learnerName =
      body.first_name?.trim() +
      (body.last_name ? " " + body.last_name.trim() : "");

    if (didInvite && inviteTokenHash) {
      // White-label invite: branded activation link (token_hash → /auth/callback)
      // sent via the tenant's SMTP only (no other sender). No Supabase auto-send.
      const base = (origin || "").replace(/\/$/, "");
      const link =
        `${base}/auth/callback?token_hash=${encodeURIComponent(inviteTokenHash)}` +
        `&type=invite&next=${encodeURIComponent(`/${org.slug}/dashboard`)}`;
      welcome = welcomeOutcome(await sendNotification({
        organizationId: org.id,
        event: "account_invite",
        to: { user_id: authUserId, email },
        context: {
          learner_name: learnerName,
          learner_email: email,
          direct_link: link,
          portal_url: link,
          org_name: org.name,
        },
      }));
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
          // existing user with their own password / brand-new account where we
          // generated the password.
          password: found ? "(use your existing password)" : password,
          portal_url: origin
            ? `${origin}/${org.slug}/dashboard`
            : `/${org.slug}/dashboard`,
          org_name: org.name,
        },
      }));
    }
  }

  return NextResponse.json({
    user_id: authUserId,
    invited: didInvite,
    email_outcome: welcome,
    warnings: managerWarnings,
    ...(tokensExpired ? {} : { tokens_expired: false }),
  });
}
