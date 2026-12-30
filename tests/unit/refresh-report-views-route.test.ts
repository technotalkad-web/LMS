/**
 * Unit test for ADR 0024 step 81 ("The refresh route's failure reporting, for
 * the completion sweep"), as the note of 2026-11-16 restates it (items 4 to
 * 6, step S5), on the real route: app/api/cron/refresh-report-views runs for
 * real under a stubbed PostgREST fetch (the precedent of
 * webhook-hold-route.test.ts), so the real answer, status, heartbeat upsert
 * and request count are what is asserted.
 *
 *   (i)   from 0107 the function's answer ends with the sweep's entry,
 *         {view: "completion_sweep", ms, rows, error, sweep} (step 16): with
 *         its error null and a drain that answers 'done' the route answers
 *         200, ok true, `completion_sweep_drain` its summary, and the
 *         heartbeat reads "ok";
 *   (ii)  with its error set the route answers 500, ok false, an `error`
 *         naming the sweep, and the heartbeat reads "error" with the whole
 *         answer as its detail;
 *   (iii) a view entry's error reads red: 500, ok false, the view named,
 *         the heartbeat "error", the other entries kept; so does an answer
 *         without entries. Everything else is as before: rows that failed inside the sweep with the sweep's
 *         own error null (200: they are counted in sweep.failed and retried
 *         by the next run), an answer without the sweep's entry (a database
 *         without 0107: 200), an RPC error (500, as today), a wrong or
 *         missing secret (401, no RPC, no heartbeat); the body keeps today's
 *         shape (the entries spread under their index keys, ok, total_ms)
 *         plus `completion_sweep_drain`, and carries no Preview data entry;
 *         GET is POST;
 *   (iv)  the drain (the note's items 4 and 5): it runs first, before the
 *         refresh and before total_ms's clock starts; 'time' and 'limit' up
 *         to REPORT_DRAIN_MAX_CALLS, 'busy', and PGRST202 beside a refresh
 *         of 0107 read green; a drain error (57014 included), PGRST202 beside
 *         a refresh whose sweep carries `stopped`, and two stalled calls in a
 *         row (D-S4) read red, and the refresh still runs after a red drain;
 *         the request count, measured, is held to 12;
 *   (v)   the four parts of 0109 (ADR 0024, the note of 2026-12-30
 *         "0109 after its first run on Postgres 17", points 8 and 9). Sections (i) to (iv) run on a database without 0109: part 1
 *         answers PGRST202 and the single function is called once, as
 *         before. Here the parts are there: called 1, 2, 3, 4 after the
 *         drain, the single function never; their entries one after another
 *         under the index keys, `parts` with each part's time and error,
 *         `total_ms` their sum. A cancelled part reads red and the parts
 *         after it are still called; an error that is not PGRST202 never
 *         falls back; PGRST202 on a later part is that part's error; an
 *         empty answer is an error; an entry's own error, "not run" and
 *         report_refresh_log included, reads red; a fall-back whose answer holds the
 *         matview only 0109 adds reads red; so does a drain that is not
 *         found beside parts that are. The request count is held to 13;
 *   (vi)  a slow run: a part whose entries add up to 1,875 ms, or a single
 *         call of 1,500 ms, is named in `slow`, 200 and a heartbeat "ok"
 *         with it in the detail; an error wins and leaves `slow` out. Every
 *         heartbeat of this file has a last_status that migration 0050's
 *         check takes: the stub answers 201 to any word, the database does not.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/refresh-report-views-route.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { REPORT_DRAIN_MAX_CALLS, STALL_READS_RED } from "../../lib/ops/completion-sweep";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const SUPABASE = "http://stub.supabase.test";
const SECRET = "stub-cron-secret";

type Req = { method: string; path: string; body: string };
let requests: Req[] = [];
/** What the stubbed refresh RPC answers next: a body (200) or an error (500). */
let answer: { body: unknown } | { error: { code: string; message: string } } = { body: [] };
/** What the drain calls answer, in order; when the list runs out, 'done' with nothing. */
type DrainAnswer = { body: Record<string, unknown> } | { error: { code: string; message: string }; status: number };
let drainScript: DrainAnswer[] = [];
/** What each part of 0109 answers, by number; null: a database without 0109, PGRST202 to every number. */
type PartAnswer = { body: unknown } | { error: { code: string; message: string }; status: number };
let partScript: Record<number, PartAnswer> | null = null;
const PART_ABSENT: PartAnswer = { error: { code: "PGRST202", message: "Could not find the function public.refresh_report_views_part(p_part) in the schema cache" }, status: 404 };
const PART_CANCELLED: PartAnswer = { error: { code: "57014", message: "canceling statement due to statement timeout" }, status: 500 };
const unmatched: string[] = [];
/** The clock: real time plus what the stubbed single call is said to have taken. */
const realNow = Date.now;
let clockAhead = 0;
let singleCallMs = 0;
/** Every last_status the route wrote. */
const statuses = new Set<string>();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const drainAnswer = (stopped: string, handled = 0, failed = 0): DrainAnswer => ({
  body: { candidates: handled + failed, handled, failed, errors: [], stopped, ms: stopped === "time" ? 5002 : 40 },
});
const DRAIN_ABSENT: DrainAnswer = { error: { code: "PGRST202", message: "Could not find the function public.sweep_completion_side_effects_timed(p_budget_ms, p_limit) in the schema cache" }, status: 404 };
const DRAIN_TIMEOUT: DrainAnswer = { error: { code: "57014", message: "canceling statement due to statement timeout" }, status: 500 };

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const body = typeof init?.body === "string" ? init.body : "";
  requests.push({ method, path: url.pathname, body });
  if (url.pathname === "/rest/v1/rpc/sweep_completion_side_effects_timed" && method === "POST") {
    const a = drainScript.shift() ?? drainAnswer("done");
    return "error" in a ? json(a.error, a.status) : json(a.body);
  }
  if (url.pathname === "/rest/v1/rpc/refresh_report_views") {
    clockAhead += singleCallMs;
    return "error" in answer ? json(answer.error, 500) : json(answer.body);
  }
  if (url.pathname === "/rest/v1/rpc/refresh_report_views_part" && method === "POST") {
    const a = partScript?.[(JSON.parse(body) as { p_part: number }).p_part] ?? PART_ABSENT;
    return "error" in a ? json(a.error, a.status) : json(a.body);
  }
  if (url.pathname === "/rest/v1/ops_heartbeats") return json([], 201);
  unmatched.push(`${method} ${url.pathname}`);
  return json([]);
};

/** A view entry, as refresh_report_views() writes it. */
const view = (name: string, error: string | null = null) => ({ view: name, ms: 12.5, rows: error ? null : 40, error });
const VIEWS = [
  "mv_course_enrollment_status",
  "mv_path_enrollment_status",
  "mv_course_performance",
  "mv_path_performance",
  "mv_course_interaction_breakdown",
  "mv_course_interaction_top_wrong",
].map((v) => view(v));
/** The sweep's entry of 0107 (step 16): its answer, or null with its own error when it raised. */
const sweepEntry = (error: string | null, sweep: Record<string, unknown> | null = { candidates: 3, handled: 3, failed: 0, errors: [] }) => ({
  view: "completion_sweep",
  ms: 4.2,
  rows: sweep ? (sweep.handled as number) : null,
  error,
  sweep: error ? null : sweep,
});
/** The same entry from 0112's bodies: the six-key answer of the timed sweep. */
const timedEntry = (stopped = "time") => sweepEntry(null, { candidates: 16, handled: 16, failed: 0, errors: [], stopped, ms: 1501 });

/** 0109's four parts, all good: each part's entries, part 4 with the day's snapshot. */
const PART_VIEWS: Record<number, string[]> = {
  1: ["mv_course_enrollment_status", "mv_course_performance"],
  2: ["mv_path_enrollment_status", "mv_path_performance"],
  3: ["mv_course_interaction_breakdown", "mv_course_interaction_top_wrong", "mv_product_leaderboard"],
  4: ["mv_journey_progress", "mv_journey_enrollment_status", "mv_product_dashboard", "mv_product_dashboard_agg", "product_metrics_snapshot"],
};
const goodParts = (): Record<number, PartAnswer> =>
  Object.fromEntries(Object.entries(PART_VIEWS).map(([n, names]) => [n, { body: names.map((v) => view(v)) }]));

type Drain = { calls: number; candidates: number; handled: number; failed: number; stalled: number; stopped: string; ms: number };
type Body = Record<string, unknown> & { ok: boolean; total_ms: number; error?: string; completion_sweep_drain?: Drain; parts?: { part: number; ms: number; error: string | null }[] };
type Heartbeat = { name: string; last_status: string; last_detail: Body | null };

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
  process.env.CRON_SECRET = SECRET;
  const realFetch = globalThis.fetch;
  globalThis.fetch = stub as typeof fetch;
  Date.now = () => realNow() + clockAhead;
  try {
    const route = await import("../../app/api/cron/refresh-report-views/route");
    const call = async (secret: string | null = SECRET, method: "POST" | "GET" = "POST") => {
      requests = [];
      const handler = method === "POST" ? route.POST : route.GET;
      const res = await handler(new NextRequest("http://lms.test/api/cron/refresh-report-views", {
        method,
        headers: secret ? { "x-cron-secret": secret } : {},
      }));
      const body = (await res.json()) as Body;
      const beats = requests.filter((r) => r.path === "/rest/v1/ops_heartbeats" && r.method === "POST").map((r) => JSON.parse(r.body) as Heartbeat);
      for (const b of beats) statuses.add(b.last_status);
      const rpcs = requests.filter((r) => r.path === "/rest/v1/rpc/refresh_report_views").length;
      const drains = requests.filter((r) => r.path === "/rest/v1/rpc/sweep_completion_side_effects_timed").length;
      const order = requests.map((r) =>
        r.path.endsWith("/sweep_completion_side_effects_timed") ? "drain"
          : r.path.endsWith("/refresh_report_views") ? "refresh"
          : r.path.endsWith("/refresh_report_views_part") ? `part ${(JSON.parse(r.body) as { p_part: number }).p_part}`
          : r.path === "/rest/v1/ops_heartbeats" ? "heartbeat" : r.path);
      return { status: res.status, body, beats, rpcs, drains, order, count: requests.length };
    };
    /** The body's entries, from the index keys of the spread answer, in order. */
    const entries = (b: Body) => Object.keys(b).filter((k) => /^\d+$/.test(k)).sort((x, y) => Number(x) - Number(y)).map((k) => b[k]);

    console.log("\n(i) 0107's answer, the sweep's error null, the drain 'done': 200, ok, heartbeat ok");
    {
      drainScript = [drainAnswer("done", 2)];
      answer = { body: [...VIEWS, sweepEntry(null)] };
      const r = await call();
      eq("200, ok true, no error key", [r.status, r.body.ok, "error" in r.body], [200, true, false]);
      eq("one RPC call, one heartbeat upsert named refresh-report-views reading ok", [r.rpcs, r.beats.map((b) => [b.name, b.last_status])], [1, [["refresh-report-views", "ok"]]]);
      eq("the body keeps today's shape: every entry under its index key, the sweep's last, then ok and total_ms",
        [entries(r.body).length, (entries(r.body)[6] as { view: string }).view, typeof r.body.total_ms], [7, "completion_sweep", "number"]);
      eq("…plus completion_sweep_drain, and no other key",
        Object.keys(r.body).filter((k) => !/^\d+$/.test(k)).sort(), ["completion_sweep_drain", "ok", "total_ms"]);
      const d = r.body.completion_sweep_drain!;
      eq("completion_sweep_drain: one call, its counts, stopped done, no ids",
        [d.calls, d.candidates, d.handled, d.failed, d.stalled, d.stopped, typeof d.ms, Object.keys(d).sort()],
        [1, 2, 2, 0, 0, "done", "number", ["calls", "candidates", "failed", "handled", "ms", "stalled", "stopped"]]);
      eq("the heartbeat's detail is the body", r.beats[0]?.last_detail, r.body);
    }

    console.log("\n(ii) the sweep's entry carries an error: 500, ok false, heartbeat error");
    {
      answer = { body: [...VIEWS, sweepEntry("function public.sweep_completion_side_effects(integer) failed")] };
      const r = await call();
      eq("500, ok false", [r.status, r.body.ok], [500, false]);
      eq("the error names the sweep and carries its message", r.body.error, "completion_sweep: function public.sweep_completion_side_effects(integer) failed");
      eq("the heartbeat reads error, with the whole answer as its detail",
        [r.beats.map((b) => b.last_status), (r.beats[0]?.last_detail ? entries(r.beats[0].last_detail).length : 0), r.beats[0]?.last_detail?.error],
        [["error"], 7, "completion_sweep: function public.sweep_completion_side_effects(integer) failed"]);
      eq("…and the view entries are still in the body", entries(r.body).slice(0, 6).map((e) => (e as { view: string }).view), VIEWS.map((v) => v.view));
    }

    console.log("\n(iii) a view's own error, and every other answer");
    {
      answer = { body: [...VIEWS.slice(0, 2), view("mv_course_performance", "could not refresh"), ...VIEWS.slice(3), sweepEntry(null)] };
      const r = await call();
      eq("a view entry's error: 500, ok false, heartbeat error, the view named, the error kept in its entry",
        [r.status, r.body.ok, r.beats.map((b) => b.last_status), r.body.error, (entries(r.body)[2] as { error: string }).error, entries(r.body).length],
        [500, false, ["error"], "mv_course_performance: could not refresh", "could not refresh", 7]);
      // the functions before 0109 answer the database's whole message
      answer = { body: [view(VIEWS[0].view, 'relation "public.marker_view" does not exist'), ...VIEWS.slice(1)] };
      const quoted = await call();
      eq("…the top-level error stops at the first quoted value, and so does its entry", [quoted.status, quoted.body.error, (entries(quoted.body)[0] as { error: string }).error], [500, "mv_course_enrollment_status: relation", "relation"]);
      eq("…the quoted value is in neither the body nor the heartbeat", /marker_view/.test(JSON.stringify([quoted.body, quoted.beats])), false);
      answer = { body: [view(VIEWS[0].view, `cannot refresh ${"x".repeat(200)} Marker end`), ...VIEWS.slice(1)] };
      const long = await call();
      eq("…a long message is cut at 120 characters", [(entries(long.body)[0] as { error: string }).error.length, /Marker/.test(JSON.stringify([long.body, long.beats]))], [120, false]);
      answer = { body: [...VIEWS, sweepEntry('invalid input syntax for type boolean: "Marker statement"')] };
      const swept = await call();
      eq("…the sweep's own error is cut the same way", [swept.status, swept.body.error, /Marker/.test(JSON.stringify([swept.body, swept.beats]))],
        [500, "completion_sweep: invalid input syntax for type boolean:", false]);
      answer = { error: { code: "22P02", message: 'invalid input syntax for type boolean: "Marker statement"' } };
      const failed = await call();
      eq("…and so is the error of the whole call", [failed.status, failed.body.error, /Marker/.test(JSON.stringify([failed.body, failed.beats]))],
        [500, "invalid input syntax for type boolean:", false]);
    }
    for (const [label, body] of [["null", null], ["an empty list", []], ["an object, no list (0031's own answer)", { refreshed_at: "2026-02-01T00:00:00Z", results: [view("mv_course_performance", "boom")] }]] as const) {
      answer = { body };
      const r = await call();
      eq(`the single call answers ${label}: 500, heartbeat error`, [r.status, r.body.error, r.beats.map((b) => b.last_status)], [500, "refresh: answered an unexpected shape", ["error"]]);
    }
    {
      answer = { body: [...VIEWS, sweepEntry(null, { candidates: 5, handled: 3, failed: 2, errors: [{ attempt_id: "a1", sqlstate: "23505" }, { attempt_id: "a2", sqlstate: "40P01" }] })] };
      const r = await call();
      eq("rows that failed inside the sweep, its own error null: 200, ok true (counted in sweep.failed, retried by the next run)",
        [r.status, r.body.ok, r.beats.map((b) => b.last_status), ((entries(r.body)[6] as { sweep: { failed: number } }).sweep.failed)], [200, true, ["ok"], 2]);
    }
    {
      answer = { body: VIEWS.slice(0, 5) };
      const r = await call();
      eq("an answer without the sweep's entry (a database without 0107): 200, ok true", [r.status, r.body.ok, r.beats.map((b) => b.last_status)], [200, true, ["ok"]]);
    }
    {
      answer = { body: [...VIEWS, { view: "completion_sweep", ms: 1, rows: null, error: null, sweep: null }] };
      const r = await call();
      eq("the sweep's entry with error null and no answer: 200 (only its error counts)", [r.status, r.body.ok], [200, true]);
    }
    {
      answer = { error: { code: "57014", message: "canceling statement due to statement timeout" } };
      const r = await call();
      eq("an RPC error: 500, ok false, its message, heartbeat error (today's rule)",
        [r.status, r.body.ok, r.body.error, r.beats.map((b) => b.last_status)], [500, false, "canceling statement due to statement timeout", ["error"]]);
      eq("…the drain's summary is in the body", r.body.completion_sweep_drain?.stopped, "done");
    }
    {
      answer = { body: [...VIEWS, sweepEntry(null)] };
      const wrong = await call("not-the-secret");
      const none = await call(null);
      eq("a wrong or missing secret: 401, no RPC, no drain, no heartbeat",
        [wrong.status, wrong.rpcs, wrong.drains, wrong.beats.length, none.status, none.rpcs, none.drains, none.beats.length], [401, 0, 0, 0, 401, 0, 0, 0]);
    }
    {
      answer = { body: [...VIEWS, sweepEntry("boom")] };
      const r = await call(SECRET, "GET");
      eq("GET is POST: the same 500 for a failed sweep", [route.GET === route.POST, r.status, r.body.ok], [true, 500, false]);
    }
    {
      answer = { body: [...VIEWS, sweepEntry(null)] };
      const r = await call();
      eq("no Preview data entry in the answer (nothing deletes it on a schedule, step 81)",
        [Object.keys(r.body).some((k) => /preview/i.test(k)), entries(r.body).some((e) => /preview/i.test(String((e as { view?: string }).view)))], [false, false]);
      const src = fs.readFileSync(path.resolve(__dirname, "../../app/api/cron/refresh-report-views/route.ts"), "utf8");
      eq("the route never names purge_preview_data", src.includes("purge_preview_data"), false);
    }

    console.log("\n(iv) the drain (ADR 0024 note of 2026-11-16, items 4 and 5)");
    {
      drainScript = Array.from({ length: REPORT_DRAIN_MAX_CALLS + 1 }, (_, i) => drainAnswer(i % 2 ? "limit" : "time", 70));
      answer = { body: [...VIEWS, timedEntry("time")] };
      const r = await call();
      eq(`'time' and 'limit' on every call: ${REPORT_DRAIN_MAX_CALLS} drain calls (REPORT_DRAIN_MAX_CALLS), 200, ok`,
        [r.drains, r.status, r.body.ok, r.body.completion_sweep_drain?.handled], [REPORT_DRAIN_MAX_CALLS, 200, true, 70 * REPORT_DRAIN_MAX_CALLS]);
      eq("…the drain calls, then part 1 (not there), then the refresh once, then the heartbeat", r.order, [...Array(REPORT_DRAIN_MAX_CALLS).fill("drain"), "part 1", "refresh", "heartbeat"]);
      console.log(`  measured: the worst healthy request (${REPORT_DRAIN_MAX_CALLS} drain calls) makes ${r.count} subrequests`);
      eq("the request count, measured, is held to 12", r.count <= 12, true);
      drainScript = [];
    }
    {
      drainScript = [drainAnswer("busy")];
      answer = { body: [...VIEWS, timedEntry("busy")] };
      const r = await call();
      eq("'busy': one drain call, 200, ok", [r.drains, r.status, r.body.ok, r.body.completion_sweep_drain?.stopped], [1, 200, true, "busy"]);
    }
    {
      drainScript = [DRAIN_ABSENT];
      answer = { body: [...VIEWS, sweepEntry(null)] };
      const r = await call();
      eq("PGRST202 (a database without 0112) beside 0107's refresh: 200, ok, stopped absent", [r.drains, r.status, r.body.ok, r.body.completion_sweep_drain?.stopped], [1, 200, true, "absent"]);
    }
    {
      drainScript = [DRAIN_ABSENT];
      answer = { body: [...VIEWS, timedEntry("time")] };
      const r = await call();
      eq("PGRST202 beside a refresh whose sweep carries stopped: 500, red", [r.status, r.body.ok, r.body.error], [500, false, "completion_sweep: drain function not visible"]);
    }
    {
      drainScript = [drainAnswer("time", 30), DRAIN_TIMEOUT];
      answer = { body: [...VIEWS, timedEntry("time")] };
      const r = await call();
      eq("a drain call answering 57014: 500, red, its message, heartbeat error",
        [r.status, r.body.ok, r.body.error, r.beats.map((b) => b.last_status)], [500, false, "completion_sweep: canceling statement due to statement timeout", ["error"]]);
      eq("…the drain stopped at that call and the refresh still ran", [r.drains, r.rpcs, r.order, entries(r.body).length], [2, 1, ["drain", "drain", "part 1", "refresh", "heartbeat"], 7]);
    }
    {
      drainScript = [drainAnswer("limit", 0, 200), drainAnswer("time", 0, 7)];
      answer = { body: [...VIEWS, timedEntry("time")] };
      const r = await call();
      eq("two stalled calls in a row: the drain stops at the second", [r.drains, r.body.completion_sweep_drain?.stopped], [2, "stalled"]);
      eq(`…${STALL_READS_RED ? "500, red (D-S4 built as recommended)" : "200 (D-S4 answered no)"}`, [r.status, r.body.error ?? null],
        STALL_READS_RED ? [500, "completion_sweep: stalled (207 failed, 0 handled, 2 calls)"] : [200, null]);
      drainScript = [];
    }
    {
      const src = fs.readFileSync(path.resolve(__dirname, "../../app/api/cron/refresh-report-views/route.ts"), "utf8");
      eq("the drain runs before total_ms's clock starts",
        src.indexOf("drainCompletionSweep(svc") > 0 && src.indexOf("drainCompletionSweep(svc") < src.indexOf("const t0 = Date.now();"), true);
      eq("the route imports the helper and keeps no copy of completionSweepError",
        [/from "@\/lib\/ops\/completion-sweep";/.test(src), /function completionSweepError/.test(src)], [true, false]);
    }
    console.log("\n(v) the four parts of 0109");
    const names = (b: Body) => entries(b).map((e) => (e as { view: string }).view);
    const errorsOf = (b: Body) => b.parts?.map((p) => [p.part, p.error]);
    const ALL_VIEWS = Object.values(PART_VIEWS).flat();
    {
      drainScript = [drainAnswer("time", 9), drainAnswer("done", 2)];
      partScript = goodParts();
      // an answer the route must not ask for
      answer = { error: { code: "XX000", message: "the single function was called" } };
      const r = await call();
      eq("all four good: 200, ok, no error key, heartbeat ok", [r.status, r.body.ok, "error" in r.body, r.beats.map((b) => b.last_status)], [200, true, false, ["ok"]]);
      eq("the drain, parts 1, 2, 3 and 4 in order, the heartbeat; the single function is not called", r.order,
        ["drain", "drain", "part 1", "part 2", "part 3", "part 4", "heartbeat"]);
      eq("the entries of the parts, one after another, under the index keys", names(r.body), ALL_VIEWS);
      eq("parts: each part's number, time and error, no other key", r.body.parts?.map((p) => [Object.keys(p).join(), typeof p.ms, p.part, p.error]),
        [1, 2, 3, 4].map((n) => ["part,ms,error", "number", n, null]));
      eq("total_ms is the sum of the parts' times", r.body.total_ms, r.body.parts?.reduce((s, p) => s + p.ms, 0));
      eq("the body's other keys", Object.keys(r.body).filter((k) => !/^\d+$/.test(k)).sort(), ["completion_sweep_drain", "ok", "parts", "total_ms"]);
      eq("the heartbeat's detail is the body", r.beats[0]?.last_detail, r.body);
    }
    {
      partScript = { ...goodParts(), 2: PART_CANCELLED };
      const r = await call();
      eq("part 2 cancelled: 500, ok false, heartbeat error, the part named", [r.status, r.body.ok, r.body.error, r.beats.map((b) => b.last_status)],
        [500, false, "refresh part 2: 57014 canceling statement due to statement timeout", ["error"]]);
      eq("…parts 3 and 4 are still called, and nothing falls back", r.order, ["drain", "part 1", "part 2", "part 3", "part 4", "heartbeat"]);
      eq("…its error is in parts, and the other parts' entries are in the body", [errorsOf(r.body), names(r.body)],
        [[[1, null], [2, "57014 canceling statement due to statement timeout"], [3, null], [4, null]], ALL_VIEWS.filter((v) => !PART_VIEWS[2].includes(v))]);
    }
    {
      partScript = { ...goodParts(), 1: PART_CANCELLED };
      const r = await call();
      eq("part 1 cancelled: no fall-back, the other three called, 500", [r.rpcs, r.order, r.status],
        [0, ["drain", "part 1", "part 2", "part 3", "part 4", "heartbeat"], 500]);
      partScript = { ...goodParts(), 1: { error: { code: "42501", message: "permission denied for function refresh_report_views_part" }, status: 403 } };
      const denied = await call();
      eq("part 1 refused: no fall-back, 500", [denied.rpcs, denied.status, denied.body.error],
        [0, 500, "refresh part 1: 42501 permission denied for function refresh_report_views_part"]);
    }
    {
      partScript = { ...goodParts(), 3: PART_ABSENT };
      const r = await call();
      eq("PGRST202 on part 3: an error of that part, part 4 still called, no fall-back, 500", [r.order, r.status, errorsOf(r.body)?.[2]],
        [["drain", "part 1", "part 2", "part 3", "part 4", "heartbeat"], 500,
          [3, "PGRST202 Could not find the function public.refresh_report_views_part(p_part) in the schema cache"]]);
    }
    {
      partScript = { ...goodParts(), 1: { body: null }, 4: { body: [] } };
      const r = await call();
      eq("a part that answers nothing: an error of that part, never green", [r.status, errorsOf(r.body), r.rpcs],
        [500, [[1, "answered an unexpected shape"], [2, null], [3, null], [4, "answered an unexpected shape"]], 0]);
    }
    {
      partScript = { ...goodParts(), 4: { error: { code: "22P02", message: 'invalid input syntax for type uuid: "Marker learner"' }, status: 400 } };
      const r = await call();
      eq("an error's quoted value is in neither the body nor the heartbeat", [r.status, errorsOf(r.body)?.[3], /Marker/.test(JSON.stringify([r.body, r.beats]))],
        [500, [4, "22P02 invalid input syntax for type uuid:"], false]);
      partScript = { ...goodParts(), 1: { body: PART_VIEWS[1].map((v, i) => view(v, i === 0 ? 'invalid input syntax for type uuid: "Marker learner"' : null)) } };
      const inEntry = await call();
      eq("…nor is the quoted value of an entry's own error", [inEntry.status, (entries(inEntry.body)[0] as { error: string }).error, /Marker/.test(JSON.stringify([inEntry.body, inEntry.beats]))],
        [500, "invalid input syntax for type uuid:", false]);
    }
    {
      partScript = { ...goodParts(), 3: { body: [view("mv_course_interaction_breakdown", "55000 cannot refresh materialized view"), ...PART_VIEWS[3].slice(1).map((v) => view(v))] } };
      const r = await call();
      eq("a view entry's error inside a part: 500, heartbeat error, the view named, the part itself without an error",
        [r.status, r.body.ok, r.body.error, r.beats.map((b) => b.last_status), errorsOf(r.body)?.[2], (entries(r.body)[4] as { error: string }).error],
        [500, false, "mv_course_interaction_breakdown: 55000 cannot refresh materialized view", ["error"], [3, null], "55000 cannot refresh materialized view"]);
      eq("…and every part was called", r.order, ["drain", "part 1", "part 2", "part 3", "part 4", "heartbeat"]);
    }
    {
      const NOT_RUN = "not run: mv_product_dashboard or mv_product_dashboard_agg did not refresh";
      partScript = { ...goodParts(), 4: { body: PART_VIEWS[4].map((v) => view(v, v === "product_metrics_snapshot" ? NOT_RUN : null)) } };
      const r = await call();
      eq("a snapshot that did not run in part 4: 500, heartbeat error", [r.status, r.body.error, r.beats.map((b) => b.last_status)], [500, `product_metrics_snapshot: ${NOT_RUN}`, ["error"]]);
      partScript = { ...goodParts(), 2: { body: [...PART_VIEWS[2].map((v) => view(v)), view("report_refresh_log", "42501 permission denied for table report_refresh_log")] } };
      const log = await call();
      eq("the run log that could not be written: 500, heartbeat error", [log.status, log.body.error, log.beats.map((b) => b.last_status)],
        [500, "report_refresh_log: 42501 permission denied for table report_refresh_log", ["error"]]);
    }
    {
      partScript = null;
      answer = { body: [...VIEWS, sweepEntry(null)] };
      const r = await call();
      eq("no part function, the answer of before: 200, one fall-back call, no part call after it", [r.status, r.body.ok, r.order, "parts" in r.body],
        [200, true, ["drain", "part 1", "refresh", "heartbeat"], false]);
      answer = { body: [...ALL_VIEWS.map((v) => view(v)), timedEntry("done")] };
      const hidden = await call();
      eq("no part function, an answer with the matview only 0109 adds: 500, refresh parts not visible, heartbeat error",
        [hidden.status, hidden.body.ok, hidden.body.error, hidden.order, hidden.beats.map((b) => b.last_status)],
        [500, false, "refresh parts not visible", ["drain", "part 1", "refresh", "heartbeat"], ["error"]]);
      eq("…its entries are in the body", names(hidden.body), [...ALL_VIEWS, "completion_sweep"]);
      answer = { error: { code: "57014", message: "canceling statement due to statement timeout" } };
      const failed = await call();
      eq("no part function, the fall-back cancelled: 500, its message", [failed.status, failed.body.error, failed.order],
        [500, "canceling statement due to statement timeout", ["drain", "part 1", "refresh", "heartbeat"]]);
    }
    {
      // production until its sitting: neither 0112 nor 0109, the six views of before and no sweep entry
      drainScript = [DRAIN_ABSENT];
      answer = { body: VIEWS };
      const r = await call();
      eq("a database with neither the drain nor the parts: 200, ok, heartbeat ok, one fall-back call", [r.status, r.body.ok, "error" in r.body, r.order, r.beats.map((b) => b.last_status)],
        [200, true, false, ["drain", "part 1", "refresh", "heartbeat"], ["ok"]]);
      eq("…the body is the one of before: the six entries, no parts key", [names(r.body), "parts" in r.body, r.body.completion_sweep_drain?.stopped], [VIEWS.map((v) => v.view), false, "absent"]);
    }
    {
      drainScript = [DRAIN_ABSENT];
      partScript = goodParts();
      const r = await call();
      eq("a drain not found beside parts that are: 500, red, the parts still called", [r.status, r.body.error, r.order, r.beats.map((b) => b.last_status)],
        [500, "completion_sweep: drain function not visible", ["drain", "part 1", "part 2", "part 3", "part 4", "heartbeat"], ["error"]]);
      drainScript = [DRAIN_TIMEOUT];
      partScript = { ...goodParts(), 4: PART_CANCELLED };
      const both = await call();
      eq("a part and the drain failed: both are named", both.body.error,
        "refresh part 4: 57014 canceling statement due to statement timeout; completion_sweep: canceling statement due to statement timeout");
    }
    {
      drainScript = Array.from({ length: REPORT_DRAIN_MAX_CALLS }, () => drainAnswer("time", 70));
      partScript = goodParts();
      const r = await call();
      console.log(`  measured: the longest run (${REPORT_DRAIN_MAX_CALLS} drain calls, four parts) makes ${r.count} subrequests`);
      eq("the request count, measured, is held to 13", [r.count <= 13, r.status], [true, 200]);
    }

    console.log("\n(vi) a slow run");
    {
      const timed = (names: string[], times: number[]) => ({ body: names.map((v, i) => ({ ...view(v), ms: times[i] })) });
      drainScript = [];
      partScript = { ...goodParts(), 1: timed(PART_VIEWS[1], [1000, 874]), 3: timed(PART_VIEWS[3], [900.4, 900.3, 74.3]) };
      const r = await call();
      eq("a part whose entries add up to 1,875 ms: 200, ok, named in slow; 1,874 ms is not", [r.status, r.body.ok, r.body.slow, "error" in r.body], [200, true, [{ step: "part 3", ms: 1875 }], false]);
      eq("…the heartbeat reads ok, with slow in its detail", r.beats.map((b) => [b.last_status, b.last_detail?.slow]), [["ok", [{ step: "part 3", ms: 1875 }]]]);
      partScript = { ...goodParts(), 2: PART_CANCELLED, 3: timed(PART_VIEWS[3], [3000, 0, 0]) };
      const both = await call();
      eq("slow and cancelled: red, and no slow", [both.status, both.beats.map((b) => b.last_status), "slow" in both.body], [500, ["error"], false]);
      partScript = null;
      answer = { body: VIEWS };
      singleCallMs = 1500;
      const single = await call();
      eq("a single call of 1,500 ms: 200, heartbeat ok, named in slow", [single.status, single.beats.map((b) => b.last_status), (single.body.slow as { step: string; ms: number }[])?.map((s) => [s.step, s.ms >= 1500])],
        [200, ["ok"], [["single call", true]]]);
      singleCallMs = 0;
      eq("a quick one has no slow", "slow" in (await call()).body, false);
      const check = /last_status\s+text[^\n]*check \(last_status in \(([^)]*)\)\)/.exec(fs.readFileSync(path.resolve(__dirname, "../../supabase/migrations/0050_ops_heartbeats.sql"), "utf8"));
      const allowed = (check?.[1] ?? "").split(",").map((s) => s.trim().replace(/'/g, ""));
      eq("every heartbeat of this file has a last_status the table takes", [[...statuses].sort(), [...statuses].filter((s) => !allowed.includes(s))], [["error", "ok"], []]);
    }
    eq("every request the route made was stubbed", unmatched, []);
  } finally {
    globalThis.fetch = realFetch;
    Date.now = realNow;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
