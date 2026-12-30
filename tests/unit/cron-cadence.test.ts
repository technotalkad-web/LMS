/**
 * Guard for ADR 0007 step 7 and the order rule of docs/ARCHITECTURE.md §9:
 * CRON_CADENCE_MIN in app/api/ops/health/route.ts against the schedules of
 * .github/workflows/cron.yml and the cron routes. A cron.yml schedule fires on
 * production as soon as it is on main, and a cadence entry whose schedule is
 * not firing pages the watchdog, so:
 *
 *   - every cadence entry has a cron.yml schedule (a case arm mapping it to
 *     /api/cron/<name>) and a route app/api/cron/<name>/route.ts that records
 *     its heartbeat under that exact name (else the entry reads never-seen);
 *   - every scheduled job has a cadence entry, except the jobs listed in
 *     PENDING_NEXT_TAG, whose entry waits for the next tag (report-card-refresh:
 *     its route reaches production only with v1.3.0; mail-drain: its entry
 *     comes in a later change, once its schedule fires);
 *   - each threshold is longer than its schedule's nominal interval;
 *   - every schedule line has exactly one case arm and every arm a schedule;
 *   - SUBDAILY_STALE_WARN is exactly the cadence entries whose schedule fires
 *     more than once a day, and its ceiling is at least a day;
 *   - ERRORED_WARN is declared once and names exactly lrs-forward, reminders,
 *     journey-nudges (ADR 0029, the owner's answer of 2026-11-20) and
 *     refresh-report-views (ADR 0024 phase 7), each a cadence entry;
 *   - the row a request writes when it skipped its mail
 *     (mail-recipients-unreadable, ADR 0029 note of 2026-11-19) is in none of
 *     the three lists and in no arm of cron.yml: it is no job;
 *   - the console's copy of the two mail crons' rules (MAIL_CRON_SCHEDULE in
 *     lib/ops/health-status.ts) equals the route's entries for them;
 *   - the step of cron.yml posts the mail drain again only on the drain's own
 *     schedule (never on a manual run or another schedule), in one bounded
 *     loop that stops at left 0, at progress false, at a missing field or a
 *     non-JSON body, at 4 minutes and at 120 repeats, and prints only the
 *     same numbers and booleans.
 *
 * A job scheduled outside cron.yml (pg_cron, ADR 0007 step 11) would need its
 * own list here.
 *
 * Run:  npx tsx tests/unit/cron-cadence.test.ts   (or npm run test:unit)
 * (No DB.)
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const root = path.resolve(__dirname, "../..");
const HEALTH_ROUTE = "app/api/ops/health/route.ts";
const CRON_YML = ".github/workflows/cron.yml";

/** Scheduled jobs whose cadence entry ships in the next tag (ADR 0007 step 7). */
const PENDING_NEXT_TAG = ["report-card-refresh", "mail-drain"];

// ── CRON_CADENCE_MIN, read with the TypeScript parser ────────────────────────
function numeric(e: ts.Expression): number {
  if (ts.isNumericLiteral(e)) return Number(e.text);
  if (ts.isParenthesizedExpression(e)) return numeric(e.expression);
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AsteriskToken) {
    return numeric(e.left) * numeric(e.right);
  }
  throw new Error(`unsupported cadence expression: ${e.getText()}`);
}

function readCadence(): Map<string, number> {
  const file = path.join(root, HEALTH_ROUTE);
  const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const out = new Map<string, number>();
  let found = 0;
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "CRON_CADENCE_MIN" &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      found++;
      for (const p of node.initializer.properties) {
        if (!ts.isPropertyAssignment(p)) throw new Error(`unsupported property: ${p.getText()}`);
        const key = ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) ? p.name.text : p.name.getText();
        out.set(key, numeric(p.initializer));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (found !== 1) throw new Error(`expected one CRON_CADENCE_MIN object literal in ${HEALTH_ROUTE}, found ${found}`);
  return out;
}

/** SUBDAILY_STALE_WARN (an array of string literals) and SUBDAILY_STALE_DEGRADED_MIN. */
function readSubdaily(): { warnOnly: string[]; ceilingMin: number } {
  const file = path.join(root, HEALTH_ROUTE);
  const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const warnOnly: string[][] = [];
  const ceiling: number[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (node.name.text === "SUBDAILY_STALE_WARN") {
        if (!ts.isArrayLiteralExpression(node.initializer)) throw new Error("SUBDAILY_STALE_WARN is not an array literal");
        warnOnly.push(
          node.initializer.elements.map((e) => {
            if (!ts.isStringLiteral(e)) throw new Error(`unsupported SUBDAILY_STALE_WARN element: ${e.getText()}`);
            return e.text;
          })
        );
      }
      if (node.name.text === "SUBDAILY_STALE_DEGRADED_MIN") ceiling.push(numeric(node.initializer));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  if (warnOnly.length !== 1 || ceiling.length !== 1) {
    throw new Error(`expected one SUBDAILY_STALE_WARN and one SUBDAILY_STALE_DEGRADED_MIN in ${HEALTH_ROUTE}`);
  }
  return { warnOnly: warnOnly[0], ceilingMin: ceiling[0] };
}

// ── cron.yml: schedule lines and the case arms that map them to a route ──────
const yml = fs.readFileSync(path.join(root, CRON_YML), "utf8");
const schedules = [...yml.matchAll(/^\s*-\s*cron:\s*"([^"]+)"/gm)].map((m) => m[1]);
const arms = [...yml.matchAll(/^\s*"([^"]+)"\)\s*P=\/api\/cron\/([a-z0-9-]+)\s*;;/gm)].map((m) => ({
  expr: m[1],
  job: m[2],
}));
const exprByJob = new Map(arms.map((a) => [a.job, a.expr]));

/** Nominal interval of the cron shapes cron.yml uses, in minutes; null = a shape this test does not know. */
function intervalMin(expr: string): number | null {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [min, hour, dom, mon, dow] = f;
  const step = /^(?:\*|\d+-\d+)\/(\d+)$/.exec(min);
  if (step && hour === "*" && dom === "*" && mon === "*" && dow === "*") return Number(step[1]);
  if (!/^\d+$/.test(min) || mon !== "*") return null;
  if (hour === "*" && dom === "*" && dow === "*") return 60;
  if (!/^\d+$/.test(hour)) return null;
  if (dom === "*" && dow === "*") return 24 * 60;
  if (dom === "*" && /^\d$/.test(dow)) return 7 * 24 * 60;
  if (/^\d+$/.test(dom) && dow === "*") return 31 * 24 * 60; // longest month
  return null;
}

const cadence = readCadence();
const cadenceJobs = [...cadence.keys()];
const scheduledJobs = arms.map((a) => a.job);

console.log("\ncron.yml: schedule lines and case arms agree");
eq("at least one schedule line", schedules.length > 0, true);
eq("every schedule line has exactly one case arm", schedules.filter((s) => arms.filter((a) => a.expr === s).length !== 1), []);
// Removing a job from cron.yml means removing its schedule line AND its case
// arm in the same push (docs/release/v1.3.0.md §2.1 item 4).
eq("every case arm has a schedule line", arms.filter((a) => !schedules.includes(a.expr)).map((a) => a.job), []);
eq("no job has two case arms", scheduledJobs.filter((j, i) => scheduledJobs.indexOf(j) !== i), []);

// The mail drain's waiting list can hold more than one call takes, so the step
// posts it again while rows are left. The workflow runs on production and its
// log is public: the repeat must be bounded, tied to the drain's own schedule
// (a manual run posts once, so a proof call is one call) and print only
// numbers and booleans.
console.log("\ncron.yml: the mail drain posts again only on its own schedule, and stops");
{
  const lines = yml.replace(/\r\n/g, "\n").split("\n");
  const runAt = lines.flatMap((l, i) => (/^\s*run:\s*\|\s*$/.test(l) ? [i] : []));
  eq("the workflow has one run step", runAt.length, 1);
  const indent = (l: string) => l.length - l.trimStart().length;
  const body: string[] = [];
  for (let i = (runAt[0] ?? lines.length) + 1; i < lines.length; i++) {
    if (lines[i].trim() !== "" && indent(lines[i]) <= indent(lines[runAt[0]])) break;
    body.push(lines[i]);
  }
  const script = body.join("\n");
  const at = (re: RegExp) => body.flatMap((l, i) => (re.test(l) ? [i] : []));

  const loops = at(/^\s*(while|until|for|select)\b/);
  eq("the step has exactly one loop", loops.length, 1);
  const gates = body.flatMap((l, i) => {
    const m = /^\s*if \[ "\$\{SCHEDULE\}" = "([^"]+)" \]; then\s*$/.exec(l);
    return m ? [{ i, expr: m[1] }] : [];
  });
  eq("one gate on the schedule", gates.length, 1);
  const gate = gates[0];
  eq("…it is the mail drain's schedule", [gate?.expr, exprByJob.get("mail-drain") !== undefined], [exprByJob.get("mail-drain"), true]);
  eq("…it names neither the manual endpoint nor the path", /MANUAL|\$\{?P\}?/.test(body[gate?.i ?? 0] ?? ""), false);
  eq("SCHEDULE is the schedule that fired (empty on a manual run)", /^\s*SCHEDULE:\s*\$\{\{\s*github\.event\.schedule\s*\}\}\s*$/m.test(yml.replace(/\r\n/g, "\n")), true);
  // The gate's block: from its line to the fi at its indentation.
  const end = gate ? body.findIndex((l, i) => i > gate.i && indent(l) === indent(body[gate.i]) && l.trim() === "fi") : -1;
  eq("…the gate's block is closed", end > (gate?.i ?? 0), true);
  eq("…and the loop is inside it", loops.length === 1 && gate !== undefined && loops[0] > gate.i && loops[0] < end, true);
  const block = gate && end > gate.i ? body.slice(gate.i, end + 1) : [];
  const blockText = block.join("\n");
  const loopLine = loops.length === 1 ? body[loops[0]].trim() : "";
  eq("the loop is capped at 120 repeats", [loopLine, /^\s*n=\$\(\( n \+ 1 \)\)\s*$/m.test(blockText)], ['while [ "${n}" -lt 120 ]; do', true]);

  // Each pass first reads the last answer: on to the next post only while it
  // is an object whose left is a number above 0 and whose progress is true.
  // left 0, progress false, a missing field and a body jq cannot read (jq -e
  // fails) all break.
  const cont = block.findIndex((l) => l.includes("if ! jq -e "));
  eq(
    "it goes on only while left is a number above 0 and progress is true",
    cont >= 0 ? /'type == "object" and \(\.left \| type\) == "number" and \(\.progress \| type\) == "boolean" and \.left > 0 and \.progress == true' \/tmp\/body/.test(block[cont]) : false,
    true
  );
  eq("…and stops otherwise (left 0, progress false, a missing field, a non-JSON body)", cont >= 0 ? block.slice(cont, cont + 4).some((l) => l.trim() === "break") : false, true);
  // The 4 minutes from the start of the step, by bash's own clock, bound when
  // a repeat may start: only with 90 s or more left of the 240 s, so that a
  // whole call fits. No call in flight is cut at the 4 minutes: a cut call can
  // leave claimed mail unsent for good. Every drain post carries the same
  // 300 s --max-time, a hang guard above the longest call the route is built
  // for.
  const capAt = block.findIndex((l) => l.trim() === "rem=$(( 240 - 2 - SECONDS ))");
  eq("no repeat starts with less than 90 s left of the 4 minutes (bash's SECONDS), and none is cut short", [
    capAt > cont && cont >= 0,
    capAt >= 0 && block[capAt + 1]?.trim() === 'if [ "${rem}" -lt 90 ]; then' && block.slice(capAt + 1, capAt + 5).some((l) => l.trim() === "break"),
    (blockText.match(/--max-time /g) ?? []).length === 1 && /--max-time 300 -o \/tmp\/body /.test(blockText),
    /\$\{?(rem|mt)\}?"? -o /.test(blockText),
  ], [true, true, true, false]);
  const sleepAt = block.findIndex((l) => l.trim() === "sleep 2");
  const curlAt = block.findIndex((l) => /=\$\(curl /.test(l));
  eq("…2 s apart: the pause comes before the repeat's post", sleepAt > capAt && curlAt > sleepAt, true);
  // curl writes no file for an empty body: the last answer is removed before each repeat.
  const clearAt = block.findIndex((l) => l.trim() === "rm -f /tmp/body");
  eq("…and the last answer is removed before each repeat's post", clearAt > sleepAt && clearAt < curlAt, true);
  eq("a repeat fails the run on a non-200", /if \[ "\$\{code\}" != "200" \]; then\n\s*echo "::error::[^"\n]*"\n\s*exit 1\n/.test(block.slice(curlAt).join("\n")), true);

  // The existing rules hold for every post of the step.
  const curls = at(/=\$\(curl /).map((i) => body[i] + body[i + 1]);
  eq("two posts in the step, each https only, no redirect, the secret in the header", curls.map((c) => [/--proto =https --max-redirs 0 /.test(c), c.includes('-H "x-cron-secret: ${CRON_SECRET}"')]), [[true, true], [true, true]]);
  // The drain's first post carries the same hang guard, on its schedule only:
  // every other job's post keeps its arguments (an empty MT adds none).
  const drainExpr = exprByJob.get("mail-drain") ?? "";
  eq("the drain's first post has a --max-time, on its schedule only", [
    at(/^\s*MT=/).map((i) => body[i].trim()),
    at(/\bMT=\(--max-time/).map((i) => body[i].trim()),
    curls.map((c) => c.includes('"${MT[@]}"') || /--max-time 300 /.test(c)),
    curls.length > 0 && curls[0].includes('--max-redirs 0 "${MT[@]}" -o /tmp/body '),
  ], [["MT=()"], [`[ "\${SCHEDULE}" != "${drainExpr}" ] || MT=(--max-time 300)`], [true, true], true]);
  // The gate reads the schedule that fired. Nothing in the step may set it,
  // or a manual run could be made to repeat.
  eq("the step never sets SCHEDULE", at(/\bSCHEDULE(:|\+)?=|\b(read|unset|declare|local|export|typeset|printf -v)\b.*\bSCHEDULE\b/).map((i) => body[i].trim()), []);
  eq("the secret appears in no other line", body.filter((l) => l.includes("CRON_SECRET") && !l.includes('-H "x-cron-secret: ${CRON_SECRET}"')).length, 0);
  eq("set -euo pipefail and the endpoint guard stay", [/^\s*set -euo pipefail\s*$/m.test(script), script.includes('[[ "$P" =~ ^/api/cron/[a-z0-9-]+$ ]]')], [true, true]);
  // The log is public: the body is read only by curl's -o, the print filter
  // (numbers and booleans) and the repeat's test, which prints nothing.
  const PRINT = `jq -c 'with_entries(select(.value|type=="number" or type=="boolean"))' /tmp/body 2>/dev/null || echo '(non-JSON body suppressed)'`;
  const reads = at(/\/tmp\/body/).map((i) => body[i].trim());
  eq("the body is printed twice, each time by the same numbers-and-booleans filter", reads.filter((l) => l.startsWith("jq -c ")), [PRINT, PRINT]);
  eq("…and read nowhere else but curl's -o and the silent test", reads.filter((l) => !l.startsWith("jq -c ") && !/-o \/tmp\/body /.test(l) && !/^if ! jq -e '[^']*' \/tmp\/body >\/dev\/null 2>&1; then$/.test(l) && l !== "rm -f /tmp/body"), []);
  // The same two programs under a real jq. The runner that posts has one, and
  // so has the CI runner: there this part must run. A machine without jq skips
  // it; the static checks above still hold.
  const stopProgram = cont >= 0 ? (/if ! jq -e '([^']*)' \/tmp\/body/.exec(block[cont])?.[1] ?? "") : "";
  const printProgram = /^jq -c '([^']*)' \/tmp\/body/.exec(PRINT)?.[1] ?? "";
  const jq = (args: string[], input: string) => spawnSync("jq", args, { input, encoding: "utf8" });
  if (jq(["--version"], "").status !== 0) {
    eq("a real jq is there where CI runs (skipped on a machine without one)", process.env.CI ? "missing in CI" : "skipped", "skipped");
  } else {
    const goesOn = (answer: string) => jq(["-e", stopProgram], answer).status === 0;
    eq("real jq: it goes on for left above 0 with progress true", ['{"left":3,"progress":true,"ok":true}', '{"left":1,"progress":true}'].map(goesOn), [true, true]);
    const stops = [
      '{"left":0,"progress":true}',
      '{"left":3,"progress":false}',
      '{"progress":true}',
      '{"left":3}',
      '{"left":"3","progress":true}',
      '{"left":3,"progress":"true"}',
      '{"left":-1,"progress":true}',
      "[3,true]",
      "null",
      "<html>503</html>",
      "",
    ];
    eq("real jq: it stops on left 0, progress false, a missing field, a wrong type, a non-object, a non-JSON body and an empty body", stops.filter(goesOn), []);
    const printed = jq(["-c", printProgram], '{"left":3,"progress":true,"ok":true,"slug":"tenant-a","ids":["x"],"detail":{"error":"text"},"none":null}');
    eq("real jq: the print keeps top-level numbers and booleans only", [printed.status, printed.stdout.trim()], [0, '{"left":3,"progress":true,"ok":true}']);
    const page = jq(["-c", printProgram], "<html>an error page</html>");
    eq("real jq: a non-JSON body prints nothing", [page.status !== 0, page.stdout], [true, ""]);
  }
}

console.log("\nCRON_CADENCE_MIN: an entry only for a schedule that fires (ADR 0007 step 7)");
eq("every cadence entry has a cron.yml schedule", cadenceJobs.filter((j) => !exprByJob.has(j)), []);
eq(
  "every scheduled job has a cadence entry or waits for the next tag",
  scheduledJobs.filter((j) => !cadence.has(j) && !PENDING_NEXT_TAG.includes(j)),
  []
);
eq("no next-tag job has a cadence entry", PENDING_NEXT_TAG.filter((j) => cadence.has(j)), []);
eq(
  "gamification-refresh, gamification-monthly and journey-nudges have entries",
  ["gamification-refresh", "gamification-monthly", "journey-nudges"].filter((j) => !cadence.has(j)),
  []
);

console.log("\neach threshold is longer than its schedule's interval");
for (const [job, minutes] of cadence) {
  const expr = exprByJob.get(job);
  if (!expr) continue; // reported above
  const iv = intervalMin(expr);
  eq(`${job} ("${expr}"): known schedule shape`, iv !== null, true);
  if (iv !== null) eq(`${job}: ${minutes} min > ${iv} min`, minutes > iv, true);
  eq(`${job}: positive whole minutes`, Number.isInteger(minutes) && minutes > 0, true);
}

// The owner's decision of 2026-11-14 (ADR 0007, note on decision 4): a stale
// heartbeat of a job scheduled more than once a day reads "warn", up to a
// ceiling. The list must be exactly the cadence entries whose schedule fires
// more than once a day, so a new frequent job cannot page and a daily one
// cannot be quietened by accident.
console.log("\nSUBDAILY_STALE_WARN: exactly the cadence entries scheduled more than once a day");
const subdaily = readSubdaily();
const firesSubDaily = cadenceJobs.filter((j) => {
  const expr = exprByJob.get(j);
  const iv = expr ? intervalMin(expr) : null;
  return iv !== null && iv < 24 * 60;
});
eq("the list equals the sub-daily cadence entries", [...subdaily.warnOnly].sort(), [...firesSubDaily].sort());
eq("no job is listed twice", subdaily.warnOnly.filter((j, i) => subdaily.warnOnly.indexOf(j) !== i), []);
eq("the list names lrs-forward, gamification-refresh and journey-nudges", [...subdaily.warnOnly].sort(), [
  "gamification-refresh",
  "journey-nudges",
  "lrs-forward",
]);
// 26 h is the value ADR 0007's note, ADR 0024's note, docs/ARCHITECTURE.md and
// ops/RUNBOOK.md state; change them together.
eq("the ceiling is 26 h, as the records state", subdaily.ceilingMin, 26 * 60);
eq(
  "the ceiling is above every listed job's threshold",
  subdaily.warnOnly.filter((j) => !((cadence.get(j) ?? Infinity) < subdaily.ceilingMin)),
  []
);
{
  // The route hands exactly these constants (the cadence map, the two stale ones and ERRORED_WARN) to classifyCrons.
  const file = path.join(root, HEALTH_ROUTE);
  const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const wiring: Record<string, string>[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "classifyCrons" &&
      node.arguments.length === 1 &&
      ts.isObjectLiteralExpression(node.arguments[0])
    ) {
      const props: Record<string, string> = {};
      for (const p of node.arguments[0].properties) {
        if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) props[p.name.text] = p.initializer.getText();
      }
      wiring.push(props);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  eq("the route calls classifyCrons once", wiring.length, 1);
  eq(
    "with CRON_CADENCE_MIN, SUBDAILY_STALE_WARN and SUBDAILY_STALE_DEGRADED_MIN",
    wiring.map((w) => [w.cadenceMin, w.staleWarnOnly, w.staleDegradedAfterMin]),
    [["CRON_CADENCE_MIN", "SUBDAILY_STALE_WARN", "SUBDAILY_STALE_DEGRADED_MIN"]]
  );
  // The owner's decision of 2026-11-15 (ADR 0024, the note of that date),
  // widened by the owner's answer of 2026-11-20 (ADR 0029, note of that
  // date, part 2) and, in phase 7 of ADR 0024, by the nightly refresh: an
  // errored last run of one of these four reads "warn"; any other job's
  // still "ok".
  eq("…and ERRORED_WARN as erroredWarn", wiring.map((w) => w.erroredWarn), ["ERRORED_WARN"]);
  const errored: string[][] = [];
  const visitList = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "ERRORED_WARN" && node.initializer) {
      if (!ts.isArrayLiteralExpression(node.initializer)) throw new Error("ERRORED_WARN is not an array literal");
      errored.push(
        node.initializer.elements.map((e) => {
          if (!ts.isStringLiteral(e)) throw new Error(`unsupported ERRORED_WARN element: ${e.getText()}`);
          return e.text;
        })
      );
    }
    ts.forEachChild(node, visitList);
  };
  visitList(sf);
  eq("ERRORED_WARN is declared once and names exactly these four", errored.map((l) => [...l].sort()), [["journey-nudges", "lrs-forward", "refresh-report-views", "reminders"]]);
  eq("…every entry is a cadence entry", (errored[0] ?? []).filter((j) => !cadence.has(j)), []);

  // ADR 0029, note of 2026-11-19: the row a request writes when it skipped its
  // mail is no job. A cadence entry for it would read never-seen and page.
  const SKIP_ROW = "mail-recipients-unreadable";
  eq(`${SKIP_ROW} is in none of CRON_CADENCE_MIN, SUBDAILY_STALE_WARN and ERRORED_WARN`,
    [cadence.has(SKIP_ROW), subdaily.warnOnly.includes(SKIP_ROW), (errored[0] ?? []).includes(SKIP_ROW)], [false, false, false]);
  eq(`…and in no arm or schedule of cron.yml`, [scheduledJobs.includes(SKIP_ROW), yml.includes(SKIP_ROW)], [false, false]);

  // The console reads the two mail crons by the same rule as this route
  // (ADR 0029, note of 2026-11-20, part 2, point 8): its copy of their
  // entries is held equal to the route's.
  const hs = fs.readFileSync(path.join(root, "lib/ops/health-status.ts"), "utf8");
  const hsf = ts.createSourceFile("health-status.ts", hs, ts.ScriptTarget.Latest, true);
  let schedule: { cadence: Record<string, number>; warnOnly: string[]; ceiling: number; errored: string[] } | null = null;
  const strings = (e: ts.Expression): string[] => {
    let x = e;
    while (ts.isAsExpression(x) || ts.isParenthesizedExpression(x)) x = x.expression;
    if (!ts.isArrayLiteralExpression(x)) throw new Error("MAIL_CRON_SCHEDULE: a list that is not an array literal");
    return x.elements.map((el) => (ts.isStringLiteral(el) ? el.text : el.getText()));
  };
  const visitSchedule = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "MAIL_CRON_SCHEDULE" && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
      const out = { cadence: {} as Record<string, number>, warnOnly: [] as string[], ceiling: NaN, errored: [] as string[] };
      for (const p of node.initializer.properties) {
        if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name)) continue;
        let init = p.initializer;
        while (ts.isAsExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression;
        if (p.name.text === "cadenceMin" && ts.isObjectLiteralExpression(init)) {
          for (const q of init.properties) {
            if (!ts.isPropertyAssignment(q)) continue;
            const key = ts.isIdentifier(q.name) || ts.isStringLiteral(q.name) ? q.name.text : q.name.getText();
            out.cadence[key] = numeric(q.initializer);
          }
        }
        if (p.name.text === "staleWarnOnly") out.warnOnly = strings(p.initializer);
        if (p.name.text === "staleDegradedAfterMin") out.ceiling = numeric(init);
        if (p.name.text === "erroredWarn") out.errored = strings(p.initializer);
      }
      schedule = out;
    }
    ts.forEachChild(node, visitSchedule);
  };
  visitSchedule(hsf);
  const s = schedule as { cadence: Record<string, number>; warnOnly: string[]; ceiling: number; errored: string[] } | null;
  const MAIL_JOBS = ["reminders", "journey-nudges"];
  eq("MAIL_CRON_SCHEDULE is found in lib/ops/health-status.ts", s !== null, true);
  eq("…its cadence is the route's for the two mail crons", s?.cadence, Object.fromEntries(MAIL_JOBS.map((j) => [j, cadence.get(j)])));
  eq("…its sub-daily list is the route's, for the two", [...(s?.warnOnly ?? [])].sort(), MAIL_JOBS.filter((j) => subdaily.warnOnly.includes(j)).sort());
  eq("…its ceiling is the route's", s?.ceiling, subdaily.ceilingMin);
  eq("…its errored list is the route's, for the two", [...(s?.errored ?? [])].sort(), MAIL_JOBS.filter((j) => (errored[0] ?? []).includes(j)).sort());
}

console.log("\neach cadence entry's route records its heartbeat under that name");
for (const job of cadenceJobs) {
  const rel = `app/api/cron/${job}/route.ts`;
  const file = path.join(root, rel);
  const src = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  eq(`${rel} exists`, src.length > 0, true);
  eq(`${rel} calls recordHeartbeat("${job}")`, src.includes(`recordHeartbeat("${job}"`), true);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
