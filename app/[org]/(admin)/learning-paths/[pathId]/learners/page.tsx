import Link from "next/link";
import { redirect } from "next/navigation";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import { canManage } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { LearnersFilters } from "../../../library/[courseId]/learners/learners-filters";
import {
  csvHolds,
  loadPathActivity,
  loadPathAssignments,
  loadPathReport,
  loadPathSources,
  loadPathStepTitles,
  loadPeople,
  keeping,
  readFailure,
  reportCutText,
  reportFailureText,
  VIA_LABELS,
  type PathReportStatus,
  type ReportFailure,
  type ViaKind,
} from "@/lib/paths/report-read";

// =============================================================================
// Dedicated enrolled-learners page for an admin viewing one learning path.
//
// Mirrors the structure of /library/[courseId]/learners (#152) — same URL-
// driven filter / sort / pagination, same StatusPill, same CSV export
// button. Adapted for paths: the status and the steps done are the path rule's
// (lib/paths/report-read.ts, ADR 0024), counted in this path only: Not started,
// In progress, Failed or Completed (the stored completion, never undone).
//
// Score / attempts aren't meaningful at path level — those columns
// are dropped from the table. "Last activity" is the latest attempt in the
// path, across any step.
//
// The page makes at most 30 requests, 14 of them before the reads of ROOM. It
// reads names, sources and dates for the 50 learners shown, and for everybody
// only when a filter or the sort needs them. What does not fit is cut at a
// whole learner, and the page says so.
//
// Companion CSV export: /api/learning-paths/[pathId]/learners/export
// (parallels /api/courses/[courseId]/learners/export from #155).
//
// History: #153.
// =============================================================================

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
const ROOM = 16;
/** The most requests each read of the shown learners makes: names, sources, dates. */
const NAMES = 1, SOURCES = 3, DATES = 2;
/** What the path rule leaves when one of them is read for everybody. */
const KEEP_FOR_ALL = 8;

type Path = {
  id: string;
  name: string;
  organization_id: string;
};

type Status = PathReportStatus;
const STATUSES: Status[] = ["not_started", "in_progress", "completed", "failed"];
const SORTS = ["last_desc", "last_asc", "email_asc", "progress_desc"] as const;

export default async function PathLearnersPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; pathId: string }>;
  searchParams: Promise<{
    q?: string;
    status?: string;
    via?: string;
    sort?: string;
    page?: string;
  }>;
}) {
  const { org: orgSlug, pathId } = await params;
  const sp = await searchParams;

  const { org, role } = await requireOrgAccess(orgSlug);
  if (!canManage(role)) {
    redirect(`/${orgSlug}/dashboard?denied=1`);
  }

  const q = (sp.q ?? "").trim();
  const statusParam = STATUSES.find((x) => x === sp.status) ?? "all";
  const viaParam = (sp.via ?? "any") as "any" | ViaKind;
  const sort = SORTS.find((x) => x === sp.sort) ?? "last_desc";
  const page = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);

  const supabase = await createClient();

  // ---- fetch path (verifies tenant scope) ----
  const { data: pathRow, error: pathError } = await supabase
    .from("learning_paths")
    .select("id, name, organization_id")
    .eq("id", pathId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!pathRow && !pathError) redirect(`/${orgSlug}/learning-paths`);
  const p = (pathRow ?? { id: pathId, name: "Learning paths", organization_id: org.id }) as Path;

  const unread = (f: ReportFailure) => (
    <div className="max-w-6xl space-y-6">
      <div>
        <Link
          href={`/${orgSlug}/learning-paths`}
          className="text-muted text-sm hover:text-ink transition-colors"
        >
          ← {p.name}
        </Link>
        <h1 className="serif text-4xl mt-2 mb-1">Enrolled learners</h1>
      </div>
      <div role="alert" className="border border-line rounded-2xl bg-paper p-12 text-muted text-sm text-center">
        {reportFailureText(f, "path_learners", p.id)}
      </div>
    </div>
  );

  if (pathError) return unread(readFailure(pathError));

  // ---- everybody: the path rule, and what the filters and the sort need ----
  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
  const room = { left: ROOM };
  const byName = q !== "" || sort === "email_asc";
  const bySource = q !== "" || viaParam !== "any"; // the search also finds employee ids
  const byDate = sort === "last_desc" || sort === "last_asc";
  const shownOnly = (byName ? 0 : NAMES) + (bySource ? 0 : SOURCES) + (byDate ? 0 : DATES);

  const titles = await loadPathStepTitles(supabase, p.id);
  if (!titles.ok) return unread(titles);
  const assignments = await loadPathAssignments(svc, org.id, p.id, room);
  if (!assignments.ok) return unread(assignments);
  const report = await loadPathReport(svc, org.id, p.id, {
    room,
    assignments,
    keep: byName || bySource || byDate ? KEEP_FOR_ALL : shownOnly,
    steps: titles.steps,
  });
  if (!report.ok) return unread(report);
  let learners = report.learners;
  const allPeople = byName
    ? await loadPeople(svc, learners.map((l) => l.user_id), keeping(room, shownOnly + (bySource ? SOURCES : 0) + (byDate ? DATES : 0)))
    : null;
  if (allPeople && !allPeople.ok) return unread(allPeople);
  const allSources = bySource
    ? await loadPathSources(svc, org.id, assignments.rows, {
        room: keeping(room, shownOnly + (byDate ? DATES : 0)),
        learners: learners.map((l) => l.user_id),
      })
    : null;
  if (allSources && !allSources.ok) return unread(allSources);
  const allDates = byDate ? await loadPathActivity(svc, org.id, p.id, { room: keeping(room, shownOnly) }) : null;
  if (allDates && !allDates.ok) return unread(allDates);
  const reads = [allPeople, allSources, allDates];
  learners = learners.filter((l) => reads.every((r) => !r || r.covers(l.user_id)));
  const isCut = report.cut || learners.length < report.learners.length;

  // ---- apply filters ----
  const emailOf = (id: string, people = allPeople) => people?.byId.get(id)?.email ?? id.slice(0, 8);
  const lastOf = (l: { user_id: string; status: Status }, dates = allDates) =>
    l.status === "not_started" ? null : (dates?.byId.get(l.user_id)?.at ?? null);
  const qLower = q.toLowerCase();
  const afterQ = qLower
    ? learners.filter(({ user_id }) => {
        const person = allPeople?.byId.get(user_id);
        const haystack = [
          emailOf(user_id),
          allSources?.of(user_id).employee_id ?? "",
          person?.first_name ?? "",
          person?.last_name ?? "",
          `${person?.first_name ?? ""} ${person?.last_name ?? ""}`.trim(),
        ]
          .map((s) => s.toLowerCase())
          .filter(Boolean);
        return haystack.some((s) => s.includes(qLower));
      })
    : learners;

  const afterVia =
    viaParam === "any" ? afterQ : afterQ.filter((r) => allSources?.of(r.user_id).via.includes(viaParam));

  const statusCounts = {
    all: afterVia.length,
    not_started: afterVia.filter((r) => r.status === "not_started").length,
    in_progress: afterVia.filter((r) => r.status === "in_progress").length,
    completed: afterVia.filter((r) => r.status === "completed").length,
    failed: afterVia.filter((r) => r.status === "failed").length,
  };

  const afterStatus =
    statusParam === "all"
      ? afterVia
      : afterVia.filter((r) => r.status === statusParam);

  // ---- sort ----
  const sorted = afterStatus.slice();
  switch (sort) {
    case "email_asc":
      sorted.sort((a, b) => emailOf(a.user_id).localeCompare(emailOf(b.user_id)));
      break;
    case "progress_desc":
      sorted.sort((a, b) => b.steps_done - a.steps_done);
      break;
    case "last_asc":
      sorted.sort((a, b) =>
        (lastOf(a) ?? "").localeCompare(lastOf(b) ?? "")
      );
      break;
    case "last_desc":
    default:
      sorted.sort((a, b) =>
        (lastOf(b) ?? "").localeCompare(lastOf(a) ?? "")
      );
      break;
  }

  // ---- paginate ----
  const totalRows = sorted.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;
  const onPage = sorted.slice(startIdx, startIdx + PAGE_SIZE);

  // ---- the learners shown: what was not read for everybody ----
  const ids = onPage.map((r) => r.user_id);
  const people = allPeople ?? (await loadPeople(svc, ids, room));
  if (!people.ok) return unread(people);
  const sources = allSources ?? (await loadPathSources(svc, org.id, assignments.rows, { room, ids, learners: ids }));
  if (!sources.ok) return unread(sources);
  const dates = allDates ?? (await loadPathActivity(svc, org.id, p.id, { room, ids }));
  if (!dates.ok) return unread(dates);
  // One page's names, sources and dates fit in what is left; a list that does not is never shown with gaps.
  if (![people, sources, dates].every((read) => ids.every(read.covers))) return unread({ ok: false, missing: false, code: "no_room" });
  const slice = onPage.map((r) => {
    const person = people.byId.get(r.user_id);
    return {
      ...r,
      ...sources.of(r.user_id),
      email: emailOf(r.user_id, people),
      name: [person?.first_name, person?.last_name].filter(Boolean).join(" "),
      last: lastOf(r, dates),
    };
  });

  function hrefWith(updates: Record<string, string | number | null>) {
    const next = new URLSearchParams();
    const all: Record<string, string | number | null | undefined> = {
      q,
      status: statusParam,
      via: viaParam,
      sort,
      page: safePage,
      ...updates,
    };
    for (const [k, v] of Object.entries(all)) {
      if (v === undefined || v === null || v === "") continue;
      const s = String(v);
      if (
        (k === "status" && s === "all") ||
        (k === "via" && s === "any") ||
        (k === "sort" && s === "last_desc") ||
        (k === "page" && s === "1")
      )
        continue;
      next.set(k, s);
    }
    const qs = next.toString();
    return qs
      ? `/${orgSlug}/learning-paths/${p.id}/learners?${qs}`
      : `/${orgSlug}/learning-paths/${p.id}/learners`;
  }

  function SortHeader({
    label,
    sortKey,
    align = "left",
  }: {
    label: string;
    sortKey: typeof sort;
    align?: "left" | "right";
  }) {
    const active = sort === sortKey;
    return (
      <th
        className={`px-4 py-2 font-medium ${
          align === "right" ? "text-right" : "text-left"
        }`}
      >
        <Link
          href={hrefWith({ sort: sortKey, page: 1 })}
          className={`hover:text-ink transition-colors ${
            active ? "text-ink" : ""
          }`}
        >
          {label}
          {active && <span className="ml-1 text-[10px]">▼</span>}
        </Link>
      </th>
    );
  }

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <Link
          href={`/${orgSlug}/learning-paths`}
          className="text-muted text-sm hover:text-ink transition-colors"
        >
          ← {p.name}
        </Link>
        <div className="flex items-baseline justify-between mt-2 mb-1 gap-4 flex-wrap">
          <h1 className="serif text-4xl">Enrolled learners</h1>
          <div className="flex items-center gap-4">
            <a
              href={`/api/learning-paths/${p.id}/learners/export?orgSlug=${encodeURIComponent(orgSlug)}`}
              className="text-sm text-ink border border-line rounded-md px-3 py-1.5 hover:bg-paper transition-colors inline-flex items-center gap-1.5"
              download
              title="Download all enrolled learners as CSV (includes filtered-out rows)"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-3.5 h-3.5"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Download CSV
            </a>
            <div className="text-sm text-muted tabular-nums">
              {totalRows.toLocaleString()} total
              {totalRows !== learners.length && (
                <> · {learners.length.toLocaleString()} matching filters cleared</>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Reuse the same URL-driven filter component as course-learners. */}
      <LearnersFilters counts={statusCounts} />

      {isCut && learners.length > 0 && <p className="text-xs text-muted">{reportCutText(learners.length, csvHolds(report.total, titles.steps.length))}</p>}

      {slice.length === 0 ? (
        <div className="border border-line rounded-2xl bg-paper p-12 text-muted text-sm text-center">
          {learners.length === 0 && isCut ? (
            <>
              This path has too many learners for this search or filter.{" "}
              <Link
                href={hrefWith({ q: null, status: null, via: null, page: 1 })}
                className="text-ink underline-offset-4 hover:underline"
              >
                Clear filters
              </Link>
              .
            </>
          ) : learners.length === 0 ? (
            <>
              No learners are enrolled in this path yet. Assign it from the{" "}
              <Link
                href={`/${orgSlug}/learning-paths`}
                className="text-ink underline-offset-4 hover:underline"
              >
                Paths page
              </Link>
              .
            </>
          ) : (
            <>
              No learners match the current filters.{" "}
              <Link
                href={hrefWith({ q: null, status: null, via: null, page: 1 })}
                className="text-ink underline-offset-4 hover:underline"
              >
                Clear filters
              </Link>
              .
            </>
          )}
        </div>
      ) : (
        <div className="border border-line rounded-2xl bg-paper overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-canvas text-xs uppercase tracking-wide text-muted">
              <tr>
                <SortHeader label="Learner" sortKey="email_asc" />
                <th className="text-left px-4 py-2 font-medium">Source</th>
                <th className="text-left px-4 py-2 font-medium">Status</th>
                <SortHeader
                  label="Progress"
                  sortKey="progress_desc"
                  align="right"
                />
                <SortHeader
                  label="Last activity"
                  sortKey="last_desc"
                  align="right"
                />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {slice.map((r) => (
                <tr key={r.user_id} className="hover:bg-canvas/40">
                  <td className="px-4 py-3 text-sm">
                    <div className="font-medium text-ink truncate">
                      {r.name || r.email}
                    </div>
                    <div className="text-xs text-muted truncate flex items-center gap-2 mt-0.5">
                      {r.employee_id && (
                        <span className="bg-canvas border border-line rounded px-1.5 py-0.5 text-[10px] font-mono shrink-0">
                          {r.employee_id}
                        </span>
                      )}
                      {r.name && <span className="truncate">{r.email}</span>}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted">
                    {r.via.map((v) => VIA_LABELS[v]).join(" · ")}
                  </td>
                  <td className="px-4 py-3">
                    <StatusPill status={r.status} />
                  </td>
                  <td className="px-4 py-3 text-right text-xs tabular-nums whitespace-nowrap">
                    {r.steps_done}/{r.steps_total} courses
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-muted whitespace-nowrap">
                    {r.last
                      ? new Date(r.last).toISOString().slice(0, 10)
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalRows > PAGE_SIZE && (
        <nav className="flex items-center justify-between text-sm text-muted">
          <div>
            Showing{" "}
            <span className="text-ink tabular-nums">
              {(startIdx + 1).toLocaleString()}–
              {Math.min(startIdx + PAGE_SIZE, totalRows).toLocaleString()}
            </span>{" "}
            of{" "}
            <span className="text-ink tabular-nums">
              {totalRows.toLocaleString()}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {safePage > 1 ? (
              <Link
                href={hrefWith({ page: safePage - 1 })}
                className="px-3 py-1.5 border border-line rounded-lg hover:border-ink"
              >
                ← Previous
              </Link>
            ) : (
              <span className="px-3 py-1.5 border border-line rounded-lg opacity-50">
                ← Previous
              </span>
            )}
            <span className="text-xs tabular-nums">
              Page {safePage} of {totalPages}
            </span>
            {safePage < totalPages ? (
              <Link
                href={hrefWith({ page: safePage + 1 })}
                className="px-3 py-1.5 border border-line rounded-lg hover:border-ink"
              >
                Next →
              </Link>
            ) : (
              <span className="px-3 py-1.5 border border-line rounded-lg opacity-50">
                Next →
              </span>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}

function StatusPill({ status }: { status: Status }) {
  const tones: Record<Status, string> = {
    not_started: "bg-canvas text-muted border-line",
    in_progress: "bg-amber-50 text-amber-800 border-amber-200",
    completed: "bg-indigo-50 text-indigo-800 border-indigo-200",
    failed: "bg-red-50 text-red-800 border-red-200",
  };
  const label: Record<Status, string> = {
    not_started: "Not started",
    in_progress: "In progress",
    completed: "Completed",
    failed: "Failed",
  };
  return (
    <span
      className={`inline-block text-[10px] uppercase tracking-wide px-2 py-0.5 rounded-full border ${tones[status]}`}
    >
      {label[status]}
    </span>
  );
}
