import type { SupabaseClient, User } from "@supabase/supabase-js";
import { readByIdsStrict } from "@/lib/db/chunked";

/**
 * The existing-account checks (ADR 0038, decision 2), in one place.
 *
 * An organisation's administrators, its invitations and its CRM key add new
 * accounts and existing members of that organisation. Any other existing
 * account is added by the platform owner, from the console, with a reason.
 * The CRM sign-in link serves learner accounts that belong to the key's
 * organisation and to no other, and no platform owner.
 *
 * The reads answer every row or { ok: false }: an error, a thrown call or an
 * answer that is not a list is never read as "no rows", so a caller writes
 * nothing and makes no link on an unknown state. The account list is read
 * the same way, page by page (findAccountByEmail, readAccounts). The rules
 * are pure.
 *
 * No next/* or react import: routes and tests load it as it is.
 */

/** One membership of an account, in any organisation and of any status. */
export type MembershipRow = { organization_id: string; role: string; status: string };

export const ATTACH_REFUSED_CODE = "platform_owner_must_add";
export const REASON_REQUIRED_CODE = "reason_required";
export const ATTACH_REFUSED_MESSAGE =
  "This address cannot be added by this organisation. Ask the platform owner to add them.";
export const INVITE_REFUSED_MESSAGE =
  "This invitation cannot be accepted for this address. Ask the person who invited you to contact the platform owner.";
export const CHECK_UNAVAILABLE_MESSAGE = "Could not check this address. Nothing was changed; try again.";
export const EMPLOYEE_ID_TAKEN_MESSAGE = "This employee ID is already used by another person in this organisation.";
export const REASON_REQUIRED_MESSAGE = "Give a reason of at least 10 characters to add this existing account.";
export const NEW_MEMBER_REFUSED_MESSAGE = "Add a new learner from the organisation's own Users page.";
export const MIN_REASON_LENGTH = 10;
/**
 * What follows a console add of an existing account (ADR 0038, decision 4,
 * point 5): the line of ops/RUNBOOK.md, word for word. P5 answers it with an
 * add that carried a reason, and the console shows it.
 */
export const AFTER_ADD_STEPS =
  "After a console add of an existing account: (1) add the person as Member first, whatever role was agreed; (2) the person sets a new password with Forgot password on the sign-in page, signs in, and signs out; (3) one hour after that sign-out, raise the role if a higher one was agreed. Until step 2 is done, treat the person as not yet added.";

/** The roles of an organisation's administrators. */
const ADMIN_ROLES_HERE = ["super_owner", "owner", "admin"];

const isText = (v: unknown): v is string => typeof v === "string";

/** One page of the auth server's account list. */
export const ACCOUNT_PAGE_SIZE = 1000;
/** The most pages a lookup reads; a tenth page that is still full answers { ok: false }. */
export const ACCOUNT_PAGES_MAX = 10;

/**
 * The account list, page by page (pages of 1,000, from page 1), until a
 * short page or until `stop` holds for an account of the page read. More
 * than ACCOUNT_PAGES_MAX full pages, an error, a thrown call, an answer that
 * is not a list or an account without an id answers { ok: false }: an
 * account list that was not read whole is never "no account".
 */
async function readAccountPages(
  svc: SupabaseClient,
  stop: (u: User) => boolean
): Promise<{ ok: true; accounts: User[] } | { ok: false }> {
  const accounts: User[] = [];
  for (let page = 1; page <= ACCOUNT_PAGES_MAX; page++) {
    let answer: { data: unknown; error: unknown };
    try {
      answer = await svc.auth.admin.listUsers({ page, perPage: ACCOUNT_PAGE_SIZE });
    } catch {
      return { ok: false };
    }
    if (!answer || answer.error) return { ok: false };
    const users = (answer.data as { users?: unknown } | null)?.users;
    if (!Array.isArray(users)) return { ok: false };
    let stopped = false;
    for (const u of users as Array<User | null>) {
      if (!u || !isText(u.id) || u.id.length === 0) return { ok: false };
      accounts.push(u);
      if (stop(u)) stopped = true;
    }
    if (stopped || users.length < ACCOUNT_PAGE_SIZE) return { ok: true, accounts };
  }
  return { ok: false };
}

/**
 * Every account on the platform, for the import (P2), which looks up every
 * address of its file at once: { ok: true, accounts } or { ok: false }.
 */
export async function readAccounts(svc: SupabaseClient): Promise<{ ok: true; accounts: User[] } | { ok: false }> {
  return readAccountPages(svc, () => false);
}

/**
 * The account behind an address, compared trimmed and lower-cased (P1, P3,
 * P4 and P5): { ok: true, account } with the account or null, or
 * { ok: false } when the account list could not be read whole. The pages
 * are read until the address is found or a short page ends the list.
 */
export async function findAccountByEmail(
  svc: SupabaseClient,
  email: string
): Promise<{ ok: true; account: User | null } | { ok: false }> {
  const want = email.trim().toLowerCase();
  const same = (u: User) => typeof u.email === "string" && u.email.trim().toLowerCase() === want;
  const read = await readAccountPages(svc, same);
  if (!read.ok) return { ok: false };
  return { ok: true, account: read.accounts.find(same) ?? null };
}

/**
 * The auth server's answer that the address already has an account, read
 * from the error's code alone, never from its message: `email_exists` or
 * `user_already_exists`. A path that gets it answers its own refusal
 * sentence, never the auth server's text.
 */
export function isAlreadyRegistered(error: unknown): boolean {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return code === "email_exists" || code === "user_already_exists";
}

/**
 * Every membership row of these accounts, in every organisation, of every
 * role and status. The only filter is user_id: no organisation, status or
 * role filter, and no organisation row is read, so a row in a deleted
 * organisation counts like any other. Chunks of 150 ids, pages of 1000 rows,
 * ordered by user_id, then organization_id.
 *
 * Every account asked for is in byUser, with [] when it has no row.
 */
export async function readMemberships(
  svc: SupabaseClient,
  userIds: string[]
): Promise<{ ok: true; byUser: Map<string, MembershipRow[]> } | { ok: false }> {
  const list = [...new Set(userIds.filter(Boolean))];
  const byUser = new Map<string, MembershipRow[]>(list.map((id) => [id, []]));
  if (list.length === 0) return { ok: true, byUser };
  let rows: Array<Record<string, unknown>> | "unreadable" | "no_room";
  try {
    rows = await readByIdsStrict<Record<string, unknown>>(list, (part, from, to) =>
      svc
        .from("organization_members")
        .select("user_id, organization_id, role, status")
        .in("user_id", part)
        .order("user_id")
        .order("organization_id")
        .range(from, to)
    );
  } catch {
    return { ok: false };
  }
  if (rows === "unreadable" || rows === "no_room") return { ok: false };
  for (const r of rows) {
    if (!r || !isText(r.user_id) || !isText(r.organization_id) || !isText(r.role) || !isText(r.status)) {
      return { ok: false };
    }
    byUser.get(r.user_id)?.push({ organization_id: r.organization_id, role: r.role, status: r.status });
  }
  return { ok: true, byUser };
}

/**
 * Which of these accounts hold a platform_owners row. The set is built from
 * the user_id of each row that comes back, and from nothing else.
 */
export async function readPlatformOwnerIds(
  svc: SupabaseClient,
  userIds: string[]
): Promise<{ ok: true; ids: Set<string> } | { ok: false }> {
  const list = [...new Set(userIds.filter(Boolean))];
  if (list.length === 0) return { ok: true, ids: new Set() };
  let rows: Array<Record<string, unknown>> | "unreadable" | "no_room";
  try {
    rows = await readByIdsStrict<Record<string, unknown>>(list, (part, from, to) =>
      svc.from("platform_owners").select("user_id").in("user_id", part).order("user_id").range(from, to)
    );
  } catch {
    return { ok: false };
  }
  if (rows === "unreadable" || rows === "no_room") return { ok: false };
  const ids = new Set<string>();
  for (const r of rows) {
    if (!r || !isText(r.user_id)) return { ok: false };
    ids.add(r.user_id);
  }
  return { ok: true, ids };
}

/**
 * P1, P2 and P4 (decision 1, the interim rule until the owner answers
 * request 1): an existing account is added only when it already has a row in
 * the caller's organisation, of any status. An account with no row anywhere
 * is refused.
 */
export function attachRefused(rows: MembershipRow[], callerOrgId: string): boolean {
  return !rows.some((r) => r.organization_id === callerOrgId);
}

export type EmployeeSyncDecision =
  | { kind: "admin_here" }
  | { kind: "refused" }
  | { kind: "allowed"; keepRole: string };

/**
 * P3, the employee sync, for an account found by email (lines 2 to 4 of the
 * P3 table): an administrator row here, of any status, answers admin_here;
 * no row here, a row in any other organisation or a platform_owners row
 * answers refused; otherwise the row here keeps its role.
 */
export function employeeSyncDecision(
  rows: MembershipRow[],
  orgId: string,
  isPlatformOwner: boolean
): EmployeeSyncDecision {
  const here = rows.find((r) => r.organization_id === orgId);
  if (here && ADMIN_ROLES_HERE.includes(here.role)) return { kind: "admin_here" };
  if (!here || rows.some((r) => r.organization_id !== orgId) || isPlatformOwner) return { kind: "refused" };
  return { kind: "allowed", keepRole: here.role };
}

/**
 * P6: the learner roles, `user`, or `member` in older organisations. Any
 * other role, one added later included, is not a learner role until a
 * record says otherwise.
 */
export function isLearnerRole(role: string): boolean {
  return role === "user" || role === "member";
}

/**
 * P6, line 5: a row in any organisation other than the key's, of any role and
 * any status, or a platform_owners row.
 */
export function crmSignInRefused(rows: MembershipRow[], keyOrgId: string, isPlatformOwner: boolean): boolean {
  return isPlatformOwner || rows.some((r) => r.organization_id !== keyOrgId);
}

/** P5's answer: the number of distinct organisations other than the caller's (0 with no row). */
export function otherOrganisationCount(rows: MembershipRow[], callerOrgId: string): number {
  return new Set(rows.map((r) => r.organization_id).filter((id) => id !== callerOrgId)).size;
}
