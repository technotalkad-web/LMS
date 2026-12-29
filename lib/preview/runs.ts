/**
 * Counts for the delete routes (ADR 0024 steps 40, 82 and 85): what a product
 * or a language still holds before it is deleted. lib/preview/ is the only
 * place beside the launch page and lib/alds/launch.ts that names
 * `preview_kind` (step 62). This file imports nothing from purge.ts and
 * deletes nothing (step 81).
 *
 * "By-role" is a row the 0107 paste labelled `legacy_role`: an earlier staff
 * attempt, kept for good (step 82). No purge selects it.
 *
 * Callers pass a service-role client, after their own admin check. Every
 * failed read throws: a delete never goes on over a count that was not read.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingColumn, type PgError } from "@/lib/scoring/attempt-kind";

type CountAnswer = { count: number | null; error: PgError };

/**
 * The exact count of a read, or 0 on a database without `preview_kind` (0107):
 * no row carries a kind there, and the counts beside this one hold every row.
 */
function kindCount({ count, error }: CountAnswer): number {
  if (isMissingColumn(error, "preview_kind")) return 0;
  return exactCount({ count, error });
}
function exactCount({ count, error }: CountAnswer): number {
  if (error) throw new Error(`preview counts: attempts read failed: ${error.message ?? error.code ?? "unknown"}`);
  if (typeof count !== "number") throw new Error("preview counts: attempts read answered no count");
  return count;
}

/** The attempts that carry a Learning Path's tag, and how many of them are by-role rows. */
export type PathAttempts = { tagged: number; byRole: number };

/**
 * Every attempt with the path's tag blocks the path's delete, a by-role row
 * included: its key refuses the delete and no purge selects it (step 85). A
 * Preview of the new kinds never carries the tag (step 6).
 */
export async function countPathAttempts(svc: SupabaseClient, pathId: string): Promise<PathAttempts> {
  // A one-row page, not a HEAD request: a HEAD answer carries no error text.
  const tagged = exactCount(await svc.from("course_attempts").select("id", { count: "exact" }).eq("learning_path_id", pathId).limit(1));
  if (tagged === 0) return { tagged, byRole: 0 };
  const byRole = kindCount(
    await svc.from("course_attempts").select("id", { count: "exact" }).eq("learning_path_id", pathId).eq("preview_kind", "legacy_role").limit(1)
  );
  return { tagged, byRole };
}
