/**
 * Forced restart on replace-package (ADR 0011): the one implementation both
 * upload paths call, the multipart `POST .../packages/[packageId]/versions`
 * with `mode = force_restart` and the direct-upload finalize with the same
 * mode. Both publish the new version first; the restart runs after and its
 * outcome is a VALUE, never a throw, so nothing here can undo or hide the
 * publish.
 *
 * The rule: a forced restart reports success only when every in-progress
 * attempt it selected on the package's older versions is, by the database's
 * own answers, no longer in progress. "No learners were in progress" is
 * reported only when the selection read succeeded and found none. A failed
 * read, a failed update, an answer with neither rows nor an error, and any
 * selected attempt still in progress after the run are failures; the
 * routes answer them with a non-2xx status that says the new version is
 * published and points at "Restart learners on this version" (the
 * per-version restart of ADR 0008 A) as the retry.
 *
 * The selection is unchanged from before ADR 0011: in-progress attempts on
 * the package's other versions, grant retakes not excluded, revision visits'
 * rows included (they must close so the next revisit opens on the new
 * version; counted as "revision visits closed"); one-version resets use the
 * per-version route. The update is conditional on the selected id, its
 * version and `status = 'in_progress'`, so a completion, a language-switch
 * reset or another admin's restart that lands first wins and no attempt
 * outside the selection is touched. No audit row (unchanged).
 *
 * ADR 0014 step 8, the re-grant: the grant links of the selected attempts
 * are read as PART of the selection (before the update; a failed read is a
 * selection failure, so a retake is never abandoned without the operation
 * knowing it is one). For each abandoned grant retake a fresh approved
 * grant is inserted (`source 'restart'`, `reissued_from` the superseded
 * grant, `override_confirmed` copied, the default expiry unless the
 * original never expired). On 23505 (the learner has a pending request) that
 * request is approved instead, only when the learner's official result does
 * not stand; when it stands it stays pending for the queue's confirmation
 * box. On a database without 0103 every re-issue fails closed. The learner
 * is notified of each re-issue through the injected notifier.
 *
 * ADR 0024 step 38: the re-issue stays in the product context of the reset
 * attempt (the Individual course, a learning path, a journey day), read from
 * the attempt's own row as part of the selection. It is not the superseded
 * grant's context: 0107 labels every earlier grant Individual, also one whose
 * retake ran in a path (note N9). The fresh grant carries the attempt's
 * tags; on 23505 the pending request approved is the one of that context,
 * judged by that context's official result and pass rule. The selection of
 * the rows to restart is every context's, unchanged. On a database without
 * 0107 no context column is named and every row is Individual.
 *
 * Classification (classifyForceRestart, ADR 0011 step 4, ADR 0014 step 8):
 *   (a) selection failed                    → failed, expected unknown
 *   (b) selection found nothing             → ok, the genuine zero
 *   (c) every selected id was reset         → ok
 *   (d) for each selected id not reset, the re-read decides: a terminal
 *       status (completed, passed, failed, abandoned) is `resolved`; still
 *       in progress, missing, or an unreadable re-read is `unresolved`
 *   (e) nothing unresolved, update ok       → ok
 *   (f) anything unresolved, or the update failed → failed
 *   (g) a retake could not be re-issued for any learner → failed
 *
 * Counts, version ids and the course title only: attempt and user ids never
 * appear in an outcome's public fields, a message or a log line.
 *
 * Pure part first (no next/* import, no runtime Supabase import), then the
 * I/O part. The notifier and the email resolver come in through the args
 * (lib/attempts/requests.ts and lib/users/emails.ts are never imported here).
 * The re-issue mail's recipient filter (ADR 0030 rule 10) is one read of
 * the organisation's members that count, from lib/auth/org-membership.ts.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { expireLaunchTokens } from "@/lib/attempts/abandon";
import { enqueueAbandonedStatements } from "@/lib/lrs/abandoned";
import { DEFAULT_GRANT_EXPIRY_DAYS } from "@/lib/attempts/constants";
import {
  ROW_CONTEXT_COLUMNS,
  closeLapsedGrants,
  contextOfRow,
  readPathStepRule,
  readRecordsInContext,
  type ContextRow,
  type RequestPlace,
  type StoredContext,
} from "@/lib/attempts/request-context";
import { resultStands } from "@/lib/attempts/request-decision";
import { isMissingColumn, isSchemaMissing } from "@/lib/scoring/attempt-kind";
import { isMissingContextColumn, type ContextFilterState } from "@/lib/scoring/context-read";
import { countingMemberIds } from "@/lib/auth/org-membership";

/**
 * `.in()` lists stay at 150 ids and every read is paged at 1000 rows ordered
 * by id (the lib/db/chunked.ts house rules); the selection pages by keyset,
 * see readSelection.
 */
export const FORCE_RESTART_CHUNK = 150;
export const FORCE_RESTART_PAGE = 1000;

/** The statuses the 0043 constraint allows besides 'in_progress'. */
const TERMINAL = new Set(["completed", "passed", "failed", "abandoned"]);

export type ForceRestartOutcome = {
  status: "ok" | "failed";
  /** Selected in-progress attempts; null when the selection could not be read. */
  expected: number | null;
  /** Attempts this run set to 'abandoned'. */
  restarted: number;
  /** Selected attempts a legitimate transition closed before this run's update. */
  resolved: number;
  /** Selected attempts still in progress, missing or unconfirmed after the run. */
  unresolved: number;
  /** Distinct versions of the unresolved attempts (sorted); null when the selection failed. */
  unresolved_version_ids: string[] | null;
  /** ADR 0014 step 8: grants re-issued for reset retakes (new grants, and pending requests approved). */
  reissued: number;
  /** Reset retakes whose grant could not be re-issued (rule (g)). */
  reissue_failed: number;
  /** Reset retakes whose learner's pending request waits for the queue's confirmation (a standing result). */
  reissue_pending: number;
  /** Revision visits' rows this run closed (ADR 0014 step 8). */
  revision_closed: number;
  message: string;
};

/** What the I/O part returns: the outcome, the ids it reset (never sent to a client) and the token flag. */
export type ForceRestartRun = ForceRestartOutcome & { restartedIds: string[]; tokensExpired: boolean };

/** What a response may carry: the outcome without the attempt ids. */
export type ForceRestartReport = ForceRestartOutcome & { tokensExpired: boolean };

/** A selected attempt. Its context columns (0107) are absent on a database without them. */
export type SelectedAttempt = { id: string; course_version_id: string; is_revision?: boolean | null } & ContextRow;
export type RereadAttempt = { id: string; status: string | null; course_version_id: string | null };

export type ForceRestartFacts = {
  /** R1/R2 failed (an error, an empty answer, or a versions list without the new version). */
  selectionError: string | null;
  /** The selected in-progress attempts; null when the selection failed. */
  selected: SelectedAttempt[] | null;
  /** The update failed (an error or an empty answer); the run stopped there. */
  updateError: string | null;
  /** Ids the update answered with, in the order they came back. */
  restartedIds: string[];
  /** R3 failed; every shortfall id is then unresolved. */
  rereadError: string | null;
  /** The re-read rows of the shortfall ids; null when R3 did not run or failed. */
  reread: RereadAttempt[] | null;
  /** ADR 0014 step 8 (0 when absent): the re-grant's counts. */
  reissued?: number;
  reissueFailed?: number;
  reissuePending?: number;
  revisionClosed?: number;
};

/** The counts a message is written from; the ADR 0014 counts default to 0. */
export type ForceRestartMessageInput = Omit<ForceRestartOutcome, "message" | "reissued" | "reissue_failed" | "reissue_pending" | "revision_closed"> &
  Partial<Pick<ForceRestartOutcome, "reissued" | "reissue_failed" | "reissue_pending" | "revision_closed">>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * ADR 0014 step 8 (kept verbatim): a re-issue failed after a
 * successful reset. The Learners-page label it names arrives with PR 1b.
 */
export function reissueFailedMessage(courseTitle: string, restarted: number, failed: number): string {
  return (
    `The new version of ${courseTitle} is published and ${restarted} learners were reset, ` +
    `but a retake could not be re-issued for ${failed} of them. They are listed on the course's Learners page as ` +
    `'retake reset, no grant'; grant each one a retake from Attempt Requests: the bulk grant covers a learner whose ` +
    `official result is not passed; a learner who passed asks again from the course page, and you approve with the confirmation.`
  );
}

/** One text for the API `message`/`error`, the Library banner and the unit test (ADR 0011 step 9). */
export function forceRestartMessage(o: ForceRestartMessageInput, courseTitle = "this course"): string {
  const reissueFailed = o.reissue_failed ?? 0;
  const reissuePending = o.reissue_pending ?? 0;
  const resetFailed = o.status === "failed" && (o.expected === null || o.unresolved > 0 || reissueFailed === 0);
  if (o.status === "failed" && resetFailed) {
    let text: string;
    if (o.expected === null) {
      text = "The new version is published, but the learners in progress could not be read, so none were reset. Use 'Restart learners on this version' on each older version to retry.";
    } else {
      const versions = (o.unresolved_version_ids?.length ?? 0) > 1 ? "versions" : "version";
      text =
        `The new version is published, but resetting ${plural(o.expected, "learner", "learners")} failed. ` +
        `Use 'Restart learners on this version' on the older ${versions} to retry. ` +
        `${o.restarted} ${o.restarted === 1 ? "was" : "were"} reset, ${o.unresolved} could not be.`;
    }
    return reissueFailed > 0 ? `${text} ${reissueFailedMessage(courseTitle, o.restarted, reissueFailed)}` : text;
  }
  // (g) alone: every selected learner was reset, a re-issue failed.
  if (o.status === "failed") return reissueFailedMessage(courseTitle, o.restarted, reissueFailed);
  let text: string;
  if (!o.expected) text = "No learners were in progress.";
  else {
    const reset = `${plural(o.restarted, "learner", "learners")} reset`;
    text = o.resolved > 0 ? `${reset}; ${o.resolved} had already finished or been reset.` : `${reset}.`;
  }
  const revisionClosed = o.revision_closed ?? 0;
  if (revisionClosed > 0) text += ` ${plural(revisionClosed, "revision visit", "revision visits")} closed.`;
  if (reissuePending > 0) {
    text += ` ${plural(reissuePending, "pending request awaits", "pending requests await")} the confirmation in Attempt Requests.`;
  }
  return text;
}

function outcome(o: Omit<ForceRestartOutcome, "message">, courseTitle?: string): ForceRestartOutcome {
  return { ...o, message: forceRestartMessage(o, courseTitle) };
}

/** ADR 0011 step 4, rules (a)–(f), then ADR 0014 step 8 rule (g), in order. */
export function classifyForceRestart(f: ForceRestartFacts, courseTitle?: string): ForceRestartOutcome {
  const regrant = {
    reissued: f.reissued ?? 0,
    reissue_failed: f.reissueFailed ?? 0,
    reissue_pending: f.reissuePending ?? 0,
    revision_closed: f.revisionClosed ?? 0,
  };
  // (a) The selection failed: nothing was updated, nothing is known.
  if (f.selectionError !== null || f.selected === null) {
    return outcome({ status: "failed", expected: null, restarted: 0, resolved: 0, unresolved: 0, unresolved_version_ids: null, ...regrant }, courseTitle);
  }
  const versionOf = new Map<string, string>();
  for (const r of f.selected) versionOf.set(r.id, r.course_version_id);
  const expected = versionOf.size;
  const restartedSet = new Set(f.restartedIds);
  // An id outside the selection cannot come back from an id-bound update; if
  // one does, it was reset all the same: counted, never an error.
  const restarted = restartedSet.size;
  // (g) after (a)-(f): a reset retake whose grant could not be re-issued.
  const g = (status: "ok" | "failed"): "ok" | "failed" => (regrant.reissue_failed > 0 ? "failed" : status);

  // (b) The genuine zero.
  if (expected === 0) {
    return outcome({ status: g("ok"), expected: 0, restarted, resolved: 0, unresolved: 0, unresolved_version_ids: [], ...regrant }, courseTitle);
  }

  const shortfall = [...versionOf.keys()].filter((id) => !restartedSet.has(id));
  const updateFailed = f.updateError !== null;
  // (c) Every selected attempt was reset.
  if (shortfall.length === 0 && !updateFailed) {
    return outcome({ status: g("ok"), expected, restarted, resolved: 0, unresolved: 0, unresolved_version_ids: [], ...regrant }, courseTitle);
  }

  // (d) The re-read decides each shortfall id; anything it cannot confirm is unresolved.
  const reread = f.rereadError === null && f.reread !== null ? new Map(f.reread.map((r) => [r.id, r])) : null;
  let resolved = 0;
  const unresolvedVersions = new Set<string>();
  let unresolved = 0;
  for (const id of shortfall) {
    const row = reread?.get(id);
    if (row && row.status && TERMINAL.has(row.status)) {
      resolved++;
    } else {
      unresolved++;
      unresolvedVersions.add(versionOf.get(id)!);
    }
  }
  const unresolved_version_ids = [...unresolvedVersions].sort();
  // (e) / (f)
  const status = unresolved === 0 && !updateFailed ? "ok" : "failed";
  return outcome({ status: g(status), expected, restarted, resolved, unresolved, unresolved_version_ids, ...regrant }, courseTitle);
}

/** The outcome without the attempt ids, for a response body or a FinalizeResult. */
export function forceRestartReport(run: ForceRestartRun): ForceRestartReport {
  return {
    status: run.status,
    expected: run.expected,
    restarted: run.restarted,
    resolved: run.resolved,
    unresolved: run.unresolved,
    unresolved_version_ids: run.unresolved_version_ids,
    reissued: run.reissued,
    reissue_failed: run.reissue_failed,
    reissue_pending: run.reissue_pending,
    revision_closed: run.revision_closed,
    message: run.message,
    tokensExpired: run.tokensExpired,
  };
}

/**
 * The multipart replace route's answer for `mode = force_restart` (ADR 0011
 * step 5). Success keeps every field the route answered before and adds
 * `expected`, `resolved` and `message`; a failure is a 500 that says the new
 * version is published and names the per-version restart as the retry
 * (`retry` is the route to run for each of `unresolved_version_ids`). The
 * ADR 0014 re-grant counts are added only when there is something to say.
 */
export function forceRestartReplaceAnswer(args: {
  courseId: string;
  packageId: string;
  versionId: string;
  versionNumber: number;
  report: ForceRestartReport;
}): { status: 200 | 500; body: Record<string, unknown> } {
  const { courseId, packageId, versionId, versionNumber, report: r } = args;
  const regrant = {
    ...(r.reissued ? { reissued: r.reissued } : {}),
    ...(r.reissue_failed ? { reissue_failed: r.reissue_failed } : {}),
    ...(r.reissue_pending ? { reissue_pending: r.reissue_pending } : {}),
    ...(r.revision_closed ? { revision_closed: r.revision_closed } : {}),
  };
  if (r.status === "ok") {
    return {
      status: 200,
      body: {
        ok: true,
        version_id: versionId,
        version_number: versionNumber,
        mode: "force_restart",
        restarted: r.restarted,
        expected: r.expected,
        resolved: r.resolved,
        message: r.message,
        ...regrant,
        ...(r.tokensExpired ? {} : { tokens_expired: false }),
      },
    };
  }
  return {
    status: 500,
    body: {
      error: r.message,
      published: true,
      version_id: versionId,
      version_number: versionNumber,
      mode: "force_restart",
      restart: "failed",
      expected: r.expected,
      restarted: r.restarted,
      resolved: r.resolved,
      unresolved: r.unresolved,
      unresolved_version_ids: r.unresolved_version_ids,
      ...regrant,
      retry: `/api/courses/${courseId}/packages/${packageId}/versions/<versionId>/restart`,
    },
  };
}

// ---------------------------------------------------------------------------
// I/O
// ---------------------------------------------------------------------------

/** A read or update that failed: where, and the PostgREST code (no message: it may quote row values). */
class StepError extends Error {
  constructor(readonly step: "versions" | "selection" | "links" | "update" | "reread", readonly code: string) {
    super(`${step}: ${code}`);
    this.name = "StepError";
  }
}

const codeOf = (error: unknown): string =>
  String((error as { code?: unknown } | null)?.code ?? "") || "error";

function chunks<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/** R1 + R2: the package's other versions, then their in-progress attempts. */
async function readSelection(
  svc: SupabaseClient,
  packageId: string,
  newVersionId: string
): Promise<SelectedAttempt[]> {
  const { data: vers, error: verErr } = await svc
    .from("course_versions")
    .select("id")
    .eq("package_id", packageId);
  if (verErr) throw new StepError("versions", codeOf(verErr));
  if (vers == null) throw new StepError("versions", "empty_answer");
  const ids = (vers as Array<{ id: string }>).map((r) => r.id);
  // The version just published belongs to this package: a list without it
  // is a wrong or truncated read, never "no older versions".
  if (!ids.includes(newVersionId)) throw new StepError("versions", "new_version_missing");
  const older = [...new Set(ids.filter((id) => id !== newVersionId))].sort();

  // Keyset pages (id > the last id seen), not offsets: an attempt that
  // leaves 'in_progress' while the pages are read (a completion, another
  // reset) would shift every later row one place back under offset paging
  // and the next page would skip one: that learner is never selected, and
  // the run would report ok. A cursor never skips a row that stays in
  // progress while the pages are read. `is_revision` (0103) only counts the
  // revision visits closed; it is dropped on a database without it. The
  // context columns (0107) say where a reset retake's grant is re-issued;
  // read here, a failure to read them resets nothing (rule (a)).
  let optional = ["is_revision", ROW_CONTEXT_COLUMNS];
  const byId = new Map<string, SelectedAttempt>();
  for (const part of chunks(older, FORCE_RESTART_CHUNK)) {
    let after: string | null = null;
    for (;;) {
      let q = svc
        .from("course_attempts")
        .select(["id, course_version_id", ...optional].join(", "))
        .in("course_version_id", part)
        .eq("status", "in_progress");
      if (after !== null) q = q.gt("id", after);
      const { data, error } = await q.order("id").limit(FORCE_RESTART_PAGE);
      const drop = error
        ? optional.find((c) => (c === ROW_CONTEXT_COLUMNS ? isMissingContextColumn(error) : isMissingColumn(error, c)))
        : undefined;
      if (drop) {
        optional = optional.filter((c) => c !== drop);
        continue;
      }
      if (error) throw new StepError("selection", codeOf(error));
      if (data == null) throw new StepError("selection", "empty_answer");
      const page = data as unknown as SelectedAttempt[];
      for (const r of page) byId.set(r.id, r);
      if (page.length < FORCE_RESTART_PAGE) break;
      after = page[page.length - 1].id;
    }
  }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** An approved grant whose retake is one of the selected attempts. */
type GrantLink = {
  id: string;
  user_id: string;
  course_id: string;
  used_attempt_id: string;
  expires_at: string | null;
  override_confirmed?: boolean | null;
  attempts_used?: number | null;
};
type GrantLinks = {
  byAttempt: Map<string, GrantLink>;
  /** False on a database without 0103: every re-issue then fails closed. */
  withOverride: boolean;
  /** False on a database without 0085: the re-issue carries no attempts_used. */
  withAttemptsUsed: boolean;
};

const LINK_COLUMNS = "id, user_id, course_id, used_attempt_id, expires_at";

/**
 * The grant links of the selected attempts, read as part of the selection
 * (ADR 0014 step 8): one read per chunk of 150 selected ids. A
 * missing `override_confirmed` (pre-0103) or `attempts_used` (pre-0085)
 * re-reads without it; a missing table (pre-0083) has no grants; any other
 * error or an empty answer is a selection failure (rule (a)), so nothing is
 * reset.
 */
async function readGrantLinks(svc: SupabaseClient, selected: SelectedAttempt[]): Promise<GrantLinks> {
  let optional = ["override_confirmed", "attempts_used"];
  const byAttempt = new Map<string, GrantLink>();
  for (const part of chunks(selected.map((r) => r.id), FORCE_RESTART_CHUNK)) {
    for (;;) {
      const { data, error } = await svc
        .from("attempt_requests")
        .select([LINK_COLUMNS, ...optional].join(", "))
        .eq("status", "approved")
        .in("used_attempt_id", part);
      if (error) {
        const drop = optional.find((c) => isMissingColumn(error, c));
        if (drop) {
          optional = optional.filter((c) => c !== drop);
          continue;
        }
        const code = codeOf(error);
        if (code === "42P01" || code === "PGRST205") return { byAttempt, withOverride: false, withAttemptsUsed: false };
        throw new StepError("links", code);
      }
      if (data == null) throw new StepError("links", "empty_answer");
      for (const r of data as unknown as GrantLink[]) if (r.used_attempt_id) byAttempt.set(r.used_attempt_id, r);
      break;
    }
  }
  return { byAttempt, withOverride: optional.includes("override_confirmed"), withAttemptsUsed: optional.includes("attempts_used") };
}

/** U: the conditional update, 150 ids at a time; stops at the first failure. */
async function abandonSelected(
  svc: SupabaseClient,
  selected: SelectedAttempt[],
  restartedIds: string[]
): Promise<void> {
  for (const part of chunks(selected, FORCE_RESTART_CHUNK)) {
    const ids = part.map((r) => r.id);
    const versionIds = [...new Set(part.map((r) => r.course_version_id))].sort();
    const { data, error } = await svc
      .from("course_attempts")
      .update({ status: "abandoned" })
      .in("id", ids)
      .in("course_version_id", versionIds)
      .eq("status", "in_progress")
      .select("id");
    if (error) throw new StepError("update", codeOf(error));
    if (data == null) throw new StepError("update", "empty_answer");
    restartedIds.push(...(data as Array<{ id: string }>).map((r) => r.id));
  }
}

/** R3: what became of the selected ids the update did not reset. */
async function rereadShortfall(svc: SupabaseClient, ids: string[]): Promise<RereadAttempt[]> {
  const out: RereadAttempt[] = [];
  for (const part of chunks(ids, FORCE_RESTART_CHUNK)) {
    const { data, error } = await svc
      .from("course_attempts")
      .select("id, status, course_version_id")
      .in("id", part);
    if (error) throw new StepError("reread", codeOf(error));
    if (data == null) throw new StepError("reread", "empty_answer");
    out.push(...(data as RereadAttempt[]));
  }
  return out;
}

const stepOf = (e: unknown) => (e instanceof StepError ? e.message : `unexpected: ${e instanceof Error ? e.name : typeof e}`);

/** The learner notifier and the email resolver (lib/attempts/requests.ts, lib/users/emails.ts), injected by the callers. */
export type ForceRestartNotify = {
  decision: (
    svc: SupabaseClient,
    args: {
      orgId: string;
      orgName: string;
      orgSlug: string;
      origin: string;
      courseId: string;
      courseTitle: string;
      /** The re-issued grant's own context: the reset attempt's. */
      place: RequestPlace;
      learner: { id: string; email: string };
      approved: boolean;
      note?: string | null;
      expiresAt?: string | null;
      /** The organisation's members that count, read once for the run (ADR 0030 rule 10). */
      counting?: ReadonlySet<string>;
    }
    // The notifier's answer (a mail outcome) is not part of the forced restart's report.
  ) => Promise<unknown>;
  /** The strict address reader (ADR 0029): "unreadable" when the read failed, never a partial map. */
  emails: (svc: SupabaseClient, userIds: Iterable<string>) => Promise<Map<string, string> | "unreadable">;
  /** Records a mail skipped because its recipients could not be read (ADR 0029's skip helper, recordRecipientsUnreadable). Never throws. */
  skipped: (site: string, organizationId: string | null) => Promise<void>;
};

export type ForceRestartArgs = {
  packageId: string;
  newVersionId: string;
  /** The new version's number, for the re-issued grant's note. */
  versionNumber: number;
  /** The admin who replaced the package: the re-issued grant's decided_by. */
  admin: { id: string };
  org: { id: string; name: string; slug: string };
  /** The request origin, for the learner's email link ("" leaves the link out). */
  origin: string;
  course: { id: string; title: string };
  notify: ForceRestartNotify;
};

type Regrant = { reissued: number; reissueFailed: number; reissuePending: number; notices: Array<{ userId: string; note: string; expiresAt: string | null; place: RequestPlace }> };

/**
 * The 23505 path (ADR 0014 step 8): the learner has a pending request in the
 * reset attempt's context. Approve it only when their official result there
 * does not stand, decided from error-checked reads by that context's pass
 * rule: the course's, or the path step's (ADR 0024 step 38). When the result
 * or the rule cannot be read, or the path or the step is gone, nothing is
 * approved: the request stays pending and the failure names the queue. So
 * too on a journey day, where no request can be made yet and no rule is read
 * here. A pending request in another context is never touched.
 */
async function approvePendingRequest(
  svc: SupabaseClient,
  args: ForceRestartArgs,
  link: GrantLink,
  stored: StoredContext,
  note: string,
  expiresAt: string | null
): Promise<"approved" | "pending" | "failed"> {
  try {
    if (!stored.context) return "failed";
    let passRequired: boolean;
    if (stored.context.kind === "path") {
      const rule = await readPathStepRule(svc, args.org.id, stored.context.pathId, link.course_id);
      if (!rule.ok) return "failed";
      passRequired = rule.passRequired;
    } else {
      const { data: courseRow, error: courseErr } = await svc.from("courses").select("pass_required").eq("id", link.course_id).maybeSingle();
      if (courseErr || !courseRow) return "failed";
      passRequired = (courseRow as { pass_required?: boolean | null }).pass_required === true;
    }
    const records = await readRecordsInContext(svc, { userId: link.user_id, courseId: link.course_id, key: stored.key, passRequired });
    if (!records.ok) return "failed";
    const stands = resultStands(records.result.scoring, passRequired);
    if (stands) return "pending";
    const update = svc
      .from("attempt_requests")
      .update({
        status: "approved",
        decided_by: args.admin.id,
        decided_at: new Date().toISOString(),
        decision_note: note,
        expires_at: expiresAt,
        reissued_from: link.id,
      })
      .eq("user_id", link.user_id)
      .eq("course_id", link.course_id)
      .eq("status", "pending");
    // Without 0107 there is no context to name, and every row is Individual.
    const { data: approved, error: apErr } = await (records.contextColumns ? update.eq("context_key", stored.key) : update).select("id");
    if (apErr || !approved || (approved as unknown[]).length === 0) return "failed";
    return "approved";
  } catch {
    // A throwing client.
    return "failed";
  }
}

/**
 * The re-grant (ADR 0014 step 8): for each reset attempt that was a grant
 * retake, a fresh approved grant (the grant.ts insert shape, degrading
 * `source` to `bulk` on 23514 and dropping `attempts_used` on a database
 * without it), or the 23505 path. On a database without 0103 nothing is
 * inserted and every re-issue fails closed (an approved grant without its
 * link and marker would misread a post-pass re-issue once 0103 lands).
 * A grant that lapsed unused in the same context is closed on the way
 * (closeLapsedGrants), so it never costs the learner the re-issue.
 * The grant is written in the reset attempt's own context (ADR 0024 step
 * 38); an attempt whose context no grant can carry gets none, and is counted
 * as failed, never as an Individual grant.
 */
async function reissueGrants(
  svc: SupabaseClient,
  args: ForceRestartArgs,
  resetIds: string[],
  links: GrantLinks,
  selected: SelectedAttempt[]
): Promise<Regrant> {
  const out: Regrant = { reissued: 0, reissueFailed: 0, reissuePending: 0, notices: [] };
  const note = `re-issued by forced restart of version ${args.versionNumber}`;
  const attemptOf = new Map(selected.map((r) => [r.id, r]));
  const contextFilter: ContextFilterState = { applies: null };
  for (const id of resetIds) {
    const link = links.byAttempt.get(id);
    if (!link) continue;
    const expiresAt =
      link.expires_at === null ? null : new Date(Date.now() + DEFAULT_GRANT_EXPIRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
    if (!links.withOverride) {
      out.reissueFailed++;
      console.warn(`[force-restart] package ${args.packageId}: re-issue skipped (schema_missing)`);
      continue;
    }
    const attempt = attemptOf.get(id);
    const stored = attempt ? contextOfRow(attempt) : null;
    if (!stored) {
      out.reissueFailed++;
      console.warn(`[force-restart] package ${args.packageId}: re-issue skipped (context)`);
      continue;
    }
    let row: Record<string, unknown> = {
      organization_id: args.org.id,
      course_id: link.course_id,
      user_id: link.user_id,
      status: "approved",
      source: "restart",
      decided_by: args.admin.id,
      decided_at: new Date().toISOString(),
      decision_note: note,
      reissued_from: link.id,
      override_confirmed: link.override_confirmed === true,
      expires_at: expiresAt,
      ...(links.withAttemptsUsed ? { attempts_used: link.attempts_used ?? null } : {}),
      ...stored.tags,
    };
    let { error } = await svc.from("attempt_requests").insert(row);
    let lapsedClosed = false;
    for (let i = 0; error && i < 3; i++) {
      const code = codeOf(error);
      const msg = (error as { message?: string }).message ?? "";
      if (code === "23514" && row.source !== "bulk") row = { ...row, source: "bulk" };
      else if ((code === "42703" || code === "PGRST204") && msg.includes("attempts_used") && "attempts_used" in row) {
        const { attempts_used: _dropped, ...rest } = row;
        void _dropped;
        row = rest;
      } else if (code === "23505" && !lapsedClosed) {
        // The one open place of the context is taken: by a second grant that
        // lapsed unused while the retake ran (closed here, and the insert
        // tried once more), or by a request (below).
        lapsedClosed = true;
        const place = { orgId: args.org.id, courseId: link.course_id, userIds: [link.user_id], key: stored.key };
        if (!(await closeLapsedGrants(svc, place, contextFilter))) break;
      } else break;
      ({ error } = await svc.from("attempt_requests").insert(row));
    }
    if (!error) {
      out.reissued++;
      out.notices.push({ userId: link.user_id, note, expiresAt, place: placeOf(stored) });
      continue;
    }
    const code = codeOf(error);
    if (code === "23505") {
      const r = await approvePendingRequest(svc, args, link, stored, note, expiresAt);
      if (r === "approved") {
        out.reissued++;
        out.notices.push({ userId: link.user_id, note, expiresAt, place: placeOf(stored) });
      } else if (r === "pending") out.reissuePending++;
      else out.reissueFailed++;
      continue;
    }
    out.reissueFailed++;
    console.warn(
      `[force-restart] package ${args.packageId}: re-issue failed (${isSchemaMissing(error as { code?: string; message?: string }) ? "schema_missing" : code})`
    );
  }
  return out;
}

/** Where a re-issued grant is used; a path's name is read once for the run's mails (notifyReissued). */
function placeOf(stored: StoredContext): RequestPlace {
  if (!stored.context) return { kind: "journey" };
  return stored.context.kind === "path" ? { ...stored.context, name: null } : stored.context;
}

/** The names of the paths the re-issues are in: one read, only when there is one; an unread name is logged and left out of the mail. */
async function pathNames(svc: SupabaseClient, orgId: string, notices: Regrant["notices"]): Promise<Map<string, string>> {
  const ids = [...new Set(notices.flatMap((n) => (n.place.kind === "path" ? [n.place.pathId] : [])))];
  if (ids.length === 0) return new Map();
  const { data, error } = await svc.from("learning_paths").select("id, name").eq("organization_id", orgId).in("id", ids);
  if (error) console.warn(JSON.stringify({ event: "force_restart_path_names_unreadable", org_id: orgId, code: codeOf(error) }));
  return new Map(((data ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p.name]));
}

/**
 * The learner's email for each re-issued grant; fail-soft, never changes the
 * outcome. ADR 0030 rule 10: the organisation's members that count are read
 * once for the run's re-issues and passed to the notifier, never read once
 * per learner; when that read fails no mail is sent.
 */
async function notifyReissued(svc: SupabaseClient, args: ForceRestartArgs, notices: Regrant["notices"]): Promise<void> {
  if (notices.length === 0) return;
  try {
    const [emails, counting, names] = await Promise.all([
      args.notify.emails(svc, notices.map((n) => n.userId)),
      countingMemberIds(svc, args.org.id),
      pathNames(svc, args.org.id, notices),
    ]);
    // ADR 0029: a failed read of the recipients or of their addresses mails
    // nobody and records the skip; the restart is already stored.
    if (counting === "unreadable" || emails === "unreadable") {
      await args.notify.skipped("force-restart", args.org.id);
      return;
    }
    for (const n of notices) {
      try {
        await args.notify.decision(svc, {
          orgId: args.org.id,
          orgName: args.org.name,
          orgSlug: args.org.slug,
          origin: args.origin,
          courseId: args.course.id,
          courseTitle: args.course.title,
          place: n.place.kind === "path" ? { ...n.place, name: names.get(n.place.pathId) ?? null } : n.place,
          learner: { id: n.userId, email: emails.get(n.userId) ?? "" },
          approved: true,
          note: n.note,
          expiresAt: n.expiresAt,
          counting,
        });
      } catch {
        // A mail hiccup never changes a forced restart's outcome.
      }
    }
  } catch {
    console.warn(`[force-restart] package ${args.packageId}: re-issue notifications not sent`);
  }
}

/** R1–R3, the token/LRS follow-ups and the re-grant; fills `facts`, answers whether the token expiry held. */
async function runSteps(
  svc: SupabaseClient,
  args: ForceRestartArgs,
  facts: ForceRestartFacts
): Promise<boolean> {
  let links: GrantLinks;
  try {
    const selected = await readSelection(svc, args.packageId, args.newVersionId);
    // The grant links are part of the selection: a failed read resets nothing.
    links = selected.length > 0 ? await readGrantLinks(svc, selected) : { byAttempt: new Map(), withOverride: true, withAttemptsUsed: true };
    facts.selected = selected;
  } catch (e) {
    facts.selectionError = stepOf(e);
    return true;
  }
  if (facts.selected.length === 0) return true;

  try {
    await abandonSelected(svc, facts.selected, facts.restartedIds);
  } catch (e) {
    facts.updateError = stepOf(e);
  }
  const restartedSet = new Set(facts.restartedIds);
  const shortfall = facts.selected.map((r) => r.id).filter((id) => !restartedSet.has(id));
  if (shortfall.length > 0 || facts.updateError !== null) {
    try {
      facts.reread = await rereadShortfall(svc, shortfall);
    } catch (e) {
      facts.rereadError = stepOf(e);
    }
  }
  const selectedIds = new Set(facts.selected.map((r) => r.id));
  const extra = [...restartedSet].filter((id) => !selectedIds.has(id)).length;
  if (extra > 0) {
    console.warn(`[force-restart] package ${args.packageId}: ${extra} reset attempt(s) were not in the selection`);
  }
  const flagged = new Set(facts.selected.filter((r) => r.is_revision === true).map((r) => r.id));
  facts.revisionClosed = [...restartedSet].filter((id) => flagged.has(id)).length;

  const restartedIds = [...restartedSet].sort();
  if (restartedIds.length === 0) return true;
  // ALDS step 0 (P4): an abandoned attempt's launch tokens die with it.
  // Informational on failure, never a failure of the restart.
  let tokensExpired = true;
  try {
    if (await expireLaunchTokens(svc, restartedIds)) tokensExpired = false;
  } catch {
    tokensExpired = false;
  }
  if (!tokensExpired) {
    console.warn(`[force-restart] package ${args.packageId}: token expiry failed for ${restartedIds.length} attempt(s)`);
  }
  // Tenant LRS: queue "abandoned" (fail-soft; nothing when forwarding is off).
  try {
    await enqueueAbandonedStatements(svc, restartedIds);
  } catch {
    // It resolves on every error already; belt and braces.
  }
  // ADR 0014 step 8: re-issue the grants of the reset retakes.
  const regrant = await reissueGrants(svc, args, restartedIds, links, facts.selected);
  facts.reissued = regrant.reissued;
  facts.reissueFailed = regrant.reissueFailed;
  facts.reissuePending = regrant.reissuePending;
  await notifyReissued(svc, args, regrant.notices);
  return tokensExpired;
}

/**
 * Abandon the in-progress attempts on the package's older versions, after
 * the new version is published, and re-issue the grants of the reset
 * retakes (ADR 0014 step 8). Never throws: every failure, an unexpected
 * exception included, comes back as a `failed` outcome, so a caller that
 * has published can always answer "published, reset failed". `svc` must be
 * the service client (the attempts belong to other users; the write-sites
 * unit test pins both callers).
 */
export async function forceRestartOlderVersions(
  svc: SupabaseClient,
  args: ForceRestartArgs
): Promise<ForceRestartRun> {
  const facts: ForceRestartFacts = {
    selectionError: null,
    selected: null,
    updateError: null,
    restartedIds: [],
    rereadError: null,
    reread: null,
  };
  let tokensExpired = true;
  try {
    tokensExpired = await runSteps(svc, args, facts);
  } catch (e) {
    // Not one of the checked answers: whatever stage was running failed.
    if (facts.selected === null) facts.selectionError ??= stepOf(e);
    else facts.updateError ??= stepOf(e);
  }

  const result = classifyForceRestart(facts, args.course.title);
  if (result.status === "failed") {
    const cause =
      facts.selectionError ?? facts.updateError ?? facts.rereadError ?? (result.unresolved > 0 ? "attempts still in progress" : "re-issue failed");
    console.error(
      `[force-restart] package ${args.packageId}, new version ${args.newVersionId}: reset failed (${cause}); ` +
        `expected ${result.expected ?? "unknown"}, restarted ${result.restarted}, resolved ${result.resolved}, ` +
        `unresolved ${result.unresolved}, versions ${JSON.stringify(result.unresolved_version_ids)}, ` +
        `reissued ${result.reissued}, reissue_failed ${result.reissue_failed}, reissue_pending ${result.reissue_pending}`
    );
  }
  return { ...result, restartedIds: [...new Set(facts.restartedIds)].sort(), tokensExpired };
}
