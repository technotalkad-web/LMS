// scripts/scoring-timing/limits.mjs — what run.mjs measures, the limit of each
// measure, and how a figure is judged (ADR 0024 step 9). No database here:
// tests/unit/report-timing.test.ts calls these functions with figures of its
// own and shows that each limit of the path writer can fail.

/** The attempts the path subject's learner holds, at every size: a limit that is a multiple compares one weight of learner. */
export const OWN = 200;
/** The added attempts one path step may hold: what a learner of the 20,000 seed holds on a step. More would make the 1,000 figure, and so the limit, too large. */
export const PER_STEP = 4;
/** The sizes of --scales the multiples are written for. */
const FIRST = 1000, SECOND = 20000, THIRD = 60000;

/** The middle figure; of an even number the upper one of the two. */
export const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

/** A limit in ms and its name. A multiple has a floor of 1 ms, below which the clock decides. */
const twice = (figure, name) => (figure === undefined ? [] : [{ ms: Math.max(2 * figure, 1), name: `twice the ${name} figure` }]);
const cap = (ms) => ({ ms, name: "the cap" });

// `limits(scale, at, old)`: every limit of the measure at that size; at(n) is
// the same body's figure at n attempts (undefined when it was not taken), old
// is 0107's figure at this size.
const call = (ms) => (scale, at) => [cap(ms), ...(scale >= THIRD ? twice(at(FIRST), "1,000") : [])];
const pathWriter = (scale, at) => [
  cap(100),
  ...(scale >= SECOND ? twice(at(FIRST), "1,000") : []),
  ...(scale >= THIRD ? twice(at(SECOND), "20,000") : []),
];
const fullRead = (_scale, _at, old) => (old === undefined ? [] : [{ ms: old * 1.1, name: "1.1 times 0107's body" }]);
const bySize = (first, second, third) => (scale) => [cap(scale >= THIRD ? third : scale >= SECOND ? second : first)];

// A function plans a statement again at each of its first five calls in a
// session and may keep one plan after that. The two states cost differently,
// and in five rounds the middle one falls near the border between them. So the
// path writer is also timed in each state alone. These figures are reported
// and carry no limit: they show whether a figure of the rounds that is over a
// multiple compares one state with the other.
export const PLANNED = "every statement planned anew", KEPT = "after five calls, as the server chooses";
const states = (key, name) => [
  { key: `${key}Planned`, of: key, state: "planned", name: `  ${name}, ${PLANNED}`, limits: () => [] },
  { key: `${key}Kept`, of: key, state: "kept", name: `  ${name}, ${KEPT}`, limits: () => [] },
];

export const measures = (with0109) => [
  { key: "official", reps: 3, name: "one official_attempt_in_context call", limits: call(10) },
  { key: "writeIndividual", name: "writer call, Individual row", limits: call(60) },
  { key: "writePath", name: "writer call, path row", limits: pathWriter, record: true },
  ...states("writePath", "path row"),
  { key: "writeCompleting", name: "writer call, completing path row", limits: pathWriter, record: true },
  ...states("writeCompleting", "completing row"),
  { key: "launch", name: "launch_context with a path", limits: call(60) },
  { key: "contextSummary", reps: 3, name: "full read, v_context_attempt_summary", limits: fullRead },
  { key: "courseSummary", reps: 3, name: "full read, v_course_attempt_summary", limits: fullRead },
  { key: "stepDelete", name: "delete of one path step (the trigger)", limits: bySize(200, 500, 1500) },
  { key: "nightly", name: `refresh_report_views() ${with0109 ? "with" : "without"} 0109`, limits: () => [] },
  { key: "quarter", name: `refresh_gamification_views() ${with0109 ? "with" : "without"} 0109`, limits: bySize(500, 1000, 3000) },
];

/** The figure of a size that is judged: the worst of the runs for the path writer (`record`), whose call was seen to have two values, and the middle one for every other measure. A multiple always compares with the middle one of the smaller size. */
export const judged = (measure, runs) => (measure.record ? Math.max(...runs) : median(runs));

/** One figure against its limits: the smallest one (null: recorded only) and every one it is over. */
export function judge(measure, scale, figure, at, old) {
  const limits = measure.limits(scale, at, old);
  return { limit: limits.length ? Math.min(...limits.map((l) => l.ms)) : null, over: limits.filter((l) => figure > l.ms).map((l) => l.name) };
}

/**
 * The method of record, from before the learner had one weight: at most 100 ms
 * and at most three times the figure of a natural learner at 1,000, taken
 * before a row is added. It is REPORTED beside the limits and never fails the
 * run; a figure over it is "missed by the method of record".
 */
export function ofRecord(figure, natural) {
  const limit = Math.min(100, Math.max(3 * natural, 1));
  return { limit, missed: figure > limit, text: figure > limit ? "missed by the method of record" : "within the method of record" };
}
