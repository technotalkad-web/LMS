/**
 * The tenant mail waiting list (migration 0118: the table mail_outbox and
 * its three functions mail_outbox_claim, mail_outbox_finish and
 * mail_outbox_summary). Mail to many people is put on the list in one or a
 * few inserts and sent a few at a time, only through the organisation's own
 * SMTP, by the same run that sends every tenant mail (smtp-state.ts).
 *
 * Putting mail on the list (queueMail):
 *   - the queue-time gate decides each mail first. Not queued ("refused",
 *     with the gate's class): the settings or the organisation could not be
 *     read, the organisation is deleted, the master or the event's pause is
 *     on, or the settings are incomplete; the caller sends those through the
 *     run, which writes their rows as it always has. Queued: an organisation
 *     that is ready, failing, or stopped by its daily limit; the mail waits;
 *   - size: every row is measured in bytes of UTF-8 as it is sent (an
 *     override shared by several rows is measured once and counted for each
 *     row); a row above QUEUE_ROW_MAX_BYTES, and every mail once the
 *     request's QUEUE_REQUEST_MAX_BYTES is met, is "left" with one fixed log
 *     line (mail_queue_capped, ids and numbers only); each insert holds at
 *     most QUEUE_INSERT_MAX_ROWS rows and QUEUE_INSERT_MAX_BYTES bytes;
 *   - each insert skips a key already on the list and asks back only the id
 *     and the key of what it wrote. A batch key that does not come back was
 *     not written ("queue_unwritable"); an attempt or notice key that does
 *     not come back was already there ("duplicate");
 *   - the first insert that finds no table answers "missing", and the caller
 *     sends as it would without the list. Any other failed insert (the
 *     platform's call limit included, which also stops the run): what
 *     landed stays queued, that insert's rows and every later one's read
 *     "queue_unwritable", no later insert is tried, and one fixed log line
 *     carries the organisation's id, the error's code and the counts.
 *
 * Sending from the list (drainOrg for the scheduled call and the
 * administrator's page; drainWithRun for one claim inside the request that
 * queued): each claim takes up to four of one organisation's oldest waiting
 * rows; the people still counting as members are read again (countingAmong);
 * the rows go through runMail's gate and shape on the organisation's run,
 * whatever the run read when it opened (the run's first send alone, then the
 * rest); one mail_outbox_finish call ends the claim with every row's outcome
 * and the log rows to write, so each mail is logged once. A claim is made
 * only with room for itself, the members read, a template, its sends and
 * their group tails (claimRoomCalls), and the calls counted are the calls
 * made. A scheduled call holds an organisation that is not ready for
 * HOLD_MINUTES (the finish applies it), so other organisations are served;
 * the page and the request's own claim never hold.
 *
 * Nothing here sends platform mail, and no address, subject or text is
 * logged: the log lines carry ids, codes and numbers.
 */
import { createClient as createServiceClient, type SupabaseClient } from "@supabase/supabase-js";
import { isCallLimitMessage } from "@/lib/email/smtp-function";
import { isMissingRelation, isSchemaMissing } from "@/lib/scoring/attempt-kind";
import { countingAmong } from "@/lib/auth/org-membership";
import type { CronErrorCounts, CronErrorWord } from "@/lib/ops/health-status";
import { isQueueEvent, type QueueEvent } from "./routing";
import { DEFAULT_TEMPLATES } from "./templates";
import { substitute } from "./placeholders";
import { buildLogRow, renderAndDispatch, storedContext, type SendArgs } from "./send";
import {
  MAIL_CALL_COSTS,
  claimSize,
  claimRoomCalls,
  gateSend,
  hasRoom,
  noteCallLimit,
  openRun,
  runMail,
  runReading,
  settingsComplete,
  spendCalls,
  type MailBudget,
  type MailRun,
  type NotAttemptedClass,
  type RunItemResult,
  type RunMailIO,
} from "./smtp-state";
import type { NotificationContext } from "./types";

type Env = Record<string, string | undefined>;

/* ------------------------------------------------------------------ numbers */

/** One row's serialised size, at most (bytes of UTF-8, after JSON's escaping). */
export const QUEUE_ROW_MAX_BYTES = 32_768;
/** One insert's rows, at most. */
export const QUEUE_INSERT_MAX_ROWS = 500;
/** One insert's bytes, at most. */
export const QUEUE_INSERT_MAX_BYTES = 262_144;
/** What one request or one scheduled call may queue in all its inserts, at most. */
export const QUEUE_REQUEST_MAX_BYTES = 524_288;
/** How long a scheduled call holds an organisation that is not ready. */
export const HOLD_MINUTES = 30;
/** How long a claim holds its rows: mail_outbox_claim's lock. */
export const CLAIM_LOCK_MS = 5 * 60_000;
/** A row still waiting this long after it was queued expires unsent (the table's default). */
export const MAIL_LIFE_MS = 24 * 3_600_000;

/** The fixed error of a mail the waiting list did not take. */
export const QUEUE_UNWRITABLE = "queue_unwritable";
/** The fixed error of the log row of a waiting row this build cannot read as mail (a newer build queued it). */
export const QUEUE_UNREADABLE = "queue_unreadable";
/** The text of a mail past the request's size limit or room. */
export const QUEUE_LEFT_TEXT = "Left: the request had no room to queue this mail.";
/** The text of a mail left because the platform refused the request's outbound calls. */
const CALL_LIMIT_LEFT_TEXT = "Left: the request met the platform's limit on outbound calls.";
/** The text of a claimed mail whose recipient no longer counts as a member. */
export const NOT_MEMBER_TEXT = "Not sent: the person no longer counts as a member of the organisation.";

/** The fixed log line of a request that queued less than it was given, for size. */
export const QUEUE_CAPPED_EVENT = "mail_queue_capped";
/** The fixed log line of mail the waiting list did not take. */
export const QUEUE_UNWRITABLE_EVENT = "mail_queue_unwritable";
/** The fixed log line of a handed-back claim whose finishing call failed twice. */
export const RETRY_UNWRITTEN_EVENT = "mail_outbox_retry_unwritten";
/** The fixed log line of a finishing call that failed. */
export const FINISH_FAILED_EVENT = "mail_outbox_finish_failed";
/** The fixed log line of a claim that failed. */
export const CLAIM_FAILED_EVENT = "mail_outbox_claim_failed";

/* ------------------------------------------------------------------ keys */

/** A new batch id: the mail one action queues. */
export function newBatchId(): string {
  return crypto.randomUUID();
}

/** The key of one recipient's mail of a batch. */
export function batchKey(batchId: string, userId: string): string {
  return `batch:${batchId}:${userId}`;
}

/** The key of a completion mail made from an attempt: one for each event and course or path. */
export function attemptKey(attemptId: string, event: "asset_completion" | "path_completion", courseOrPathId: string): string {
  return `attempt:${attemptId}:${event}:${courseOrPathId}`;
}

/** The key of a completion mail made from a completion notice. */
export function noticeKey(noticeId: string): string {
  return `notice:${noticeId}`;
}

const KEY_FORMS = /^(batch|attempt|notice):\S+$/;

/* ------------------------------------------------------------- putting mail on */

/** One mail for the waiting list: what the render needs, and its key. */
export type OutboxMail = {
  event: QueueEvent;
  to: { user_id: string; email: string };
  context: NotificationContext;
  override?: SendArgs["override"];
  key: string;
};

export type QueueResult =
  | { status: "queued"; id: string }
  | { status: "duplicate" }
  | { status: "left"; error: string }
  | { status: typeof QUEUE_UNWRITABLE; error: string }
  | { status: "refused"; cls: NotAttemptedClass; error: string };

/** "missing": no waiting list on this database, nothing written; send as without it. Otherwise one result for each mail, in order. */
export type QueueAnswer = { kind: "missing" } | { kind: "answered"; results: QueueResult[] };

/** The bytes queued so far by each request or scheduled call (its budget), toward QUEUE_REQUEST_MAX_BYTES. */
const queuedBytes = new WeakMap<MailBudget, number>();
/** An override's serialised size, measured once for every row that shares it. */
const overrideBytes = new WeakMap<object, number>();
const encoder = new TextEncoder();
const utf8Bytes = (s: string) => encoder.encode(s).length;

function countError(errors: CronErrorCounts, word: CronErrorWord): void {
  errors[word] = (errors[word] ?? 0) + 1;
}

function errorText(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as { message?: unknown }).message ?? "");
  return String(e ?? "");
}

/**
 * Whether the queue-time gate refuses this mail, and why: in gateSend's order
 * but only the reasons that are not "wait". A run that met the platform's
 * call limit writes nothing more, so its mail is left.
 */
function queueGate(run: MailRun, event: QueueEvent): { refuse: true; cls: NotAttemptedClass; error: string } | { left: true } | null {
  const g = gateSend(run, event);
  if (g.attempt) return null;
  if (g.cls === "settings_unreadable" || g.cls === "not_configured" || g.cls === "paused") return { refuse: true, cls: g.cls, error: g.error };
  if (g.cls === "left") return { left: true };
  // not_ready (failing) and daily_limit wait on the list.
  return null;
}

/** Each mail checked before anything is read or written: a queue event, a recipient, a key, no credential. */
function checkMail(m: OutboxMail): void {
  if (!isQueueEvent(m.event)) throw new TypeError("queueMail: this event never waits on the waiting list");
  if (!m.to || typeof m.to.user_id !== "string" || !m.to.user_id || typeof m.to.email !== "string" || !m.to.email) {
    throw new TypeError("queueMail: a mail names its recipient's user id and address");
  }
  if (typeof m.key !== "string" || !KEY_FORMS.test(m.key)) throw new TypeError("queueMail: a mail's key is a batch, attempt or notice key");
  const ctx = (m.context ?? {}) as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(ctx, "password") || Object.prototype.hasOwnProperty.call(ctx, "otp_code")) {
    throw new TypeError("queueMail: a credential never waits on the waiting list");
  }
}

type OutboxRow = {
  organization_id: string;
  event_type: QueueEvent;
  to_user_id: string;
  to_address: string;
  payload: { context: NotificationContext; override?: SendArgs["override"]; log: { subject: string; context: Record<string, string> } };
  dedupe_key: string;
  batch_id: string | null;
};

/** The row of one mail: the render's whole context, a given text, and what is logged if it ends unsent (the default subject, or the given one). */
function rowOf(run: MailRun, m: OutboxMail, batchId: string | null): OutboxRow {
  const logContext = storedContext(m.context ?? {});
  const subject = substitute(m.override?.subject ?? DEFAULT_TEMPLATES[m.event]?.subject ?? "", { org_name: run.orgName, ...logContext });
  return {
    organization_id: run.organizationId,
    event_type: m.event,
    to_user_id: m.to.user_id,
    to_address: m.to.email,
    payload: { context: m.context ?? {}, ...(m.override ? { override: m.override } : {}), log: { subject, context: logContext } },
    dedupe_key: m.key,
    batch_id: batchId,
  };
}

/** A row's size as the insert sends it; a shared override is serialised once. */
function rowBytes(row: OutboxRow): number {
  const override = row.payload.override;
  if (!override) return utf8Bytes(JSON.stringify(row));
  let o = overrideBytes.get(override);
  if (o === undefined) {
    o = utf8Bytes(JSON.stringify(override));
    overrideBytes.set(override, o);
  }
  // The row with its override as null, less the four bytes of "null", plus the override.
  return utf8Bytes(JSON.stringify({ ...row, payload: { ...row.payload, override: null } })) - 4 + o;
}

/**
 * Put mail on the waiting list for the run's organisation. Throws a
 * TypeError, before any call, for a mail whose event never waits, that names
 * no recipient or key, or whose context holds a password or a code. Every
 * insert is charged to the run's budget. Never throws otherwise.
 */
export async function queueMail(run: MailRun, mails: readonly OutboxMail[], opts: { batchId?: string } = {}): Promise<QueueAnswer> {
  for (const m of mails) checkMail(m);
  const batchId = opts.batchId ?? null;
  const results: QueueResult[] = new Array(mails.length);
  const seen = new Set<string>();
  const pending: Array<{ k: number; row: OutboxRow; bytes: number }> = [];
  let used = queuedBytes.get(run.budget) ?? 0;
  let capped = false;
  let sizeLeft = 0;
  mails.forEach((m, k) => {
    const gate = queueGate(run, m.event);
    if (gate && "refuse" in gate) {
      results[k] = { status: "refused", cls: gate.cls, error: gate.error };
      return;
    }
    if (gate) {
      results[k] = { status: "left", error: CALL_LIMIT_LEFT_TEXT };
      return;
    }
    // The same key twice in one call is one mail.
    if (seen.has(m.key)) {
      results[k] = { status: "duplicate" };
      return;
    }
    seen.add(m.key);
    const row = rowOf(run, m, batchId);
    const bytes = rowBytes(row);
    if (bytes > QUEUE_ROW_MAX_BYTES || capped || used + bytes > QUEUE_REQUEST_MAX_BYTES) {
      if (bytes <= QUEUE_ROW_MAX_BYTES) capped = true;
      results[k] = { status: "left", error: QUEUE_LEFT_TEXT };
      sizeLeft++;
      return;
    }
    used += bytes;
    pending.push({ k, row, bytes });
  });

  // Inserts of at most QUEUE_INSERT_MAX_ROWS rows and QUEUE_INSERT_MAX_BYTES bytes.
  const inserts: Array<typeof pending> = [];
  let cur: typeof pending = [];
  let curBytes = 0;
  for (const p of pending) {
    if (cur.length > 0 && (cur.length >= QUEUE_INSERT_MAX_ROWS || curBytes + p.bytes > QUEUE_INSERT_MAX_BYTES)) {
      inserts.push(cur);
      cur = [];
      curBytes = 0;
    }
    cur.push(p);
    curBytes += p.bytes;
  }
  if (cur.length > 0) inserts.push(cur);

  let queued = 0;
  let queuedRowBytes = 0;
  let unwritable = 0;
  let unwritableCode: string | null = null;
  let stopped: { status: "left"; error: string } | { status: typeof QUEUE_UNWRITABLE; error: string } | null = null;
  for (const [n, part] of inserts.entries()) {
    if (!stopped && (run.callLimited || !hasRoom(run.budget, MAIL_CALL_COSTS.enqueue))) {
      stopped = run.callLimited ? { status: "left", error: CALL_LIMIT_LEFT_TEXT } : { status: "left", error: QUEUE_LEFT_TEXT };
    }
    if (stopped) {
      for (const p of part) results[p.k] = stopped;
      if (stopped.status === QUEUE_UNWRITABLE) unwritable += part.length;
      continue;
    }
    spendCalls(run.budget, MAIL_CALL_COSTS.enqueue);
    let data: unknown = null;
    let error: { code?: string | null; message?: string | null } | null = null;
    try {
      const answer = await run.db
        .from("mail_outbox")
        .upsert(
          part.map((p) => p.row),
          { onConflict: "organization_id,dedupe_key", ignoreDuplicates: true }
        )
        .select("id, dedupe_key");
      data = answer.data;
      error = answer.error;
    } catch (e) {
      error = { code: "thrown", message: errorText(e) };
    }
    if (error) {
      if (n === 0 && isMissingRelation(error, "mail_outbox")) return { kind: "missing" };
      // The platform's call limit is the run's own stop (noteCallLimit counts it); any other error is the list's.
      if (isCallLimitMessage(error.message)) noteCallLimit(run, "queue");
      else countError(run.errors, "queue");
      unwritableCode = isCallLimitMessage(error.message) ? "call_limit" : String(error.code ?? "unknown");
      stopped = { status: QUEUE_UNWRITABLE, error: QUEUE_UNWRITABLE };
      unwritable += part.length;
      for (const p of part) results[p.k] = stopped;
      continue;
    }
    const back = new Map<string, string>();
    for (const r of Array.isArray(data) ? (data as Array<{ id?: unknown; dedupe_key?: unknown }>) : []) {
      if (typeof r.dedupe_key === "string" && typeof r.id === "string") back.set(r.dedupe_key, r.id);
    }
    for (const p of part) {
      const id = back.get(p.row.dedupe_key);
      if (id) {
        results[p.k] = { status: "queued", id };
        queued++;
        queuedRowBytes += p.bytes;
      } else if (p.row.dedupe_key.startsWith("batch:")) {
        // A batch's key is new: one that does not come back was not written.
        results[p.k] = { status: QUEUE_UNWRITABLE, error: QUEUE_UNWRITABLE };
        unwritable++;
        unwritableCode = unwritableCode ?? "not_returned";
      } else {
        results[p.k] = { status: "duplicate" };
      }
    }
  }
  queuedBytes.set(run.budget, used);
  if (unwritable > 0) {
    console.warn(JSON.stringify({ event: QUEUE_UNWRITABLE_EVENT, org_id: run.organizationId, batch_id: batchId, code: unwritableCode ?? "unknown", queued, unwritable }));
  }
  if (sizeLeft > 0) {
    console.warn(JSON.stringify({ event: QUEUE_CAPPED_EVENT, org_id: run.organizationId, batch_id: batchId, queued, past_limit: sizeLeft, bytes: queuedRowBytes }));
  }
  return { kind: "answered", results };
}

/* ------------------------------------------------------------- one claim */

/** How a claimed row ended in this call: a finishing outcome, or "sending" when no finish was made. */
export type ClaimedOutcome = "sent" | "failed" | "unconfirmed" | "cancelled" | "retry" | "sending";

/** One claimed row: what the run decided for it (null when it never reached the run) and how it ended. */
export type ClaimedRow = {
  id: string;
  batchId: string | null;
  outcome: ClaimedOutcome;
  errorCode: string | null;
  result: RunItemResult | null;
};

type Claimed = {
  id: string;
  batchId: string | null;
  event: QueueEvent;
  args: SendArgs;
};

type FinishEntry = { id: string; outcome: Exclude<ClaimedOutcome, "sending">; error_code?: string; log?: { status: string; error: string | null; subject: string | null; context: unknown } };

/** Why a handed-back row came back: it decides the hold. */
type HandBack = "did_not_leave" | "not_ready" | "daily_limit" | "left" | "settings_unreadable" | "members_read" | "unreadable";

type ClaimReport = {
  rows: ClaimedRow[];
  sent: number;
  failed: number;
  retried: number;
  cancelled: number;
  /** Rows this claim ended (any outcome but retry), whether its finish landed or not. */
  ended: number;
  handedBack: HandBack[];
  held: boolean;
  /** The call goes no further: a read or the finish failed, the settings could not be read, or the call limit. */
  stop: boolean;
};

type ClaimAnswer =
  | { kind: "ok"; org: string | null; rows: Array<Record<string, unknown>>; workable: number; onHold: number; swept: { unconfirmed: number; expired: number } }
  | { kind: "missing" }
  | { kind: "failed" };

/** One mail_outbox_claim call, charged to the budget. */
async function claimRows(db: SupabaseClient, b: MailBudget, limit: number, org: string | null, errors: CronErrorCounts, onCallLimit: () => void): Promise<ClaimAnswer> {
  spendCalls(b, MAIL_CALL_COSTS.claim);
  try {
    const { data, error } = await db.rpc("mail_outbox_claim", { p_limit: limit, p_org: org });
    if (error) {
      if (isSchemaMissing(error)) return { kind: "missing" };
      if (isCallLimitMessage(error.message)) onCallLimit();
      else countError(errors, "queue");
      console.warn(JSON.stringify({ event: CLAIM_FAILED_EVENT, org_id: org, code: String(error.code ?? "unknown") }));
      return { kind: "failed" };
    }
    const a = (data ?? {}) as Record<string, unknown>;
    const swept = (a.swept ?? {}) as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    return {
      kind: "ok",
      org: typeof a.org === "string" ? a.org : null,
      rows: Array.isArray(a.rows) ? (a.rows as Array<Record<string, unknown>>) : [],
      workable: num(a.workable),
      onHold: num(a.on_hold),
      swept: { unconfirmed: num(swept.unconfirmed), expired: num(swept.expired) },
    };
  } catch (e) {
    if (isCallLimitMessage(errorText(e))) onCallLimit();
    else countError(errors, "queue");
    console.warn(JSON.stringify({ event: CLAIM_FAILED_EVENT, org_id: org, code: "thrown" }));
    return { kind: "failed" };
  }
}

/** One mail_outbox_finish call, charged to the budget: true when it answered. */
async function finishCall(run: MailRun, entries: FinishEntry[], hold: boolean): Promise<boolean> {
  spendCalls(run.budget, 1);
  try {
    const { error } = await run.db.rpc("mail_outbox_finish", {
      p_results: entries,
      p_hold_org: hold ? run.organizationId : null,
      p_hold_minutes: hold ? HOLD_MINUTES : null,
    });
    if (error) {
      if (isCallLimitMessage(error.message)) noteCallLimit(run, "queue_finish");
      console.warn(JSON.stringify({ event: FINISH_FAILED_EVENT, org_id: run.organizationId, code: String(error.code ?? "unknown") }));
      return false;
    }
    return true;
  } catch (e) {
    if (isCallLimitMessage(errorText(e))) noteCallLimit(run, "queue_finish");
    console.warn(JSON.stringify({ event: FINISH_FAILED_EVENT, org_id: run.organizationId, code: "thrown" }));
    return false;
  }
}

/** A claimed row as the run sends it; null when it cannot be read as a mail of the list. */
function claimedOf(run: MailRun, raw: Record<string, unknown>): Claimed | null {
  const id = typeof raw.id === "string" ? raw.id : null;
  if (!id) return null;
  const payload = raw.payload as { context?: unknown; override?: unknown } | null;
  const event = raw.event_type;
  const userId = raw.to_user_id;
  const address = raw.to_address;
  if (!isQueueEvent(event) || typeof userId !== "string" || typeof address !== "string" || !address || !payload || typeof payload !== "object") return null;
  const context = payload.context && typeof payload.context === "object" ? (payload.context as NotificationContext) : {};
  const override = payload.override && typeof payload.override === "object" ? (payload.override as SendArgs["override"]) : undefined;
  return {
    id,
    batchId: typeof raw.batch_id === "string" ? raw.batch_id : null,
    event,
    args: { organizationId: run.organizationId, event, to: { user_id: userId, email: address }, context, ...(override ? { override } : {}) },
  };
}

/** The drain's IO: the render from the row, and a log writer that makes no call (the finish writes the rows). */
function drainIO(run: MailRun, logs: Map<Claimed, Record<string, unknown>>, counter: { writeLogs: number }): RunMailIO<Claimed> {
  return {
    eventOf: (c) => c.event,
    recipientOf: (c) => c.args.to.user_id ?? null,
    attempt: (c) => renderAndDispatch(run, c.args),
    writeLog: async (entries) => {
      counter.writeLogs++;
      for (const e of entries) logs.set(e.item, await buildLogRow(run, e.item.args, e.result));
      return true;
    },
    // A mail the daily limit stops goes back to waiting, with no row.
    rowForDailyLimit: false,
    needsTemplate: (c) => !c.args.override,
    firstAlone: "run",
  };
}

/** The organisation's routine mail has met its daily line (every event of the list is routine mail). */
const routineLineMet = (run: MailRun) => Boolean(run.limit && run.sent24h + run.sentInRun >= run.limit.routineStop);

/** What the finish does with each of the run's results, and why a handed-back row came back. */
function outcomeOf(r: RunItemResult): { outcome: Exclude<ClaimedOutcome, "sending">; errorCode: string | null; log: boolean; back?: HandBack } {
  if (r.status === "sent") return { outcome: "sent", errorCode: null, log: true };
  if (r.status === "failed") {
    if (r.cls === "rejected") return { outcome: "failed", errorCode: r.cls, log: true };
    // It may have left: never sent again.
    if (r.cls === "timeout" || r.cls === "unknown") return { outcome: "unconfirmed", errorCode: r.cls, log: true };
    // auth, quota, unreachable: it did not leave, so it waits again.
    return { outcome: "retry", errorCode: null, log: false, back: "did_not_leave" };
  }
  switch (r.cls) {
    case "paused":
      return { outcome: "cancelled", errorCode: "paused", log: true };
    case "not_configured":
      return { outcome: "cancelled", errorCode: "not_configured", log: true };
    case "not_ready":
      return { outcome: "retry", errorCode: null, log: false, back: "not_ready" };
    case "daily_limit":
      return { outcome: "retry", errorCode: null, log: false, back: "daily_limit" };
    case "settings_unreadable":
      return { outcome: "retry", errorCode: null, log: false, back: "settings_unreadable" };
    default:
      return { outcome: "retry", errorCode: null, log: false, back: "left" };
  }
}

/** The finish's log entry from the run's row: its status, error, subject and stored context, never its address. */
function finishLog(row: Record<string, unknown>): FinishEntry["log"] {
  return {
    status: row.status === "sent" ? "sent" : "failed",
    error: typeof row.error === "string" ? row.error : null,
    subject: typeof row.subject === "string" ? row.subject : null,
    context: row.context ?? null,
  };
}

/**
 * Send one claim's rows on the run and end them with one finish. `hold`:
 * a scheduled call, which may hold the organisation (decided here, from
 * `endedBefore`, the rows of this organisation the call ended before).
 */
async function sendClaim(run: MailRun, raws: Array<Record<string, unknown>>, mode: { hold: boolean; endedBefore: number }): Promise<ClaimReport> {
  const report: ClaimReport = { rows: [], sent: 0, failed: 0, retried: 0, cancelled: 0, ended: 0, handedBack: [], held: false, stop: false };
  const entries: FinishEntry[] = [];
  const byId = new Map<string, ClaimedRow>();
  const add = (row: ClaimedRow, entry: FinishEntry | null, back?: HandBack) => {
    report.rows.push(row);
    byId.set(row.id, row);
    if (entry) entries.push(entry);
    if (back) report.handedBack.push(back);
  };
  const attemptedBefore = run.report.attempted;

  const items: Claimed[] = [];
  for (const raw of raws) {
    const c = claimedOf(run, raw);
    if (c) items.push(c);
    else if (typeof raw.id === "string") {
      // A row this code cannot send (an event it does not know, or no values): it ends, unsent, with one failed
      // log row (queue_unreadable) under the subject it was queued with, and counts as cancelled.
      const log = (raw.payload as { log?: { subject?: unknown } } | null)?.log;
      const subject = log && typeof log === "object" && typeof log.subject === "string" ? log.subject : null;
      add(
        { id: raw.id, batchId: typeof raw.batch_id === "string" ? raw.batch_id : null, outcome: "cancelled", errorCode: "unreadable", result: null },
        { id: raw.id, outcome: "cancelled", error_code: "unreadable", log: { status: "failed", error: QUEUE_UNREADABLE, subject, context: null } }
      );
      report.cancelled++;
    }
  }

  // Whether each person still counts, for the rows the run could attempt now.
  let toRun = items;
  const needMembers = items.filter((c) => gateSend(run, c.event).attempt);
  if (needMembers.length > 0) {
    const gate = () => {
      // Room for the read and the finish after it.
      if (!hasRoom(run.budget, MAIL_CALL_COSTS.membersRead + 1)) return false;
      spendCalls(run.budget, MAIL_CALL_COSTS.membersRead);
      return true;
    };
    const counted = await countingAmong(run.db, { id: run.organizationId, deleted_at: run.deleted ? "deleted" : null }, needMembers.map((c) => c.args.to.user_id!), gate);
    if (counted === "unreadable" || counted === "no_room") {
      if (counted === "unreadable") countError(run.errors, "members_read");
      for (const c of items) add({ id: c.id, batchId: c.batchId, outcome: "retry", errorCode: null, result: null }, { id: c.id, outcome: "retry" }, counted === "unreadable" ? "members_read" : "left");
      report.retried = items.length;
      report.stop = true;
      toRun = [];
    } else {
      const counts = new Set(needMembers.map((c) => c.id));
      toRun = items.filter((c) => !counts.has(c.id) || counted.has(c.args.to.user_id!));
      for (const c of items) {
        if (counts.has(c.id) && !counted.has(c.args.to.user_id!)) {
          add({ id: c.id, batchId: c.batchId, outcome: "cancelled", errorCode: "not_member", result: null }, { id: c.id, outcome: "cancelled", error_code: "not_member" });
          report.cancelled++;
        }
      }
    }
  }

  if (toRun.length > 0) {
    const logs = new Map<Claimed, Record<string, unknown>>();
    const counter = { writeLogs: 0 };
    const results = await runMail(run, toRun, drainIO(run, logs, counter));
    // The log writer made no call: give back what runMail charged for it (the finish is charged on its own).
    spendCalls(run.budget, -MAIL_CALL_COSTS.logInsert * counter.writeLogs);
    toRun.forEach((c, k) => {
      const r = results[k];
      const o = outcomeOf(r);
      const log = o.log ? logs.get(c) : undefined;
      const entry: FinishEntry = { id: c.id, outcome: o.outcome, ...(o.errorCode ? { error_code: o.errorCode } : {}), ...(log ? { log: finishLog(log) } : {}) };
      add({ id: c.id, batchId: c.batchId, outcome: o.outcome, errorCode: o.errorCode, result: r }, entry, o.back);
      if (o.outcome === "sent") report.sent++;
      else if (o.outcome === "failed" || o.outcome === "unconfirmed") report.failed++;
      else if (o.outcome === "cancelled") report.cancelled++;
      else report.retried++;
      if (o.back === "settings_unreadable") report.stop = true;
    });
  }
  report.ended = report.rows.filter((r) => r.outcome !== "retry").length;

  // The platform refused the run's calls: no finish can be made. The rows stay sending; the next claim ends them unconfirmed.
  if (run.callLimited) {
    for (const row of report.rows) row.outcome = "sending";
    report.stop = true;
    return report;
  }

  // The hold, for a scheduled call only.
  if (mode.hold) {
    // Not ready after its probe: the run stopped, or it still reads failing after a send of this claim.
    const notReady = run.stopped || (runReading(run) === "failing" && run.report.attempted > attemptedBefore);
    const limitStopped = report.handedBack.includes("daily_limit") || run.report.routineStopped || routineLineMet(run);
    const nothingEnded = mode.endedBefore + report.ended === 0 && report.handedBack.length > 0 && report.handedBack.every((b) => b === "did_not_leave" || b === "not_ready");
    report.held = notReady || limitStopped || nothingEnded;
  }

  const retryOnly = report.ended === 0 && run.report.attempted === attemptedBefore;
  let finished = await finishCall(run, entries, report.held);
  if (!finished && retryOnly && !run.callLimited && hasRoom(run.budget, 1)) {
    // Nothing was sent: the hand-back is tried once more at once.
    finished = await finishCall(run, entries, report.held);
  }
  if (!finished) {
    countError(run.errors, "queue");
    if (retryOnly) console.warn(JSON.stringify({ event: RETRY_UNWRITTEN_EVENT, org_id: run.organizationId, count: entries.length }));
    for (const row of report.rows) row.outcome = "sending";
    report.held = false;
    report.stop = true;
  }
  return report;
}

/* ------------------------------------------------------------- draining */

/** Whether the run's next send goes alone: it has attempted nothing, or its probe is open. */
const firstAloneAhead = (run: MailRun) => run.report.attempted === 0 || run.probeOpen;

/**
 * One claim of up to four of the run's own organisation's oldest waiting
 * rows, sent on the caller's run: the request that queued them. No alert and
 * no hold. The claim is made whatever the run read when it opened (a run
 * stopped by its daily limit hands its rows back, and marks the alert as the
 * run marks it), and only with room for it (claimRoomCalls). `claimed` is
 * false with no room, after the platform's call limit, or with no list on
 * this database; `rows` are the claimed rows as they ended.
 */
export async function drainWithRun(run: MailRun): Promise<{ claimed: boolean; rows: ClaimedRow[] }> {
  if (run.callLimited) return { claimed: false, rows: [] };
  const n = claimSize(run.budget, firstAloneAhead(run));
  if (n === 0) return { claimed: false, rows: [] };
  const answer = await claimRows(run.db, run.budget, n, run.organizationId, run.errors, () => noteCallLimit(run, "queue_claim"));
  if (answer.kind !== "ok" || answer.rows.length === 0) return { claimed: answer.kind === "ok", rows: [] };
  const report = await sendClaim(run, answer.rows, { hold: false, endedBefore: 0 });
  return { claimed: true, rows: report.rows };
}

/** Why the page's organisation cannot send now; null when it can. */
export type NotReadyWord = "failing" | "daily_limit" | "not_configured" | "paused" | "unreadable";

function notReadyOf(run: MailRun): NotReadyWord | null {
  if (run.settings === "unreadable" || run.orgUnreadable) return "unreadable";
  if (run.deleted || !settingsComplete(run.settings)) return "not_configured";
  if (run.settings?.email_paused) return "paused";
  if (run.stopped || runReading(run) === "failing") return "failing";
  if (routineLineMet(run)) return "daily_limit";
  return null;
}

/** What one drain call did: numbers and flags, and each claimed row's end. No address. */
export type DrainReport = {
  /** No waiting list on this database: nothing was claimed. */
  no0118: boolean;
  /** A run this call opened read no tenant_mail_status (no 0114): it sent by the fallback. */
  no0114: boolean;
  claims: number;
  /** Rows claimed. */
  due: number;
  sent: number;
  /** Rows the sends ended failed or unconfirmed. */
  failed: number;
  /** Rows handed back to waiting. */
  retried: number;
  cancelled: number;
  /** Organisations this call put on hold. */
  held: number;
  /** The call ended or held any row. */
  progress: boolean;
  /**
   * Waiting rows any scheduled claim could take, as the last claim read them, with the rows handed back after it that were not held; null with no claim answered.
   * After a call whose last act put an organisation on hold with no claim after it, `left` still counts that organisation's waiting rows and
   * `onHold` does not yet: `left` is then an upper bound, and the next call's numbers are exact.
   */
  left: number | null;
  /** Waiting rows on hold, as the last claim read them; null with no claim answered. */
  onHold: number | null;
  /** Rows the claims' sweeps ended. */
  swept: { unconfirmed: number; expired: number };
  errors: CronErrorCounts;
  /** The page's organisation: why it cannot send now (null when it can, and for a scheduled call). */
  notReady: NotReadyWord | null;
  /** Each organisation's run that was opened, by id. */
  orgs: string[];
  rows: ClaimedRow[];
};

function mergeErrors(into: CronErrorCounts, from: CronErrorCounts): void {
  for (const [word, n] of Object.entries(from) as Array<[CronErrorWord, number | undefined]>) {
    if (n) into[word] = (into[word] ?? 0) + n;
  }
}

function svc(): SupabaseClient {
  return createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
}

/**
 * Send waiting mail, claim after claim, within the budget.
 *   - "scheduled": the organisation whose oldest waiting row (not on hold)
 *     is oldest, claim by claim; a run for each organisation it meets, all
 *     on the call's one budget. An organisation that is not ready after its
 *     probe, whose daily limit has stopped routine mail, or of which the
 *     call ended no row while every row came back for a failure that did
 *     not leave or for not_ready, is held for HOLD_MINUTES, and the next
 *     claim serves another. Rows handed back only for want of room never
 *     hold.
 *   - "page": the organisation named, its rows oldest first, on hold or not;
 *     it writes no hold.
 * Every claim's rows pass through runMail's gate. The call stops after a
 * claim that ended none of its rows (unless that claim held its
 * organisation), when a read or a finish failed, at the platform's call
 * limit, when no room is left for a claim of one, or when nothing waits. A
 * database without the list answers no0118. Sends no alert. Never throws.
 */
export async function drainOrg(opts: {
  mode: "scheduled" | "page";
  organizationId?: string;
  budget: MailBudget;
  db?: SupabaseClient;
  env?: Env;
  now?: () => number;
}): Promise<DrainReport> {
  const b = opts.budget;
  const db = opts.db ?? svc();
  const report: DrainReport = {
    no0118: false, no0114: false, claims: 0, due: 0, sent: 0, failed: 0, retried: 0, cancelled: 0, held: 0, progress: false,
    left: null, onHold: null, swept: { unconfirmed: 0, expired: 0 }, errors: {}, notReady: null, orgs: [], rows: [],
  };
  const runs = new Map<string, MailRun>();
  const endedByOrg = new Map<string, number>();
  const open = async (orgId: string) => {
    let run = runs.get(orgId);
    if (!run) {
      run = await openRun({ organizationId: orgId, budget: b, db, env: opts.env, now: opts.now });
      runs.set(orgId, run);
      report.orgs.push(orgId);
    }
    return run;
  };
  let callLimited = false;
  const onCallLimit = (run: MailRun | null) => () => {
    callLimited = true;
    if (run) noteCallLimit(run, "queue_claim");
    else countError(report.errors, "call_limit");
  };

  const page = opts.mode === "page";
  if (page && !opts.organizationId) throw new TypeError("drainOrg: the page's drain names its organisation");
  const pageRun = page ? await open(opts.organizationId!) : null;
  let last: MailRun | null = pageRun;

  for (;;) {
    if (callLimited || [...runs.values()].some((r) => r.callLimited)) break;
    // A scheduled claim may land on an organisation with no run yet: its opening is kept too.
    const n = last ? claimSize(b, firstAloneAhead(last)) : claimSize(b, true, MAIL_CALL_COSTS.open);
    if (n === 0) break;
    const answer = await claimRows(db, b, n, page ? opts.organizationId! : null, pageRun?.errors ?? report.errors, onCallLimit(pageRun));
    if (answer.kind === "missing") {
      report.no0118 = true;
      break;
    }
    if (answer.kind === "failed") break;
    report.left = answer.workable;
    report.onHold = answer.onHold;
    report.swept.unconfirmed += answer.swept.unconfirmed;
    report.swept.expired += answer.swept.expired;
    if (answer.swept.unconfirmed + answer.swept.expired > 0) report.progress = true;
    if (answer.rows.length === 0 || !answer.org) break;
    report.claims++;
    report.due += answer.rows.length;
    let run = runs.get(answer.org) ?? null;
    if (!run) {
      // Room to open the run and send at least one of the rows; else they wait again at once.
      if (!hasRoom(b, MAIL_CALL_COSTS.open + claimRoomCalls(1, true) - MAIL_CALL_COSTS.claim)) {
        const back = answer.rows.filter((r) => typeof r.id === "string").map((r) => ({ id: r.id as string, outcome: "retry" as const }));
        const handBack = async (): Promise<"ok" | "failed" | "call_limit"> => {
          spendCalls(b, 1);
          try {
            const { error } = await db.rpc("mail_outbox_finish", { p_results: back, p_hold_org: null, p_hold_minutes: null });
            if (!error) return "ok";
            return isCallLimitMessage(error.message) ? "call_limit" : "failed";
          } catch (e) {
            return isCallLimitMessage(errorText(e)) ? "call_limit" : "failed";
          }
        };
        let handed = await handBack();
        // Nothing was sent: the hand-back is tried once more at once, as a claim's is.
        if (handed === "failed" && hasRoom(b, 1)) handed = await handBack();
        if (handed === "ok") {
          report.retried += back.length;
          report.left = (report.left ?? 0) + back.length;
        } else {
          // The rows stay sending, so they neither wait again nor count as left; the next claim ends them unconfirmed.
          if (handed === "call_limit") onCallLimit(null)();
          countError(report.errors, "queue");
          console.warn(JSON.stringify({ event: RETRY_UNWRITTEN_EVENT, org_id: answer.org, count: back.length }));
        }
        break;
      }
      run = await open(answer.org);
    }
    last = run;
    const report1 = await sendClaim(run, answer.rows, { hold: !page, endedBefore: endedByOrg.get(answer.org) ?? 0 });
    endedByOrg.set(answer.org, (endedByOrg.get(answer.org) ?? 0) + report1.ended);
    report.rows.push(...report1.rows);
    report.sent += report1.sent;
    report.failed += report1.failed;
    report.retried += report1.retried;
    report.cancelled += report1.cancelled;
    if (report1.held) report.held++;
    if (report1.ended > 0 || report1.held) report.progress = true;
    // Rows handed back and not held can be taken again.
    if (!report1.held) report.left = (report.left ?? 0) + report1.rows.filter((r) => r.outcome === "retry").length;
    if (report1.stop) break;
    if (report1.ended === 0 && !report1.held) break;
    if (page && (run.stopped || report1.handedBack.includes("daily_limit") || routineLineMet(run))) break;
  }

  for (const run of runs.values()) mergeErrors(report.errors, run.errors);
  report.no0114 = [...runs.values()].some((r) => r.no0114);
  if (pageRun) report.notReady = notReadyOf(pageRun);
  return report;
}

/* ------------------------------------------------------------- reading the numbers */

/** One organisation's waiting list, as mail_outbox_summary answers it. */
export type OutboxSummaryRow = {
  organization_id: string;
  /** Waiting and not on hold. */
  pending: number;
  on_hold: number;
  sending: number;
  oldest_pending_at: string | null;
  hold_ends_at: string | null;
  sent: number;
  failed: number;
  unconfirmed: number;
  expired: number;
  cancelled: number;
};

const count = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0);
const time = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);

function summaryRow(raw: Record<string, unknown>): OutboxSummaryRow {
  return {
    organization_id: String(raw.organization_id ?? ""),
    pending: count(raw.pending),
    on_hold: count(raw.on_hold),
    sending: count(raw.sending),
    oldest_pending_at: time(raw.oldest_pending_at),
    hold_ends_at: time(raw.hold_ends_at),
    sent: count(raw.sent),
    failed: count(raw.failed),
    unconfirmed: count(raw.unconfirmed),
    expired: count(raw.expired),
    cancelled: count(raw.cancelled),
  };
}

/**
 * The waiting list's numbers: one call of mail_outbox_summary, charged to
 * `budget` when given. One organisation's row (its finished counts over 24
 * hours), or every organisation's with rows. "missing" when the function is
 * not on this database (read by the error's code); any other failure is
 * "unreadable". Ids, times and numbers only. Never throws.
 */
export async function readOutboxSummary(db: SupabaseClient, organizationId: string | null, budget?: MailBudget): Promise<OutboxSummaryRow[] | "missing" | "unreadable"> {
  if (budget) spendCalls(budget, 1);
  try {
    const { data, error } = await db.rpc("mail_outbox_summary", { p_org: organizationId, p_batch: null });
    if (error) return isSchemaMissing(error) ? "missing" : "unreadable";
    if (!Array.isArray(data)) return "unreadable";
    return (data as Array<Record<string, unknown>>).map(summaryRow);
  } catch {
    return "unreadable";
  }
}

/** One batch's numbers: every row it queued, by how it stands now. */
export type OutboxBatchCounts = {
  total: number;
  sent: number;
  /** Ended failed. */
  failed: number;
  /** Ended unconfirmed: it may have been sent. */
  not_confirmed: number;
  /** Waiting, on hold, or being sent now. */
  waiting: number;
  /** Ended without a send: expired or cancelled. */
  not_sent: number;
};

/**
 * One batch of one organisation, as mail_outbox_summary counts it (the
 * organisation is always named, so no caller reads another's batch). One
 * call, charged to `budget` when given. "missing" without the function;
 * "unreadable" on any other failure. Never throws.
 */
export async function outboxBatchCounts(db: SupabaseClient, organizationId: string, batchId: string, budget?: MailBudget): Promise<OutboxBatchCounts | "missing" | "unreadable"> {
  if (budget) spendCalls(budget, 1);
  try {
    const { data, error } = await db.rpc("mail_outbox_summary", { p_org: organizationId, p_batch: batchId });
    if (error) return isSchemaMissing(error) ? "missing" : "unreadable";
    if (!Array.isArray(data) || data.length !== 1 || !data[0] || typeof data[0] !== "object") return "unreadable";
    const r = summaryRow(data[0] as Record<string, unknown>);
    const waiting = r.pending + r.on_hold + r.sending;
    const notSent = r.expired + r.cancelled;
    return {
      total: r.sent + r.failed + r.unconfirmed + waiting + notSent,
      sent: r.sent,
      failed: r.failed,
      not_confirmed: r.unconfirmed,
      waiting,
      not_sent: notSent,
    };
  } catch {
    return "unreadable";
  }
}
