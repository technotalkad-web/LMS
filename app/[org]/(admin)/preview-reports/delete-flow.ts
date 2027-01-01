/**
 * The manual delete as the page runs it (ADR 0024 step 99): ask for the
 * summary, show it, and only after a yes send the delete with that summary's
 * hash.
 *
 *   - An empty selection asks nothing and deletes nothing.
 *   - When the selection changed in between, the new summary is shown and the
 *     admin is asked again. It never goes on by itself.
 *   - Only an answer that says `deleted: true` counts as deleted.
 *
 * Free of React, so tests/unit/preview-purge-route.test.ts runs it.
 */
export type Scope = { attempt_id: string } | { user_id: string } | { course_id: string } | { organization: true };
export type Counts = Record<string, number>;
export type Summary = { counts: Counts; kept: number; keptIds: string[]; /** The selection changed since the summary shown before this one. */ changed: boolean };
export type Deleted = { counts: Counts; kept: number; at: string | null; by: string | null };
export type FlowEnd = { is: "deleted"; result: Deleted } | { is: "cancelled" } | { is: "nothing"; kept: number; changed: boolean } | { is: "error"; message: string };

type Answer = {
  error?: string;
  deleted?: boolean;
  changed?: boolean;
  counts?: Counts;
  kept?: number;
  kept_ids?: string[];
  selection_hash?: string;
  at?: string | null;
  by?: string | null;
};
export type FlowDeps = {
  /** Shows the summary; true when the admin presses Delete. */
  ask: (summary: Summary) => Promise<boolean>;
  /** The request with this body: its status (0 when no answer came) and its JSON answer. */
  send: (body: Record<string, unknown>) => Promise<{ status: number; answer: Answer }>;
};

const FAILED = "Nothing was deleted. Try again";
const NO_ANSWER = "The server did not answer. Look at Deletion history before you try again";

export async function previewDeleteFlow(orgSlug: string, scope: Scope, { ask, send }: FlowDeps): Promise<FlowEnd> {
  let changed = false;
  let next: { status: number; answer: Answer } | null = null;
  for (;;) {
    const shown = next ?? (await send({ orgSlug, dry_run: true, scope }));
    next = null;
    const { counts, selection_hash, kept = 0, kept_ids = [] } = shown.answer;
    if (!counts || !selection_hash || (shown.status !== 200 && !shown.answer.changed)) {
      return { is: "error", message: shown.answer.error ?? FAILED };
    }
    if ((counts.attempts ?? 0) + (counts.test_runs ?? 0) === 0) return { is: "nothing", kept, changed };
    if (!(await ask({ counts, kept, keptIds: kept_ids, changed }))) return { is: "cancelled" };

    const sent = await send({ orgSlug, dry_run: false, scope, selection_hash });
    if (sent.status === 200 && sent.answer.deleted === true) {
      return { is: "deleted", result: { counts: sent.answer.counts ?? counts, kept: sent.answer.kept ?? 0, at: sent.answer.at ?? null, by: sent.answer.by ?? null } };
    }
    if (sent.status === 0) return { is: "error", message: NO_ANSWER };
    // A summary in place of a delete: nothing is left to delete, or the selection changed.
    if (sent.status !== 409 && sent.status !== 200) return { is: "error", message: sent.answer.error ?? FAILED };
    if (sent.status === 409 && !sent.answer.changed) return { is: "error", message: sent.answer.error ?? FAILED };
    changed = true;
    // The answer carries the new summary when the server could read it.
    next = sent.answer.selection_hash ? sent : null;
  }
}
