/**
 * A slow night, from the nightly route to the health route (ADR 0024 phase
 * 7): app/api/cron/refresh-report-views writes a real heartbeat into a
 * stubbed ops_heartbeats, which keeps it as the table does (last_status by
 * migration 0050's own check, last_detail as jsonb: whole, its keys in
 * jsonb's order), and app/api/ops/health reads it back.
 *   1. a slow good run: crons reads warn with the secret, the job's state ok
 *      with slow beside it; without the secret last_detail is not even
 *      asked for and the status word does not move;
 *   2. a quick run, a red run, a stale one, staging: not slow;
 *   3. a detail that is missing, cut, old or of another shape: not slow, and
 *      health still answers.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/ops-health-slow-refresh.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const JOB = "refresh-report-views";
const SECRET = "stub-cron-secret";
type Row = { name: string; last_run_at: string; last_status: string; last_detail: unknown };
let stored: Row | null = null;
let partMs = 100;
let partError: string | null = null;
let heartbeatSelects: string[] = [];
const sql = fs.readFileSync(path.resolve(__dirname, "../../supabase/migrations/0050_ops_heartbeats.sql"), "utf8");
const ALLOWED = (/last_status in \(([^)]*)\)/.exec(sql)?.[1] ?? "").split(",").map((s) => s.trim().replace(/'/g, ""));

/** What jsonb gives back: the same values, an object's keys by length, then by bytes. */
const jsonb = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(jsonb)
    : v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)).map(([k, x]) => [k, jsonb(x)]))
      : v;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = init?.method ?? "GET";
  if (url.pathname === "/rest/v1/ops_heartbeats") {
    if (method === "POST") {
      const row = JSON.parse(String(init?.body)) as Row;
      if (!ALLOWED.includes(row.last_status)) return json({ code: "23514", message: "violates check constraint" }, 400);
      stored = { ...row, last_detail: jsonb(row.last_detail) };
      return json([], 201);
    }
    const select = url.searchParams.get("select") ?? "";
    heartbeatSelects.push(select);
    const others = ["lrs-forward", "gamification-refresh", "journey-nudges", "billing", "reaper", "reminders", "rls-audit", "gamification-monthly"]
      .map((name): Row => ({ name, last_run_at: new Date().toISOString(), last_status: "ok", last_detail: null }));
    return json([...others, ...(stored ? [stored] : [])].map((r) => (select.includes("last_detail") ? r : { name: r.name, last_run_at: r.last_run_at, last_status: r.last_status })));
  }
  if (url.pathname.endsWith("/refresh_report_views_part")) {
    return json([{ view: `view_${JSON.parse(String(init?.body)).p_part}`, ms: partMs, rows: 1, error: partError }]);
  }
  if (url.pathname.endsWith("/sweep_completion_side_effects_timed")) return json({ candidates: 0, handled: 0, failed: 0, errors: [], stopped: "done", ms: 1 });
  return json([], 200, { "content-range": "*/0" });
};

type Health = { status: string; checks?: { crons: { status: string; detail: { jobs: Record<string, { status: string; slow?: boolean }> } } } };

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
  process.env.CRON_SECRET = SECRET;
  process.env.OPS_EXPECT_CRONS = "1";
  const realFetch = globalThis.fetch;
  globalThis.fetch = stub as typeof fetch;
  try {
    const nightly = await import("../../app/api/cron/refresh-report-views/route");
    const health = await import("../../app/api/ops/health/route");
    const night = async (ms: number, error: string | null = null) => {
      partMs = ms; partError = error; stored = null;
      const res = await nightly.POST(new NextRequest(`http://lms.test/api/cron/${JOB}`, { method: "POST", headers: { "x-cron-secret": SECRET } }));
      return { http: res.status, row: stored as Row | null };
    };
    const read = async (secret = true) => {
      heartbeatSelects = [];
      const res = await health.GET(new Request("http://lms.test/api/ops/health", { headers: secret ? { "x-cron-secret": SECRET } : {} }));
      const body = (await res.json()) as Health;
      const job = body.checks?.crons.detail.jobs[JOB];
      return { http: res.status, status: body.status, crons: body.checks?.crons.status, job: job && [job.status, job.slow ?? false] };
    };
    const seen = async () => { const r = await read(); return [r.http, r.crons, r.job]; };
    const QUIET = [200, "ok", ["ok", false]];

    console.log("\n1. a slow good night");
    const slow = await night(2000);
    eq("the route answers 200 and the table keeps its heartbeat, ok", [slow.http, slow.row?.last_status], [200, "ok"]);
    eq("with the secret: crons warn, the job ok and slow", await seen(), [200, "warn", ["ok", true]]);
    const open = await read(false);
    eq("without it: last_detail is not asked for, and the status word stays ok", [heartbeatSelects, open.status], [["name,last_run_at,last_status"], "ok"]);

    console.log("\n2. not slow");
    await night(100);
    eq("a quick night", await seen(), QUIET);
    const red = await night(2000, "57014 canceling statement");
    eq("a slow night with an error is an error, not slow", [red.http, await seen()], [500, [200, "warn", ["last-run-errored", false]]]);
    await night(2000);
    const row = stored as Row | null;
    stored = { ...row!, last_status: "error" };
    eq("the marker beside last_status error: only the error", await seen(), [200, "warn", ["last-run-errored", false]]);
    stored = { ...row!, last_run_at: new Date(Date.now() - 27 * 3_600_000).toISOString() };
    eq("a stale slow run is stale", await seen(), [200, "fail", ["stale", false]]);
    stored = { ...row!, name: "reaper" };
    eq("the marker in another job's detail counts for nothing", (await read()).crons, "fail"); // refresh-report-views itself was never seen
    stored = row;
    process.env.OPS_EXPECT_CRONS = "";
    eq("staging: shown, not counted", await seen(), [200, "ok", ["ok", true]]);
    process.env.OPS_EXPECT_CRONS = "1";

    console.log("\n3. a detail that does not say it exactly");
    const whole = JSON.stringify(row!.last_detail);
    for (const [label, detail] of [
      ["missing", null], ["cut text", whole.slice(0, whole.length - 5)], ["the whole detail as text", whole], ["an older run's, without the key", { ok: true, total_ms: 9000 }],
      ["a list", [{ step: "part 1", ms: 2000 }]], ["true", { slow: true }], ["an empty list", { slow: [] }], ["a list of null", { slow: [null] }], ["one good step beside a bad one", { slow: [{ step: "part 1", ms: 2000 }, { step: "part 2" }] }],
      ["a step without its time", { slow: [{ step: "part 1" }] }], ["a time that is text", { slow: [{ step: "part 1", ms: "2000" }] }], ["a word", { slow: "part 1" }],
    ] as const) {
      stored = { ...row!, last_detail: detail };
      eq(`${label}: not slow, health answers`, await seen(), QUIET);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
