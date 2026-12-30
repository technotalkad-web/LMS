// scripts/refresh-timing/parts.mjs — the four parts of the nightly refresh,
// each timed alone (ADR 0024, the note of 2026-12-30 "0109 after its
// first run on Postgres 17", points 8 and 9), their
// limits, and the proof of why the nightly route calls them one by one. Used by
// run.mjs; it opens no database of its own.
export const PARTS = [1, 2, 3, 4];
/** The Data API's cancel, read on the staging database 2026-12-30: one part is one statement under it. */
export const CANCEL = "8s";
/** The limit of one part in ms, by scale; a scale that is not named is recorded only. */
export const PART_LIMITS = { 20000: 1250, 60000: 3750 };
/** The same on both seeds with many enrolments. */
export const WIDE_PART_LIMITS = { 20000: 3750 };
/** The four parts together, without those seeds. */
export const SUM_LIMITS = { 1000: 500 };
/** The scale at which the single call must be cancelled and the parts must not, under a cancel of half the single call's own time. */
export const PROOF_SCALE = 60000;

const middle = (all) => [...all].sort((x, y) => x - y)[Math.floor(all.length / 2)];

/** `runs` = [part][run] in ms. One row per part, then their sum run by run: its middle figure, its limit (null: recorded only) and whether it is over. A part with a run missing is over. */
export function judgeParts(runs, { scale, wide = "", times }) {
  const row = (name, all, limit) => {
    const whole = all.length === times && all.every((x) => typeof x === "number");
    const mid = whole ? middle(all) : undefined;
    return { name, all, mid, limit, over: mid === undefined || (limit !== null && mid > limit) };
  };
  const each = PARTS.map((p) => row(`part ${p}`, runs[p] ?? [], (wide ? WIDE_PART_LIMITS : PART_LIMITS)[scale] ?? null));
  const sums = Array.from({ length: times }, (_, i) => PARTS.reduce((sum, p) => sum + (runs[p]?.[i] ?? NaN), 0)).filter((x) => !Number.isNaN(x));
  return [...each, row("the four parts together", sums, wide ? null : SUM_LIMITS[scale] ?? null)];
}

/** One figure of the gate: whether it fails the run, and the words after its limit. The nightly run in one call is printed as met or missed above 1,000 attempts and on both seeds with many enrolments, and a miss there fails the run only with `gates`. A figure that is missing always fails. */
export function judgeCall(key, mid, limit, { scale, wide = "", gates }) {
  const bad = mid === undefined || (limit !== null && mid > limit);
  const printed = key === "refresh_report_views" && limit !== null && (wide !== "" || scale > 1000);
  const red = bad && (mid === undefined || !printed || gates);
  return { red, words: `${printed ? `, ${bad ? "missed" : "met"}` : ""}${red ? "  OVER" : ""}` };
}

const NIGHTLY = `select c.relname as view from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'refreshed_at'
  where c.relkind = 'm' and c.relnamespace = 'public'::regnamespace and c.relname not in ('mv_leaderboard', 'mv_learner_metrics') order by 1`;

/** The refreshed_at of the nightly matviews that carry one (all but mv_journey_progress, which holds its view's columns only), and the rows of the run log. */
async function stateOf(db, views) {
  const at = {};
  for (const v of views) at[v] = (await db.query(`select max(refreshed_at)::text as t from public.${v}`)).rows[0].t;
  return { at, log: Number((await db.query("select count(*) as n from public.report_refresh_log")).rows[0].n) };
}

/**
 * `singleMs`: the single call's measured time on this machine. The cancel of
 * the proof is half of it, so the proof does not depend on the machine's speed.
 * Under it the single call must end with 57014 and leave every refreshed_at and
 * the run log as they were; then each of the four parts must answer with no
 * error, eleven matviews in all, and move every refreshed_at. A part that
 * needs more than half of the single call fails the proof, and that is a
 * finding. Answers what is wrong, and one line to print.
 */
export async function cancelProof(db, singleMs) {
  const wrong = [];
  const half = Math.floor(singleMs / 2);
  if (!(half >= 1)) return { wrong: ["the single call has no measured time, so the proof has no cancel"], text: "the proof of the cancel was not run" };
  const cancel = async (who) => {
    await db.exec(`set statement_timeout = '${half}ms'`);
    const now = String((await db.query("select setting from pg_settings where name = 'statement_timeout'")).rows[0].setting);
    if (now !== String(half)) wrong.push(`the cancel of ${half} ms is not in force for ${who}: the session has ${now}`);
  };
  const views = (await db.query(NIGHTLY)).rows.map((r) => r.view);
  if (views.length !== 10) wrong.push(`${views.length} nightly matviews carry refreshed_at, not 10`);
  const before = await stateOf(db, views);
  let ended = "no error";
  await cancel("the single call");
  const t0 = performance.now();
  let ms;
  try {
    await db.query("select public.refresh_report_views()");
  } catch (e) {
    ended = String(e?.code ?? e?.message ?? e);
  } finally {
    ms = performance.now() - t0;
    await db.exec("reset statement_timeout");
  }
  if (ended !== "57014") wrong.push(`the single call ended with ${ended} after ${ms.toFixed(0)} ms, not with 57014`);
  const after = await stateOf(db, views);
  const moved = views.filter((v) => after.at[v] !== before.at[v]);
  if (moved.length) wrong.push(`the single call moved the refreshed_at of ${moved.join(", ")}`);
  if (after.log !== before.log) wrong.push(`the single call added ${after.log - before.log} row(s) to the run log`);
  let refreshed = 0;
  await cancel("the four parts");
  try {
    for (const p of PARTS) {
      try {
        const { rows } = await db.query("select public.refresh_report_views_part($1) as r", [p]);
        const failed = rows[0].r.filter((e) => e.error != null);
        refreshed += rows[0].r.filter((e) => e.error == null && e.view.startsWith("mv_")).length;
        if (failed.length) wrong.push(`part ${p}: ${failed.map((e) => `${e.view} ${e.error}`).join(", ")}`);
      } catch (e) {
        wrong.push(e?.code === "57014" ? `part ${p} needs more than half of the single call (${half} ms) and was cancelled` : `part ${p} ended with ${e?.code ?? e?.message ?? e}`);
      }
    }
  } finally {
    await db.exec("reset statement_timeout");
  }
  const last = await stateOf(db, views);
  const still = views.filter((v) => last.at[v] === null || last.at[v] === after.at[v]);
  if (still.length) wrong.push(`the four parts did not refresh ${still.join(", ")}`);
  if (refreshed !== 11) wrong.push(`the four parts answer ${refreshed} matview(s) with no error, not 11`);
  return {
    wrong,
    text: `under a cancel of ${half} ms, half of its own time, the single call ended with ${ended} after ${ms.toFixed(0)} ms and moved ${moved.length} of ${views.length} refresh times; the four parts then refreshed ${refreshed} of 11 matviews and moved ${views.length - still.length} of ${views.length}`,
  };
}
