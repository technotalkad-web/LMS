import Link from "next/link";
import { redirect } from "next/navigation";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import { canManage } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import {
  IDS_A_READ,
  csvHolds,
  loadPathActivity,
  loadPathAssignments,
  loadPathReport,
  loadPathStepTitles,
  loadPeople,
  readFailure,
  reportCutText,
  reportFailureText,
  type PathReportStatus,
  type ReportFailure,
} from "@/lib/paths/report-read";

// =============================================================================
// /[org]/learning-paths/[pathId]/reports — Path Reports surface.
//
// A Learning Path is a product of its own: this page shows what learners did
// IN this path. The figures come from the path rule in the database
// (lib/paths/report-read.ts, ADR 0024): a step finished directly in the
// Library, or in another path, does not count here.
//
//   - Overall: "Completed" counts the stored completions, which are never
//     undone; the other tiles count the learner's status. A completed learner
//     with a granted retake running is In progress and still Completed.
//     "All current steps done" counts who has done every step of today.
//   - Per step: who started, who is done, the latest official result and score.
//   - Per learner: status, steps done, last activity.
//
// The page makes at most 30 requests, 14 of them before the reads of ROOM.
// What does not fit is cut at a whole learner, and the page says so.
// =============================================================================

export const dynamic = "force-dynamic";

const ROOM = 16;
/** Requests the path rule leaves for the names and dates of the learners shown. */
const KEEP = 6;
const SHOWN = 200;

type Path = {
  id: string;
  name: string;
  organization_id: string;
  sequence_mode: "strict" | "random";
};

export default async function PathReportsPage({
  params,
}: {
  params: Promise<{ org: string; pathId: string }>;
}) {
  const { org: orgSlug, pathId } = await params;
  const { org, role } = await requireOrgAccess(orgSlug);
  if (!canManage(role)) {
    redirect(`/${orgSlug}/dashboard?denied=1`);
  }

  const supabase = await createClient();

  // ---- Verify path is in this org ----
  const { data: pathRow, error: pathError } = await supabase
    .from("learning_paths")
    .select("id, name, organization_id, sequence_mode")
    .eq("id", pathId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (pathError) return <Problem text={reportFailureText(readFailure(pathError), "path_reports", pathId)} />;
  if (!pathRow) redirect(`/${orgSlug}/learning-paths`);
  const path = pathRow as Path;

  const header = (
    <div>
      <Link
        href={`/${orgSlug}/learning-paths`}
        className="text-muted text-sm hover:text-ink transition-colors"
      >
        ← Learning paths
      </Link>
      <div className="flex items-baseline justify-between gap-4 mt-2 mb-1">
        <h1 className="serif text-4xl">{path.name}</h1>
        <span className="text-xs px-2.5 py-1 rounded-full bg-canvas border border-line text-muted uppercase tracking-wide">
          Path reports
        </span>
      </div>
      <p className="text-sm text-muted">
        Path-context attempts only. Standalone launches of the same
        courses are excluded so this surface reflects the path as a
        distinct product. Sequence:{" "}
        <span className="font-medium text-ink">
          {path.sequence_mode === "strict"
            ? "Strict (in order)"
            : "Random (any order)"}
        </span>
        .
      </p>
    </div>
  );

  // ---- The path's rule, from the database ----
  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
  const room = { left: ROOM };
  const unread = (f: ReportFailure) => (
    <div className="max-w-5xl space-y-8">
      {header}
      <Problem text={reportFailureText(f, "path_reports", pathId)} />
    </div>
  );
  const titles = await loadPathStepTitles(supabase, pathId);
  if (!titles.ok) return unread(titles);
  const assignments = await loadPathAssignments(svc, org.id, pathId, room);
  if (!assignments.ok) return unread(assignments);
  const report = await loadPathReport(svc, org.id, pathId, { room, keep: KEEP, steps: titles.steps, assignments });
  if (!report.ok) return unread(report);
  const { learners } = report;

  // ---- Per-step metrics ----
  const stepMetrics = titles.steps.map((s) => {
    const rows = report.steps.filter((r) => r.course_id === s.course_id);
    const scores = rows.flatMap((r) => (r.latest_score === null ? [] : [Number(r.latest_score)]));
    return {
      ...s,
      started: rows.filter((r) => r.started).length,
      done: rows.filter((r) => r.done).length,
      passed: rows.filter((r) => r.latest_result === "passed").length,
      failed: rows.filter((r) => r.latest_result === "failed").length,
      average_score: scores.length > 0 ? scores.reduce((x, y) => x + y, 0) / scores.length : null,
    };
  });

  // ---- Names and dates of the learners shown ----
  // Every name when they fit, so the list is in the order of the addresses.
  const allNamesFit = Math.ceil(learners.length / IDS_A_READ) <= room.left - KEEP / 2;
  const named = allNamesFit ? learners : learners.slice(0, SHOWN);
  const people = await loadPeople(svc, named.map((l) => l.user_id), room);
  const listed = people.ok
    ? named
        .map((l) => ({ ...l, email: people.byId.get(l.user_id)?.email ?? l.user_id.slice(0, 8) }))
        .sort((x, y) => x.email.localeCompare(y.email))
        .slice(0, SHOWN)
    : [];
  const activity = people.ok
    ? await loadPathActivity(svc, org.id, pathId, { room, ids: listed.map((l) => l.user_id) })
    : people;
  const perLearner = activity.ok
    ? listed
        .filter((l) => activity.covers(l.user_id))
        .map((l) => ({ ...l, last_activity: l.status === "not_started" ? null : (activity.byId.get(l.user_id)?.at ?? null) }))
    : [];

  // ---- Overall metrics ----
  const having = (status: PathReportStatus) => learners.filter((l) => l.status === status).length;
  const totals = {
    assigned: learners.length,
    completed: learners.filter((l) => l.completed).length,
    inProgress: having("in_progress"),
    notStarted: having("not_started"),
    failed: having("failed"),
    allStepsDone: learners.filter((l) => l.steps_total > 0 && l.steps_done === l.steps_total).length,
  };
  const completionPct =
    totals.assigned > 0 ? totals.completed / totals.assigned : 0;

  // ---- Render ----
  return (
    <div className="max-w-5xl space-y-8">
      {header}

      {/* §1 Overall */}
      <section>
        <h2 className="serif text-2xl mb-3">Overall</h2>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <BigStat
            label="Assigned learners"
            value={totals.assigned.toLocaleString()}
          />
          <BigStat
            label="Completed"
            value={`${(completionPct * 100).toFixed(0)}%`}
            sub={`${totals.completed.toLocaleString()} of ${totals.assigned.toLocaleString()}`}
            tone={completionPct >= 0.7 ? "good" : completionPct >= 0.4 ? "warn" : "bad"}
          />
          <BigStat
            label="In progress"
            value={totals.inProgress.toLocaleString()}
          />
          <BigStat
            label="Not started"
            value={totals.notStarted.toLocaleString()}
            tone={totals.notStarted === 0 ? "good" : "warn"}
          />
          <BigStat
            label="Failed"
            value={totals.failed.toLocaleString()}
            tone={totals.failed === 0 ? undefined : "bad"}
          />
        </div>
        <p className="text-xs text-muted mt-3">
          All current steps done:{" "}
          <span className="text-ink font-medium">
            {totals.allStepsDone.toLocaleString()} of{" "}
            {totals.assigned.toLocaleString()}
          </span>
        </p>
        {report.cut && (
          <p className="text-xs text-muted mt-2">
            {reportCutText(learners.length, csvHolds(report.total, titles.steps.length))}
          </p>
        )}
      </section>

      {/* §2 Per step */}
      <section>
        <h2 className="serif text-2xl mb-3">Per step</h2>
        <div className="border border-line rounded-2xl bg-paper overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-canvas text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="text-left px-4 py-2 font-medium">#</th>
                <th className="text-left px-4 py-2 font-medium">Course</th>
                <th className="text-right px-4 py-2 font-medium">Started</th>
                <th className="text-right px-4 py-2 font-medium">Done</th>
                <th className="text-right px-4 py-2 font-medium">Passed / Failed</th>
                <th className="text-right px-4 py-2 font-medium">Avg score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {stepMetrics.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-6 text-center text-muted"
                  >
                    This path has no steps yet.
                  </td>
                </tr>
              )}
              {stepMetrics.map((s) => (
                <tr key={s.course_id}>
                  <td className="px-4 py-3 text-muted">{s.step_number}</td>
                  <td className="px-4 py-3 font-medium">
                    <Link
                      href={`/${orgSlug}/library/${s.course_id}/reports`}
                      className="hover:underline"
                    >
                      {s.title}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {s.started}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {s.done}
                    <span className="text-xs text-muted ml-1">
                      (
                      {totals.assigned > 0
                        ? Math.round((s.done / totals.assigned) * 100)
                        : 0}
                      %)
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-xs">
                    <span className="text-emerald-700">{s.passed}</span>
                    <span className="text-muted"> / </span>
                    <span className="text-red-700">{s.failed}</span>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {s.average_score !== null
                      ? `${(s.average_score * 100).toFixed(0)}%`
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* §3 Per learner */}
      <section>
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="serif text-2xl">Per learner</h2>
          <Link
            href={`/${orgSlug}/learning-paths/${pathId}/learners`}
            className="text-xs text-muted hover:text-ink"
          >
            Open filterable learners view →
          </Link>
        </div>
        {!activity.ok ? (
          <Problem text={reportFailureText(activity, "path_reports", pathId)} />
        ) : (
          <div className="border border-line rounded-2xl bg-paper overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-canvas text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">Learner</th>
                  <th className="text-left px-4 py-2 font-medium">Status</th>
                  <th className="text-right px-4 py-2 font-medium">Progress</th>
                  <th className="text-right px-4 py-2 font-medium">
                    Last activity
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {learners.length === 0 && (
                  <tr>
                    <td
                      colSpan={4}
                      className="px-4 py-6 text-center text-muted"
                    >
                      No learners are assigned to this path yet.
                    </td>
                  </tr>
                )}
                {perLearner.map((l) => (
                  <tr key={l.user_id} className="hover:bg-canvas/40">
                    <td className="px-4 py-3 font-medium">{l.email}</td>
                    <td className="px-4 py-3">
                      <StatusPill status={l.status} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {l.steps_done} / {l.steps_total}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-muted">
                      {l.last_activity
                        ? new Date(l.last_activity).toISOString().slice(0, 10)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {activity.ok && perLearner.length < learners.length && (
          <p className="text-xs text-muted mt-2">
            Showing first {perLearner.length.toLocaleString()} of{" "}
            {learners.length.toLocaleString()}. Use the filterable learners
            view for full pagination.
          </p>
        )}
      </section>
    </div>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <div role="alert" className="border border-line rounded-2xl bg-paper p-12 text-muted text-sm text-center">
      {text}
    </div>
  );
}

function BigStat({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "good" | "warn" | "bad";
}) {
  const toneClass =
    tone === "good"
      ? "text-emerald-700"
      : tone === "warn"
        ? "text-amber-700"
        : tone === "bad"
          ? "text-red-700"
          : "text-ink";
  return (
    <div className="border border-line rounded-xl bg-paper p-4">
      <div className="text-[10px] text-muted uppercase tracking-wide">
        {label}
      </div>
      <div className={`serif text-2xl mt-1 ${toneClass}`}>{value}</div>
      {sub && <div className="text-[11px] text-muted mt-0.5">{sub}</div>}
    </div>
  );
}

function StatusPill({ status }: { status: PathReportStatus }) {
  const map: Record<
    PathReportStatus,
    { label: string; cls: string }
  > = {
    not_started: {
      label: "Not started",
      cls: "bg-canvas text-muted border-line",
    },
    in_progress: {
      label: "In progress",
      cls: "bg-amber-50 text-amber-800 border-amber-200",
    },
    completed: {
      label: "Completed",
      cls: "bg-ink text-canvas border-ink",
    },
    failed: {
      label: "Failed",
      cls: "bg-red-100 text-red-800 border-red-200",
    },
  };
  const m = map[status];
  return (
    <span
      className={`px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide border ${m.cls}`}
    >
      {m.label}
    </span>
  );
}
