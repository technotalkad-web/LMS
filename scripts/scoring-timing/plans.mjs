// scripts/scoring-timing/plans.mjs — run.mjs --plans: why one path writer call
// has two values (ADR 0024 step 9). No time here is a result: auto_explain
// measures every nested statement, which costs time itself.
//
// Four sessions, jit off in each. In the first two the server chooses, as it does
// for the application: twelve calls in a row unwatched, and four more after a
// vacuum and after an analyze of the attempts table; then every statement of
// twelve calls, its time and whether it ran with a plan made for its values or with the kept one. Then
// one call under plan_cache_mode = force_custom_plan and one under
// force_generic_plan, with the whole plan of every statement of 1 ms or more.
const CALLS = 12;
const PLAN_MS = 1;

/** One notice of auto_explain: its time, its statement on one line, its plan, and whether the plan holds a parameter in place of a value. */
export function parseNotice(text) {
  const m = /^duration: ([\d.]+) ms\s+plan:\s*\nQuery Text: ([\s\S]*?)\n((?:Query Parameters:.*\n)?)((?:\S.*\(cost=|\S.*\(actual )[\s\S]*)$/.exec(text);
  if (!m) return null;
  const query = m[2].replace(/--.*$/gm, "").replace(/\s+/g, " ").trim();
  return { ms: Number(m[1]), query, plan: m[4], kept: /\$\d+/.test(m[4].replace(/\(returns \$\d+(,\$\d+)*\)/g, "").replace(/InitPlan.*\n/g, "")) };
}

/** What ANALYZE says of course_attempts: every row, or a sample. */
async function sample(db) {
  const said = [];
  db.onNotice((t) => said.push(t));
  await db.exec("analyze verbose public.course_attempts");
  db.onNotice(null);
  const line = said.find((t) => /scanned \d+ of \d+ pages/.test(t)) ?? "ANALYZE said nothing";
  const m = /containing (\d+) live rows.*?; (\d+) rows in sample/.exec(line);
  console.log(`     statistics of course_attempts: ${line.replace(/\s+/g, " ")}${m ? ` (${Number(m[2]) < Number(m[1]) ? "a sample" : "every row"})` : ""}`);
  const distinct = (await db.query(`select attname, n_distinct from pg_stats where schemaname = 'public' and tablename = 'course_attempts'
      and attname in ('user_id', 'course_version_id', 'learning_path_id', 'context_key', 'organization_id') order by 1`)).rows;
  console.log(`     n_distinct: ${distinct.map((d) => `${d.attname} ${Number(d.n_distinct).toFixed(3)}`).join(", ")}`);
}

export async function showPlans(db, { call, newSession }) {
  await sample(db);
  const listen = async (mode) => {
    await newSession();
    await db.exec("load 'auto_explain'");
    for (const [k, v] of Object.entries({ log_min_duration: "0", log_nested_statements: "on", log_analyze: "on", log_buffers: "on", log_timing: "on", log_level: "notice" })) await db.exec(`set auto_explain.${k} = ${v}`);
    await db.exec(mode ? `set plan_cache_mode = ${mode}` : "reset plan_cache_mode");
  };
  const heard = async () => {
    const said = [];
    db.onNotice((t) => { const n = parseNotice(t); if (n) said.push(n); });
    const ms = await call();
    db.onNotice(null);
    if (!said.length) throw new Error("auto_explain reported no statement");
    return { ms, said };
  };

  await newSession();
  const plain = [];
  for (let i = 0; i < CALLS; i += 1) plain.push(await call());
  console.log(`\nthe server chooses, ${CALLS} calls in a row of a new session, nothing watched, ms: ${plain.map((x) => x.toFixed(1)).join(" ")}`);
  // what autovacuum does on a server while the timer runs: the kept plan is thrown away
  for (const what of ["vacuum", "analyze"]) {
    await db.exec(`${what} public.course_attempts`);
    const after = [];
    for (let i = 0; i < 4; i += 1) after.push(await call());
    console.log(`  the same session after "${what} course_attempts", four calls, ms: ${after.map((x) => x.toFixed(1)).join(" ")}`);
  }

  console.log(`\nthe server chooses, ${CALLS} calls in a row of a new session, watched: the statements of ${PLAN_MS} ms or more in any call, ms (k = the kept plan)`);
  await listen(null);
  const calls = [];
  for (let i = 0; i < CALLS; i += 1) calls.push(await heard());
  const key = (n) => n.query.slice(0, 110);
  const shown = [...new Set(calls.flatMap((c) => c.said.filter((n) => n.ms >= PLAN_MS).map(key)))];
  console.log(`  ${"the whole call, planning included".padEnd(112)} ${calls.map((c) => c.ms.toFixed(1).padStart(7)).join(" ")}`);
  for (const q of shown) {
    console.log(`  ${q.padEnd(112)} ${calls.map((c) => {
      const mine = c.said.filter((n) => key(n) === q);
      return `${mine.reduce((a, n) => a + n.ms, 0).toFixed(1)}${mine.some((n) => n.kept) ? "k" : ""}`.padStart(7);
    }).join(" ")}`);
  }

  for (const mode of ["force_custom_plan", "force_generic_plan"]) {
    await listen(mode);
    await call();
    const { ms, said } = await heard();
    console.log(`\n${mode}: the second call, ${ms.toFixed(1)} ms with planning; its statements of ${PLAN_MS} ms or more`);
    for (const n of said.filter((x) => x.ms >= PLAN_MS)) console.log(`\n-- ${n.ms.toFixed(2)} ms: ${n.query.slice(0, 400)}\n${n.plan}`);
  }
  await db.exec("reset plan_cache_mode");
  await db.exec("set auto_explain.log_min_duration = -1");
}
