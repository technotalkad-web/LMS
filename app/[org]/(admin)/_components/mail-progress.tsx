"use client";

import { useEffect, useRef, useState } from "react";
import type { MailOutcomeAnswer } from "@/lib/actions/types";

/**
 * The progress of one batch of mail on the organisation's waiting list
 * (lib/notifications/outbox.ts). An action that emails many people sends the
 * first few in its own request and leaves the rest waiting; this component,
 * mounted with the answer's `batch_id`, sends the rest from the page: it
 * calls POST /api/notifications/outbox/drain with the batch, and calls it
 * again after each answer, showing "Emailed n of m".
 *
 * It stops when the answer reads `done`; when it reads `not_ready` (the
 * organisation cannot send now) or `progress` false (the call sent and ended
 * nothing); after MAX_RUN_MS; on an answer that is not 200; or when the page
 * closes (the component unmounts and its call is aborted). Every stop but
 * `done` shows one fixed sentence, STOPPED_WORDS: the scheduled call sends
 * the rest, so nothing is lost when the page stops.
 *
 * A page that keeps the batch in its own state sets it with batchAfterAnswer
 * at every answer and marks it ended from `onEnd`: a later answer with no
 * batch then clears a line that has ended, and keeps one still sending.
 */

/** The page sends for at most ten minutes. */
export const MAX_RUN_MS = 10 * 60_000;
/** The one sentence of every stop but `done`. */
export const STOPPED_WORDS = "The rest go out automatically when the organisation's email is ready.";

/** A named batch's numbers, as the drain route answers them. */
export type BatchCounts = { total: number; sent: number; failed: number; not_confirmed: number; waiting: number; not_sent: number };
/** The drain route's answer, as the page reads it. */
export type DrainAnswer = { batch?: BatchCounts | null; not_ready?: string | null; progress?: boolean; done?: boolean };
export type ProgressStage = "sending" | "done" | "stopped";

/**
 * The page's loop, apart from React: `drain` makes one call (null when it
 * did not answer 200 with JSON) and is called again after each answer until
 * a stop; `show` gets each answer's numbers (null when the answer had none)
 * and the stage. Nothing is shown once `closed` reads true.
 */
export async function followBatch(opts: {
  drain: () => Promise<DrainAnswer | null>;
  show: (counts: BatchCounts | null, stage: ProgressStage) => void;
  closed: () => boolean;
  now?: () => number;
}): Promise<ProgressStage | "closed"> {
  const now = opts.now ?? Date.now;
  const deadline = now() + MAX_RUN_MS;
  for (;;) {
    const answer = await opts.drain();
    if (opts.closed()) return "closed";
    const counts = answer?.batch ?? null;
    if (answer?.done === true) {
      opts.show(counts, "done");
      return "done";
    }
    const stop = !answer || (answer.not_ready ?? null) !== null || answer.progress !== true || now() >= deadline;
    opts.show(counts, stop ? "stopped" : "sending");
    if (stop) return "stopped";
  }
}

/** One call of the drain for the batch; null when it did not answer 200 with JSON. */
async function drainOnce(orgSlug: string, batchId: string, signal: AbortSignal): Promise<DrainAnswer | null> {
  try {
    const res = await fetch("/api/notifications/outbox/drain", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ orgSlug, batchId }),
      signal,
    });
    if (!res.ok) return null;
    return (await res.json().catch(() => null)) as DrainAnswer | null;
  } catch {
    return null;
  }
}

/** What the administrator's drain answered (POST /api/notifications/outbox/drain, no batch named). */
export type DrainNow = { sent_now?: number; org_waiting?: number | null; not_ready?: string | null; progress?: boolean; done?: boolean };

/** Why the organisation could not send now, in words. */
export const NOT_READY_WORDS: Record<string, string> = {
  failing: "the SMTP server is failing",
  daily_limit: "your organisation reached its daily email limit",
  not_configured: "the SMTP settings are not complete",
  paused: "email is paused for this organisation",
  unreadable: "the settings could not be read",
};

/** The SMTP tab's words for one call of the drain with no batch: what it sent now, what still waits, and why it stopped. */
export function drainNowWords(a: DrainNow): string {
  const parts = [`Sent ${a.sent_now ?? 0} now.`];
  if (a.done) parts.push("Nothing is waiting.");
  else if (typeof a.org_waiting === "number") parts.push(`Still waiting: ${a.org_waiting}.`);
  if (!a.done && a.not_ready) parts.push(`Not sent now: ${NOT_READY_WORDS[a.not_ready] ?? "the organisation's email is not ready"}.`);
  if (!a.done) parts.push(STOPPED_WORDS);
  return parts.join(" ");
}

/**
 * The words for a batch's numbers: "Emailed n of m.", what did not go, and
 * apart from it what may still arrive (the action's own words for it).
 */
export function progressWords(c: BatchCounts): string {
  const parts = [`Emailed ${c.sent} of ${c.total}.`];
  const notEmailed = c.failed + c.not_sent;
  if (notEmailed > 0) parts.push(`Not emailed ${notEmailed}.`);
  if (c.not_confirmed > 0) parts.push(`Not confirmed ${c.not_confirmed}: the mail may still arrive.`);
  return parts.join(" ");
}

/** The batch a page's progress line shows, and whether its loop has ended (done or stopped). */
export type ShownBatch = { id: string; ended: boolean };

/** An action's answer's batch on the waiting list; null for no outcome, recipients that could not be read, or no batch. */
export function batchOfAnswer(o: MailOutcomeAnswer | null | undefined): string | null {
  return o && !o.recipients_unreadable && o.batch_id ? o.batch_id : null;
}

/**
 * The progress line after an answer: an answer with a batch shows that
 * batch; one with none clears a line that has ended and keeps a line still
 * sending (unmounting it would stop its loop), the same object, so the page
 * does not render it again.
 */
export function batchAfterAnswer(shown: ShownBatch | null, answered: string | null): ShownBatch | null {
  if (answered) return { id: answered, ended: false };
  return shown && !shown.ended ? shown : null;
}

/** `onEnd`: called once when the loop ends done or stopped (not when the page closes). */
export function MailProgress({ orgSlug, batchId, label = "Email", onEnd }: { orgSlug: string; batchId: string; label?: string; onEnd?: () => void }) {
  const [view, setView] = useState<{ counts: BatchCounts | null; stage: ProgressStage }>({ counts: null, stage: "sending" });
  // The latest onEnd, kept out of the loop's dependencies: a new callback at
  // each render of the page must not stop and start the loop again.
  const onEndRef = useRef(onEnd);
  useEffect(() => {
    onEndRef.current = onEnd;
  });

  useEffect(() => {
    const aborter = new AbortController();
    let closed = false;
    void followBatch({
      drain: () => drainOnce(orgSlug, batchId, aborter.signal),
      // An answer without numbers keeps the last ones shown.
      show: (counts, stage) => setView((v) => ({ counts: counts ?? v.counts, stage })),
      closed: () => closed,
    }).then((end) => {
      if (!closed && (end === "done" || end === "stopped")) onEndRef.current?.();
    });
    return () => {
      closed = true;
      aborter.abort();
    };
  }, [orgSlug, batchId]);

  return (
    <div role="status" data-testid="mail-progress" className="rounded-lg border border-line bg-paper p-3 text-sm text-ink">
      <span className="font-medium">{label}: </span>
      {view.counts ? progressWords(view.counts) : view.stage === "sending" ? "Sending the waiting email…" : null}
      {view.stage === "sending" && view.counts && <span className="text-muted"> Sending the rest…</span>}
      {view.stage === "stopped" && <span className="text-muted"> {STOPPED_WORDS}</span>}
    </div>
  );
}
