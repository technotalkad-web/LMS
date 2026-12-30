/**
 * The lens of the two question report views, mv_course_interaction_breakdown
 * and mv_course_interaction_top_wrong (ADR 0024 steps 21 and 49).
 *
 * Migration 0109 gives both views a `context_kind`: one row a question for
 * each product (`individual`, `path`, `journey`) and one more with `all`, every
 * product together. A read without a lens would then show a question once for
 * each of them, so every read of the two views goes through readWithLens and
 * names one lens. Before 0109 the views hold one row a question and no such
 * column, and are read as they are.
 *
 * The rule in both orders of the deploy and the paste: the first read of a
 * request decides, every later read follows it, and an answer that disagrees
 * with the decision is an error, never a second fallback and never a mix:
 *   - decided "with", and a later read misses the column: that error is
 *     returned (readWithContextFilter never decides twice);
 *   - decided "without", and the rows carry `context_kind`: the views were
 *     replaced in between. The read without a lens asks for every column, so
 *     its rows say so.
 *
 * No next/* and no Supabase runtime import, so every branch is unit-tested
 * (tests/unit/question-lens.test.ts).
 */
import type { PgError } from "@/lib/scoring/attempt-kind";
import { readWithContextFilter, type ContextFilterState } from "@/lib/scoring/context-read";

/**
 * Every product together, each learner once. The course Reports page and
 * Analytics have no product filter yet, and one product alone would show an
 * empty table for a course taken mostly inside learning paths.
 */
export const QUESTION_LENS = "all";

/** One object a request, shared by its reads: null until the first answer, then whether the views carry a lens (0109). */
export type LensState = ContextFilterState;

/** The columns to select, and the lens to put on the query before its order and its limit. */
export type LensRead = (columns: string, inLens: <Q>(query: Q) => Q) => PromiseLike<{ data: unknown; error: PgError }>;

/**
 * One read of a question view in the lens. `columns` are the caller's; a
 * failed read, an answer with no rows list, and an answer that disagrees with
 * the request's decision each come back as an error, so a caller never takes
 * one for an empty table.
 */
export async function readWithLens<Row>(state: LensState, columns: string, read: LensRead): Promise<{ data: Row[]; error: PgError }> {
  const { data, error } = await readWithContextFilter(state, (apply) =>
    apply
      ? read(columns, <Q>(q: Q) => (q as unknown as { eq: (column: string, value: string) => Q }).eq("context_kind", QUESTION_LENS))
      : read("*", (q) => q)
  );
  if (error) return { data: [], error };
  if (!Array.isArray(data)) return { data: [], error: { code: "empty_answer", message: "an answer with neither rows nor an error" } };
  if (state.applies === false && data.some((r) => (r as { context_kind?: unknown }).context_kind !== undefined)) {
    return { data: [], error: { code: "lens_changed", message: "the question views gained their lens during this request" } };
  }
  return { data: data as Row[], error: null };
}
