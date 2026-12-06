/**
 * scripts/staging-cron-post.mjs, the hand poster of staging's cron routes
 * (ADR 0037 F2 and decision request 5).
 *
 * - Its address rule admits the staging Worker only: the address rows of
 *   scripts/check-auth-setup-link-proofs.mjs, with the retired Cloud Run
 *   address refused, and a Worker address with a path refused.
 * - Its routes: the three mail routes (reminders, journey-nudges and
 *   mail-drain) and the two refresh routes. mail-drain and the refresh
 *   routes are limited to --once (onceRefusal, checked before any setting is
 *   read: the script run without --once and without settings exits 2 with
 *   that refusal); only the refresh routes have the 150 s limit, the extra
 *   printed parts and the not-JSON line (REFRESH_ROUTES).
 * - A refresh answer prints key names and counts only: never an id, a view
 *   name, a list member or a message. A mail route's line, mail-drain's
 *   included, is its top-level numbers and booleans, with no keys=.
 * - A refresh answer that is not JSON prints only whether it holds "1102".
 * - The script names no Cloud Run address.
 *
 * Pure functions, a source read and one run of the script that is refused
 * before any setting or call; no network, no settings.
 *
 * Run:  npx tsx tests/unit/staging-cron-post.test.ts   (or npm run test:unit)
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ONCE_ONLY, REFRESH_ROUTES, ROUTES, isStagingAppUrl, notJsonLine, onceRefusal, printable } from "../../scripts/staging-cron-post.mjs";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const root = path.resolve(__dirname, "../..");

// ---------------------------------------------------------------------------
// (a) The address rule: the proof script's six rows (Cloud Run now refused),
// each with the trailing slash that script adds, and a Worker address with a path.
// ---------------------------------------------------------------------------
console.log("(a) the address rule");
const rows: [string, boolean][] = [
  ["https://my-lms.mentora.workers.dev", true],
  ["https://my-lms-staging-123456789.asia-south1.run.app", false],
  ["https://my-lms-prod.mentora.workers.dev", false],
  ["http://localhost:3100", false],
  ["https://my-lms.mentora.workers.dev:8443", false],
  ["https://example.invalid", false],
];
for (const [u, want] of rows) eq(`${u}/ ${want ? "admitted" : "refused"}`, isStagingAppUrl(`${u}/`), want);
eq("https://my-lms.mentora.workers.dev/x refused (a path)", isStagingAppUrl("https://my-lms.mentora.workers.dev/x"), false);

// ---------------------------------------------------------------------------
// (b) The routes.
// ---------------------------------------------------------------------------
console.log("(b) the routes");
eq("ROUTES: the three mail routes and the two refresh routes", [...ROUTES].sort(), ["gamification-refresh", "journey-nudges", "mail-drain", "refresh-report-views", "reminders"]);
eq("ONCE_ONLY: the two refresh routes and mail-drain", [...ONCE_ONLY].sort(), ["gamification-refresh", "mail-drain", "refresh-report-views"]);
eq("REFRESH_ROUTES: the two refresh routes only (mail-drain gets no 150 s limit and no refresh parts)", [...REFRESH_ROUTES].sort(), ["gamification-refresh", "refresh-report-views"]);

console.log("(b2) the refusal without --once");
eq("mail-drain without --once is refused", onceRefusal("mail-drain", false), "mail-drain runs only with --once");
eq("mail-drain with --once is not", onceRefusal("mail-drain", true), null);
eq("a refresh route without --once is refused", onceRefusal("refresh-report-views", false), "refresh-report-views runs only with --once");
eq("a refresh route with --once is not", onceRefusal("gamification-refresh", true), null);
eq("reminders and journey-nudges may repeat: no refusal", [onceRefusal("reminders", false), onceRefusal("journey-nudges", false)], [null, null]);
{
  // The script itself, with no staging setting at all: the refusal comes
  // first, so it exits 2 with it, before any setting is read or call made.
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.STAGING_BASE_URL;
  delete env.STAGING_CRON_SECRET;
  const r = spawnSync(process.execPath, [path.join(root, "scripts/staging-cron-post.mjs"), "mail-drain"], { cwd: root, env, encoding: "utf8", timeout: 30_000 });
  eq("node scripts/staging-cron-post.mjs mail-drain: exit 2, refused for --once (not for a missing setting), nothing printed to stdout",
    [r.status, r.stderr.trim(), r.stdout], [2, "refused: mail-drain runs only with --once", ""]);
}

// Planted values that must never be printed.
const ID_1 = "3f6c1d2e-8a4b-4c5d-9e0f-1a2b3c4d5e6f";
const ID_2 = "b7e8f9a0-1c2d-4e3f-8a5b-6c7d8e9f0a1b";
const VIEW = "mv_leaderboard";
const MESSAGE = "permission denied for relation mv_team_leaderboard";

// ---------------------------------------------------------------------------
// (c) A gamification-refresh answer: entries under `views`, held-webhook ids.
// ---------------------------------------------------------------------------
console.log("(c) a gamification-refresh answer");
const gamification = {
  ok: true,
  total_ms: 812,
  views: [
    { view: VIEW, ms: 40, rows: 12, error: null },
    { view: "mv_team_leaderboard", ms: 31, rows: 3, error: MESSAGE },
    { view: "completion_sweep", ms: 5, rows: 0, error: null, sweep: { candidates: 0, handled: 0, failed: 0, stopped: "done" } },
  ],
  completion_sweep_drain: { calls: 1, candidates: 0, handled: 0, failed: 0, stalled: 0, stopped: "done", ms: 42 },
  webhook_sweep: { scanned: 2, fired: [ID_1], skipped: [ID_2], unfired: [], error: MESSAGE },
};
const gLine = printable(gamification, "gamification-refresh");
eq(
  "the exact line",
  gLine,
  "ok=true total_ms=812 keys=ok,total_ms,views,completion_sweep_drain,webhook_sweep" +
    " drain.calls=1 drain.candidates=0 drain.handled=0 drain.failed=0 drain.stalled=0 drain.ms=42 drain.stopped=done" +
    " webhook_sweep.scanned=2 webhook_sweep.fired=1 webhook_sweep.skipped=1 webhook_sweep.unfired=0 webhook_sweep.error=true" +
    " entries=3 entry_errors=1"
);
eq("no id, view name or message in it", [ID_1, ID_2, VIEW, MESSAGE].filter((s) => gLine.includes(s)), []);

// ---------------------------------------------------------------------------
// (d) A refresh-report-views answer: entries spread at "0".."6", an unknown stop word.
// ---------------------------------------------------------------------------
console.log("(d) a refresh-report-views answer");
const reportViews: Record<string, unknown> = {
  ok: false,
  total_ms: 1500,
  completion_sweep_drain: { calls: 2, candidates: 5, handled: 4, failed: 1, stalled: 0, stopped: "weird", ms: 300 },
  error: `completion_sweep: ${MESSAGE}`,
};
for (let i = 0; i < 6; i++) reportViews[String(i)] = { view: `mv_report_${i}`, ms: 10 + i, rows: i, error: null };
reportViews["6"] = { view: "completion_sweep", ms: 9, rows: 4, error: `attempt ${ID_1} failed`, sweep: { stopped: "time" } };
const rLine = printable(reportViews, "refresh-report-views");
eq(
  "the exact line (integer keys first, as JavaScript orders them)",
  rLine,
  "ok=false total_ms=1500 keys=0,1,2,3,4,5,6,ok,total_ms,completion_sweep_drain,error" +
    " drain.calls=2 drain.candidates=5 drain.handled=4 drain.failed=1 drain.stalled=0 drain.ms=300" +
    " entries=7 entry_errors=1"
);
eq("entries=7 entry_errors=1", rLine.includes("entries=7 entry_errors=1"), true);
eq("no drain.stopped for a word outside DrainStop", rLine.includes("drain.stopped"), false);
eq("no webhook_sweep part (the route has none)", rLine.includes("webhook_sweep"), false);
eq("no id, view name or message in it", [ID_1, "mv_report_", "completion_sweep:", MESSAGE].filter((s) => rLine.includes(s)), []);

// ---------------------------------------------------------------------------
// (e) A mail route prints today's line: numbers and booleans only, no keys=.
// ---------------------------------------------------------------------------
console.log("(e) a mail route");
eq("reminders: today's form", printable({ ok: true, sent: 3, left: 0, ids: [ID_1], note: MESSAGE }, "reminders"), "ok=true sent=3 left=0");
eq("reminders: a refresh-shaped answer gets no refresh parts", printable(gamification, "reminders"), "ok=true total_ms=812");
eq("reminders: no answer body", printable(null, "reminders"), "(no answer body)");
eq("journey-nudges: an array is no answer body", printable([1, 2], "journey-nudges"), "(no answer body)");
{
  const drain = {
    alert: 1, retried: 2, cancelled: 0, on_hold: 4, held: 1, progress: true, no_0118: false,
    v: 1, failed_steps: 0, unreadable_orgs: 0, stopped_before_send: false, due: 8, sent: 6, failed: 0, left: 3, left_complete: true, no_0114: false, ok: true,
    org: ID_1, note: MESSAGE,
  };
  const dLine = printable(drain, "mail-drain");
  eq("mail-drain: its top-level numbers and booleans, in the answer's order",
    dLine,
    "alert=1 retried=2 cancelled=0 on_hold=4 held=1 progress=true no_0118=false v=1 failed_steps=0 unreadable_orgs=0 stopped_before_send=false due=8 sent=6 failed=0 left=3 left_complete=true no_0114=false ok=true");
  eq("mail-drain: no keys=, no refresh part, no id and no message", ["keys=", "entries=", "drain.", ID_1, MESSAGE].filter((x) => dLine.includes(x)), []);
}

// ---------------------------------------------------------------------------
// (f) A refresh answer that is not JSON.
// ---------------------------------------------------------------------------
console.log("(f) an answer that is not JSON");
eq("Cloudflare's 1102 page", notJsonLine("error code: 1102").endsWith("cloudflare_1102=true"), true);
eq("another page", notJsonLine("<html>Bad gateway</html>").endsWith("cloudflare_1102=false"), true);

// ---------------------------------------------------------------------------
// (g) The script names no Cloud Run address.
// ---------------------------------------------------------------------------
console.log("(g) the source");
eq("no run.app in scripts/staging-cron-post.mjs", fs.readFileSync(path.join(root, "scripts/staging-cron-post.mjs"), "utf8").includes("run.app"), false);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
