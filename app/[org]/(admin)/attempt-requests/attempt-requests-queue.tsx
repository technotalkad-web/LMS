"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  Inbox,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  Users,
  Check,
  X,
  RotateCcw,
} from "lucide-react";
import {
  AdminPageHeader,
  KpiCard,
  KpiStrip,
  TabStrip,
  type Tab as TabDef,
  Card,
  Avatar,
  EmptyState,
  StatusPill,
} from "@/components/admin";
import { mailOutcomeWords, type MailOutcomeAnswer } from "@/lib/actions/types";
import { placeLabel, wireContextFor, type ContextPlace, type WireContext } from "@/lib/attempts/request-decision";

export type AttemptRequestRow = {
  id: string;
  /**
   * The product the row belongs to (ADR 0024 step 37): its figures, its
   * confirmation box and the attempt it grants are that product's alone.
   * Null on a database whose rows carry no context: no chip.
   */
  place: ContextPlace | null;
  status: "pending" | "approved" | "rejected" | "expired";
  /** "restart": re-issued by a forced restart (ADR 0014 step 8). */
  source: "request" | "bulk" | "manager" | "ticket" | "restart";
  reason: string | null;
  decision_note: string | null;
  decided_at: string | null;
  decided_by_email: string | null;
  expires_at: string | null;
  used_at: string | null;
  created_at: string;
  user_id: string;
  learner_name: string | null;
  learner_email: string;
  course_id: string;
  course_title: string;
  course_code: string | null;
  current_score: number | null;
  current_status: string | null;
  /** Completed official attempts when the request was made (0085). */
  attempts_used: number;
  /**
   * The official result when the request was made (ADR 0014 step 7: the
   * chain before created_at), shown on a decided row in place of the live
   * status; null on a pending row and when there was none.
   */
  request_time_result: { score: number | null; status: string } | null;
  /** The grant links could not be read for this render (ADR 0014:188). */
  history_unavailable: boolean;
  /** A pending row whose learner's official result stands: the confirmation box (ADR 0014 step 11 (4)). */
  result_stands: boolean;
  /** The retake a used grant opened (the link is built from orgSlug and course_id). */
  opened_retake: { attempt_id: string; status: string | null; score: number | null } | null;
};

export type BulkCourse = {
  id: string;
  title: string;
  code: string | null;
  /** The active learning paths that hold the course; null when they could not be read or grants have no context yet. */
  paths: Array<{ id: string; name: string }> | null;
};

type Filter = "pending" | "approved" | "rejected" | "all";

const EXPIRY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "7", label: "7 days" },
  { value: "14", label: "14 days" },
  { value: "30", label: "30 days" },
  { value: "60", label: "60 days" },
  { value: "90", label: "90 days" },
  { value: "never", label: "Never expires" },
];

/**
 * The routes' 503 codes, shown as plain sentences (ADR 0014 PR 1b):
 * PATCH answers records_unreadable (a failed read before
 * the decision) and schema_missing (override_confirmed is not on this
 * database), BULK answers records_unreadable. Every other error the routes
 * send is already a sentence and is shown as sent.
 */
const DECIDE_ERRORS: Record<string, string> = {
  records_unreadable: "Could not read this learner's records. Nothing was approved. Please try again.",
  schema_missing: "Could not record the override on this database. Nothing was approved. Please try again later.",
};
const BULK_ERRORS: Record<string, string> = {
  records_unreadable: "Could not read the learners' records. Nothing was granted. Please try again.",
};

export function AttemptRequestsQueue({
  rows,
  courses,
  orgSlug,
  orgName,
}: {
  rows: AttemptRequestRow[];
  courses: BulkCourse[];
  orgSlug: string;
  orgName?: string;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("pending");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What the decision's email did (ADR 0029 rule T4), shown above the list.
  const [mailNotice, setMailNotice] = useState<string | null>(null);

  const stats = useMemo(() => {
    const pending = rows.filter((r) => r.status === "pending").length;
    const grantedUnused = rows.filter((r) => r.status === "approved" && !r.used_at).length;
    const grantedUsed = rows.filter((r) => r.status === "approved" && r.used_at).length;
    const rejected = rows.filter((r) => r.status === "rejected").length;
    return { pending, grantedUnused, grantedUsed, rejected };
  }, [rows]);

  const filtered = filter === "all" ? rows : rows.filter((r) => r.status === filter);

  async function decide(id: string, action: "approve" | "reject", note: string, expiry: string, overridePassed = false) {
    setBusyId(id);
    setError(null);
    setMailNotice(null);
    const res = await fetch(`/api/attempt-requests/${id}?orgSlug=${encodeURIComponent(orgSlug)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action,
        note: note || undefined,
        expires_in_days: expiry === "never" ? null : Number(expiry),
        // ADR 0014 step 11 (3): the ticked confirmation, sent with the reason.
        ...(action === "approve" && overridePassed ? { override_passed: true } : {}),
      }),
    });
    setBusyId(null);
    const j = (await res.json().catch(() => ({}))) as { error?: string; email?: MailOutcomeAnswer | null };
    if (!res.ok) {
      setError((j.error && DECIDE_ERRORS[j.error]) ?? j.error ?? `HTTP ${res.status}`);
      return;
    }
    const words = mailOutcomeWords(j.email);
    setMailNotice(words ? `Email to the learner: ${words}` : null);
    router.refresh();
  }

  const tabs: TabDef<Filter>[] = [
    { key: "pending", label: "Pending", count: stats.pending },
    { key: "approved", label: "Granted", count: stats.grantedUnused + stats.grantedUsed },
    { key: "rejected", label: "Declined", count: stats.rejected },
    { key: "all", label: "All", count: rows.length },
  ];

  return (
    <div>
      <AdminPageHeader
        title="Attempt Requests"
        description={`Extra-attempt requests and grants${orgName ? ` across ${orgName}` : ""}.`}
      />

      <KpiStrip>
        <KpiCard label="Pending" value={stats.pending} icon={<Inbox className="w-4 h-4" />} accent="text-amber-600" />
        <KpiCard label="Granted · unused" value={stats.grantedUnused} icon={<CheckCircle2 className="w-4 h-4" />} accent="text-emerald-600" />
        <KpiCard label="Granted · used" value={stats.grantedUsed} icon={<Check className="w-4 h-4" />} accent="text-sky-600" />
        <KpiCard label="Declined" value={stats.rejected} icon={<XCircle className="w-4 h-4" />} accent="text-slate-500" />
      </KpiStrip>

      <BulkGrantPanel courses={courses} orgSlug={orgSlug} onDone={() => router.refresh()} />

      <TabStrip tabs={tabs} active={filter} onChange={setFilter} />

      {error && (
        <div className="mb-3 border border-red-200 bg-red-50 text-red-900 rounded-xl px-3 py-2 text-sm">
          {error}
        </div>
      )}
      {mailNotice && (
        <div role="status" className="mb-3 border border-line bg-paper text-ink rounded-xl px-3 py-2 text-sm">
          {mailNotice}
        </div>
      )}

      {filtered.length === 0 ? (
        <Card className="p-0">
          <EmptyState
            icon={<Inbox className="w-5 h-5" />}
            title="Nothing in this view"
            description="When learners ask for another attempt — or you bulk-grant one — the requests appear here."
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {filtered.map((r) => (
            <RequestCard key={r.id} row={r} busy={busyId === r.id} onDecide={decide} orgSlug={orgSlug} />
          ))}
        </div>
      )}
    </div>
  );
}

function BulkGrantPanel({
  courses,
  orgSlug,
  onDone,
}: {
  courses: BulkCourse[];
  orgSlug: string;
  onDone: () => void;
}) {
  const [courseId, setCourseId] = useState("");
  // The product the grants are for (ADR 0024 step 37): "" is the Library,
  // else one of the chosen module's learning paths.
  const [pathId, setPathId] = useState("");
  const paths = courses.find((c) => c.id === courseId)?.paths ?? [];
  const pathsKnown = courses.some((c) => c.paths !== null);
  const [expiry, setExpiry] = useState("30");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function grant() {
    if (!courseId) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    const res = await fetch(`/api/attempt-requests/bulk?orgSlug=${encodeURIComponent(orgSlug)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        courseId,
        context: wireContextFor(pathId || null),
        expires_in_days: expiry === "never" ? null : Number(expiry),
      }),
    });
    setBusy(false);
    const j = (await res.json().catch(() => ({}))) as {
      error?: string;
      granted?: number;
      skipped?: number;
      skipped_live_retake?: number;
      failed_total?: number;
      email?: MailOutcomeAnswer;
      context?: WireContext;
    };
    if (!res.ok) {
      setErr((j.error && BULK_ERRORS[j.error]) ?? j.error ?? `HTTP ${res.status}`);
      return;
    }
    // The product the route decided, not the one chosen here.
    const done = j.context;
    const where = !pathsKnown || !done
      ? ""
      : `${placeLabel({ kind: done.kind, path_name: done.kind === "path" ? paths.find((p) => p.id === done.path_id)?.name ?? null : null })} · `;
    // ADR 0029 rule T4: what the grants' emails did.
    const mailWords = mailOutcomeWords(j.email);
    // ADR 0014 step 11 (5): a learner whose granted retake is live is skipped
    // and is not in failed_total, so "nothing to grant" is said only when no
    // learner was skipped for it either.
    const liveRetake = j.skipped_live_retake ?? 0;
    if ((j.failed_total ?? 0) === 0 && liveRetake === 0) {
      setMsg(`${where}No learners have failed this module's official attempt — nothing to grant.`);
    } else {
      setMsg(
        `${where}Granted ${j.granted ?? 0} extra attempt${j.granted === 1 ? "" : "s"}` +
          ((j.skipped ?? 0) > 0 ? ` · ${j.skipped} already had an open grant` : "") +
          (liveRetake > 0 ? ` · ${liveRetake} had a granted retake in progress` : "") +
          `.` +
          (mailWords ? ` Email to the learners: ${mailWords}` : "")
      );
    }
    onDone();
  }

  return (
    <Card className="p-4 mb-4">
      <div className="flex items-start gap-3">
        <div className="shrink-0 w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
          <Users className="w-4.5 h-4.5" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="serif text-lg leading-tight text-ink">Bulk grant</h3>
          <p className="text-xs text-muted mt-0.5">
            Give one extra official attempt to every learner who has an official result on a module and didn&apos;t pass. Learners
            who already have an open grant are skipped. Learners with a granted retake in progress are skipped.
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <select
              value={courseId}
              onChange={(e) => {
                setCourseId(e.target.value);
                setPathId("");
              }}
              disabled={busy}
              className="text-sm px-3 py-2 border border-line rounded-lg bg-canvas outline-none hover:border-ink max-w-[320px]"
            >
              <option value="">Choose a module…</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code ? `${c.code} · ` : ""}
                  {c.title}
                </option>
              ))}
            </select>
            {pathsKnown && (
              <select
                value={pathId}
                onChange={(e) => setPathId(e.target.value)}
                disabled={busy || !courseId}
                data-testid="bulk-grant-in"
                className="text-sm px-3 py-2 border border-line rounded-lg bg-canvas outline-none hover:border-ink max-w-[320px] disabled:opacity-50"
              >
                <option value="">Grant in: {placeLabel({ kind: "individual", path_name: null })}</option>
                {paths.map((p) => (
                  <option key={p.id} value={p.id}>
                    Grant in: {placeLabel({ kind: "path", path_name: p.name })}
                  </option>
                ))}
              </select>
            )}
            <select
              value={expiry}
              onChange={(e) => setExpiry(e.target.value)}
              disabled={busy}
              className="text-sm px-3 py-2 border border-line rounded-lg bg-canvas outline-none hover:border-ink"
            >
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  Expires: {o.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={grant}
              disabled={busy || !courseId}
              className="inline-flex items-center gap-1.5 text-sm px-4 py-2 bg-ink text-canvas rounded-lg font-medium hover:opacity-90 disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
              Grant all failed
            </button>
          </div>
          {msg && <p className="text-xs text-emerald-700 mt-2">{msg}</p>}
          {err && <p className="text-xs text-red-700 mt-2">{err}</p>}
        </div>
      </div>
    </Card>
  );
}

function RequestCard({
  row: r,
  busy,
  onDecide,
  orgSlug,
}: {
  row: AttemptRequestRow;
  busy: boolean;
  onDecide: (id: string, action: "approve" | "reject", note: string, expiry: string, overridePassed?: boolean) => void;
  orgSlug: string;
}) {
  const [note, setNote] = useState("");
  const [expiry, setExpiry] = useState("30");
  const [confirmed, setConfirmed] = useState(false);
  // ADR 0014 step 11 (4): a learner whose official result stands is granted
  // another official attempt only with the ticked confirmation and a reason
  // (3+ characters; the route checks 3-2000). While the history cannot be
  // read the queue cannot tell, so Approve is disabled (the PATCH
  // route's 409/503 stays the backstop).
  const approveBlocked =
    r.history_unavailable || (r.result_stands && (!confirmed || note.trim().length < 3));

  return (
    <article className="bg-paper border border-line rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <Avatar name={r.learner_name ?? r.learner_email} size={40} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <StatusBadge row={r} />
            {r.place && (
              <span className="text-[11px] font-semibold text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-full px-2 py-0.5 max-w-full truncate">
                {placeLabel(r.place)}
              </span>
            )}
            {r.source !== "request" && (
              <span className="text-[10px] uppercase tracking-wider font-semibold text-muted border border-line rounded-full px-2 py-0.5">
                {r.source === "manager"
                  ? "Manager grant"
                  : r.source === "ticket"
                    ? "Granted from a ticket"
                    : r.source === "restart"
                      ? "Re-issued after a module update"
                      : "Bulk grant"}
              </span>
            )}
            <CurrentScore row={r} />
          </div>
          <h3 className="serif text-lg mt-2 leading-tight text-ink line-clamp-2">
            {r.course_code ? <span className="text-muted font-sans text-sm mr-1">{r.course_code}</span> : null}
            {r.course_title}
          </h3>
          <div className="text-xs text-muted mt-1 flex items-center gap-2 flex-wrap">
            <span className="truncate">{r.learner_name ? `${r.learner_name} · ` : ""}{r.learner_email}</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {relativeTime(r.created_at)}
            </span>
          </div>
        </div>
      </div>

      <AttemptContext row={r} />

      {r.reason && (
        <p className="text-sm text-muted whitespace-pre-wrap line-clamp-4 border-l-2 border-line pl-3">
          {r.reason}
        </p>
      )}

      {r.status === "pending" ? (
        <div className="space-y-2 pt-1">
          {r.history_unavailable ? (
            <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              History unavailable. Please reload.
            </p>
          ) : r.result_stands ? (
            <div className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-1.5">
              <p>
                {r.current_status === "passed"
                  ? r.current_score !== null
                    ? `This learner passed (${r.current_score} %).`
                    : "This learner passed."
                  : "This learner has completed this module."}{" "}
                {"A granted retake replaces that result even if it is lower, and shows 'in progress' until finished."}
              </p>
              <label className="flex items-start gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  disabled={busy}
                  className="mt-0.5"
                />
                <span>I confirm: grant another official attempt to a learner whose result stands</span>
              </label>
            </div>
          ) : null}
          {r.place?.kind === "path" && (
            <p className="text-xs text-muted">
              This attempt can be used only inside {r.place.path_name ?? "this Learning Path"}.
            </p>
          )}
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder={r.result_stands ? "Reason (required for a learner who passed)" : "Optional note to the learner…"}
            className="w-full px-3 py-2 border border-line rounded-xl bg-canvas text-sm outline-none focus:border-ink focus:ring-2 focus:ring-ink/10"
          />
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <select
              value={expiry}
              onChange={(e) => setExpiry(e.target.value)}
              disabled={busy}
              className="text-xs px-2 py-1.5 border border-line rounded-md bg-canvas outline-none hover:border-ink"
            >
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  Grant expires: {o.label}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onDecide(r.id, "reject", note, expiry)}
                disabled={busy}
                className="inline-flex items-center gap-1 text-xs px-3 py-1.5 border border-line rounded-lg hover:border-red-400 hover:text-red-700 disabled:opacity-50"
              >
                <X className="w-3.5 h-3.5" />
                Decline
              </button>
              <button
                type="button"
                onClick={() => onDecide(r.id, "approve", note, expiry, r.result_stands && confirmed)}
                disabled={busy || approveBlocked}
                className="inline-flex items-center gap-1 text-xs px-3 py-1.5 bg-emerald-600 text-white rounded-lg font-medium hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                Approve
              </button>
            </div>
          </div>
        </div>
      ) : (
        <DecidedFooter row={r} orgSlug={orgSlug} />
      )}
    </article>
  );
}

const RETAKE_STATUS_LABEL: Record<string, string> = {
  in_progress: "in progress",
  passed: "passed",
  failed: "failed",
  completed: "completed",
  reset: "reset by a module update",
};

function DecidedFooter({ row: r, orgSlug }: { row: AttemptRequestRow; orgSlug: string }) {
  const opened = r.opened_retake;
  return (
    <div className="pt-2 border-t border-line text-xs text-muted space-y-1">
      {r.decision_note && (
        <div className="border border-line bg-canvas/50 rounded-lg p-2 text-ink whitespace-pre-wrap">
          {r.decision_note}
        </div>
      )}
      {opened && (
        <div>
          <Link
            href={`/${orgSlug}/courses/${r.course_id}/attempts/${opened.attempt_id}`}
            className="text-indigo-700 hover:underline font-medium"
          >
            Opened retake
            {opened.status ? `: ${RETAKE_STATUS_LABEL[opened.status] ?? opened.status}` : ""}
            {opened.score !== null ? ` · ${opened.score}%` : ""}
          </Link>
        </div>
      )}
      <div className="flex items-center gap-2 flex-wrap">
        {r.decided_at && <span>Decided {relativeTime(r.decided_at)}</span>}
        {r.decided_by_email && <span>· by {r.decided_by_email}</span>}
        {r.status === "approved" && (
          <span>
            ·{" "}
            {r.used_at
              ? `used ${relativeTime(r.used_at)}`
              : r.expires_at
                ? new Date(r.expires_at) < new Date()
                  ? "expired, unused"
                  : `expires ${new Date(r.expires_at).toLocaleDateString()}`
                : "never expires, unused"}
          </span>
        )}
      </div>
    </div>
  );
}

function StatusBadge({ row: r }: { row: AttemptRequestRow }) {
  if (r.status === "pending") return <StatusPill tone="warning">Pending</StatusPill>;
  if (r.status === "rejected") return <StatusPill tone="neutral">Declined</StatusPill>;
  if (r.status === "expired") return <StatusPill tone="neutral">Expired unused</StatusPill>;
  if (r.used_at) return <StatusPill tone="success">Granted · used</StatusPill>;
  if (r.expires_at && new Date(r.expires_at) < new Date()) return <StatusPill tone="neutral">Expired</StatusPill>;
  return <StatusPill tone="success">Granted</StatusPill>;
}

/**
 * The result pill. A pending row shows the learner's live official result;
 * a decided row shows the result when the request was made (ADR 0014 step
 * 7: never the live status, which moves on after a grant), or "History
 * unavailable. Please reload." when the grant links could not be read.
 */
function CurrentScore({ row: r }: { row: AttemptRequestRow }) {
  let score: number | null;
  let status: string | null;
  if (r.status === "pending") {
    score = r.current_score;
    status = r.current_status;
  } else {
    if (r.history_unavailable) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border bg-amber-50 text-amber-800 border-amber-200">
          History unavailable. Please reload.
        </span>
      );
    }
    score = r.request_time_result?.score ?? null;
    status = r.request_time_result?.status ?? null;
  }
  if (score === null && !status) return null;
  const failed = status === "failed";
  const passed = status === "passed";
  const tone = passed
    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
    : failed
      ? "bg-red-50 text-red-700 border-red-200"
      : "bg-slate-50 text-slate-700 border-slate-200";
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${tone}`}>
      {score !== null ? `${score}%` : "—"}
      {status ? ` · ${status}` : ""}
    </span>
  );
}

function ordinal(n: number): string {
  const v = n % 100;
  const s = ["th", "st", "nd", "rd"];
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

/**
 * The attempt context the admin needs BEFORE deciding: how many official
 * attempts the learner has used and which attempt this request is for —
 * e.g. "1st attempt failed → Requesting 2nd attempt". Pending rows read it
 * live; decided rows read the value stored at request time (0085).
 */
function AttemptContext({ row: r }: { row: AttemptRequestRow }) {
  const used = r.attempts_used ?? 0;
  const next = used + 1;
  // A decided row's outcome is the request-time result (ADR 0014 step 7).
  const status = r.status === "pending" ? r.current_status : r.request_time_result?.status ?? null;
  const outcome = status === "passed" ? "passed" : status === "failed" ? "failed" : "not passed";
  return (
    <div className="text-sm font-medium text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2 flex items-center gap-2">
      <RotateCcw className="w-4 h-4 text-indigo-600 shrink-0" />
      <span>
        {used < 1 ? (
          <strong>Requesting another official attempt</strong>
        ) : r.status === "pending" ? (
          <>
            {ordinal(used)} attempt {outcome} →{" "}
            <strong>Requesting {ordinal(next)} attempt</strong>
          </>
        ) : (
          <>
            <strong>{ordinal(next)} attempt</strong>{" "}
            {r.source === "request" ? "requested" : "granted"} · after {ordinal(used)} attempt
            {used === 1 ? "" : "s"} used
          </>
        )}
      </span>
    </div>
  );
}

function relativeTime(iso: string): string {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} ${m === 1 ? "minute" : "minutes"} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} ${d === 1 ? "day" : "days"} ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo} ${mo === 1 ? "month" : "months"} ago`;
  const y = Math.floor(mo / 12);
  return `${y} ${y === 1 ? "year" : "years"} ago`;
}
