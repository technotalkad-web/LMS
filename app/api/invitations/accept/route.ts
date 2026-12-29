import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createServiceClient, isAuthApiError, type AuthError, type SupabaseClient } from "@supabase/supabase-js";
import { endImpersonationForSessionChange } from "@/lib/auth/impersonation";
import { resolveOrgMembership } from "@/lib/auth/org-membership";
import {
  ATTACH_REFUSED_CODE,
  CHECK_UNAVAILABLE_MESSAGE,
  INVITE_REFUSED_MESSAGE,
  attachRefused,
  findAccountByEmail,
  isAlreadyRegistered,
  readMemberships,
} from "@/lib/users/attach-guard";

/**
 *   POST /api/invitations/accept
 *   body: { token: "<uuid>", password: "..." }
 *
 * Accept flow:
 *   1. Validate the token exists, its organisation is not deleted, and it
 *      isn't accepted or expired. An invitation of a deleted organisation
 *      gets the answer an unknown token gets, before any account is made or
 *      changed.
 *   2. If an auth.users row already exists for the invitation's email, just
 *      sign the user in with the given password and write the membership.
 *      Such an account accepts only when it already has a row in the
 *      invitation's organisation, of any status (ADR 0038); otherwise the
 *      answer is 409 platform_owner_must_add, nothing is written and the
 *      invitation stays open. The account is looked up in the whole account
 *      list, page by page; a list that cannot be read whole, or a failed
 *      read of its rows, answers 503.
 *   3. Otherwise create the auth user with that password (email pre-confirmed
 *      since the admin vouched for the address by inviting them), sign in,
 *      and write the membership. When the sign-in service answers that the
 *      address already has an account, the answer is the 409 of step 2.
 *   4. Mark invitation accepted.
 *
 * Sign-in happens via signInWithPassword on the cookie-bound supabase
 * client, so the response sets the auth cookies and the next page load
 * sees the new session.
 *
 * Only a super owner (or a legacy owner) may make someone a super owner or
 * change the row of a super owner or a legacy owner: the rule and the
 * answers of the edit route (app/api/users/[userId]/route.ts), with the
 * person who made the invitation as the one acting, read from a membership
 * that counts. The console's invitation of a new organisation's first super
 * owner is made by a platform owner, who holds no row there: a platform
 * owner's invitation naming super_owner (never the legacy role owner)
 * appoints only a person who holds no row in that organisation, at any
 * status, and changes no row a person already holds. Each check runs
 * before anything is written, and a read that fails writes nothing.
 *
 * For a person who already holds a row here, the invitation's role is
 * written only after the password test passes. When it does not pass, no
 * role is written, the invitation stays open, and the answer follows what
 * the sign-in service says: 401 for a wrong password, 429 when it limits
 * the rate, 503 when it gives no verdict.
 */
const CHECK_UNREADABLE = "Could not check this invitation. Please try again.";
const WRONG_PASSWORD = "The password didn't match your existing account. The invitation is still open; try again.";
const TOO_MANY_TRIES = "Too many tries. Wait a minute and try again.";
const PASSWORD_CHECK_UNAVAILABLE = "Could not check your password right now. Nothing was changed; try again.";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    token?: string;
    password?: string;
  };
  const token = body.token?.trim();
  const password = body.password ?? "";

  if (!token || !password) {
    return NextResponse.json(
      { error: "token and password are required" },
      { status: 400 }
    );
  }
  if (password.length < 6) {
    return NextResponse.json(
      { error: "Password must be at least 6 characters" },
      { status: 400 }
    );
  }

  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  // 1) Validate token, with its organisation's deletion.
  const { data: invitation, error: readError } = await svc
    .from("invitations")
    .select("id, organization_id, email, role, invited_by, accepted_at, expires_at, organizations(deleted_at)")
    .eq("token", token)
    .maybeSingle();

  if (readError) {
    return NextResponse.json(
      { error: "Could not check this invitation. Please try again." },
      { status: 503 }
    );
  }
  if (!invitation || !organisationIsLive(invitation)) {
    return NextResponse.json({ error: "Invalid invitation" }, { status: 404 });
  }
  if (invitation.accepted_at) {
    return NextResponse.json(
      { error: "Invitation already accepted" },
      { status: 409 }
    );
  }
  if (new Date(invitation.expires_at).getTime() < Date.now()) {
    return NextResponse.json({ error: "Invitation expired" }, { status: 410 });
  }

  // The invitation acts for the person who made it; each read of that
  // person is made at most once.
  let superOwnerRead: Promise<boolean | "unreadable"> | null = null;
  let platformOwnerRead: Promise<boolean | "unreadable"> | null = null;
  const madeBySuperOwnerHere = () => (superOwnerRead ??= makerIsSuperOwnerHere(svc, invitation));
  const madeByPlatformOwner = () => (platformOwnerRead ??= makerIsPlatformOwner(svc, invitation));
  // Set when a platform owner's invitation appoints a super owner: it then
  // applies only to a person who holds no row here.
  let appointedByPlatformOwner = false;
  if (invitation.role === "super_owner" || invitation.role === "owner") {
    const superOwner = await madeBySuperOwnerHere();
    if (superOwner === "unreadable") {
      return NextResponse.json({ error: CHECK_UNREADABLE }, { status: 503 });
    }
    if (!superOwner) {
      // The console's invitation of a new organisation's first super owner
      // names super_owner, never the legacy role.
      if (invitation.role !== "super_owner") {
        return NextResponse.json(
          { error: "Only super owners can appoint other super owners" },
          { status: 403 }
        );
      }
      const platformOwner = await madeByPlatformOwner();
      if (platformOwner === "unreadable") {
        return NextResponse.json({ error: CHECK_UNREADABLE }, { status: 503 });
      }
      if (!platformOwner) {
        return NextResponse.json(
          { error: "Only super owners can appoint other super owners" },
          { status: 403 }
        );
      }
      appointedByPlatformOwner = true;
    }
  }

  const email = invitation.email.toLowerCase();

  // 2) Look up or create the auth user.
  let userId: string | null = null;
  // The whole account list, page by page. A list that cannot be read whole
  // is never "no account": nothing is written and the invitation stays open.
  const lookup = await findAccountByEmail(svc, email);
  if (!lookup.ok) {
    return NextResponse.json({ error: CHECK_UNAVAILABLE_MESSAGE }, { status: 503 });
  }
  const found = lookup.account;

  // ADR 0038: an existing account accepts only an invitation of an
  // organisation where it already has a row. Nothing is written before this.
  if (found) {
    const ties = await readMemberships(svc, [found.id]);
    if (!ties.ok) {
      return NextResponse.json({ error: CHECK_UNAVAILABLE_MESSAGE }, { status: 503 });
    }
    if (attachRefused(ties.byUser.get(found.id) ?? [], invitation.organization_id)) {
      return NextResponse.json(
        { error: INVITE_REFUSED_MESSAGE, code: ATTACH_REFUSED_CODE },
        { status: 409 }
      );
    }
  }

  // The row this person already holds here, if any, read before anything is
  // written; a failed read writes nothing.
  let heldRow: { role?: string } | null = null;
  if (found) {
    userId = found.id;
    const held = await svc
      .from("organization_members")
      .select("role")
      .eq("organization_id", invitation.organization_id)
      .eq("user_id", found.id)
      .maybeSingle();
    if (held.error) {
      return NextResponse.json({ error: CHECK_UNREADABLE }, { status: 503 });
    }
    heldRow = held.data as { role?: string } | null;
    if (heldRow?.role === "super_owner" || heldRow?.role === "owner") {
      // Only a super owner here changes the row of a super owner.
      const allowed = await madeBySuperOwnerHere();
      if (allowed === "unreadable") {
        return NextResponse.json({ error: CHECK_UNREADABLE }, { status: 503 });
      }
      if (!allowed) {
        return NextResponse.json(
          { error: "Only super owners can modify another super owner" },
          { status: 403 }
        );
      }
    } else if (heldRow && appointedByPlatformOwner) {
      // A platform owner's invitation appoints only a person who holds no
      // row here, whatever its status.
      return NextResponse.json(
        { error: "Only super owners can appoint other super owners" },
        { status: 403 }
      );
    }
    // Existing user: optionally update password and confirm email. We don't
    // overwrite an existing password without consent - just confirm the
    // email and let them use their existing credentials. If their existing
    // password matches what they submitted, sign-in below succeeds.
    if (!found.email_confirmed_at) {
      await svc.auth.admin.updateUserById(found.id, {
        email_confirm: true,
      });
    }
  } else {
    const { data: created, error: createError } = await svc.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (createError || !created?.user) {
      if (isAlreadyRegistered(createError)) {
        return NextResponse.json(
          { error: INVITE_REFUSED_MESSAGE, code: ATTACH_REFUSED_CODE },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: createError?.message ?? "Failed to create user" },
        { status: 400 }
      );
    }
    userId = created.user.id;
  }
  if (!userId) {
    return NextResponse.json({ error: "Failed to resolve user" }, { status: 500 });
  }

  // 3) Write membership (idempotent). Neither write names the status: a new
  // row starts active, and an existing row keeps its status, so accepting
  // an invitation never brings back a person whose membership was made
  // inactive. An administrator does that on purpose (ADR 0030 rule 9).
  // A row that is not active is not written at all: the invitation's role
  // is not left on it for a later reactivation to grant without anyone
  // choosing it. An active row takes the invitation's role once the
  // password test below has passed.
  await svc
    .from("organization_members")
    .upsert(
      {
        organization_id: invitation.organization_id,
        user_id: userId,
        role: invitation.role,
      },
      { onConflict: "organization_id,user_id", ignoreDuplicates: true }
    );

  // 4) Sign the user in (cookie-bound) so the next page sees the session.
  // This browser may be signed in as someone else: end an impersonation
  // first, while its owner may still be signed in. Never throws.
  await endImpersonationForSessionChange();
  const supabase = await createClient();
  let signInError: AuthError | null;
  try {
    ({ error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    }));
  } catch (e) {
    if (!heldRow) throw e;
    // No verdict on the password: no role is written and the invitation
    // stays open.
    return NextResponse.json({ error: PASSWORD_CHECK_UNAVAILABLE }, { status: 503 });
  }
  if (signInError && heldRow) {
    // A person who already holds a row here: the invitation changes only
    // its role, and that waits for their password. No role is written and
    // the invitation stays open.
    const failure = signInFailure(signInError);
    if (failure === "rate_limited") {
      return NextResponse.json({ error: TOO_MANY_TRIES }, { status: 429 });
    }
    if (failure === "wrong_password") {
      return NextResponse.json({ error: WRONG_PASSWORD }, { status: 401 });
    }
    return NextResponse.json({ error: PASSWORD_CHECK_UNAVAILABLE }, { status: 503 });
  }
  if (!signInError) {
    await svc
      .from("organization_members")
      .update({ role: invitation.role })
      .eq("organization_id", invitation.organization_id)
      .eq("user_id", userId)
      .eq("status", "active");
  }

  // 5) Mark invitation accepted.
  await svc
    .from("invitations")
    .update({
      accepted_at: new Date().toISOString(),
      accepted_by: userId,
    })
    .eq("id", invitation.id);

  if (signInError) {
    // The membership is still created, but the password didn't match an
    // existing user. Tell them to sign in manually.
    return NextResponse.json({
      ok: true,
      organizationId: invitation.organization_id,
      needsManualSignIn: true,
      message:
        "Invitation accepted, but the password didn't match your existing account. Sign in manually.",
    });
  }

  return NextResponse.json({
    ok: true,
    organizationId: invitation.organization_id,
  });
}

/**
 * True when the invitation's organisation exists and is not deleted. An
 * embed read without `deleted_at` does not count as live.
 */
function organisationIsLive(invitation: { organizations?: unknown }): boolean {
  const embed = invitation.organizations as
    | { deleted_at?: string | null }
    | Array<{ deleted_at?: string | null }>
    | null
    | undefined;
  const org = Array.isArray(embed) ? embed[0] : embed;
  return !!org && org.deleted_at === null;
}

/**
 * Whether the person who made the invitation is a super owner (or a legacy
 * owner) of its organisation, from a membership that counts; "unreadable"
 * when that could not be read. An invitation that names no maker was made
 * by no one who is.
 */
async function makerIsSuperOwnerHere(
  svc: SupabaseClient,
  invitation: { organization_id: string; invited_by?: string | null }
): Promise<boolean | "unreadable"> {
  if (!invitation.invited_by) return false;
  const maker = await resolveOrgMembership(svc, { id: invitation.organization_id }, invitation.invited_by);
  if (maker === "unreadable") return "unreadable";
  return maker !== "none" && (maker.role === "super_owner" || maker.role === "owner");
}

/**
 * Whether the person who made the invitation is a platform owner: the
 * console's invitation of a new organisation's first super owner is made by
 * one, who holds no row there. "unreadable" when that could not be read; an
 * invitation that names no maker was made by no one who is.
 */
async function makerIsPlatformOwner(
  svc: SupabaseClient,
  invitation: { invited_by?: string | null }
): Promise<boolean | "unreadable"> {
  if (!invitation.invited_by) return false;
  const { data, error } = await svc
    .from("platform_owners")
    .select("user_id")
    .eq("user_id", invitation.invited_by)
    .maybeSingle();
  if (error) return "unreadable";
  return !!data;
}

/**
 * What a failed password sign-in means: the service limits the rate (a 429,
 * or the code over_request_rate_limit), the password is wrong (the code
 * invalid_credentials, or a 400 with no code), or anything else, where the
 * service gave no verdict on the password.
 */
function signInFailure(e: unknown): "rate_limited" | "wrong_password" | "unavailable" {
  if (isAuthApiError(e) && (e.status === 429 || e.code === "over_request_rate_limit")) return "rate_limited";
  if (isAuthApiError(e) && (e.code === "invalid_credentials" || (e.status === 400 && !e.code))) return "wrong_password";
  return "unavailable";
}
