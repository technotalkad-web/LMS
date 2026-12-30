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
/** The path writer's growth: twice its own figure at each smaller size. */
const growth = (scale, at) => [
  ...(scale >= SECOND ? twice(at(FIRST), "1,000") : []),
  ...(scale >= THIRD ? twice(at(SECOND), "20,000") : []),
];
const fullRead = (_scale, _at, old) => (old === undefined ? [] : [{ ms: old * 1.1, name: "1.1 times 0107's body" }]);
const bySize = (first, second, third) => (scale) => [cap(scale >= THIRD ? third : scale >= SECOND ? second : first)];

// A function plans its statements anew at the first calls of a session, and
// again after a vacuum or an analyze of a table it reads; after that the server
// keeps the plans. The two states cost differently, and a figure of the rounds
// falls on one side or the other. So the two rows of the path writer are timed
// in each state by force, and each state is judged against itself: a figure at
// most twice that state's own at a smaller size (ADR 0024, the note of
// 2026-12-30 "0109 after its first run on Postgres 17", point 12). The cap
// holds for the planned state and for the first call of a session, the two
// dear ones. The row as the server chooses keeps the cap only.
/** plan_cache_mode for each state. */
export const FORCED = { planned: "force_custom_plan", kept: "force_generic_plan" };
const pathRows = (key, row, name) => [
  { key, worst: true, name: row, limits: () => [cap(100)], asWritten: growth },
  { key: `${key}First`, of: key, worst: true, first: true, name: `  ${name}, the first call of a session`, limits: () => [cap(100)] },
  { key: `${key}Planned`, of: key, worst: true, state: "planned", record: true, name: `  ${name}, every statement planned anew`, limits: (scale, at) => [cap(100), ...growth(scale, at)] },
  { key: `${key}Kept`, of: key, worst: true, state: "kept", record: true, name: `  ${name}, the plans kept`, limits: growth },
];

/** What is timed. `old`: on 0107's body too, because a limit or a control reads that figure. */
export const measures = (with0109) => [
  { key: "official", reps: 3, old: true, name: "one official_attempt_in_context call", limits: call(10) },
  { key: "writeIndividual", name: "writer call, Individual row", limits: call(60) },
  ...pathRows("writePath", "writer call, path row", "path row"),
  ...pathRows("writeCompleting", "writer call, completing path row", "completing row"),
  { key: "launch", name: "launch_context with a path", limits: call(60) },
  // judged against 0107's body, so not on the schema with 0109, where that body is not taken
  ...(with0109 ? [] : [
    { key: "contextSummary", reps: 3, old: true, name: "full read, v_context_attempt_summary", limits: fullRead },
    { key: "courseSummary", reps: 3, old: true, name: "full read, v_course_attempt_summary", limits: fullRead },
  ]),
  { key: "stepDelete", name: "delete of one path step (the trigger)", limits: bySize(200, 500, 1500) },
  { key: "quarter", name: `refresh_gamification_views() ${with0109 ? "with" : "without"} 0109`, limits: bySize(500, 1000, 3000) },
];

/** The figure of a size that is judged: the worst of the runs for the path writer's rows (`worst`), and the middle one for every other measure. A multiple always compares with the middle one of the smaller size. */
export const judged = (measure, runs) => (measure.worst ? Math.max(...runs) : median(runs));

/** One figure against its limits: the smallest one (null: recorded only) and every one it is over. */
export function judge(measure, scale, figure, at, old) {
  const limits = measure.limits(scale, at, old);
  return { limit: limits.length ? Math.min(...limits.map((l) => l.ms)) : null, over: limits.filter((l) => figure > l.ms).map((l) => l.name) };
}

/**
 * The method of record, from before the learner had one weight: at most 100 ms
 * and at most three times the figure of a natural learner at 1,000, taken
 * before a row is added, each plan state against its own. It is REPORTED beside the limits and never fails the
 * run; a figure over it is "missed by the method of record".
 */
export function ofRecord(figure, natural) {
  const limit = Math.min(100, Math.max(3 * natural, 1));
  return { limit, missed: figure > limit, text: figure > limit ? "missed by the method of record" : "within the method of record" };
}
