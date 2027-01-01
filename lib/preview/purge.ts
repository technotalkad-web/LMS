/**
 * The one caller of the database function that deletes Preview data (ADR 0024
 * steps 3, 81, 85 and 99). The product-delete routes and the manual delete of
 * Preview Reports (app/api/preview/purge/route.ts) import it, and nothing else
 * does.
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
 * The manual delete (purgeByHand) has the same two requests. It tells apart
 * what a product delete need not: a database without the function, a selection
 * that changed, and a real call whose reply was lost. A preview kept for
 * review does not stop it: that one stays, the rest goes, and the answer names
 * it.
 *
 * The caller passes a service-role client after its own admin check, and the
 * organisation and the person from the session, never from the request.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isLostReply } from "@/lib/db/chunked";

export type ProductScope = { learning_path_id: string } | { course_id: string };
/** What an admin may select by hand: one preview, one tester's previews, one course's, or the organisation's. */
export type ManualScope = { attempt_id: string } | { user_id: string } | { course_id: string } | { organization: true };
/** The counts the delete dialog shows: "n previews, n test runs, n records in all". */
export type PurgeCounts = { attempts: number; test_runs: number; total: number };
/** Every count of the function's answer: the manual delete's summary and its history show each. */
export type PurgeTables = PurgeCounts & { statements: number; state: number; launch_tokens: number; sessions: number; outbox: number };

export const PURGE_NOT_CHECKED = "Preview data could not be checked. Nothing was deleted. Try again";
export const PREVIEW_KEPT_FOR_REVIEW = "This item holds preview data that is kept for review and cannot be deleted yet";

type PurgeAnswer = {
  counts: PurgeCounts;
  /** Null when the answer does not hold every table's count; a product delete needs the three above only. */
  tables: PurgeTables | null;
  excluded: number;
  /** The ids of the previews set aside. */
  keptIds: string[];
  hash: string;
  /** The audit row of a real call that deleted or set aside anything. */
  logId: string | null;
};
/** Why a call gave no answer: no such function here, the selection changed (40001), no readable reply, or a refusal. */
type PurgeStop = "missing" | "changed" | "lost" | "failed";

const HASH = /^[0-9a-f]{64}$/;
/** Whether this is a hash the database could have answered. */
export const isSelectionHash = (v: unknown): v is string => typeof v === "string" && HASH.test(v);
const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

/** The function's answer, or null when it is not one this code can act on. */
function readAnswer(data: unknown, dryRun: boolean): PurgeAnswer | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<"dry_run" | "counts" | "excluded" | "excluded_attempts" | "selection_hash" | "log_id", unknown>;
  const c = (typeof d.counts === "object" && d.counts !== null ? d.counts : {}) as Record<string, unknown>;
  if (d.dry_run !== dryRun || !isCount(d.excluded) || !isSelectionHash(d.selection_hash)) return null;
  const { attempts, test_runs, total, statements, state, launch_tokens, sessions, outbox } = c;
  if (!isCount(attempts) || !isCount(test_runs) || !isCount(total)) return null;
  const counts = { attempts, test_runs, total };
  const tables =
    isCount(statements) && isCount(state) && isCount(launch_tokens) && isCount(sessions) && isCount(outbox)
      ? { ...counts, statements, state, launch_tokens, sessions, outbox }
      : null;
  const keptIds = (Array.isArray(d.excluded_attempts) ? d.excluded_attempts : [])
    .map((e) => (e as { attempt_id?: unknown } | null)?.attempt_id)
    .filter((id): id is string => typeof id === "string");
  return { counts, tables, excluded: d.excluded, keptIds, hash: d.selection_hash, logId: typeof d.log_id === "string" ? d.log_id : null };
}

/** The function is not on this database (0107): PostgREST's own answer, or Postgres' naming it. */
const isMissingFunction = (e: { code?: string; message?: string }) =>
  e.code === "PGRST202" || (e.code === "42883" && (e.message ?? "").includes("purge_preview_data"));

type PurgeInput = { orgId: string; actorId: string; scope: ProductScope };
type PurgeCall = { orgId: string; actorId: string } & (
  | { reason: "product_delete"; scope: ProductScope }
  | { reason: "manual"; scope: ManualScope }
);

/** One call: a dry run when `expectHash` is null, else the real call with that hash. */
async function callPurge(svc: SupabaseClient, input: PurgeCall, expectHash: string | null): Promise<PurgeAnswer | PurgeStop> {
  const dryRun = expectHash === null;
  try {
    const { data, error } = await svc.rpc("purge_preview_data", {
      p_org: input.orgId,
      p_scope: input.scope,
      p_reason: input.reason,
      p_actor: input.actorId,
      p_dry_run: dryRun,
      p_expect_hash: expectHash,
    });
    const answer = error ? null : readAnswer(data, dryRun);
    if (answer) return answer;
    console.warn("[preview] purge call not answered:", dryRun ? "dry run" : "real", error?.code ?? "unreadable answer");
    // A reply that cannot be read does not say whether the call was carried out.
    if (!error || isLostReply(error)) return "lost";
    return isMissingFunction(error) ? "missing" : error.code === "40001" ? "changed" : "failed";
  } catch (e) {
    console.warn("[preview] purge call failed:", dryRun ? "dry run" : "real", e instanceof Error ? e.name : "unknown");
    return "lost";
  }
}

export type DeleteRequest = { confirm?: unknown; selection_hash?: unknown };
/** `go`: the product may be deleted now. Otherwise the route answers this and deletes nothing. */
export type PurgeStep = { go: true } | { go: false; status: 200 | 400 | 409 | 503; body: Record<string, unknown> };

/**
 * The purge half of a product delete, after the route has counted: the dry
 * run on both requests, then, on the confirmed one, the real call.
 */
export async function purgeBeforeDelete(svc: SupabaseClient, product: PurgeInput, request: DeleteRequest): Promise<PurgeStep> {
  const input = { ...product, reason: "product_delete" as const };
  const confirmed = request.confirm === true;
  const hash = isSelectionHash(request.selection_hash) ? request.selection_hash : null;
  if (confirmed && !hash) {
    return { go: false, status: 400, body: { error: "A confirmed delete needs the selection_hash of its summary. Nothing was deleted." } };
  }
  const notChecked: PurgeStep = { go: false, status: 503, body: { error: PURGE_NOT_CHECKED } };
  const keptForReview: PurgeStep = { go: false, status: 409, body: { error: PREVIEW_KEPT_FOR_REVIEW } };

  const dry = await callPurge(svc, input, null);
  if (typeof dry === "string") return notChecked;
  if (dry.excluded > 0) return keptForReview;
  if (!confirmed) return { go: false, status: 200, body: { deleted: false, counts: dry.counts, selection_hash: dry.hash } };
  const real = await callPurge(svc, input, hash);
  if (typeof real === "string") return notChecked;
  return real.excluded > 0 ? keptForReview : { go: true };
}

/** What a manual delete would take, as the admin is shown it. `kept`: the previews set aside for review. */
export type PurgeSummary = { counts: PurgeTables; kept: number; kept_ids: string[]; selection_hash: string };
/**
 * The manual delete's answer.
 *   summary      nothing was deleted; this is what would be.
 *   changed      nothing was deleted: the selection is no longer the one that
 *                was confirmed. The new summary, or null when it was not read.
 *   deleted      done; the counts are the real call's.
 *   unavailable  the database does not have the function (0107).
 *   not_checked  a call was refused or failed; nothing was deleted.
 *   unconfirmed  the real call's reply was lost: it may have been carried out.
 */
export type ManualPurge =
  | { kind: "summary"; summary: PurgeSummary }
  | { kind: "changed"; summary: PurgeSummary | null }
  | { kind: "deleted"; counts: PurgeTables; kept: number; logId: string | null }
  | { kind: "unavailable" | "not_checked" | "unconfirmed" };

/**
 * The manual delete (step 99). Without a confirmed hash it is the dry run
 * alone. Confirmed, it makes the dry run again first: when the selection has
 * changed since the summary, that answers the new one and no real call is
 * made. Otherwise the real call carries the confirmed hash as it came, and the
 * database compares it once more. A selection with nothing to delete is
 * answered as a summary.
 */
export async function purgeByHand(
  svc: SupabaseClient,
  by: { orgId: string; actorId: string; scope: ManualScope },
  confirmedHash: string | null
): Promise<ManualPurge> {
  const input = { ...by, reason: "manual" as const };
  const dry = await callPurge(svc, input, null);
  if (dry === "missing") return { kind: "unavailable" };
  if (typeof dry === "string" || !dry.tables) return { kind: "not_checked" };
  const summary: PurgeSummary = { counts: dry.tables, kept: dry.excluded, kept_ids: dry.keptIds, selection_hash: dry.hash };
  if (confirmedHash === null) return { kind: "summary", summary };
  if (confirmedHash !== dry.hash) return { kind: "changed", summary };
  if (dry.counts.attempts + dry.counts.test_runs === 0) return { kind: "summary", summary };

  const real = await callPurge(svc, input, confirmedHash);
  if (real === "changed") return { kind: "changed", summary: null };
  if (real === "lost") return { kind: "unconfirmed" };
  if (typeof real === "string") return { kind: "not_checked" };
  return { kind: "deleted", counts: real.tables ?? { ...dry.tables, ...real.counts }, kept: real.excluded, logId: real.logId };
}
