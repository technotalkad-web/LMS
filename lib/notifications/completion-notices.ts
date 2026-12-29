import type { SupabaseClient } from "@supabase/supabase-js";
import type { WriterNotice } from "@/lib/attempts/learning-activity";
import { resolveEmailsStrict } from "@/lib/users/emails";
import { noticeKey, queueMail, type OutboxMail } from "./outbox";
import { logNotQueued, sendMany, type SendArgs, type SendResult } from "./send";
import { ADMIN_REQUEST_OWN_CALLS, openRun, recordRecipientsUnreadable, requestBudget, spendCalls, unboundedBudget, type MailBudget, type MailRun } from "./smtp-state";
import type { NotificationContext } from "./types";

/**
 * The completion mail, made from completion notices (ADR 0024 step 32, phase
 * 3): one mail for each notice, the course's for an Individual completion,
 * the path's for a path's and the journey's for a journey enrolment's. A
 * notice exists once for a learner and a course, path or enrolment, and only
 * the call that claimed it returns it, so a retake, a revision visit, a
 * Preview, a path step, a journey day or a second save gives no mail here:
 * they have no notice. Nor has a journey that an administrator's publish
 * completed: the publish keeps its claim to itself (the owner's decision A20).
 *
 *   queueCompletionNotices()     one learner's notices, from the completion
 *                                writer's answer: the two routes that store
 *                                a result.
 *   queueCompletionNoticeList()  notices of many learners of ONE
 *                                organisation in one call, with no attempt
 *                                behind them if need be (an administrator's
 *                                action that completes a path for people).
 *                                The caller passes only people who count as
 *                                members; the list's drain checks it again.
 *
 * How each mail goes, on one run of the organisation's mail:
 *   - all are put on the tenant mail waiting list (migration 0118) together,
 *     each under the key `notice:<notice id>`, a second latch: "queued", or
 *     "duplicate" when the key already waits. Nothing is sent here; the
 *     list's drain sends them and stamps each notice's sent_at;
 *   - the run's own gate refuses it (no SMTP set up, a pause, settings that
 *     could not be read): it goes through the run, which records its row and
 *     sends nothing ("not_sent");
 *   - the database has no waiting list: it goes through the run, and sent_at
 *     is stamped here, once, when the send succeeded ("sent", else
 *     "not_sent");
 *   - the list did not take it: nothing is sent, one log line with the
 *     attempt's id, a code and how many, and one failed notification_log row
 *     each ("not_queued").
 * One learner's outcome never decides another's.
 *
 * A learner with no address cannot wait on the list. One learner's mail goes
 * through the run, which records the failure. In the list form nothing is
 * tried and each such learner gets one failed row (NO_ADDRESS, "not_sent"):
 * a send to nobody fails like a broken mail server, and three people's such
 * failures in a row would mark the organisation's SMTP as failing.
 *
 * A failed read of an address is not "no address" (resolveEmailsStrict):
 * nobody of that read is mailed, the skip is recorded as every sender
 * records it (recordRecipientsUnreadable), and the mail is "not_queued". The
 * list form reads addresses ADDRESS_CHUNK people at a time, and a read that
 * fails holds back its own people only. The names have fallbacks, because no
 * later run repeats this mail: a mail with a plain word in place of a name
 * is better than none.
 *
 * A notice whose event is not its product's own is "unsupported": nothing is
 * read or sent for it.
 *
 * Never throws: what completed is stored before this is called. No log line
 * names an address.
 *
 * Calls (tests/unit/completion-notices.test.ts measures them). One queued
 * mail: 6 when the caller gives the address (the organisation, the name, the
 * run's three reads, one insert), 7 when it is read here, 0 with nothing to
 * mail. The list form: the same 7 for 1 to ADDRESS_CHUNK learners of one
 * path or journey; one or two more for each further ADDRESS_CHUNK (their
 * addresses, and a journey's enrolments), and one for each further insert
 * (QUEUE_INSERT_MAX_BYTES of outbox.ts, about 350 mails).
 *
 * Too many for one call. The list form takes NOTICE_LIST_MAX learners, and
 * queueMail at most QUEUE_REQUEST_MAX_BYTES. On a database without the list
 * its sends keep to the request's budget (requestBudget, about a dozen
 * mails), with room kept for the calls that follow them. What is past any of
 * these is "not_queued": counted in the log line (code "left") and given its
 * failed row, never dropped in silence. The row alone is missing when the
 * request has no time or calls left to write it.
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

/** One learner's notice in the list form; the fields as in CompletionNoticesArgs. */
export type LearnerNotice = { userId: string; learnerEmail?: string | null; score?: number | null; notice: WriterNotice };

export type CompletionNoticeListArgs = {
  /** The attempt behind the notices, or null when there is none: the log line then names the organisation. */
  attemptId: string | null;
  organizationId: string;
  learners: readonly LearnerNotice[];
  portalBase: string;
  /** The request's budget; left out, a request that has made ADMIN_REQUEST_OWN_CALLS calls of its own. */
  budget?: MailBudget;
};

/** The fixed log line of completion mail that was not queued: the attempt's id, a code and a count, never an address. */
export const COMPLETION_NOT_QUEUED_EVENT = "completion_mail_not_queued";
/** The fixed log line of a mail that was sent and whose notice could not be stamped. */
export const NOTICE_UNSTAMPED_EVENT = "completion_notice_unstamped";
/** The error of the failed row of a learner with no address, in the list form. */
export const NO_ADDRESS = "no_address";
/** The learners one call mails, at most: four address reads, and about what one request may queue. */
export const NOTICE_LIST_MAX = 600;
/** The people of one address read (resolveEmailsStrict's own chunk). */
export const ADDRESS_CHUNK = 150;
/** The name recordRecipientsUnreadable knows this sender by. */
const SITE = "completion-notices";
/** Kept back from the sends on a database without the list: the stamp, and the failed rows of what was left. */
const CALLS_AFTER_SENDS = 2;
/** The code of a mail past a size or a budget, queueMail's own word. */
const LEFT = "left";

/**
 * The mail's {Score} when there is no score. An empty value would leave the
 * token itself in the mail (substitute), so the line is blank instead.
 */
const NO_SCORE = " ";

/** One mail, with the place of its notice in the caller's list. */
type Mail = { k: number; notice: WriterNotice; to: { user_id: string; email: string }; context: NotificationContext };
type NotTaken = { mail: Mail; error: string };

const isCourse = (n: WriterNotice): boolean => n.productKind === "individual" && n.eventType === "asset_completion";
const isPath = (n: WriterNotice): boolean => n.productKind === "path" && n.eventType === "path_completion";
const isJourney = (n: WriterNotice): boolean => n.productKind === "journey" && n.eventType === "journey_completion";
const chunksOf = (ids: readonly string[]): string[][] => Array.from({ length: Math.ceil(ids.length / ADDRESS_CHUNK) }, (_, i) => ids.slice(i * ADDRESS_CHUNK, (i + 1) * ADDRESS_CHUNK));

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
  return isPath(n)
    ? textOf(svc.from("learning_paths").select("name").eq("id", n.instanceId).maybeSingle(), "name")
    : textOf(svc.from("courses").select("title").eq("id", n.instanceId).maybeSingle(), "title");
}

/**
 * The journey's name of each enrolment. A learner's notice names their own
 * enrolment, so many learners of one journey are read together: one read for
 * each ADDRESS_CHUNK. An enrolment that could not be read has no entry.
 */
async function journeyNames(svc: SupabaseClient, enrolmentIds: readonly string[]): Promise<Array<[string, string]>> {
  const read = async (ids: string[]): Promise<Array<[string, string]>> => {
    try {
      const { data } = await svc.from("journey_enrollments").select("id, journey_programs(name)").in("id", ids);
      return ((data ?? []) as Array<{ id: string; journey_programs: { name: string } | Array<{ name: string }> | null }>).flatMap((e) => {
        const program = Array.isArray(e.journey_programs) ? e.journey_programs[0] : e.journey_programs;
        return program?.name ? [[e.id, program.name] as [string, string]] : [];
      });
    } catch {
      return [];
    }
  };
  return (await Promise.all(chunksOf(enrolmentIds).map(read))).flat();
}

/** The addresses of these people, and those whose read failed: a failed chunk holds back its own people only. */
async function addressesOf(svc: SupabaseClient, userIds: readonly string[]): Promise<{ found: Map<string, string>; unreadable: Set<string> }> {
  const chunks = chunksOf(userIds);
  const found = new Map<string, string>();
  const unreadable = new Set<string>();
  const answers = await Promise.all(chunks.map((ids) => resolveEmailsStrict(svc, ids)));
  answers.forEach((a, i) => {
    if (a === "unreadable") chunks[i].forEach((id) => unreadable.add(id));
    else a.forEach((email, id) => found.set(id, email));
  });
  return { found, unreadable };
}

/** What the mail is rendered from. */
function contextOf(run: MailRun, notice: WriterNotice, name: string | null, email: string, score: number | null | undefined, portal: string): NotificationContext {
  if (isPath(notice)) {
    const pathContext = {
      learner_name: email || "Learner",
      learner_email: email || undefined,
      org_name: run.orgName,
      portal_url: portal,
      direct_link: portal,
      path_name: name ?? "your learning path",
      path_id: notice.instanceId,
    };
    return pathContext;
  }
  if (isJourney(notice)) {
    const journeyContext = {
      learner_name: email || "Learner",
      learner_email: email || undefined,
      org_name: run.orgName,
      portal_url: portal,
      direct_link: portal,
      journey_name: name ?? "your journey",
    };
    return journeyContext;
  }
  const courseContext = {
    learner_name: email || "Learner",
    learner_email: email || undefined,
    course_name: name ?? "the course",
    org_name: run.orgName,
    score: typeof score === "number" ? `Final score: ${Math.round(score * 100)}%.` : NO_SCORE,
    portal_url: portal,
  };
  return courseContext;
}

/** sent_at, once: as the waiting list's finishing call stamps it. A stamp that fails changes nothing for the learner. */
async function stampSent(svc: SupabaseClient, noticeIds: string[]): Promise<void> {
  let code: string | null = null;
  try {
    const { error } = await svc.from("completion_notices").update({ sent_at: new Date().toISOString() }).in("id", noticeIds).is("sent_at", null);
    if (error) code = error.code || "unknown";
  } catch {
    code = "thrown";
  }
  if (code) for (const id of noticeIds) console.warn(JSON.stringify({ event: NOTICE_UNSTAMPED_EVENT, notice_id: id, code }));
}

/** The mails through the run, each in its place. The event is named at each send call, as the routing scan requires. */
async function sendThroughRun(run: MailRun, mails: readonly Mail[]): Promise<Array<{ mail: Mail; result: SendResult }>> {
  const courses = mails.filter((m) => isCourse(m.notice));
  const paths = mails.filter((m) => isPath(m.notice));
  const journeys = mails.filter((m) => isJourney(m.notice));
  const sentCourses = courses.length > 0 ? await sendMany(run, courses, ({ to, context: courseContext }) => ({ event: "asset_completion", to, context: courseContext })) : [];
  const sentPaths = paths.length > 0 ? await sendMany(run, paths, ({ to, context: pathContext }) => ({ event: "path_completion", to, context: pathContext })) : [];
  const sentJourneys = journeys.length > 0 ? await sendMany(run, journeys, ({ to, context: journeyContext }) => ({ event: "journey_completion", to, context: journeyContext })) : [];
  return [
    ...courses.map((mail, i) => ({ mail, result: sentCourses[i] })),
    ...paths.map((mail, i) => ({ mail, result: sentPaths[i] })),
    ...journeys.map((mail, i) => ({ mail, result: sentJourneys[i] })),
  ];
}

/** Both forms. `emptyAddress`: what a learner with no address gets, the run's own attempt or one failed row (the header says why). */
async function mailNotices(svc: SupabaseClient, args: Omit<CompletionNoticeListArgs, "budget"> & { budget: MailBudget; emptyAddress: "run" | "row" }): Promise<NoticeOutcome[]> {
  const { organizationId, learners, budget } = args;
  /** Each notice's outcome, null until it is decided. */
  const outcomes: Array<NoticeOutcome | null> = learners.map(({ notice }) => (isCourse(notice) || isPath(notice) || isJourney(notice) ? null : "unsupported"));
  const logLine = (code: string, count: number) =>
    console.warn(JSON.stringify({ event: COMPLETION_NOT_QUEUED_EVENT, attempt_id: args.attemptId, ...(args.attemptId === null ? { org_id: organizationId } : {}), code, count }));
  const mine = learners.map((l, k) => ({ ...l, k })).filter(({ k }) => outcomes[k] === null);
  const answer = () => outcomes.map((o) => o ?? "not_queued");
  if (mine.length === 0) return answer();

  try {
    const taken = mine.slice(0, NOTICE_LIST_MAX);
    const past = mine.slice(NOTICE_LIST_MAX);
    const instances = new Map(mine.filter(({ notice }) => !isJourney(notice)).map(({ notice }) => [notice.instanceId, notice]));
    const enrolments = [...new Set(mine.filter(({ notice }) => isJourney(notice)).map(({ notice }) => notice.instanceId))];
    const toRead = [...new Set(taken.filter((l) => l.learnerEmail === undefined).map((l) => l.userId))];
    spendCalls(budget, 1 + instances.size + Math.ceil(enrolments.length / ADDRESS_CHUNK) + Math.ceil(toRead.length / ADDRESS_CHUNK));
    const [slug, names, journeys, { found, unreadable }] = await Promise.all([
      textOf(svc.from("organizations").select("slug").eq("id", organizationId).maybeSingle(), "slug"),
      Promise.all([...instances.values()].map(async (n) => [n.instanceId, await nameOf(svc, n)] as const)).then((e) => new Map(e)),
      journeyNames(svc, enrolments).then((e) => new Map(e)),
      addressesOf(svc, toRead),
    ]);
    const held = taken.filter((l) => l.learnerEmail === undefined && unreadable.has(l.userId));
    if (held.length > 0) {
      for (const { k } of held) outcomes[k] = "not_queued";
      logLine("address_unreadable", held.length);
      // Its heartbeat: one read and one write.
      spendCalls(budget, 2);
      await recordRecipientsUnreadable(SITE, organizationId);
    }
    const reachable = taken.filter(({ k }) => outcomes[k] === null);
    if (reachable.length === 0 && past.length === 0) return answer();

    const run = await openRun({ organizationId, db: svc, budget });
    // Without the organisation's slug the link is the site itself, which leads to sign-in.
    const portal = args.portalBase && slug ? `${args.portalBase}/${slug}/dashboard` : args.portalBase;
    const mailOf = (l: (typeof mine)[number], email: string): Mail => ({
      k: l.k,
      notice: l.notice,
      to: { user_id: l.userId, email },
      context: contextOf(run, l.notice, (isJourney(l.notice) ? journeys : names).get(l.notice.instanceId) ?? null, email, l.score, portal),
    });
    const mails = reachable.map((l) => mailOf(l, (l.learnerEmail === undefined ? found.get(l.userId) : l.learnerEmail) ?? ""));

    /** Mail nothing was tried for: its failed row, and a count for each code but no_address, which the row says in full. */
    const recordNotTaken = async (items: readonly NotTaken[], codes: ReadonlyMap<string, number>) => {
      for (const [code, count] of codes) logLine(code, count);
      const rows = items.map(({ mail, error }) => ({
        args: { organizationId, event: mail.notice.eventType, to: mail.to, context: mail.context } satisfies SendArgs,
        error,
      }));
      if (rows.length > 0) await logNotQueued(run, rows);
    };
    const notTaken: NotTaken[] = [];
    const codes = new Map<string, number>();
    const leave = (mail: Mail, code: string, error: string) => {
      outcomes[mail.k] = "not_queued";
      codes.set(code, (codes.get(code) ?? 0) + 1);
      notTaken.push({ mail, error });
    };

    for (const l of past) leave(mailOf(l, l.learnerEmail ?? ""), LEFT, `Left: one call mails at most ${NOTICE_LIST_MAX} learners.`);
    const throughRun: Mail[] = [];
    for (const m of mails.filter((x) => !x.to.email)) {
      if (args.emptyAddress === "run") throughRun.push(m);
      else {
        outcomes[m.k] = "not_sent";
        notTaken.push({ mail: m, error: NO_ADDRESS });
      }
    }
    const waiting = mails.filter((m) => m.to.email);
    if (waiting.length > 0) {
      const courses = waiting.filter((m) => isCourse(m.notice));
      const paths = waiting.filter((m) => isPath(m.notice));
      const journeyMails = waiting.filter((m) => isJourney(m.notice));
      const inOrder = [...courses, ...paths, ...journeyMails];
      const queued = await queueMail(run, [
        ...courses.map((m): OutboxMail => ({ event: "asset_completion", to: m.to, context: m.context, key: noticeKey(m.notice.id) })),
        ...paths.map((m): OutboxMail => ({ event: "path_completion", to: m.to, context: m.context, key: noticeKey(m.notice.id) })),
        ...journeyMails.map((m): OutboxMail => ({ event: "journey_completion", to: m.to, context: m.context, key: noticeKey(m.notice.id) })),
      ]);
      inOrder.forEach((m, i) => {
        const q = queued.kind === "answered" ? queued.results[i] : null;
        if (!q || q.status === "refused") throughRun.push(m);
        else if (q.status === "queued" || q.status === "duplicate") outcomes[m.k] = q.status;
        else leave(m, q.status, q.error);
      });
    }
    // Recorded before any send, which may use up the request's time.
    await recordNotTaken(notTaken, codes);
    if (throughRun.length === 0) return answer();

    spendCalls(budget, CALLS_AFTER_SENDS);
    const results = await sendThroughRun(run, throughRun);
    spendCalls(budget, -CALLS_AFTER_SENDS);
    notTaken.length = 0;
    codes.clear();
    const sent: string[] = [];
    for (const { mail, result } of results) {
      if (result.errorClass === "left") {
        leave(mail, LEFT, result.error ?? LEFT);
        continue;
      }
      outcomes[mail.k] = result.status === "sent" ? "sent" : "not_sent";
      if (result.status === "sent") sent.push(mail.notice.id);
      // The run writes every other refusal's row itself.
      if (result.errorClass === "daily_limit") notTaken.push({ mail, error: result.error ?? "daily_limit" });
    }
    if (sent.length > 0) {
      spendCalls(budget, 1);
      await stampSent(svc, sent);
    }
    await recordNotTaken(notTaken, codes);
  } catch {
    // Everything called here answers its own errors; this is belt and braces.
    logLine("thrown", outcomes.filter((o) => o === null).length);
  }
  return answer();
}

/**
 * Queue the completion mail of one learner's notices (see the header).
 * `svc` is a service-role client. One outcome for each notice, in order.
 * Never throws.
 */
export async function queueCompletionNotices(svc: SupabaseClient, args: CompletionNoticesArgs): Promise<NoticeOutcome[]> {
  const { attemptId, organizationId, portalBase, userId, learnerEmail, score } = args;
  return mailNotices(svc, {
    attemptId,
    organizationId,
    portalBase,
    learners: args.notices.map((notice) => ({ userId, learnerEmail, score, notice })),
    budget: unboundedBudget(),
    emptyAddress: "run",
  });
}

/**
 * Queue the completion mail of many learners of one organisation (see the
 * header). `svc` is a service-role client. One outcome for each learner's
 * notice, in order. Never throws.
 */
export async function queueCompletionNoticeList(svc: SupabaseClient, args: CompletionNoticeListArgs): Promise<NoticeOutcome[]> {
  return mailNotices(svc, { ...args, budget: args.budget ?? requestBudget({ spent: ADMIN_REQUEST_OWN_CALLS }), emptyAddress: "row" });
}
