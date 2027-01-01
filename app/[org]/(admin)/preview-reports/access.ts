import { readImpersonation } from "@/lib/auth/impersonation";
import type { OrgRole } from "@/lib/auth/require-org-access";
import { canManage, canViewReports } from "@/lib/auth/permissions";

/**
 * Who may open Preview Reports and who may delete from it (ADR 0024, readings
 * R9 and R25). The pages ask here; the route checks again by itself.
 */

/** A super owner, an admin and a data analyst see every tester's previews. */
export const maySeePreviewReports = (role: OrgRole): boolean => canViewReports(role);

/**
 * A super owner and an admin delete. A data analyst does not, nor does a
 * platform owner whose view-only session is on this organisation. Nor does
 * anyone whose view-only session cannot be checked: the pages are then read
 * only, and the route refuses. A request without that session's cookie costs
 * no call here; with one, two.
 */
export async function mayDeletePreviews(access: { role: OrgRole; org: { id: string }; impersonation: unknown }): Promise<boolean> {
  if (!canManage(access.role) || access.impersonation) return false;
  const viewing = await readImpersonation();
  if (viewing === "unreadable") return false;
  return viewing === "none" || viewing.target_org_id !== access.org.id;
}
