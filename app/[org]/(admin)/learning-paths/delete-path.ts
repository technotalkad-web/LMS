/**
 * The delete of a Learning Path as the admin page runs it (ADR 0024 step 85):
 * two requests. The first answers what the delete takes along; the second
 * confirms it with that summary's hash. Only an answer that says
 * `deleted: true` counts as deleted.
 *
 *   - The admin confirms the delete first, as before. When the path has no
 *     preview data the second request follows at once.
 *   - With preview data, a second question names it.
 *   - When the confirmed request is not carried out (503: the preview data
 *     changed, or could not be checked), a new summary is read and the admin is
 *     asked again; it never goes on by itself. When the summary cannot be
 *     read either, the server's message is shown.
 *
 * Free of React, so tests/unit/product-delete-order.test.ts runs it.
 */
type Answer = { error?: string; deleted?: boolean; counts?: { attempts: number; test_runs: number; total: number }; selection_hash?: string };
export type DeletePathDeps = {
  confirm: (o: { message: string; destructive: true; confirmText?: string }) => Promise<boolean>;
  /** The DELETE request with this body: its status (0 when no answer came) and its JSON answer ({} when there is none). */
  send: (body: Record<string, unknown>) => Promise<{ status: number; answer: Answer }>;
};

const FAILED = "The Learning Path was not deleted. Try again";
const NO_ANSWER = "The server did not answer. Refresh the page to see whether the Learning Path was deleted";

/** The words of a summary; null when the path has no preview data. */
export function previewWords(c: { attempts: number; test_runs: number; total: number }): string | null {
  if (c.attempts + c.test_runs + c.total === 0) return null;
  return `This also deletes preview data: ${c.attempts} previews, ${c.test_runs} test runs, ${c.total} records in all`;
}

/** Runs the delete; "deleted", "cancelled", or the message to show. */
export async function deletePathFlow(orgSlug: string, name: string, { confirm, send }: DeletePathDeps): Promise<"deleted" | "cancelled" | { error: string }> {
  if (!(await confirm({ message: `Delete path "${name}"? Course assignments to this path will be removed.`, destructive: true }))) return "cancelled";
  for (let again = false; ; again = true) {
    const first = await send({ orgSlug });
    const { counts, selection_hash } = first.answer;
    if (first.status !== 200 || !counts || !selection_hash) return { error: first.answer.error ?? FAILED };
    const words = previewWords(counts);
    if (words || again) {
      const message = [again && "The path was not deleted yet: the preview data changed or could not be checked.", words ? `${words}.` : "This path has no preview data now.", `Delete path "${name}"?`].filter(Boolean).join(" ");
      if (!(await confirm({ message, destructive: true }))) return "cancelled";
    }
    const second = await send({ orgSlug, confirm: true, selection_hash });
    if (second.status === 200 && second.answer.deleted === true) return "deleted";
    if (second.status === 0) return { error: NO_ANSWER };
    if (second.status !== 503) return { error: second.answer.error ?? FAILED };
  }
}
