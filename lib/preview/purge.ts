/**
 * The one caller of the database function that deletes Preview data (ADR 0024
 * steps 3, 81 and 85). Only the product-delete routes import it today; the
 * manual delete of step 99 joins them.
 *
 * A product delete is two requests. The first, without `confirm`, answers the
 * dry run's summary. The second carries `confirm` and that summary's
 * `selection_hash`; the hash goes to the real call as it came, so what is
 * deleted is what the admin was shown. The database raises when the selection
 * changed in between, and deletes nothing.
 *
 * Any call that does not answer cleanly stops the delete with 503: an error, a
 * timeout, a database that does not have the function (0107), or an answer
 * that cannot be read. So does a preview kept for review, with 409.
 *
 * The caller passes a service-role client after its own admin check, and the
 * organisation and the person from the session, never from the request.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type ProductScope = { learning_path_id: string } | { course_id: string };
/** The counts the delete dialog shows: "n previews, n test runs, n records in all". */
export type PurgeCounts = { attempts: number; test_runs: number; total: number };

export const PURGE_NOT_CHECKED = "Preview data could not be checked. Nothing was deleted. Try again";
export const PREVIEW_KEPT_FOR_REVIEW = "This item holds preview data that is kept for review and cannot be deleted yet";

type PurgeAnswer = { counts: PurgeCounts; excluded: number; hash: string };
const HASH = /^[0-9a-f]{64}$/;
const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

/** The function's answer, or null when it is not one this code can act on. */
function readAnswer(data: unknown, dryRun: boolean): PurgeAnswer | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as { dry_run?: unknown; counts?: unknown; excluded?: unknown; selection_hash?: unknown };
  const c = (typeof d.counts === "object" && d.counts !== null ? d.counts : {}) as Record<string, unknown>;
  if (d.dry_run !== dryRun || !isCount(d.excluded) || typeof d.selection_hash !== "string" || !HASH.test(d.selection_hash)) return null;
  if (!isCount(c.attempts) || !isCount(c.test_runs) || !isCount(c.total)) return null;
  return { counts: { attempts: c.attempts, test_runs: c.test_runs, total: c.total }, excluded: d.excluded, hash: d.selection_hash };
}

type PurgeInput = { orgId: string; actorId: string; scope: ProductScope };

/** One call: a dry run when `expectHash` is null, else the real call with that hash. */
async function callPurge(svc: SupabaseClient, input: PurgeInput, expectHash: string | null): Promise<PurgeAnswer | null> {
  const dryRun = expectHash === null;
  try {
    const { data, error } = await svc.rpc("purge_preview_data", {
      p_org: input.orgId,
      p_scope: input.scope,
      p_reason: "product_delete",
      p_actor: input.actorId,
      p_dry_run: dryRun,
      p_expect_hash: expectHash,
    });
    const answer = error ? null : readAnswer(data, dryRun);
    if (!answer) console.warn("[preview] purge call not answered:", dryRun ? "dry run" : "real", error?.code ?? "unreadable answer");
    return answer;
  } catch (e) {
    console.warn("[preview] purge call failed:", dryRun ? "dry run" : "real", e instanceof Error ? e.name : "unknown");
    return null;
  }
}

export type DeleteRequest = { confirm?: unknown; selection_hash?: unknown };
/** `go`: the product may be deleted now. Otherwise the route answers this and deletes nothing. */
export type PurgeStep = { go: true } | { go: false; status: 200 | 400 | 409 | 503; body: Record<string, unknown> };

/**
 * The purge half of a product delete, after the route has counted: the dry
 * run on both requests, then, on the confirmed one, the real call.
 */
export async function purgeBeforeDelete(svc: SupabaseClient, input: PurgeInput, request: DeleteRequest): Promise<PurgeStep> {
  const confirmed = request.confirm === true;
  const hash = typeof request.selection_hash === "string" && HASH.test(request.selection_hash) ? request.selection_hash : null;
  if (confirmed && !hash) {
    return { go: false, status: 400, body: { error: "A confirmed delete needs the selection_hash of its summary. Nothing was deleted." } };
  }
  const stopped = (answer: PurgeAnswer | null): PurgeStep | null =>
    !answer
      ? { go: false, status: 503, body: { error: PURGE_NOT_CHECKED } }
      : answer.excluded > 0
        ? { go: false, status: 409, body: { error: PREVIEW_KEPT_FOR_REVIEW } }
        : null;

  const dry = await callPurge(svc, input, null);
  const dryStop = stopped(dry);
  if (dryStop) return dryStop;
  if (!confirmed) return { go: false, status: 200, body: { deleted: false, counts: dry!.counts, selection_hash: dry!.hash } };
  return stopped(await callPurge(svc, input, hash)) ?? { go: true };
}
