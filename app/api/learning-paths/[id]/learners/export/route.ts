import { NextResponse } from "next/server";
import { fetchReferenceCodes } from "@/lib/reference-codes";
import { createClient } from "@/lib/supabase/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { accessUnreadableAnswer, requireOrgAccess } from "@/lib/auth/require-org-access";
import { canManage } from "@/lib/auth/permissions";
import {
  CSV_ROOM,
  loadPathActivity,
  loadPathAssignments,
  loadPathReport,
  loadPathSources,
  loadPathStepTitles,
  loadPeople,
  keeping,
  readFailure,
  reportFailureText,
  type ReportFailure,
} from "@/lib/paths/report-read";
import { csvEscape } from "@/lib/util/csv";

/**
 *   GET /api/learning-paths/{id}/learners/export?orgSlug=...
 *
 * Mirrors /api/courses/{courseId}/learners/export (shipped in #155) for
 * the path-learners surface. Returns CSV of every enrolled learner with
 * their status and steps in the path, by the path rule
 * (lib/paths/report-read.ts, ADR 0024).
 *
 * Columns: Employee ID, Email, First name, Last name, Status,
 * Overall progress (%), Current step, Current step progress (%),
 * Courses done, Courses total, Last activity (ISO), Enrolled via.
 * "Overall progress" is the steps done of all steps, whole steps only.
 * "Current step progress" is what the newest attempt on that step reports, a
 * figure to look at: no status and no step done comes from it.
 *
 * All learners or none: a read that failed, or a path with more learners than
 * the 40 requests of one download carry (8 of them before the reads of CSV_ROOM),
 * answers an error, never a shorter file.
 *
 * Admin-only, tenant-scoped. UTF-8 BOM for Excel encoding detection.
 */

/** Requests the names and the sources need after the dates. */
const SOURCES = 3;

const refused = (error: string) => NextResponse.json({ error }, { status: 503, headers: { "cache-control": "no-store" } });

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: pathId } = await params;
  const url = new URL(request.url);
  const orgSlug = url.searchParams.get("orgSlug");
  if (!orgSlug) {
    return NextResponse.json({ error: "orgSlug required" }, { status: 400 });
  }

  const access = await requireOrgAccess(orgSlug).catch(accessUnreadableAnswer);
  if (access instanceof Response) return access;
  const { org, role } = access;
  if (!canManage(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const supabase = await createClient();

  const { data: pathRow, error: pathError } = await supabase
    .from("learning_paths")
    .select("id, name, organization_id")
    .eq("id", pathId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (pathError) return refused(reportFailureText(readFailure(pathError), "path_export", pathId));
  if (!pathRow) {
    return NextResponse.json({ error: "Path not found" }, { status: 404 });
  }
  const p = pathRow as { id: string; name: string; organization_id: string };

  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
  const room = { left: CSV_ROOM };
  const tooMany = () => refused("This path has too many learners for one CSV.");
  const unread = (f: ReportFailure) => (f.code === "no_room" ? tooMany() : refused(reportFailureText(f, "path_export", p.id)));
  const titles = await loadPathStepTitles(supabase, p.id);
  if (!titles.ok) return unread(titles);
  const steps = titles.steps;
  const assignments = await loadPathAssignments(svc, org.id, p.id, room);
  if (!assignments.ok) return unread(assignments);
  const report = await loadPathReport(svc, org.id, p.id, { room, keep: 0, steps, assignments });
  if (!report.ok) return unread(report);
  if (report.cut) return tooMany();
  const activity = await loadPathActivity(svc, org.id, p.id, { room, progress: true });
  if (!activity.ok) return unread(activity);
  const learners = report.learners.map((l) => l.user_id);
  const people = await loadPeople(svc, learners, keeping(room, SOURCES));
  if (!people.ok) return unread(people);
  const sources = await loadPathSources(svc, org.id, assignments.rows, { room, learners });
  if (!sources.ok) return unread(sources);
  if (!report.learners.every((l) => [activity, people, sources].every((read) => read.covers(l.user_id)))) return tooMany();

  const header = [
    "Employee ID",
    "Email",
    "First name",
    "Last name",
    "Status",
    "Overall progress (%)",
    "Current step",
    "Current step progress (%)",
    "Courses done",
    "Courses total",
    "Last activity (ISO)",
    "Enrolled via",
  ];
  const rows: string[][] = [header];

  for (const l of report.learners) {
    const person = people.byId.get(l.user_id);
    const source = sources.of(l.user_id);
    const last = l.status === "not_started" ? undefined : activity.byId.get(l.user_id);
    const current = steps.findIndex((s) => s.course_id === l.next_course_id);
    rows.push([
      source.employee_id ?? "",
      person?.email ?? l.user_id.slice(0, 8),
      person?.first_name ?? "",
      person?.last_name ?? "",
      l.status,
      String(l.steps_total > 0 ? Math.round((l.steps_done / l.steps_total) * 100) : 0),
      current >= 0 ? `Step ${current + 1}: ${steps[current].title}` : "",
      String(last?.newest.get(steps[current]?.course_id ?? "") ?? ""),
      String(l.steps_done),
      String(l.steps_total),
      last?.at ?? "",
      source.via.join("+"),
    ]);
  }

  const headerRow = rows[0];
  const body = rows.slice(1).sort((a, b) => a[1].localeCompare(b[1]));
  const ordered = [headerRow, ...body];

  const csv =
    "\uFEFF" +
    ordered.map((r) => r.map(csvEscape).join(",")).join("\r\n") +
    "\r\n";

  const safeName = p.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  // Human-readable code in the file name (path_learners_PTH0005_..., 0079), fail-soft before the migration.
  const exportCode = (await fetchReferenceCodes(supabase, "learning_paths", [pathRow.id])).get(pathRow.id);
  const filename = `path_learners_${exportCode ? `${exportCode}_` : ""}${safeName}_${stamp}.csv`;

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
