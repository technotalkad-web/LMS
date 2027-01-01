/**
 * The manual timing job (.github/workflows/report-timing.yml, ADR 0024 steps
 * 9 and 71) and the throwaway database it uses
 * (scripts/refresh-timing/local-db.mjs), read from the files:
 *   (a) the job starts by hand only, may only read the repository, names no
 *       secret, no hosted address and no Supabase tool, and runs Postgres 17
 *       with both timers: the gate from 1,000 to 60,000 attempts and on the
 *       seeds with many enrolments, the scoring views without and with 0109,
 *       each run alone (one job, no matrix, nothing in the background);
 *   (b) the timers' real-server path connects to 127.0.0.1 only, reads no
 *       connection string, and refuses a hosted server or one that holds a
 *       database of its own;
 *   (c) the gate's limits, by scale, are the ones written in the folder's
 *       README, and the overdue count is read five times; so are the limits
 *       of the nightly run's four parts, each timed alone under the Data
 *       API's 8 s cancel, a slow part fails its own cell, and the proof at
 *       60,000, under a cancel of half the single call's own time, fails when
 *       that cancel is not in force, when the single call is not cancelled or
 *       leaves a trace, or when a part does not refresh;
 *   (d) the reads a person waits for run without statistics, with fresh and
 *       with old ones, under a normal and a generic plan, with their limits
 *       and the cap of 60 s; the seed takes no statistics itself;
 *   (e) both timers run at the server's own just-in-time settings and print
 *       them; the scoring timer alone takes a second pass with jit off for its
 *       session, and neither the gate, a seed nor the job sets one;
 *   (f) the scoring timer takes the middle one of three runs; its path subject
 *       holds the same number of attempts at every size, at most four added
 *       ones on a path step; its limits are the README's; the path writer is
 *       judged in each plan state against itself, each of its limits can
 *       fail, growth in one state alone is caught, and the method of record
 *       reports only.
 *
 * No database.
 *
 * Run:  npx tsx tests/unit/report-timing.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};
const root = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const code = (yml: string) => yml.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");

const jobProblems = (yml: string) => {
  const out: string[] = [];
  const s = code(yml);
  const on = /^on:\n((?: {2}.*\n)+)/m.exec(s)?.[1].trim();
  if (on !== "workflow_dispatch: {}") out.push(`it starts on ${on}`);
  if (/^permissions:\n((?: {2}.*\n)+)/m.exec(s)?.[1].trim() !== "contents: read") out.push("its permissions are not contents: read");
  for (const x of ["secrets.", "vars.", "supabase", "https://", "DATABASE_URL"]) if (s.toLowerCase().includes(x.toLowerCase())) out.push(`it holds "${x}"`);
  if (!s.includes("image: postgres:17\n")) out.push("its database is not postgres:17");
  const runs = [...s.matchAll(/run: node (.+)$/gm)].map((m) => m[1].replace(/ --label "[^"]*"/, ""));
  const want = [...[1000, 2000, 4000, 8000, 20000, 60000].map(String), ...["courses", "paths"].flatMap((w) => [1000, 4000, 20000].map((n) => `${n} --wide ${w}`))]
    .map((x) => `scripts/refresh-timing/run.mjs --server --with-0109 --gate --scale ${x}`)
    .concat("scripts/scoring-timing/run.mjs --server", "scripts/scoring-timing/run.mjs --server --with-0109");
  if (JSON.stringify(runs) !== JSON.stringify(want)) out.push(`it runs ${JSON.stringify(runs)}`);
  const jobs = [...(/^jobs:\n([\s\S]*)$/m.exec(s)?.[1] ?? "").matchAll(/^ {2}([\w-]+):$/gm)].map((m) => m[1]);
  if (jobs.length !== 1 || /^\s*(strategy|matrix):/m.test(s) || /^\s*run:.*(?<![&>])&(?!&)/m.test(s)) out.push("its runs are not taken alone");
  return out;
};

/** The gate's limits in ms, by scale; null is recorded only. */
const LIMITS = {
  refresh_report_views: [500, 3000, null], refresh_gamification_views: [500, 1000, 3000], v_journey_progress: [null, 500, 1500],
  learning_path_complete_finished: [200, 500, 1500], attention_overdue_count: [250, 250, 500],
};
const limitsOf = (src: string) => Object.fromEntries([...(/const LIMITS = \{\n([\s\S]*?)\n\};/.exec(src)?.[1] ?? "")
  .matchAll(/^ {2}(\w+): \{ 1000: (\w+), 20000: (\w+), 60000: (\w+) \},$/gm)].map((m) => [m[1], m.slice(2, 5).map((x) => (x === "null" ? null : Number(x)))]));
const tableOf = (md: string) => Object.fromEntries([...md.matchAll(/^ {2}\| ([^|]*?) \| (recorded|[\d.]+ s) \| (recorded|[\d.]+ s) \| (recorded|[\d.]+ s) \|$/gm)]
  .map((m) => [/`(\w+)/.exec(m[1])?.[1] ?? m[1], m.slice(2, 5).map((x) => (x === "recorded" ? null : Math.round(parseFloat(x) * 1000)))]));

/** The reads' limits in ms at 1,000, 2,000, 4,000, 8,000, 20,000 and 60,000 attempts, then on the seeds with many enrolments. */
const COUNT = [250, 250, 250, 250, 250, 500, 500], TRIGGER = [200, 200, 200, 200, 500, 1500];
const READ_LIMITS = { overdue_count: COUNT, overdue_count_small: COUNT, steps_learner: [100, 100, 100, 100, 100, 250, 250], step_delete: TRIGGER, course_rule: TRIGGER, report_enrolled: COUNT, report_started: COUNT, report_steps: COUNT, card_round: [500, 500, 500, 500, 500, 1500, 1500] };
const SIZES = ["1000", "2000", "4000", "8000", "20000", "60000", "wide"];
/** The order in run.mjs: a matrix before any statistics, one after them, one with old ones; and the seeds take none. */
const orderProblems = (timer: string, seeds: string[]) => {
  const at = ['readMatrix(db, { state: "none"', 'await db.exec("analyze")', 'readMatrix(db, { state: "fresh"', "await makeStale(db, who.org)", 'readMatrix(db, { state: "stale"'].map((x) => timer.indexOf(x));
  const out = at.every((x, i) => x > (i ? at[i - 1] : 0)) ? [] : [`the states run in the order ${at.join(", ")}`];
  if (seeds.some((s) => /^\s*analyze\b/im.test(s))) out.push("a seed takes statistics");
  if (!timer.includes("c.over60 || (limit !== null && c.ms > limit)")) out.push("a read over 60 s, or over its limit in one cell, is not a failure");
  return out;
};

/** (e): a text that sets jit for a session, a database, a role or a server. */
const SETS_JIT = /\bset\s+(local\s+|session\s+)?jit|set_config\(\s*'jit|\bjit\w*\s*(=|\bto\b)|PGOPTIONS/i;

async function main() {
  console.log("\n(a) the job");
  const yml = read(".github/workflows/report-timing.yml");
  eq("by hand only, read only, no secret, Postgres 17, both timers", jobProblems(yml), []);
  eq("control: a push trigger is caught", jobProblems(yml.replace("  workflow_dispatch: {}\n", "  workflow_dispatch: {}\n  push: {}\n")).length, 1);
  eq("control: a size left out is caught", jobProblems(yml.replace(/^.*--scale 4000 --wide paths.*\n/m, "")).length, 1);
  eq("control: a second job, a matrix or a run in the background is caught", [`${yml}\n  more:\n    runs-on: ubuntu-latest\n`,
    yml.replace("    timeout-minutes:", "    strategy:\n      matrix: { n: [1, 2] }\n    timeout-minutes:"), yml.replace("scripts/scoring-timing/run.mjs --server\n", "scripts/scoring-timing/run.mjs --server &\n")]
    .map((y) => jobProblems(y).includes("its runs are not taken alone")), [true, true, true]);
  eq("control: a secret is caught", jobProblems(yml.replace("PGPASSWORD: throwaway", "PGPASSWORD: ${{ secrets.X }}")), ['it holds "secrets."']);

  console.log("\n(b) the throwaway database");
  const src = read("scripts/refresh-timing/local-db.mjs");
  const env = [...new Set([...src.matchAll(/process\.env\.(\w+)/g)].map((m) => m[1]))].sort();
  eq("the environment it reads", env, ["PGLITE_DIR", "PGPASSWORD", "PGPORT", "PG_CLIENT_DIR"]);
  eq("the only host", [...src.matchAll(/\bhost: (\w+)/g)].map((m) => m[1]).concat(/const HOST = "([^"]+)"/.exec(src)?.[1] ?? ""), ["HOST", "127.0.0.1"]);
  const { refusal, SHIM_ROLES } = (await import(pathToFileURL(path.join(root, "scripts/refresh-timing/local-db.mjs")).href)) as {
    refusal: (names: string[], address: string | null, hosted: boolean) => string | null; SHIM_ROLES: string[];
  };
  const fresh = ["postgres", "template0", "template1"];
  eq("an empty server on this machine or in its container is taken",
    ["127.0.0.1/32", "172.18.0.2/16", "::1", null].map((a) => refusal(fresh, a, false)), [null, null, null, null]);
  eq("a server elsewhere is refused", ["10.0.1.5", "172.32.0.1", "2406:da1a::1"].map((a) => refusal(fresh, a, false) === null), [false, false, false]);
  eq("a server with a database of its own is refused", refusal([...fresh, "app"], "127.0.0.1", false) === null, false);
  eq("a hosted project's database is refused", refusal(fresh, "127.0.0.1", true) === null, false);
  const made = [...read("scripts/migration-rehearsal/shim.sql").matchAll(/^create role (\w+)/gm), ...read("scripts/migration-rehearsal/shim-dashboard.sql").matchAll(/^create role (\w+)/gm)].map((m) => m[1]).sort();
  eq("it removes exactly the roles the rehearsal's shim creates", [...SHIM_ROLES].sort(), made);

  console.log("\n(c) the gate's limits");
  const timer = read("scripts/refresh-timing/run.mjs");
  eq("the five limits", limitsOf(timer), LIMITS);
  eq("the README's table says the same", tableOf(read("scripts/refresh-timing/README.md")), LIMITS);
  eq("the overdue count is read five times", /^const OVERDUE_READS = (\d+);$/m.exec(timer)?.[1], "5");
  eq("control: another limit is caught", JSON.stringify(limitsOf(timer.replace("20000: 250", "20000: 2500"))) === JSON.stringify(LIMITS), false);

  type PartRow = { name: string; mid?: number; limit: number | null; over: boolean };
  type Db = { exec: (sql: string) => Promise<unknown>; query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };
  const parts4 = (await import(pathToFileURL(path.join(root, "scripts/refresh-timing/parts.mjs")).href)) as {
    CANCEL: string; PROOF_SCALE: number; PART_LIMITS: Record<string, number>; WIDE_PART_LIMITS: Record<string, number>; SUM_LIMITS: Record<string, number>;
    judgeCall: (key: string, mid: number | undefined, limit: number | null, o: { scale: number; wide?: string; gates: boolean }) => { red: boolean; words: string };
    judgeParts: (runs: Record<number, number[]>, o: { scale: number; wide?: string; times: number }) => PartRow[]; cancelProof: (db: Db, singleMs?: number) => Promise<{ wrong: string[]; text: string }>;
  };
  /** The README's row, in ms: 1,000, 2,000 to 8,000, 20,000, 60,000 and the seeds with many enrolments at 20,000. */
  const partTable = (md: string, start: string) => {
    const cells = md.split("\n").find((l) => l.startsWith(`  | ${start}`))?.split("|").slice(2, 7).map((c) => c.trim()) ?? [];
    return cells.map((c) => (c === "recorded" ? null : Number(/^([\d,]+) ms$/.exec(c)?.[1].replace(",", ""))));
  };
  const scriptRow = (own: Record<string, number>, wide: Record<string, number>) => [own[1000], own[4000], own[20000], own[60000], wide[20000]].map((x) => x ?? null);
  const gateReadme = read("scripts/refresh-timing/README.md");
  eq("the parts' limits: 1,250 ms at 20,000, 3,750 ms at 60,000 and on the seeds with many enrolments at 20,000; together 500 ms at 1,000",
    [parts4.PART_LIMITS, parts4.WIDE_PART_LIMITS, parts4.SUM_LIMITS, parts4.CANCEL, parts4.PROOF_SCALE], [{ 20000: 1250, 60000: 3750 }, { 20000: 3750 }, { 1000: 500 }, "8s", 60000]);
  eq("the README's table of the parts says the same", [partTable(gateReadme, "One part"), partTable(gateReadme, "The four parts together")],
    [scriptRow(parts4.PART_LIMITS, parts4.WIDE_PART_LIMITS), scriptRow(parts4.SUM_LIMITS, {})]);
  eq("control: a part's limit raised in the script is caught by the table",
    JSON.stringify(partTable(gateReadme, "One part")) === JSON.stringify(scriptRow({ ...parts4.PART_LIMITS, 60000: 4500 }, parts4.WIDE_PART_LIMITS)), false);
  // near run 2's own figures at 60,000 added up by part; a third of them at 20,000
  const good = (f: number) => Object.fromEntries([1700, 2700, 2100, 3000].map((x, i) => [i + 1, [x * f, x * f * 1.02, x * f * 0.98]]));
  const overOf = (runs: Record<number, number[]>, scale: number, wide = "") => parts4.judgeParts(runs, { scale, wide, times: 3 }).filter((r) => r.over).map((r) => r.name);
  eq("parts within their limits pass at every size", [overOf(good(1), 60000), overOf(good(1), 20000, "paths"), overOf(good(1 / 3), 20000), overOf(good(1 / 20), 1000)], [[], [], [], []]);
  const slept = (f: number) => ({ ...good(f), 3: good(f)[3].map((x) => x + 4000) });
  eq("control: four seconds more in part 3 fail that part's cell, and no other", [overOf(slept(1), 60000), overOf(slept(1), 20000, "courses"), overOf(slept(1 / 3), 20000)], [["part 3"], ["part 3"], ["part 3"]]);
  eq("at 1,000 the sum is judged, elsewhere it is recorded", [overOf(good(1 / 10), 1000), overOf(good(1 / 10), 4000), overOf(good(1 / 10), 1000, "paths")], [["the four parts together"], [], []]);
  eq("a part without its three runs is over", overOf({ ...good(1), 2: [2700, 2700] }, 60000), ["part 2", "the four parts together"]);
  eq("each part runs on a session with the cancel, and the session gives it back", ["if (part) await db.exec(`set statement_timeout = '${CANCEL}'`);", 'if (part) await db.exec("reset statement_timeout");', "if (GATE && r.over) over += 1;", "over += proof.wrong.length;"]
    .filter((x) => !timer.includes(x)), []);
  eq("one switch decides whether a miss of the single call's 3 s fails the run, and it is off", [/^const SINGLE_CALL_GATES = (\w+);$/m.exec(timer)?.[1],
    timer.includes("judgeCall(key, mid, limit, { scale: SCALE, wide: WIDE, gates: SINGLE_CALL_GATES })"), timer.includes("if (red) over += 1;")], ["false", true, true]);
  const single = (mid: number | undefined, limit: number | null, scale: number, wide: string, gates: boolean, key = "refresh_report_views") => {
    const j = parts4.judgeCall(key, mid, limit, { scale, wide, gates });
    return [j.red, j.words];
  };
  eq("off: a miss at 20,000 and on both seeds with many enrolments is printed, never red", [single(3265, 3000, 20000, "", false), single(4006, 3000, 20000, "courses", false), single(4839, 3000, 20000, "paths", false), single(3100, 3000, 1000, "paths", false), single(2900, 3000, 20000, "", false)],
    [[false, ", missed"], [false, ", missed"], [false, ", missed"], [false, ", missed"], [false, ", met"]]);
  eq("on: the same switch makes them red together", [single(3265, 3000, 20000, "", true), single(4006, 3000, 20000, "courses", true), single(4839, 3000, 20000, "paths", true)], Array(3).fill([true, ", missed  OVER"]));
  eq("control: the single call over 500 ms at 1,000, a figure that is missing and another call over its limit stay red", [single(501, 500, 1000, "", false), single(undefined, 3000, 20000, "", false), single(1001, 1000, 20000, "", false, "refresh_gamification_views")],
    [[true, "  OVER"], [true, ", missed  OVER"], [true, "  OVER"]]);
  /** A database that plays the proof: eleven matviews, the last without a refreshed_at, a log, a session limit. Its single call takes 7,159 ms and its parts at most 2,362, as on Postgres 17; `slow` plays a part of 3,600. */
  const VIEWS11 = Array.from({ length: 11 }, (_, i) => `mv_${i}`);
  const fake = (fault: "" | "not applied" | "8 s" | "finishes" | "moves" | "logs" | "slow"): Db => {
    const at: Record<string, number> = Object.fromEntries(VIEWS11.map((v) => [v, 1]));
    let log = 12, limit = 0, clock = 1;
    const cancelled = () => Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
    const partViews = [[0, 1], [2, 3], [4, 5, 6], [7, 8, 9, 10]];
    return {
      exec: async (sql) => { limit = fault === "not applied" ? 0 : fault === "8 s" && sql.startsWith("set") ? 8000 : Number(/^set statement_timeout = '(\d+)ms'$/.exec(sql)?.[1] ?? 0); },
      query: async (sql, params) => {
        if (sql.includes("pg_settings")) return { rows: [{ setting: String(limit) }] };
        if (sql.includes("pg_class")) return { rows: VIEWS11.slice(0, 10).map((view) => ({ view })) };
        const one = /max\(refreshed_at\)::text as t from public\.(\w+)/.exec(sql);
        if (one) return { rows: [{ t: String(at[one[1]]) }] };
        if (sql.includes("report_refresh_log")) return { rows: [{ n: log }] };
        clock += 1;
        if (sql.includes("refresh_report_views()")) {
          if (fault === "moves") at.mv_3 = clock;
          if (fault === "logs") log += 1;
          if (!limit || limit > 7159 || fault === "finishes") return { rows: [{ r: [] }] };
          throw cancelled();
        }
        const part = Number(params?.[0]);
        if (limit && limit < (fault === "slow" && part === 4 ? 3600 : 2362)) throw cancelled();
        for (const i of partViews[part - 1]) at[`mv_${i}`] = clock;
        log += 1;
        return { rows: [{ r: partViews[part - 1].map((i) => ({ view: `mv_${i}`, error: null })) }] };
      },
    };
  };
  const proofOf = async (fault: Parameters<typeof fake>[0]) => (await parts4.cancelProof(fake(fault), 7159.4)).wrong.map((w) => w.replace(/after \d+ ms/, "after some ms"));
  eq("the proof holds when the single call is cancelled whole and the four parts refresh", await proofOf(""), []);
  const NOT_ENDED = "the single call ended with no error after some ms, not with 57014";
  const notHalf = (now: number) => ["the single call", "the four parts"].map((who) => `the cancel of 3579 ms is not in force for ${who}: the session has ${now}`);
  eq("control: a cancel that is not applied is caught, and so is the 8 s one on a machine that ends the single call sooner", [await proofOf("not applied"), await proofOf("8 s")],
    [0, 8000].map((now) => [notHalf(now)[0], NOT_ENDED, notHalf(now)[1]]));
  eq("control: a single call without a measured time is no proof", (await parts4.cancelProof(fake(""), undefined)).wrong, ["the single call has no measured time, so the proof has no cancel"]);
  eq("the timer gives the proof the middle time of the single call", timer.includes("await cancelProof(db, single[Math.floor(single.length / 2)])"), true);
  eq("control: a single call that finishes, one that leaves a trace, and a part longer than half of it are caught", [await proofOf("finishes"), await proofOf("moves"), await proofOf("logs"), await proofOf("slow")], [
    [NOT_ENDED], ["the single call moved the refreshed_at of mv_3"], ["the single call added 1 row(s) to the run log"],
    ["part 4 needs more than half of the single call (3579 ms) and was cancelled", "the four parts did not refresh mv_7, mv_8, mv_9", "the four parts answer 7 matview(s) with no error, not 11"]]);

  console.log("\n(d) the reads a person waits for");
  type Read = { key: string; noted?: boolean };
  const reads = (await import(pathToFileURL(path.join(root, "scripts/refresh-timing/reads.mjs")).href)) as {
    STATES: string[]; PLANS: string[]; CAP_MS: number; READ_LIMITS: Record<string, Record<string, number>>; READS: Read[];
    readsOf: (o: { with0109: boolean; noted: boolean }) => Read[];
  };
  eq("three states, two plans, a cap of 60 s", [reads.STATES, reads.PLANS, reads.CAP_MS], [["none", "fresh", "stale"], ["normal", "generic"], 60000]);
  eq("the limits at every size", Object.fromEntries(Object.entries(reads.READ_LIMITS).map(([k, v]) => [k, SIZES.filter((s) => s in v).map((s) => v[s])])), READ_LIMITS);
  eq("a limit belongs to a read that runs", Object.keys(READ_LIMITS).filter((k) => !reads.readsOf({ with0109: true, noted: false }).some((r) => r.key === k)), []);
  eq("only the three reads no page makes are left out, and --noted runs them",
    [reads.READS.filter((r) => r.noted).map((r) => r.key), reads.readsOf({ with0109: true, noted: true }).length - reads.readsOf({ with0109: true, noted: false }).length],
    [["path_org_overdue", "products_org_overdue", "report_progress"], 3]);
  eq("the README's second table says the same", /\n {2}\| Every cell .*\n.*\n(.*)\n(.*)\n(.*)\n(.*)\n(.*)\n/.exec(read("scripts/refresh-timing/README.md"))?.slice(1).map((l) => [...l.matchAll(/([\d,]+) ms/g)].map((m) => Number(m[1].replace(",", "")))),
    [[250, 250, 500, 500], [200, 500, 1500], [100, 100, 250, 250], [250, 250, 500, 500], [500, 500, 1500, 1500]]);
  const wideOf = (s: string) => /^const WIDE_LIMITS = (.*);$/m.exec(s)?.[1];
  eq("many enrolments: 3 s for the nightly run in one call, printed; 500 ms for the count", wideOf(timer), "{ refresh_report_views: 3000, attention_overdue_count: 500 }");
  const seeds = ["seed.sql", "seed-wide.sql", "seed-0109.sql"].map((f) => read(`scripts/refresh-timing/${f}`));
  eq("the states run in order, on seeds without statistics", orderProblems(timer, seeds), []);
  eq("control: a seed that takes statistics is caught", orderProblems(timer, [`${seeds[0]}\nanalyze;\n`]).length, 1);
  eq("control: statistics before the first state are caught", orderProblems(timer.replace("await keepStatistics(db);", 'await db.exec("analyze");'), seeds).length, 1);
  eq("control: a read over 60 s let through is caught", orderProblems(timer.replace("c.over60 || ", ""), seeds).length, 1);

  console.log("\n(e) the server's own just-in-time settings");
  const parts = ["scripts/refresh-timing/run.mjs", "scripts/refresh-timing/parts.mjs", "scripts/refresh-timing/reads.mjs", "scripts/refresh-timing/local-db.mjs", "scripts/scoring-timing/run.mjs",
    "scripts/refresh-timing/seed.sql", "scripts/refresh-timing/seed-wide.sql", "scripts/refresh-timing/seed-0109.sql"].map((f) => [f, read(f)]).concat([["the job", code(yml)]]);
  const SECOND_PASS = 'await db.exec(setting === "off" ? "set jit = off" : "reset jit");';
  eq("no gate, seed or job sets one; the scoring timer once, for its second pass", [parts.filter(([, s]) => SETS_JIT.test(s.replace(SECOND_PASS, ""))).map(([f]) => f),
    parts.filter(([, s]) => s.includes(SECOND_PASS)).map(([f]) => f)], [[], ["scripts/scoring-timing/run.mjs"]]);
  eq("the server's own setting comes first", read("scripts/scoring-timing/run.mjs").includes('const SETTINGS = ["server", "off"];'), true);
  eq("both engines read the three", [src.split("await jitOf(").length - 1, ["current_setting('jit')", "current_setting('jit_above_cost')", "pg_jit_available()"].filter((x) => !src.includes(x))], [2, []]);
  eq("both timers print the engine", [timer, read("scripts/scoring-timing/run.mjs")].map((s) => /console\.log\(`[^`]*\$\{db\.engine\}/.test(s)), [true, true]);
  eq("control: a timer or a server that turns it off is caught",
    ["set jit = off", "set local jit to off", "select set_config('jit', 'off', false)", "options: --shm-size=1g -c jit=off"].map((s) => SETS_JIT.test(s)), [true, true, true, true]);

  console.log("\n(f) the scoring timer's runs and its path subject");
  const scoring = read("scripts/scoring-timing/run.mjs");
  const subjectProblems = (s: string) => ['const RUNS = Number(opt("runs", "3"));', "if (held.own !== OWN) setupError(", "if (added.most > PER_STEP) setupError(", "median(each(setting, scale, body, key))",
    'if ((await steps()) !== before) setupError(', "check(over.length > 0, `the control at"].filter((x) => !s.includes(x));
  eq("three runs, the middle one; the weight and the rows a step checked; 0107's body over the path writer's limit", subjectProblems(scoring), []);
  const readme = read("scripts/scoring-timing/README.md");
  eq("the README says so", ["each time on new databases, and the middle figure of the three counts", "holds 200 attempts at every size", "At most four of them stand on any one path step"]
    .filter((x) => !readme.includes(x)), []);
  type Measure = { key: string; record?: boolean; of?: string; state?: string; old?: boolean; asWritten?: Measure["limits"]; limits: (scale: number, at: (n: number) => number | undefined, old?: number) => { ms: number; name: string }[] };
  const lim = (await import(pathToFileURL(path.join(root, "scripts/scoring-timing/limits.mjs")).href)) as {
    OWN: number; PER_STEP: number; FORCED: Record<string, string>; median: (a: number[]) => number; measures: (with0109: boolean) => Measure[];
    judged: (m: Measure, runs: number[]) => number;
    judge: (m: Measure, scale: number, figure: number, at: (n: number) => number | undefined, old?: number) => { limit: number | null; over: string[] };
    ofRecord: (figure: number, natural: number) => { limit: number; missed: boolean; text: string };
  };
  eq("200 attempts, four a step, the middle of three", [lim.OWN, lim.PER_STEP, lim.median([9, 1, 5])], [200, 4, 5]);
  const three = (key: string) => lim.judged(lim.measures(true).find((m) => m.key === key)!, [34.6, 12.9, 34.1]);
  eq("the worst of three runs is judged for the two path rows, in every state, the middle one for the others", ["writePath", "writePathFirst", "writePathPlanned", "writePathKept", "writeCompleting", "writeCompletingFirst", "writeCompletingPlanned", "writeCompletingKept", "writeIndividual", "launch", "quarter"].map(three), [...Array(8).fill(34.6), 34.1, 34.1, 34.1]);
  eq("the timer judges it, against the middle one of the smaller size, and 0107's body the same way", ['judge(m, scale, judged(m, each(setting, scale, "new", m.key)), (n) => middle(setting, n, "new", m.key), old)',
    'judge(writer, scale, judged(writer, each(setting, scale, "old", writer.key)), (n) => middle(setting, n, "old", writer.key))', 'for (const writer of MEASURES.filter((m) => m.of === "writePath" && m.state))'].filter((x) => !scoring.includes(x)), []);
  const by = Object.fromEntries(lim.measures(true).map((m) => [m.key, m]));
  const path20 = "100 ms, and at most twice the 1,000 figure", call60 = (ms: number) => [ms, ms, `${ms} ms, and at most twice the 1,000 figure`].map((x) => (typeof x === "number" ? `${x} ms` : x));
  const rows = [...readme.matchAll(/^\| (.*?) \| (.*?) \| (.*?) \| (.*?) \|$/gm)].map((m) => m.slice(1, 5));
  const cellsOf = (start: string) => rows.find((r) => r[0].startsWith(start))?.slice(1);
  eq("the README's table: the calls", [cellsOf("One `official_attempt_in_context` call"), cellsOf("One writer call, Individual row"), cellsOf("One writer call, path row"), cellsOf("The same two rows, every statement planned anew"), cellsOf("The same two rows, the plans kept")],
    [call60(10), call60(60), ["100 ms", "100 ms", "100 ms"], ["100 ms", path20, `${path20} and twice the 20,000 figure`],
      ["recorded", ...[path20, `${path20} and twice the 20,000 figure`].map((x) => x.replace("100 ms, and ", ""))]]);
  // figures of one learner's call: 20 ms at 1,000 and 30 at 20,000, unless said otherwise
  const at = (first: number | undefined, second: number | undefined) => (n: number) => (n === 1000 ? first : n === 20000 ? second : undefined);
  const over = (key: string, scale: number, figure: number, first: number | undefined = 20, second: number | undefined = 30) => lim.judge(by[key], scale, figure, at(first, second)).over;
  eq("both plan states are taken by force, and given back", [lim.FORCED, ["for (const [state, mode] of Object.entries(FORCED)) {", "await db.exec(`set plan_cache_mode = ${mode}`);", 'await db.exec("reset plan_cache_mode");']
    .filter((x) => !scoring.includes(x))], [{ planned: "force_custom_plan", kept: "force_generic_plan" }, []]);
  eq("each state of both rows is a gate, on the natural learner too; a figure over a limit fails the run", [lim.measures(true).filter((m) => m.state).map((m) => [m.key, m.state, m.record, over(m.key, 60000, 41).length > 0]),
    scoring.includes("if (over.length) failures += 1;"), scoring.includes("await inStates(measure, setting, ROUNDS, MEASURES.filter((x) => x.record)")],
    [["writePath", "writeCompleting"].flatMap((k) => [[`${k}Planned`, "planned", true, true], [`${k}Kept`, "kept", true, true]]), true, true]);
  // the third run's own figures on Postgres 17, at 1,000, 20,000 and 60,000
  const sound: Record<string, number[]> = { writePathPlanned: [26.7, 26, 26.5], writePathKept: [10.1, 9, 9.4] };
  const states = (grown: Record<string, number[]> = {}) => Object.entries({ ...sound, ...grown }).flatMap(([k, v]) => [1000, 20000, 60000].flatMap((s, i) => (over(k, s, v[i], v[0], v[1]).length ? [`${k} ${s}`] : [])));
  eq("a state that does not grow passes, though one is above twice the other", states(), []);
  eq("planted: growth in one state alone is caught there, below the cap and below the other state's figure", [states({ writePathKept: [10.1, 9, 20.3] }), states({ writePathKept: [10.1, 20.3, 20.3] }), states({ writePathPlanned: [26.7, 26, 53.5] })],
    [["writePathKept 60000"], ["writePathKept 20000", "writePathKept 60000"], ["writePathPlanned 60000"]]);
  for (const key of ["writePath", "writePathFirst", "writeCompleting", "writeCompletingFirst"])
    eq(`${key}: the cap alone, at every size`, [1000, 20000, 60000].map((s) => [over(key, s, 100, 5, 5), over(key, s, 100.1, 5, 5)]), Array(3).fill([[], ["the cap"]]));
  eq("the plans kept have no cap and nothing to compare with at 1,000", over("writePathKept", 1000, 999), []);
  eq("the rule as first written is printed for the two rows as the server chooses", [lim.measures(true).filter((m) => m.asWritten).map((m) => m.key), lim.judge({ key: "", limits: by.writePath.asWritten! }, 60000, 24.6, at(10.6, 9.4)).over],
    [["writePath", "writeCompleting"], ["twice the 1,000 figure", "twice the 20,000 figure"]]);
  for (const key of ["writePathPlanned", "writeCompletingPlanned"]) {
    eq(`${key}: at its limits it passes`, [over(key, 1000, 100), over(key, 20000, 40), over(key, 60000, 40)], [[], [], []]);
    eq(`${key}: planted, over the cap at each size`, [over(key, 1000, 100.1), over(key, 20000, 100.1, 60), over(key, 60000, 100.1, 60, 60)], [["the cap"], ["the cap"], ["the cap"]]);
    eq(`${key}: planted, over twice the 1,000 figure at 20,000 and at 60,000`, [over(key, 20000, 40.1), over(key, 60000, 40.1)], [["twice the 1,000 figure"], ["twice the 1,000 figure"]]);
    eq(`${key}: planted, over twice the 20,000 figure alone`, over(key, 60000, 30, 20, 14.9), ["twice the 20,000 figure"]);
  }
  eq("0107's body on Postgres 17, against its own 1,000 figure, is over the limit at 20,000 and at 60,000", [over("writePathPlanned", 20000, 1352, 91.9, 1352), over("writePathPlanned", 60000, 4163, 91.9, 1352), over("writePathKept", 60000, 4163, 91.9, 1352)],
    [["the cap", "twice the 1,000 figure"], ["the cap", "twice the 1,000 figure", "twice the 20,000 figure"], ["twice the 1,000 figure", "twice the 20,000 figure"]]);
  eq("one run of three alone over is a miss", lim.judge(by.writePathKept, 60000, lim.judged(by.writePathKept, [12.9, 34.1, 12.8]), at(14.6, 12.7)).over, ["twice the 1,000 figure", "twice the 20,000 figure"]);
  eq("the other calls keep their limits: a multiple at 60,000 only", [over("writeIndividual", 20000, 50), over("writeIndividual", 60000, 50)], [[], ["twice the 1,000 figure"]]);
  eq("the method of record: three times a natural learner's figure, and 100 ms", [[24.9, 6.5], [19.5, 6.5], [100.1, 40]].map(([x, n]) => lim.ofRecord(x, n).text),
    ["missed by the method of record", "within the method of record", "missed by the method of record"]);
  eq("it is taken before a row is added", scoring.indexOf('await pathSubject("order by 1")') > 0 && scoring.indexOf('await pathSubject("order by 1")') < scoring.indexOf("await topUp(db, pat)"), true);
  const recordLoop = /reported only: no line here touches[^\n]*\n([\s\S]*?)\n {2}\/\/ the control/.exec(scoring)?.[1] ?? "failures";
  eq("it reports and does not fail the run", /failures|check\(/.test(recordLoop), false);
  eq("the job runs it with its own number of runs", /scoring-timing[^\n]*--runs/.test(yml), false);
  eq("control: a subject of any weight, or a step with more rows, is caught", [["if (held.own !== OWN) setupError(", "if (held.own < 1) setupError("], ["if (added.most > PER_STEP) setupError(", "if (added.most > 99) setupError("]]
    .map(([a, b]) => subjectProblems(scoring.replace(a, b)).length), [1, 1]);

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}
void main();
