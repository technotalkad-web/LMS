import { NextRequest, NextResponse } from "next/server";
import { createClient as createServiceClient, type SupabaseClient } from "@supabase/supabase-js";
import { recordHeartbeat } from "@/lib/ops/heartbeat";
import { SLOW_STEPS_KEY, type SlowStep } from "@/lib/ops/health-status";
import {
  NO_FUNCTION,
  REPORT_DRAIN_MAX_CALLS,
  STALL_READS_RED,
  completionSweepFailure,
  drainCompletionSweep,
  type DrainRun,
} from "@/lib/ops/completion-sweep";

/**
 *   POST /api/cron/refresh-report-views
 *   header: x-cron-secret: <CRON_SECRET>
 *
 * Refreshes the materialized views that back the analytics & reporting
 * surfaces (#175). Runs nightly at 03:30 UTC, posted by
 * .github/workflows/cron.yml.
 *
 * The work is the database's: REFRESH MATERIALIZED VIEW CONCURRENTLY for
 * each view, with a per-view runtime + rowcount answer. CONCURRENTLY keeps
 * the views queryable during refresh — admins staring at the reports page
 * during 03:30 UTC see no blank screen.
 *
 * Four calls (ADR 0024, the note of 2026-12-30 "0109 after its first run on
 * Postgres 17", points 8 and 9). The Data API
 * cancels a statement at 8 s, and the whole refresh takes longer than that
 * at 60,000 attempts. So the route calls 0109's
 * public.refresh_report_views_part(p_part) for parts 1 to 4, in order, each a
 * statement of its own. Every rule that links two views is inside part 4, so
 * nothing is carried from one call to the next. A part that fails (a cancel,
 * 57014, among them) changes nothing: its views keep last night's rows. The
 * route records {part, ms, error} in `parts`, goes on with the next part,
 * and answers 500 with a heartbeat that reads "error". The body holds the
 * entries of the parts one after another under their index keys, as before,
 * and `total_ms` is the sum of the parts' times.
 *
 * A database without 0109 answers PGRST202 to part 1. Then, and only then,
 * the route calls public.refresh_report_views() once, as it did before, and
 * makes no part call after it, so this code can go live before the
 * migration. If that answer holds an entry of mv_journey_progress, which only
 * 0109 adds, the parts exist and the Data API does not see them: 500,
 * "refresh parts not visible". PGRST202 on part 2, 3 or 4 is an error of
 * that part.
 *
 * Each entry of an answer carries its own error, because one view that fails
 * does not stop the others. An entry with one ("not run" and
 * report_refresh_log among them) reads red as well, in the parts and in the
 * single call: 500, a heartbeat that reads "error", and the view named in
 * `error`. The views without an error are refreshed all the same.
 *
 * A good run that took long says so in `slow`, {step, ms} for each step past
 * its line, half of what the step is held to: SLOW_PART_MS for a part, by the
 * sum of its entries' times, and SLOW_SINGLE_CALL_MS for the single call, by
 * the time of the call. It is a warning: the answer stays 200 and the
 * heartbeat "ok", with `slow` in its detail (last_status takes only "ok" and
 * "error", migration 0050). Health reads "warn" from it (SLOW_STEPS_KEY). A
 * run that reads red has no `slow`.
 *
 * Subrequests: at most REPORT_DRAIN_MAX_CALLS (8) drain calls, four part
 * calls (or the first and the fall-back) and the heartbeat, 13.
 *
 * Manual trigger (admin debug): hit this endpoint with the CRON_SECRET
 * header any time. Useful when you\'ve just imported test data and
 * want the views updated immediately instead of waiting for the cron.
 *
 * Closes #176. See docs/roadmap/analytics-and-reporting.md §5 Phase 2a.
 */

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

/*
 * ADR 0024 step 81, with step 16, as the note of 2026-11-16 restates them
 * (items 4 and 5; lib/ops/completion-sweep.ts). Before the refresh the route
 * drains the completion sweep in calls of its own: up to
 * REPORT_DRAIN_MAX_CALLS (8) sequential calls of 0112's
 * sweep_completion_side_effects_timed(200, 5000), each its own statement and
 * commit; the daily backstop of the 15-minute gamification route. Its
 * summary is `completion_sweep_drain` in the body and the heartbeat (counts
 * and one word, no ids); a database without 0112 answers PGRST202, "no
 * drain". The refresh runs in every case; `total_ms` stays its time.
 *
 * From 0107 the function also runs the sweep itself (with a 1.5 s box from
 * 0112) and appends its entry last, {view: "completion_sweep", ms, rows,
 * error, sweep}. The sweep is the only retry of the fail-closed completion
 * writer, so a sweep that failed must not pass unseen: the route answers
 * 500 and the heartbeat reads "error" when a drain call answered an error,
 * when that entry carries its own error, when the drain read PGRST202 while
 * the entry's sweep carries `stopped` (0112 is there and the Data API does
 * not see its function), or when the drain stopped on two consecutive
 * stalled calls (the note's D-S4). A row that failed inside the sweep is
 * counted in `failed` and retried by the next run; it is not an error of the
 * refresh. The parts of 0109 run no sweep and answer no such entry: there the
 * drain is the sweep, and a drain that read PGRST202 while part 1 was found
 * reads red the same way (0109 needs 0112). A database without 0107 has no
 * such entry. The answer has no entry for Preview data: nothing
 * deletes it on a schedule (step 81).
 */
const PARTS = [1, 2, 3, 4] as const;
/** The matview only 0109 adds: its entry in the single call's answer proves the parts exist. */
const ONLY_0109 = "mv_journey_progress";

/** An answer without entries cannot say that a view was refreshed, so it never reads green. */
const UNEXPECTED_SHAPE = "answered an unexpected shape";

const SLOW_PART_MS = 1875;
const SLOW_SINGLE_CALL_MS = 1500;

/** The time the database spent on these entries: the sum of their own times. */
function entriesMs(entries: readonly unknown[]): number {
  return Math.round(entries.reduce<number>((sum, e) => sum + (Number((e as { ms?: unknown } | null)?.ms) || 0), 0));
}

type PartRun = { part: number; ms: number; error: string | null };
type RpcError = { code?: string; message: string };

/** A message up to its first double quote (Postgres quotes stored values there), at most 120 characters. */
function unquoted(message: string): string {
  return message.split('"')[0].trim().slice(0, 120);
}

/** The entries as the body and the heartbeat keep them: an entry's error is unquoted, whichever function wrote it. */
function keptEntries(entries: readonly unknown[]): unknown[] {
  return entries.map((entry) => {
    const error = (entry as { error?: unknown } | null)?.error;
    return error === null || error === undefined ? entry : { ...(entry as object), error: unquoted(String(error)) };
  });
}

/** An error as the parts keep it: its code and its message, unquoted. */
function partError(e: RpcError): string {
  return `${e.code ? `${e.code} ` : ""}${unquoted(e.message)}`;
}

/**
 * The entries that carry an error, as "<view>: <error>". The completion
 * sweep's entry is left out: completionSweepFailure reads it.
 */
function entryFailures(entries: readonly unknown[]): string[] {
  const failures: string[] = [];
  for (const entry of entries) {
    const e = (entry ?? {}) as { view?: unknown; error?: unknown };
    if (e.view === "completion_sweep" || e.error === null || e.error === undefined) continue;
    failures.push(`${String(e.view)}: ${unquoted(String(e.error))}`);
  }
  return failures;
}

function holdsView(data: unknown, view: string): boolean {
  return Array.isArray(data) && data.some((e) => (e as { view?: unknown } | null)?.view === view);
}

async function run() {
  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  // ADR 0024 step 16 (note of 2026-11-16): the drain first, in calls of its own.
  const sweepRun = await drainCompletionSweep(svc, REPORT_DRAIN_MAX_CALLS);
  const completion_sweep_drain = sweepRun.drain;

  const entries: unknown[] = [];
  const parts: PartRun[] = [];
  const slow: SlowStep[] = [];
  for (const part of PARTS) {
    const t0 = Date.now();
    const { data, error } = await svc.rpc("refresh_report_views_part", { p_part: part });
    const ms = Date.now() - t0;
    if (part === 1 && error?.code === NO_FUNCTION) return runInOneCall(svc, sweepRun);
    if (error) {
      parts.push({ part, ms, error: partError(error) });
    } else if (!Array.isArray(data) || data.length === 0) {
      parts.push({ part, ms, error: UNEXPECTED_SHAPE });
    } else {
      parts.push({ part, ms, error: null });
      entries.push(...keptEntries(data));
      const spent = entriesMs(data);
      if (spent >= SLOW_PART_MS) slow.push({ step: `part ${part}`, ms: spent });
    }
  }

  const failures = parts.filter((p) => p.error !== null).map((p) => `refresh part ${p.part}: ${p.error}`);
  failures.push(...entryFailures(entries));
  const sweepError = completionSweepFailure(sweepRun, entries, STALL_READS_RED, true);
  if (sweepError !== null) failures.push(`completion_sweep: ${unquoted(sweepError)}`);
  return {
    ok: failures.length === 0,
    total_ms: parts.reduce((sum, p) => sum + p.ms, 0),
    ...entries,
    parts,
    completion_sweep_drain,
    ...(failures.length > 0 ? { error: failures.join("; ") } : slow.length > 0 ? { [SLOW_STEPS_KEY]: slow } : {}),
  };
}

/** A database without 0109: the whole refresh in one call, its entries read by the same rule. */
async function runInOneCall(svc: SupabaseClient, sweepRun: DrainRun) {
  const completion_sweep_drain = sweepRun.drain;
  const t0 = Date.now();
  const { data, error } = await svc.rpc("refresh_report_views");
  const total_ms = Date.now() - t0;

  if (error) {
    return {
      ok: false,
      total_ms,
      error: unquoted(error.message),
      completion_sweep_drain,
    };
  }

  const entries: unknown[] = Array.isArray(data) ? keptEntries(data) : [];
  const failures: string[] = [];
  if (entries.length === 0) failures.push(`refresh: ${UNEXPECTED_SHAPE}`);
  if (holdsView(data, ONLY_0109)) failures.push("refresh parts not visible");
  failures.push(...entryFailures(entries));
  const sweepError = completionSweepFailure(sweepRun, data);
  if (sweepError !== null) failures.push(`completion_sweep: ${unquoted(sweepError)}`);
  return {
    ok: failures.length === 0,
    total_ms,
    ...entries,
    completion_sweep_drain,
    ...(failures.length > 0
      ? { error: failures.join("; ") }
      : total_ms >= SLOW_SINGLE_CALL_MS
        ? { [SLOW_STEPS_KEY]: [{ step: "single call", ms: total_ms }] satisfies SlowStep[] }
        : {}),
  };
}

export async function POST(request: NextRequest) {
  const secret = request.headers.get("x-cron-secret");
  if (!process.env.CRON_SECRET || secret !== process.env.CRON_SECRET) {
    return unauthorized();
  }
  const result = await run();
  await recordHeartbeat("refresh-report-views", result, result.ok);
  return NextResponse.json(result, {
    status: result.ok ? 200 : 500,
  });
}

// Cloudflare Workers cron triggers fire via the worker\'s scheduled
// handler. The same handler shape used by the other /api/cron/*
// routes (POST + GET reusing POST for manual curl convenience) is
// preserved here.
export const GET = POST;
