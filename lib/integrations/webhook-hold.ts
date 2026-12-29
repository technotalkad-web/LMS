/**
 * Completion webhook timing (ADR 0015 steps 2, 5 and 6; ADR 0024 step 31):
 * the pure decision the two routes that store a result take after each batch
 * of statements and each SCORM commit, the sweep
 * that runs as a step of /api/cron/gamification-refresh, and the Attention
 * Center summary of held rows. They live in one file so that the sweep and
 * the provider share one definition of "held".
 *
 * The rule (ADR 0015 step 1). An AU `completed` that carries no result does
 * not fire the CRM `course_completed` message by itself. The message for an
 * official cmi5 or xAPI attempt fires when the attempt is complete and one of
 * three things is true in the request:
 *   - its pass/fail became known or changed in this request;
 *   - the statement that completed it carried `result.success` (plain xAPI's
 *     course-level `passed`/`failed` with `result.completion: true`);
 *   - a `terminated` was processed in this batch while the latch
 *     (`completion_webhook_at`) was strictly null before the request.
 * Otherwise the completion is held: no message, no latch. A later request
 * that meets the rule releases it, or the sweep does once it is
 * WEBHOOK_HOLD_MINUTES old. So a scored module fires within seconds, an
 * unscored cmi5 module at the session's exit, and an unscored plain-xAPI
 * module from the sweep. A SCORM commit carries its result, or never will, so
 * its route always says the completing statement carried one: a SCORM
 * completion fires at once, and is held only when its writer call or its
 * message failed.
 *
 * The re-fire (ADR 0015 step 4). When an attempt becomes passed after a
 * message that said `passed: false` (a fail then a pass, or a pass after a
 * message sent without a result), one second message follows, always
 * `passed: true`, through a compare-and-set on the latch. So at most two
 * messages go out per official attempt; nothing else is re-sent.
 *
 * decideCompletionWebhook applies its rules in this order and no other:
 * (a) not official, or not complete after the request: none; (b) the re-fire;
 * (b') already fired: none; (c) fire; (d) hold. In (c) the latch is tested
 * with `=== null`, never `!x`: `undefined` means the route could not read the
 * column (a database without 0082), and then the `terminated` branch must stay
 * inert, because the fire function falls through to firing when its latch
 * update answers a missing column and would fire on every later `terminated`
 * of an unscored module.
 *
 * The start date. WEBHOOK_HOLD_SWEEP_FROM bounds the sweep and the provider
 * from below: rows completed before it were handled under the old rule and
 * are never touched, whatever their latch (the CRM reconciles them through
 * learner-summary). The rule (ADR 0015 step 5): the UTC date this record's
 * build first reaches staging; one value for both environments; never moved
 * after the build is live anywhere. The placeholder is replaced once,
 * in the last commit before the merge, with the UTC date of the owner's
 * staging deploy, and corrected before the merge if that deploy slips. Until
 * that commit the constant holds the UTC date on which it was first written.
 * A unit test refuses a date in the future, which would hide every held row
 * from the sweep and the provider alike.
 *
 * What is held (ADR 0024 step 31). On a database with 0107 the selection is
 * every manifest type's complete row with a null latch, no terminal marker
 * (`webhook_skip_reason`), and the completion writer's stamp
 * (`side_effects_at`). Two exclusions:
 *   - SCORM 1.2 rows completed before SCORM_LATCH_FROM (note F1 of ADR 0024).
 *     Before the SCORM commit route joined the latch (ADR 0024 step 28) it
 *     sent `course_completed` inline and left the latch null, so without this
 *     bound the sweep would send each of those completions a second time. The
 *     constant is a
 *     PLACEHOLDER far in the future, which sweeps no SCORM row at all. The
 *     real value is written in the last commit before the merge that puts the
 *     latched route on staging: a UTC time after that deploy has finished;
 *     corrected before the merge if the deploy slips, never moved once live.
 *   - Previews. The writer never stamps one, but 0107's own backfill stamped
 *     every row already complete at the paste, previews included.
 * PostgREST cannot OR a parent column with an embedded one, so the bound makes
 * it two reads a page: cmi5 and xAPI from WEBHOOK_HOLD_SWEEP_FROM, scorm12 from
 * the later of the two constants, merged newest first and cut to the page.
 *
 * Without 0107 the first read of a run answers a missing-column error and the
 * run reads the selection as it was before: cmi5 and xAPI only, latch null, no
 * marker and no stamp named, one read a page.
 *
 * The terminal marker. A row the writer definitely calls not official gets
 * `webhook_skip_reason = 'not_official'` from the sweep, once, while its latch
 * and marker are both null, so it leaves the selection instead of filling
 * every run's scan. No answer (a failed or skipped writer call) writes nothing
 * and the row is retried. An official row outside the organisation's scope is
 * marked by the fire function. No marker is written without 0107.
 *
 * The caps. ADR 0015's 200 fires and 1,000 rows scanned per sweep run, and its
 * 200 counted rows within 1,000 scanned for the provider, are ceilings. Each
 * cap is at most its ceiling, and lower when one run at the ceiling could not
 * finish inside one Workers request's subrequest budget. The measured costs
 * (tests/unit/webhook-hold-route.test.ts, under the fetch stub):
 *   classify, sweep     1  one call of the completion writer
 *   classify, provider  2  the attempt, official_attempt_in_context
 *   fire                8  an Individual message: row, settings, reference
 *                          code, organisation, member, profile, latch, POST;
 *                          9 for a path or journey message; 3 out of scope
 *                          (row, settings, marker)
 *   marker              1  a row that is not official
 *   page                2  the two reads above
 * and the rule, with the refresh RPC and the heartbeat as the 2, and the
 * completion sweep's drain (lib/ops/completion-sweep.ts) before the refresh:
 *   sweep:    2 + GAMIFICATION_DRAIN_MAX_CALLS
 *               + 2 * ceil(SWEEP_MAX_SCANNED / HELD_PAGE_SIZE)
 *               + SWEEP_MAX_SCANNED * 1 + SWEEP_MAX_FIRES * 9
 *               + (SWEEP_MAX_SCANNED - SWEEP_MAX_FIRES) * 1
 *               = 2 + 4 + 2 + 3 + 18 + 1 = 30  <= 0.8 * WORKERS_SUBREQUEST_BUDGET
 *   provider: 2 * ceil(HELD_MAX_SCANNED / HELD_PAGE_SIZE) + HELD_MAX_SCANNED * 2
 *               = 2 + 6 = 8                    <= 0.5 * WORKERS_SUBREQUEST_BUDGET
 * Without 0107 no classification answers, so nothing is fired: a run is one
 * failed read, one page and three failed classifications.
 * SWEEP_MAX_FIRES counts fire calls whatever they answer, because a call that
 * loses the latch has already made every subrequest but the POST. The
 * provider runs inside the admin page's request beside the other providers,
 * hence its half share: a bound on the provider, which leaves the page's other
 * subrequests to fit in what remains on their own count. These are the healthy
 * path's costs: postgrest-js retries a GET up to 3 more times on a network
 * error, 503 or 520, after 1, 2 and 4 seconds, and the rule does not count
 * that. A read past the limit fails, so its row is retried by the next run; a
 * latch taken exactly at the limit loses that row's message (the margin covers
 * the healthy path only). A run that stops at its caps leaves every row it did
 * not reach, and every row whose fire answered false before taking the
 * latch, with a null latch, so the next run resumes; the window has a fixed
 * start, so a starved schedule catches up.
 *
 * Why newest first. The selection is keyset-paged on (completed_at, id),
 * newest first. Complete rows that are never official keep a null latch for
 * good; with a scan cap below the population, such rows at the start of the
 * window could otherwise fill every run's scan and hide a held official row
 * behind them. Newest first puts recently held rows at the front. Each
 * request asks for min(pageSize, remaining scan) rows, so while the caps are
 * at or below HELD_PAGE_SIZE the first page is the whole scan and no cursor
 * is ever sent.
 *
 * The provider's summary carries `truncated`: when a bound stopped the scan,
 * `count` is a floor and `oldestCompletedAt` the oldest row seen, and the
 * item's title keeps step 6's shape. At count 0 there is no item, whatever
 * `truncated` says, so held rows behind the bound raise nothing that render.
 *
 * No next/* import and no runtime Supabase import, so unit tests load this
 * file. The fire and classify functions are injected. The sweep's classify is
 * the completion writer's retry form through sweepKindOf, because only the
 * writer holds the attempt number (ADR 0024 note N13); the Attention
 * collector's is classifyAttemptInContext, which never writes.
 */
import type { AttentionItem, AttentionPriority } from "@/lib/attention/types";
import { readWithContextFilter, withoutPreviews, type ContextFilterState } from "@/lib/scoring/context-read";
import { isMissingColumn, type PgError } from "@/lib/scoring/attempt-kind";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

// ---------------------------------------------------------------- the decision

/** A known result; null stands for the column's 'unknown'. */
export type HoldSuccess = "passed" | "failed" | null;

export type HoldInput = {
  /** The completion writer calls the attempt official, or the row is not complete yet. */
  official: boolean;
  /** The row before the batch or the commit; `webhookAt` is undefined when the column could not be read. */
  before: { complete: boolean; successStatus: HoldSuccess; webhookAt: string | null | undefined };
  /** The row after it. */
  after: { complete: boolean; successStatus: HoldSuccess };
  /** Over the batch's processed elements; a SCORM commit passes true and false. */
  batch: { completingStatementCarriedSuccess: boolean; terminated: boolean };
};

export type HoldDecision = "none" | "hold" | "fire" | "refire";

/** "passed" and "failed" as they are; anything else (the column's 'unknown' included) is null. */
export function normalizeSuccess(v: unknown): HoldSuccess {
  return v === "passed" || v === "failed" ? v : null;
}

/** ADR 0015 step 2. The rules run in this order; see the header. */
export function decideCompletionWebhook(input: HoldInput): HoldDecision {
  const { official, before, after, batch } = input;
  // (a)
  if (!official || !after.complete) return "none";
  // (b) became passed after a message that said not passed (step 4)
  if (
    before.complete &&
    before.successStatus !== "passed" &&
    after.successStatus === "passed" &&
    typeof before.webhookAt === "string"
  ) {
    return "refire";
  }
  // (b') already fired
  if (typeof before.webhookAt === "string") return "none";
  // (c) the three triggers; the latch test is strict (see the header)
  if (
    (after.successStatus !== null && after.successStatus !== before.successStatus) ||
    (batch.completingStatementCarriedSuccess && !before.complete) ||
    (batch.terminated && before.webhookAt === null)
  ) {
    return "fire";
  }
  // (d)
  return "hold";
}

// ---------------------------------------------------------------- the constants

/** N of ADR 0015 step 5: a held completion is swept once it is this old. */
export const WEBHOOK_HOLD_MINUTES = 15;

/** ADR 0015 step 6: the Attention Center raises held rows older than this. */
export const WEBHOOK_HOLD_ATTENTION_HOURS = 24;

/** ADR 0015 step 5: the start of the sweep's and the provider's window (see the header). */
export const WEBHOOK_HOLD_SWEEP_FROM = "2026-11-05T00:00:00.000Z";

/**
 * PLACEHOLDER, set before the merge (note F1 of ADR 0024; see the header): a
 * SCORM 1.2 row completed before this instant is never held, because the old
 * commit route sent its message without the latch. The far-future value is
 * the safe default: no SCORM 1.2 row is swept. Too early a value sends
 * messages twice; too late only loses the sweep's retry for a few rows.
 *
 * The commit that sets the real value changes, together:
 *   - the constant below;
 *   - the word PLACEHOLDER and its sentences, in this comment (this list
 *     too) and in the header above;
 *   - tests/unit/webhook-hold.test.ts: the literal and the name of the
 *     "PLACEHOLDER: the far-future literal" check, and the whole block of
 *     "the PLACEHOLDER sweeps no scorm12 row at all", which goes. Both turn
 *     red as soon as the value is real. The check that main must have a real
 *     value stays as it is.
 */
export const SCORM_LATCH_FROM = "9999-12-31T00:00:00.000Z";

/**
 * Subrequests one Workers request may make on production's Workers plan,
 * confirmed: the owner answered on 2026-11-04 that the Cloudflare account is on
 * Workers Free, and the plan belongs to the account, so production is on it.
 * Cloudflare's Workers limits page, read on 2026-11-04, documents 50 external
 * subrequests per invocation on Free and a default of 10,000 on Paid. If the
 * account's plan changes, this value is set to the new plan's limit and the
 * caps below are re-derived from the measured costs by the rule in the header.
 */
export const WORKERS_SUBREQUEST_BUDGET = 50;

/**
 * The per-run caps (ADR 0015's ceilings: 200 fires and 1,000 rows scanned per
 * sweep run; 200 counted rows within 1,000 scanned for the provider). The
 * values below satisfy the rule in the header at WORKERS_SUBREQUEST_BUDGET (the
 * sweep's sum is 30, under its 40; the provider's is 8, under its 25), with the
 * costs the unit test measures.
 */
export const SWEEP_MAX_FIRES = 2;
export const SWEEP_MAX_SCANNED = 3;
export const HELD_MAX_SCANNED = 3;
export const HELD_MAX_COUNT = 200;
export const HELD_PAGE_SIZE = 200;

// ---------------------------------------------------------------- the selection

export type HeldRow = { id: string; completed_at: string };
type HeldCursor = { completed_at: string; id: string };

function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  const m = (e as { message?: unknown } | null)?.message;
  return typeof m === "string" ? m : String(e);
}

/** A timestamptz as PostgREST answers it, as [whole seconds, microseconds]: Date.parse alone drops the microseconds the keyset compares. */
function instant(iso: string): [number, number] {
  const fraction = /\.(\d+)/.exec(iso)?.[1] ?? "";
  return [Math.floor(Date.parse(iso) / 1000), Number(fraction.padEnd(6, "0").slice(0, 6))];
}

/** Whether `a` comes before `b` in the selection's order: completed_at descending, then id descending. */
function isNewer(a: HeldRow, b: HeldRow): boolean {
  const [as, au] = instant(a.completed_at);
  const [bs, bu] = instant(b.completed_at);
  if (as !== bs) return as > bs;
  if (au !== bu) return au > bu;
  return a.id > b.id;
}

/** Two pages in the selection's order as one, cut to `limit` rows. */
function mergeNewestFirst(a: HeldRow[], b: HeldRow[], limit: number): HeldRow[] {
  const out: HeldRow[] = [];
  let i = 0;
  let j = 0;
  while (out.length < limit && (i < a.length || j < b.length)) {
    out.push(j >= b.length || (i < a.length && isNewer(a[i], b[j])) ? a[i++] : b[j++]);
  }
  return out;
}

const laterOf = (a: string, b: string) => (Date.parse(a) >= Date.parse(b) ? a : b);

/**
 * One page of held candidates, newest first (ADR 0015 steps 5 and 6; ADR 0024
 * step 31): complete (completed or passed), not abandoned, latch null, no
 * terminal marker, stamped by the completion writer, not a Preview, completed
 * in [fromIso, olderThanIso), and for scorm12 not before SCORM_LATCH_FROM.
 * Two reads, one per type bound (the `!inner` embed lets the type bound filter
 * the parent row), each in the page's order and at the page's size, merged and
 * cut, so the page is short only when both are exhausted. With `after`, the
 * keyset predicate goes in a second `or` parameter, which PostgREST ANDs with
 * the first. `opts.state` is the run's one decision whether the database has
 * 0107 (a fresh one when none is passed): without it a missing-column error is
 * answered once and the run reads today's selection, cmi5 and xAPI only. Any
 * other error, a database without 0082 included (the latch column is named),
 * answers no rows and the error.
 */
export async function heldWebhookPage(
  svc: AnyClient,
  opts: {
    /** completed_at < this */
    olderThanIso: string;
    /** The provider's restriction to one organisation. */
    orgId?: string;
    /** The keyset cursor: the last row of the previous page. */
    after?: HeldCursor | null;
    /** Default HELD_PAGE_SIZE. */
    pageSize?: number;
    /** Default WEBHOOK_HOLD_SWEEP_FROM; passed only by the read-only staging probe. It never lowers the scorm12 bound. */
    fromIso?: string;
    /** The run's decision whether the 0107 filters apply; a fresh one when absent. */
    state?: ContextFilterState;
  }
): Promise<{ rows: HeldRow[]; error: string | null }> {
  try {
    const state = opts.state ?? { applies: null };
    const pageSize = opts.pageSize ?? HELD_PAGE_SIZE;
    const fromIso = opts.fromIso ?? WEBHOOK_HOLD_SWEEP_FROM;
    const bounds = [
      { types: ["cmi5", "xapi"], fromIso },
      { types: ["scorm12"], fromIso: laterOf(fromIso, SCORM_LATCH_FROM) },
    ];
    let page: HeldRow[] = [];
    for (const bound of bounds) {
      // Without 0107 there is no marker to tell a sent SCORM row from a held one.
      if (state.applies === false && bound.types.includes("scorm12")) break;
      const { data, error } = await readWithContextFilter(state, async (apply): Promise<{ data: unknown; error: PgError }> => {
        let q = withoutPreviews(
          svc
            .from("course_attempts")
            .select("id, completed_at, course_versions!inner(manifest_type)")
            .or("completion_status.eq.completed,success_status.eq.passed")
            .neq("status", "abandoned")
            .is("completion_webhook_at", null)
            .lt("completed_at", opts.olderThanIso)
            .gte("completed_at", bound.fromIso)
            .in("course_versions.manifest_type", bound.types),
          apply
        );
        if (apply) q = q.is("webhook_skip_reason", null).not("side_effects_at", "is", null);
        if (opts.orgId) q = q.eq("organization_id", opts.orgId);
        const c = opts.after;
        if (c) {
          q = q.or(`completed_at.lt."${c.completed_at}",and(completed_at.eq."${c.completed_at}",id.lt."${c.id}")`);
        }
        const res: { data: unknown; error: PgError } = await q
          .order("completed_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(pageSize);
        // 0107 adds the three filtered columns together, and the database may
        // name any of them first: the one fallback knows 0107 by context_kind.
        const no0107 =
          state.applies === null && (isMissingColumn(res.error, "webhook_skip_reason") || isMissingColumn(res.error, "side_effects_at"));
        return no0107 ? { data: null, error: { code: "42703", message: "context_kind" } } : res;
      });
      if (error) return { rows: [], error: errorText(error) };
      const rows = ((data ?? []) as Array<{ id: string; completed_at: string }>).map((r) => ({
        id: r.id,
        completed_at: r.completed_at,
      }));
      page = mergeNewestFirst(page, rows, pageSize);
    }
    return { rows: page, error: null };
  } catch (e) {
    return { rows: [], error: errorText(e) };
  }
}

// ---------------------------------------------------------------- the sweep

/** A sound classification of one held row; null where there is none (retried, never marked). */
export type SweepKind = { official: boolean; attemptNumber: number | null } | null;

export type SweepDeps = {
  /** fireCompletionWebhookForAttempt: true = this call took the latch and dispatched. */
  fire: (attemptId: string, attemptNumber: number | null) => Promise<boolean>;
  /** The completion writer's retry form through sweepKindOf. `official: false` is terminal: the sweep marks the row. */
  classify: (svc: AnyClient, attemptId: string) => Promise<SweepKind>;
  now?: () => Date;
};

/**
 * The completion writer's answer as the sweep reads it (ADR 0024 step 28; the
 * shape of recordLearningActivity's answer): only an answered call says
 * official or not. A failed call and a skipped row (no attempt, a preview, a
 * revision visit, abandoned) are null, so no marker is written from them.
 */
export function sweepKindOf(
  answer: { kind: "answered"; official: boolean; attemptNumber: number | null } | { kind: "skipped" } | { kind: "failed" }
): SweepKind {
  return answer.kind === "answered" ? { official: answer.official, attemptNumber: answer.attemptNumber } : null;
}

/** Attempt ids and a count only. */
export type SweepResult = { scanned: number; fired: string[]; skipped: string[]; unfired: string[]; error?: string };

/** Defaults: HELD_PAGE_SIZE, and the sweep's or the provider's caps. `maxFires` means nothing to the provider. */
export type SweepOpts = { pageSize?: number; maxFires?: number; maxScanned?: number };

/**
 * The terminal marker of a held row that is not official (ADR 0024 step 31),
 * written once: only while no message was sent and no other marker stands, so
 * a row another caller latched or marked meanwhile is left as it is. A failed
 * write leaves the row to the next run.
 */
async function markNotOfficial(svc: AnyClient, attemptId: string): Promise<void> {
  try {
    const { error } = await svc
      .from("course_attempts")
      .update({ webhook_skip_reason: "not_official" })
      .eq("id", attemptId)
      .is("webhook_skip_reason", null)
      .is("completion_webhook_at", null);
    if (error) console.warn("[integrations] not_official marker failed:", attemptId, error.code);
  } catch {
    console.warn("[integrations] not_official marker failed:", attemptId);
  }
}

/**
 * ADR 0015 step 5: fire the held official rows older than WEBHOOK_HOLD_MINUTES.
 * Each request asks for min(pageSize, maxScanned - scanned) rows; the run stops
 * after `maxFires` fire calls (fired plus unfired), after `maxScanned` rows
 * scanned, at a short page, or at a page error (nothing more is fired). Each
 * row is re-classified: official with an attempt number → fire (fired on true,
 * unfired on false or a throw; a row the fire function finds out of scope
 * answers false and is marked there); not official → skipped, and marked
 * `not_official` so no later run selects it (ADR 0024 step 31); no
 * classification, a classification that throws, or official with no number →
 * skipped, no marker, retried next run. One log line per run, ids and counts
 * only. One decision whether the database has 0107 serves the run's pages, and
 * without 0107 no marker is written.
 */
export async function sweepHeldWebhooks(svc: AnyClient, deps: SweepDeps, opts?: SweepOpts): Promise<SweepResult> {
  const pageSize = opts?.pageSize ?? HELD_PAGE_SIZE;
  const maxFires = opts?.maxFires ?? SWEEP_MAX_FIRES;
  const maxScanned = opts?.maxScanned ?? SWEEP_MAX_SCANNED;
  const now = deps.now ? deps.now() : new Date();
  const olderThanIso = new Date(now.getTime() - WEBHOOK_HOLD_MINUTES * 60_000).toISOString();
  const result: SweepResult = { scanned: 0, fired: [], skipped: [], unfired: [] };
  const state: ContextFilterState = { applies: null };
  let calls = 0;
  let after: HeldCursor | null = null;
  while (result.scanned < maxScanned && calls < maxFires) {
    const want = Math.min(pageSize, maxScanned - result.scanned);
    const page = await heldWebhookPage(svc, { olderThanIso, after, pageSize: want, state });
    if (page.error !== null) {
      result.error = page.error;
      break;
    }
    const rows = page.rows.slice(0, want);
    for (const row of rows) {
      if (calls >= maxFires) break;
      result.scanned++;
      let kind: SweepKind = null;
      try {
        kind = await deps.classify(svc, row.id);
      } catch {
        kind = null;
      }
      if (!kind?.official || kind.attemptNumber === null) {
        result.skipped.push(row.id);
        // Terminal, so only on a definite answer: the writer numbers every complete row.
        if (kind?.official === false && kind.attemptNumber !== null && state.applies === true) await markNotOfficial(svc, row.id);
        continue;
      }
      calls++;
      let took = false;
      try {
        took = (await deps.fire(row.id, kind.attemptNumber)) === true;
      } catch {
        took = false;
      }
      (took ? result.fired : result.unfired).push(row.id);
    }
    if (calls >= maxFires || rows.length < want) break;
    const last = rows[rows.length - 1];
    after = { completed_at: last.completed_at, id: last.id };
  }
  console.warn(
    JSON.stringify({
      event: "webhook_sweep",
      scanned: result.scanned,
      fired: result.fired,
      skipped: result.skipped,
      unfired: result.unfired,
    })
  );
  return result;
}

// ---------------------------------------------------------------- the provider

type HeldSummary = { count: number; oldestCompletedAt: string | null; truncated: boolean; error: string | null };

/**
 * ADR 0015 step 6: the held official rows of one organisation older than
 * WEBHOOK_HOLD_ATTENTION_HOURS. Pages the shared selection newest first, each
 * request asking for min(pageSize, maxScanned - scanned) rows, keeps the rows
 * classify answers official for, and counts up to HELD_MAX_COUNT of them
 * within `maxScanned` rows scanned. `truncated` is true when either bound
 * stopped the scan (the count is then a floor). Any error answers count 0,
 * not truncated, and the error. One decision whether the database has 0107
 * serves the scan's pages, as in the sweep. It never writes: `classify` is a
 * read-only one, and a row that is not official gets no marker here.
 */
export async function heldWebhookSummary(
  svc: AnyClient,
  orgId: string,
  deps: { classify: (svc: AnyClient, attemptId: string) => Promise<{ official: boolean } | null>; now?: () => Date },
  opts?: SweepOpts
): Promise<HeldSummary> {
  const pageSize = opts?.pageSize ?? HELD_PAGE_SIZE;
  const maxScanned = opts?.maxScanned ?? HELD_MAX_SCANNED;
  const now = deps.now ? deps.now() : new Date();
  const olderThanIso = new Date(now.getTime() - WEBHOOK_HOLD_ATTENTION_HOURS * 3_600_000).toISOString();
  let scanned = 0;
  let count = 0;
  let oldest: string | null = null;
  let after: HeldCursor | null = null;
  const state: ContextFilterState = { applies: null };
  try {
    for (;;) {
      if (count >= HELD_MAX_COUNT || scanned >= maxScanned) {
        return { count, oldestCompletedAt: oldest, truncated: true, error: null };
      }
      const want = Math.min(pageSize, maxScanned - scanned);
      const page = await heldWebhookPage(svc, { olderThanIso, orgId, after, pageSize: want, state });
      if (page.error !== null) return { count: 0, oldestCompletedAt: null, truncated: false, error: page.error };
      const rows = page.rows.slice(0, want);
      let i = 0;
      for (; i < rows.length && count < HELD_MAX_COUNT; i++) {
        const row = rows[i];
        scanned++;
        const kind = await deps.classify(svc, row.id);
        if (kind?.official) {
          count++;
          if (oldest === null || Date.parse(row.completed_at) < Date.parse(oldest)) oldest = row.completed_at;
        }
      }
      // The count bound stopped the scan inside this page.
      if (i < rows.length) return { count, oldestCompletedAt: oldest, truncated: true, error: null };
      // A short page: the population ended.
      if (rows.length < want) return { count, oldestCompletedAt: oldest, truncated: false, error: null };
      const last = rows[rows.length - 1];
      after = { completed_at: last.completed_at, id: last.id };
    }
  } catch (e) {
    return { count: 0, oldestCompletedAt: null, truncated: false, error: errorText(e) };
  }
}

/** The one Attention item for a summary, in the shape of collect.ts's overdue item; null when nothing is held. */
export function heldWebhookItem(args: {
  count: number;
  oldestCompletedAt: string | null;
  orgSlug: string;
  priority: AttentionPriority;
}): AttentionItem | null {
  const { count, oldestCompletedAt, orgSlug, priority } = args;
  if (count <= 0) return null;
  return {
    // The count in the key, so the item re-surfaces when the population changes after a dismissal.
    key: `held-webhooks:all:${count}`,
    type: "held-webhooks",
    priority,
    title: `${count} completion webhook${count === 1 ? "" : "s"} held`,
    who: null,
    context: "Completions whose CRM webhook has not fired after 24 hours",
    occurredAt: oldestCompletedAt ?? new Date().toISOString(),
    actionLabel: "Review learners",
    href: `/${orgSlug}/reports`,
    inline: null,
    dismissible: true,
  };
}
