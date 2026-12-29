import type { SupabaseClient } from "@supabase/supabase-js";
import type { WriterNotice } from "@/lib/attempts/learning-activity";
import { resolveEmailsStrict } from "@/lib/users/emails";
import { noticeKey, queueMail, type QueueAnswer } from "./outbox";
import { logNotQueued, sendNotification, type SendArgs, type SendResult } from "./send";
import { openRun, recordRecipientsUnreadable, type MailRun } from "./smtp-state";

/**
 * The completion mail, made from the completion writer's notices (ADR 0024
 * step 32, phase 3): one mail for each notice, the course's for an
 * Individual completion and the path's for a path's. A notice exists once
 * for a learner and a course, path or journey, and only the writer call that
 * claimed it returns it, so a retake, a revision visit, a Preview, a path
 * step or a second save gives no mail here: they have no notice.
 *
 * How each mail goes, on one run of the organisation's mail:
 *   - it is put on the tenant mail waiting list (migration 0118) under the
 *     key `notice:<notice id>`, a second latch: "queued", or "duplicate"
 *     when the key already waits. Nothing is sent here; the list's drain
 *     sends it and stamps the notice's sent_at;
 *   - the run's own gate refuses it (no SMTP set up, a pause, settings that
 *     could not be read): it goes through the run, which records its row and
 *     sends nothing ("not_sent");
 *   - the database has no waiting list, or the learner has no address, so
 *     the mail cannot wait: it goes through the run, and sent_at is stamped
 *     here, once, when the send succeeded ("sent", else "not_sent");
 *   - the list did not take it: nothing is sent, one log line with the
 *     attempt's id and a code, and one failed notification_log row
 *     ("not_queued").
 *
 * A failed read of the learner's address is not "no address"
 * (resolveEmailsStrict): nobody is mailed, the skip is recorded as every
 * sender records it (recordRecipientsUnreadable), and the mail is
 * "not_queued". The names have fallbacks, because no later run repeats this
 * mail: a mail with a plain word in place of a name is better than none.
 *
 * A journey's notice is "unsupported": its mail has no template yet. Nothing
 * is read or sent for it, and its claim stays unsent.
 *
 * Never throws: the learner's result is stored before this is called. No
 * log line names an address.
 *
 * Calls (tests/unit/completion-notices.test.ts measures them): 6 for one
 * queued mail when the caller gives the address (the organisation, the name,
 * the run's three reads, one insert), 7 when it is read here, 0 with nothing
 * to mail.
 */

/** What became of one notice's mail. */
export type NoticeOutcome = "queued" | "duplicate" | "sent" | "not_sent" | "not_queued" | "unsupported";

export type CompletionNoticesArgs = {
  /** The attempt whose result completed it, for the log line only. */
  attemptId: string;
  organizationId: string;
  userId: string;
  /** The learner's address as the session has it; null or "" when it has none. Leave it out to have it read here. */
  learnerEmail?: string | null;
  /** The attempt's score, 0 to 1, for the course's mail. */
  score: number | null;
  notices: readonly WriterNotice[];
  /** This site's origin (originFromRequest), "" when not known. */
  portalBase: string;
};

/** The fixed log line of a completion mail that was not queued: the attempt's id, a code and a count, never an address. */
export const COMPLETION_NOT_QUEUED_EVENT = "completion_mail_not_queued";
/** The fixed log line of a mail that was sent and whose notice could not be stamped. */
export const NOTICE_UNSTAMPED_EVENT = "completion_notice_unstamped";
/** The name recordRecipientsUnreadable knows this sender by. */
const SITE = "completion-notices";

/**
 * The mail's {Score} when there is no score. An empty value would leave the
 * token itself in the mail (substitute), so the line is blank instead.
 */
const NO_SCORE = " ";

type Mail = { notice: WriterNotice; name: string | null };

const mailable = (n: WriterNotice): boolean =>
  (n.productKind === "individual" && n.eventType === "asset_completion") || (n.productKind === "path" && n.eventType === "path_completion");

function logNotQueuedLine(attemptId: string, code: string, count: number): void {
  console.warn(JSON.stringify({ event: COMPLETION_NOT_QUEUED_EVENT, attempt_id: attemptId, code, count }));
}

/** A text column of one row, or null when it is empty, not there or could not be read: each has a fallback. */
async function textOf(read: PromiseLike<{ data: unknown; error: unknown }>, column: string): Promise<string | null> {
  try {
    const { data, error } = await read;
    const v = error ? null : (data as Record<string, unknown> | null)?.[column];
    return typeof v === "string" && v !== "" ? v : null;
  } catch {
    return null;
  }
}

/** The course's title, or the path's name. */
function nameOf(svc: SupabaseClient, n: WriterNotice): Promise<string | null> {
  return n.productKind === "path"
    ? textOf(svc.from("learning_paths").select("name").eq("id", n.instanceId).maybeSingle(), "name")
    : textOf(svc.from("courses").select("title").eq("id", n.instanceId).maybeSingle(), "title");
}

/** sent_at, once: as the waiting list's finishing call stamps it. A stamp that fails changes nothing for the learner. */
async function stampSent(svc: SupabaseClient, noticeId: string): Promise<void> {
  let code: string | null = null;
  try {
    const { error } = await svc.from("completion_notices").update({ sent_at: new Date().toISOString() }).eq("id", noticeId).is("sent_at", null);
    if (error) code = error.code || "unknown";
  } catch {
    code = "thrown";
  }
  if (code) console.warn(JSON.stringify({ event: NOTICE_UNSTAMPED_EVENT, notice_id: noticeId, code }));
}

/**
 * One mail on the run: queue it, or send it through the run where it cannot
 * wait. The event is named at each send call, as the routing scan requires.
 */
async function mailOne(
  svc: SupabaseClient,
  run: MailRun,
  args: CompletionNoticesArgs,
  mail: Mail,
  to: { user_id: string; email: string },
  portal: string
): Promise<NoticeOutcome> {
  const { notice, name } = mail;
  const organizationId = args.organizationId;
  const key = noticeKey(notice.id);
  const learnerName = to.email || "Learner";
  const learnerEmail = to.email || undefined;
  const courseContext = {
    learner_name: learnerName,
    learner_email: learnerEmail,
    course_name: name ?? "the course",
    org_name: run.orgName,
    score: typeof args.score === "number" ? `Final score: ${Math.round(args.score * 100)}%.` : NO_SCORE,
    portal_url: portal,
  };
  const pathContext = {
    learner_name: learnerName,
    learner_email: learnerEmail,
    org_name: run.orgName,
    portal_url: portal,
    direct_link: portal,
    path_name: name ?? "your learning path",
    path_id: notice.instanceId,
  };
  const isPath = notice.productKind === "path";
  const queue = (): Promise<QueueAnswer> =>
    isPath
      ? queueMail(run, [{ event: "path_completion", to, context: pathContext, key }])
      : queueMail(run, [{ event: "asset_completion", to, context: courseContext, key }]);
  const send = (): Promise<SendResult> =>
    isPath
      ? sendNotification({ organizationId, event: "path_completion", to, context: pathContext }, { run })
      : sendNotification({ organizationId, event: "asset_completion", to, context: courseContext }, { run });

  // A learner with no address cannot wait on the list.
  const answer = to.email ? await queue() : null;
  const q = answer?.kind === "answered" ? answer.results[0] : null;
  if (q?.status === "queued" || q?.status === "duplicate") return q.status;
  if (!q || q.status === "refused") {
    if ((await send()).status !== "sent") return "not_sent";
    await stampSent(svc, notice.id);
    return "sent";
  }
  logNotQueuedLine(args.attemptId, q.status, 1);
  const item: SendArgs = isPath
    ? { organizationId, event: "path_completion", to, context: pathContext }
    : { organizationId, event: "asset_completion", to, context: courseContext };
  await logNotQueued(run, [{ args: item, error: q.error }]);
  return "not_queued";
}

/**
 * Queue the completion mail of each notice (see the header). `svc` is a
 * service-role client. One outcome for each notice, in order. Never throws.
 */
export async function queueCompletionNotices(svc: SupabaseClient, args: CompletionNoticesArgs): Promise<NoticeOutcome[]> {
  const outcomes: NoticeOutcome[] = args.notices.map((n) => (mailable(n) ? "not_queued" : "unsupported"));
  const mine = args.notices.map((notice, k) => ({ notice, k })).filter(({ k }) => outcomes[k] !== "unsupported");
  if (mine.length === 0) return outcomes;

  let left = mine.length;
  try {
    const [slug, addresses, names] = await Promise.all([
      textOf(svc.from("organizations").select("slug").eq("id", args.organizationId).maybeSingle(), "slug"),
      args.learnerEmail === undefined ? resolveEmailsStrict(svc, [args.userId]) : new Map([[args.userId, args.learnerEmail ?? ""]]),
      Promise.all(mine.map(({ notice }) => nameOf(svc, notice))),
    ]);
    if (addresses === "unreadable") {
      logNotQueuedLine(args.attemptId, "address_unreadable", mine.length);
      await recordRecipientsUnreadable(SITE, args.organizationId);
      return outcomes;
    }
    const to = { user_id: args.userId, email: addresses.get(args.userId) ?? "" };
    // Without the organisation's slug the link is the site itself, which leads to sign-in.
    const portal = args.portalBase && slug ? `${args.portalBase}/${slug}/dashboard` : args.portalBase;
    const run = await openRun({ organizationId: args.organizationId, db: svc });
    for (const [i, { notice, k }] of mine.entries()) {
      outcomes[k] = await mailOne(svc, run, args, { notice, name: names[i] }, to, portal);
      left--;
    }
  } catch {
    // Everything called here answers its own errors; this is belt and braces.
    logNotQueuedLine(args.attemptId, "thrown", left);
  }
  return outcomes;
}
