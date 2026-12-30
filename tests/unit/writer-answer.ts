/**
 * The answer of the SQL completion writer (record_learning_activity,
 * migration 0107) for one attempt row, for the tests whose stubbed database
 * plays it. Not a test file: the runner reads only *.test.ts.
 *
 * It keeps the function's rules a route can see: a Preview, a revision visit
 * and an abandoned row are skipped, in that order; `official` is true and
 * `attempt_number` a number only for a complete row; the three path fields are
 * null for any other row. What the row alone cannot say comes from `over`.
 */
type Row = Record<string, unknown>;

export const isComplete = (row: Row): boolean => row.completion_status === "completed" || row.success_status === "passed";

export function writerAnswer(row: Row, over: { official?: boolean; attemptNumber?: number; notices?: Row[]; pathFacts?: Row } = {}): Row {
  if (row.context_kind === "preview") return { skipped: "preview" };
  if (row.is_revision === true) return { skipped: "revision" };
  if (row.status === "abandoned") return { skipped: "abandoned" };
  const complete = isComplete(row);
  const official = complete && (over.official ?? true);
  return {
    activity: true,
    official,
    attempt_number: complete ? over.attemptNumber ?? 1 : null,
    context: {
      kind: row.context_kind ?? "individual",
      learning_path_id: row.learning_path_id ?? null,
      journey_enrollment_id: row.journey_enrollment_id ?? null,
      journey_day: row.journey_day ?? null,
      journey_day_id: row.journey_day_id ?? null,
    },
    done: official,
    passed_ever: null,
    passed_by_rule: null,
    done_recorded_at: null,
    ...over.pathFacts,
    xp: null,
    journey_credited: false,
    journey_completed: false,
    path_completed: false,
    notices: over.notices ?? [],
  };
}
