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
import { countLearnerAttempts } from "@/lib/courses/learner-history";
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

/** A course, or one language of it, through its versions. */
type VersionScope = { column: "course_id" | "package_id"; id: string };

/** Every attempt on the scope's versions, whatever its context. */
const onVersions = (svc: SupabaseClient, scope: VersionScope) =>
  svc.from("course_attempts").select("id, course_versions!inner(id)", { count: "exact" }).eq(`course_versions.${scope.column}`, scope.id);

async function countByRole(svc: SupabaseClient, scope: VersionScope): Promise<number> {
  return kindCount(await onVersions(svc, scope).eq("preview_kind", "legacy_role").limit(1));
}

/** The by-role rows of a course. They refuse its delete (step 85), as its other attempts do. */
export function countKeptOnCourse(svc: SupabaseClient, courseId: string): Promise<number> {
  return countByRole(svc, { column: "course_id", id: courseId });
}

/** Which attempts refuse a language's delete, and how many; null when it has none. */
export type LanguageHeld = { by: "learner" | "by-role" | "preview"; count: number } | null;

/**
 * What a language still holds, in the order the route answers (step 85): real
 * attempts, then by-role rows, then whatever is left, which is Previews. The
 * last count names no kind, so no attempt of any kind goes unseen. On a
 * database without 0107 the first count holds every attempt, as before.
 */
export async function languageHeld(svc: SupabaseClient, packageId: string, versionIds: string[]): Promise<LanguageHeld> {
  const learner = await countLearnerAttempts(svc, versionIds);
  if (learner > 0) return { by: "learner", count: learner };
  const scope: VersionScope = { column: "package_id", id: packageId };
  const byRole = await countByRole(svc, scope);
  if (byRole > 0) return { by: "by-role", count: byRole };
  const left = exactCount(await onVersions(svc, scope).limit(1));
  return left > 0 ? { by: "preview", count: left } : null;
}
