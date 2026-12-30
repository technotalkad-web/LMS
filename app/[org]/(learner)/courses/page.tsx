import Link from "next/link";
import { BookOpen, ArrowRight } from "lucide-react";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import { createClient } from "@/lib/supabase/server";
import { DashboardGrid, UnreadableNotice, type GridCard } from "../dashboard/dashboard-grid";
import { individualReleaseAt } from "@/lib/learner/release";
import { myGroupIdsServer } from "@/lib/org/groups";
import { individualCardOf, individualResultOf } from "@/lib/scoring/context-read";
import { readGrantRows } from "@/lib/paths/facts-read";

/**
 * /{org}/courses — All my enrolled courses.
 *
 * Lists every course the learner holds on its own (direct, team, group,
 * org-wide, and every "Everyone" course), with status filtering (All / In
 * progress / Not started / Completed) via the shared DashboardGrid component.
 * A course held only inside a Learning Path has no card here (ADR 0024 step
 * 42): it is opened from its path, and a card would show no true status.
 *
 * History:
 *   - #142 stubbed this as a redirect to /dashboard while the listing
 *     was un-built. Tenants linked here from the nav bar, but they got
 *     bounced and missed the dedicated course-only view.
 *   - #143 (this file) replaces the stub with a real page.
 *
 * Data flow: mirrors the course-card half of dashboard/page.tsx but
 * skips the learning-path tiles, announcements banner, KPIs, and the
 * 48hr deadline callout. Just courses, full list. If we ever need to
 * keep both surfaces in lockstep, extract the GridCard build into
 * lib/learner/enrolled-courses.ts and have both pages call it.
 */

export const dynamic = "force-dynamic";

type Course = {
  id: string;
  title: string;
  description: string | null;
  current_version_id: string | null;
  updated_at: string;
  thumbnail_url: string | null;
  thumbnail_fit: string | null;
  thumbnail_pos_x: number | null;
  thumbnail_pos_y: number | null;
  visibility?: "private" | "org_public";
};

type Version = {
  id: string;
  course_id: string;
  version_number: number;
};

type Assignment = {
  id: string;
  course_id: string;
  assignee_type: "user" | "org" | "team" | "group";
  group_id?: string | null;
  user_id: string | null;
  team_id: string | null;
  due_at: string | null;
  release_at: string | null;
  assigned_at: string;
};

type Attempt = {
  id: string;
  course_version_id: string;
  completion_status: "in_progress" | "completed";
  success_status: "unknown" | "passed" | "failed";
  score: number | null;
  started_at: string;
  completed_at: string | null;
  progress_pct?: number | null;
  /** ADR 0004 step 11: an abandoned (reset) attempt is never in progress. */
  status?: string | null;
  /** 0103 (ADR 0014): a revision visit's row; undefined before the migration (= false). */
  is_revision?: boolean | null;
};

export default async function CoursesIndexPage({
  params,
}: {
  params: Promise<{ org: string }>;
}) {
  const { org: orgSlug } = await params;
  const { user, org } = await requireOrgAccess(orgSlug);
  const supabase = await createClient();

  // ---- Teams this user is on ----
  const { data: myTeamRows } = await supabase
    .from("team_members")
    .select("team_id, teams!inner(organization_id)")
    .eq("user_id", user.id);
  const myTeamIds = ((myTeamRows ?? []) as Array<{
    team_id: string;
    teams: { organization_id: string } | Array<{ organization_id: string }>;
  }>)
    .filter((r) => {
      const t = Array.isArray(r.teams) ? r.teams[0] : r.teams;
      return t?.organization_id === org.id;
    })
    .map((r) => r.team_id);

  // ---- Direct course assignments (select * = 0069 deploy safety) ----
  const { data: assignmentRows, error: assignmentsErr } = await supabase
    .from("course_assignments")
    .select("*")
    .eq("organization_id", org.id);
  const assignments = (assignmentRows ?? []) as Assignment[];
  // ---- Path assignments → the path names for the cards' badge ----
  const { data: pathAssignRows } = await supabase
    .from("learning_path_assignments")
    .select("*")
    .eq("organization_id", org.id);
  const allPathAssigns = (pathAssignRows ?? []) as Array<{
    path_id: string;
    assignee_type: "user" | "org" | "team" | "group";
    user_id: string | null;
    team_id: string | null;
    group_id?: string | null;
  }>;
  // Custom Group assignments (0069): resolved live, only when present.
  const myGroupIds =
    assignments.some((a) => a.assignee_type === "group") ||
    allPathAssigns.some((a) => a.assignee_type === "group")
      ? await myGroupIdsServer(org.id, user.id)
      : new Set<string>();

  const mine = assignments.filter(
    (a) => a.assignee_type === "user" && a.user_id === user.id
  );
  const mineTeams = assignments.filter(
    (a) =>
      a.assignee_type === "team" &&
      a.team_id &&
      myTeamIds.includes(a.team_id)
  );
  const mineGroups = assignments.filter(
    (a) => a.assignee_type === "group" && a.group_id && myGroupIds.has(a.group_id)
  );
  const orgWide = assignments.filter((a) => a.assignee_type === "org");
  const directCourseIds = Array.from(
    new Set([...mine, ...mineTeams, ...mineGroups, ...orgWide].map((a) => a.course_id))
  );

  const myPathIds = Array.from(
    new Set(
      allPathAssigns
        .filter(
          (a) =>
            (a.assignee_type === "user" && a.user_id === user.id) ||
            a.assignee_type === "org" ||
            (a.assignee_type === "team" &&
              a.team_id &&
              myTeamIds.includes(a.team_id)) ||
            (a.assignee_type === "group" && a.group_id && myGroupIds.has(a.group_id))
        )
        .map((a) => a.path_id)
    )
  );

  const { data: stepRows } = myPathIds.length
    ? await supabase
        .from("learning_path_courses")
        .select("path_id, course_id, learning_paths!inner(name, is_active)")
        .in("path_id", myPathIds)
    : { data: [] };
  type StepRaw = {
    path_id: string;
    course_id: string;
    learning_paths:
      | { name: string; is_active: boolean }
      | Array<{ name: string; is_active: boolean }>;
  };
  const activePathSteps = ((stepRows ?? []) as StepRaw[]).filter((s) => {
    const p = Array.isArray(s.learning_paths)
      ? s.learning_paths[0]
      : s.learning_paths;
    return p?.is_active;
  });
  const pathNameByCourseId = new Map<string, string>();
  for (const s of activePathSteps) {
    if (pathNameByCourseId.has(s.course_id)) continue;
    const p = Array.isArray(s.learning_paths)
      ? s.learning_paths[0]
      : s.learning_paths;
    if (p?.name) pathNameByCourseId.set(s.course_id, p.name);
  }

  // ---- Org-public courses (#visibility) ----
  // Every member of the org sees these regardless of assignment. We pull
  // them separately and union with the assigned set. Cards
  // sourced only via org_public are tagged source='org' so the existing
  // UI affordances ("Org-wide") describe them correctly.
  const { data: orgPublicCourseRows, error: orgPublicCoursesErr } = await supabase
    .from("courses")
    .select("id")
    .eq("organization_id", org.id)
    .eq("is_active", true)
    .eq("visibility", "org_public");
  const orgPublicCourseIds = ((orgPublicCourseRows ?? []) as Array<{
    id: string;
  }>).map((r) => r.id);

  const allCourseIds = Array.from(
    new Set([...directCourseIds, ...orgPublicCourseIds])
  );

  // ---- Empty state ----
  // A failed read is never "no courses".
  const holdingsUnreadable = !!(assignmentsErr || orgPublicCoursesErr);
  if (allCourseIds.length === 0) {
    return holdingsUnreadable ? <UnreadableNotice /> : <EmptyCourses orgSlug={orgSlug} />;
  }

  // ---- Courses (active only) ----
  const { data: courseRows, error: coursesErr } = await supabase
    .from("courses")
    .select(
      "id, title, description, current_version_id, updated_at, thumbnail_url, thumbnail_fit, thumbnail_pos_x, thumbnail_pos_y, visibility"
    )
    .eq("is_active", true)
    .in("id", allCourseIds);
  const courses = (courseRows ?? []) as Course[];
  const courseById = new Map(courses.map((c) => [c.id, c]));

  // ---- Versions ----
  const { data: versionRows, error: versionsErr } = await supabase
    .from("course_versions")
    .select("id, course_id, version_number")
    .in("course_id", allCourseIds);
  const versions = (versionRows ?? []) as Version[];
  const versionById = new Map(versions.map((v) => [v.id, v]));

  // ---- Attempts ----
  const versionIds = versions.map((v) => v.id);
  const { data: attemptRows, error: attemptsErr } = versionIds.length
    ? await supabase
        .from("course_attempts")
        // select("*") for 0075 deploy safety (progress_pct), and for 0107's
        // context columns where they exist (individualResultOf).
        .select("*")
        .eq("user_id", user.id)
        .in("course_version_id", versionIds)
    : { data: [] as Attempt[], error: null };
  const attempts = (attemptRows ?? []) as Attempt[];
  // The learner's approved grants with their context (a granted retake is
  // official); a failed read leaves the cards without a status.
  const grantsRead = await readGrantRows(supabase, user.id, [
    ...new Set(versions.map((v) => v.course_id)),
  ]);
  const attemptsByCourse = new Map<string, Attempt[]>();
  for (const a of attempts) {
    const cid = versionById.get(a.course_version_id)?.course_id;
    if (cid) attemptsByCourse.set(cid, [...(attemptsByCourse.get(cid) ?? []), a]);
  }
  // Each course's Individual result (ADR 0024 step 42), as on the dashboard:
  // the OFFICIAL attempt of the course on its own (0081), never a path's rows.
  // The card shows the status and the score only, which do not depend on the
  // course's pass rule.
  const individualOf = new Map(
    allCourseIds.map((cid) => [
      cid,
      individualResultOf({
        attempts: versionsErr || attemptsErr ? null : attemptsByCourse.get(cid) ?? [],
        grants: grantsRead.ok ? grantsRead.grants.filter((g) => g.course_id === cid) : null,
        passRequired: false,
      }),
    ])
  );
  const resultsUnreadable = [...individualOf.values()].some((r) => !r.ok);
  if (resultsUnreadable) {
    console.warn(JSON.stringify({ event: "course_results_unreadable", where: "library", user_id: user.id }));
  }

  const nowMs = Date.now();
  const reachingRows = [...mine, ...mineTeams, ...mineGroups, ...orgWide];

  // ---- Build cards. User > team > org precedence. ----
  const cards: GridCard[] = [];
  const seen = new Set<string>();
  function pushCard(courseId: string, source: "user" | "team" | "org", dueAt: string | null) {
    if (seen.has(courseId)) return;
    const course = courseById.get(courseId);
    const own = individualOf.get(courseId);
    if (!course || !own) return;
    const releaseAt = individualReleaseAt(
      reachingRows.filter((a) => a.course_id === courseId),
      orgPublicCourseIds.includes(courseId),
      nowMs
    );
    cards.push({
      course_id: course.id,
      title: course.title,
      description: course.description,
      source,
      ...individualCardOf(own, releaseAt),
      releaseAt,
      isRevised: false,
      dueAt,
      pathName: pathNameByCourseId.get(course.id) ?? null,
      thumbnail_url: course.thumbnail_url,
      thumbnail_fit: course.thumbnail_fit,
      thumbnail_pos_x: course.thumbnail_pos_x,
      thumbnail_pos_y: course.thumbnail_pos_y,
    });
    seen.add(courseId);
  }
  for (const a of mine) pushCard(a.course_id, "user", a.due_at);
  for (const a of mineTeams) pushCard(a.course_id, "team", a.due_at);
  // Group assignments render like team assignments (matches dashboard).
  for (const a of mineGroups) pushCard(a.course_id, "team", a.due_at);
  for (const a of orgWide) pushCard(a.course_id, "org", a.due_at);
  // Org-public courses not already pulled in via an assignment. These show up
  // to every member of the org. Tag source='org' so the existing pill UI
  // labels them as org-wide.
  for (const cid of orgPublicCourseIds) pushCard(cid, "org", null);

  // Sort: in-progress first (with due dates), then not_started, then completed.
  // Within each bucket, due-soon courses bubble up.
  const statusRank: Record<GridCard["status"], number> = {
    in_progress: 0,
    not_started: 1,
    upcoming: 2,
    failed: 3,
    completed: 4,
    passed: 5,
    unreadable: 6,
  };
  cards.sort((a, b) => {
    const r = statusRank[a.status] - statusRank[b.status];
    if (r !== 0) return r;
    // Within bucket, due-soon first; nulls last
    const ad = a.dueAt ? new Date(a.dueAt).getTime() : Infinity;
    const bd = b.dueAt ? new Date(b.dueAt).getTime() : Infinity;
    return ad - bd;
  });

  const totals = {
    all: cards.length,
    inProg: cards.filter((c) => c.status === "in_progress").length,
    done: cards.filter(
      (c) => c.status === "completed" || c.status === "passed"
    ).length,
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">
            My courses
          </h1>
          <p className="text-muted mt-1 text-sm">
            All {totals.all} {totals.all === 1 ? "course" : "courses"} assigned
            to you{totals.inProg > 0 ? <> · {totals.inProg} in progress</> : null}
            {totals.done > 0 ? <> · {totals.done} completed</> : null}.
          </p>
        </div>
        <Link
          href={`/${orgSlug}/dashboard`}
          className="text-sm text-muted hover:text-ink transition-colors inline-flex items-center gap-1"
        >
          Back to dashboard <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </header>

      {(holdingsUnreadable || !!coursesErr || resultsUnreadable) && <UnreadableNotice />}

      <DashboardGrid cards={cards} orgSlug={orgSlug} />
    </div>
  );
}

function EmptyCourses({ orgSlug }: { orgSlug: string }) {
  return (
    <div className="max-w-2xl mx-auto py-16 text-center">
      <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-paper border border-line mb-5">
        <BookOpen className="w-6 h-6 text-muted" aria-hidden="true" />
      </div>
      <h1 className="serif text-3xl mb-2">No courses yet</h1>
      <p className="text-muted text-sm mb-6">
        You don&apos;t have any courses assigned right now. When your admin
        assigns one directly or via your team, it&apos;ll show up here.
        Courses in a learning path open from the path.
      </p>
      <Link
        href={`/${orgSlug}/dashboard`}
        className="inline-flex items-center gap-1.5 text-sm text-ink border border-line rounded-md px-4 py-2 hover:bg-paper transition-colors"
      >
        Back to dashboard <ArrowRight className="w-3.5 h-3.5" />
      </Link>
    </div>
  );
}
