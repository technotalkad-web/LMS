import { resolveEmails } from "@/lib/users/emails";
import { redirect } from "next/navigation";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import { canManage } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { loadFieldOptionRows } from "@/lib/org/field-options";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { LearningPathsClient } from "./learning-paths-client";
import { loadScopes, type ContentScopes } from "@/lib/content/scopes";
import { fetchScoringRules } from "@/lib/scoring/resolve";
import { readAllSoft } from "@/lib/db/chunked";
import {
  ASSIGNED_TO,
  csvHolds,
  loadEnrolledOfPaths,
  ownAssignments,
  readEvery,
  reportCutText,
  reportFailureText,
  VIA_LABELS,
  type OwnedAssignment,
  type ReportFailure,
} from "@/lib/paths/report-read";

export const dynamic = "force-dynamic";

export type PathRow = {
  id: string;
  name: string;
  description: string | null;
  slug: string;
  created_at: string;
  duration_minutes: number | null;
  is_active: boolean;
  thumbnail_url: string | null;
  visibility: "private" | "org_public";
  sequence_mode: "strict" | "random";
  /** Human-readable reference code, PTH0005 (null before migration 0079). */
  code?: string | null;
};

export type PathEnrollee = {
  path_id: string;
  user_id: string;
  email: string;
  /** Steps of today with a stored fact, of all steps (loadEnrolledOfPaths says when a fact is missing). */
  done: number;
  total: number;
  /** How they are reached, in words. */
  via: string[];
  /** A stored completion of the path exists. */
  completed: boolean;
  /** The first step without a fact; null when there is none. */
  current: { index: number; title: string } | null;
};

/** The enrolled learners' part of the page's 30 requests. */
const ENROLLED_ROOM = 6;

export type PathCourseRow = {
  path_id: string;
  course_id: string;
  step_number: number;
  release_at: string | null;
  title: string;
};

export type PathAssignmentRow = {
  id: string;
  path_id: string;
  assignee_type: "user" | "org" | "team" | "group";
  user_id: string | null;
  team_id: string | null;
  group_id?: string | null;
  due_at: string | null;
  user_email?: string | null;
  team_name?: string | null;
  group_name?: string | null;
};

export type CourseOption = { id: string; title: string };
export type MemberOption = { user_id: string; email: string; role: string };
export type TeamOption = { id: string; name: string };
export type GroupOption = {
  id: string;
  name: string;
  group_type: "static" | "dynamic";
  member_count: number | null;
};

export default async function LearningPathsPage({
  params,
}: {
  params: Promise<{ org: string }>;
}) {
  const { org: orgSlug } = await params;
  const { org, role } = await requireOrgAccess(orgSlug);
  if (!canManage(role)) {
    redirect(`/${orgSlug}/dashboard`);
  }

  const supabase = await createClient();

  // Every card counts and names these rows: without all of them there is no
  // card that is right, so the words of the failure stand in their place.
  const unread = (f: ReportFailure) => (
    <div>
      <h1 className="serif text-4xl mb-1">Learning paths</h1>
      <div role="alert" className="border border-line rounded-2xl bg-paper p-12 text-muted text-sm text-center mt-8">
        {reportFailureText(f, "paths_index", org.id)}
      </div>
    </div>
  );
  // select("*") brings the human-readable code (0079) where the column exists,
  // without the second read fetchReferenceCodes makes.
  const pathRows = await readEvery<PathRow & { reference_code?: string | null }>((p) => p.id, true, (from, to, counted) =>
    supabase.from("learning_paths").select("*", counted).eq("organization_id", org.id).order("id").range(from, to)
  );
  if (!pathRows.ok) return unread(pathRows);
  const paths: PathRow[] = pathRows.rows
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0)) // the newest first
    .map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      slug: p.slug,
      created_at: p.created_at,
      duration_minutes: p.duration_minutes,
      is_active: p.is_active,
      thumbnail_url: p.thumbnail_url,
      visibility: p.visibility,
      sequence_mode: p.sequence_mode,
      code: p.reference_code ?? null,
    }));

  const pathIds = paths.map((p) => p.id);

  type StepRaw = {
    path_id: string;
    course_id: string;
    step_number: number;
    release_at: string | null;
    courses: { title: string } | { title: string }[];
  };
  const ofPath = (r: { path_id: string }) => r.path_id;
  const stepRows = await readEvery<StepRaw>(ofPath, false, (from, to, counted, only) =>
    supabase
      .from("learning_path_courses")
      .select("path_id, course_id, step_number, release_at, courses!inner(title)", counted)
      .in("path_id", only)
      .order("path_id")
      .order("step_number")
      .order("course_id")
      .range(from, to),
    pathIds
  );
  if (!stepRows.ok) return unread(stepRows);
  const pathCourses: PathCourseRow[] = stepRows.rows.map((s) => {
    const c = Array.isArray(s.courses) ? s.courses[0] : s.courses;
    return {
      path_id: s.path_id,
      course_id: s.course_id,
      step_number: s.step_number,
      release_at: s.release_at,
      title: c?.title ?? "Unknown course",
    };
  });

  const assignmentRows = await readEvery<PathAssignmentRow & OwnedAssignment>(ofPath, false, (from, to, counted, only) =>
    supabase
      .from("learning_path_assignments")
      .select(`id, organization_id, path_id, assignee_type, user_id, team_id, group_id, due_at, ${ASSIGNED_TO}`, counted)
      .in("path_id", only)
      .order("path_id")
      .order("id")
      .range(from, to),
    pathIds
  );
  if (!assignmentRows.ok) return unread(assignmentRows);
  // The list shows every row the caller may see, so one that does not count can be taken out.
  const pathAssignments: PathAssignmentRow[] = assignmentRows.rows.map(({ id, path_id, assignee_type, user_id, team_id, group_id, due_at }) => ({
    id, path_id, assignee_type, user_id, team_id, group_id, due_at,
  }));
  const counting = ownAssignments(assignmentRows.rows, org.id);

  // 0073: per-path attempt scoring rules (fail-soft pre-migration).
  const scoringRules = Object.fromEntries(
    await fetchScoringRules(supabase, "path", pathIds)
  );

  // Course picker options (all courses in this org)
  const courseOptions = await readAllSoft<CourseOption>((from, to) =>
    supabase.from("courses").select("id, title").eq("organization_id", org.id).order("title").order("id").range(from, to)
  );

  // Member + team options for assignment. Who is reached as "Org-wide" depends
  // on the members, so a failed read of them is said over the learners.
  const members = await readEvery<{ user_id: string; role: string }>((m) => m.user_id, true, (from, to, counted) =>
    supabase
      .from("organization_members")
      .select("user_id, role", counted)
      .eq("organization_id", org.id)
      .order("user_id")
      .range(from, to)
  );
  const memberRows = members.ok ? members.rows : [];
  const teamOptions = await readAllSoft<TeamOption>((from, to) =>
    supabase.from("teams").select("id, name").eq("organization_id", org.id).order("name").order("id").range(from, to)
  );

  // Custom Groups (0067) as assignees (0069). Fail-soft: pre-0067 databases
  // simply render no group option.
  let groupOptions: GroupOption[] = [];
  try {
    groupOptions = await readAllSoft<GroupOption>((from, to) =>
      supabase
        .from("org_groups")
        .select("id, name, group_type, member_count")
        .eq("organization_id", org.id)
        .eq("is_active", true)
        .order("name")
        .order("id")
        .range(from, to)
    );
  } catch {
    // org_groups not migrated yet
  }

  // The learners of every path (ADR 0024 steps 43 and 44). When this cannot be
  // read, their tables say so and the rest of the page works as before.
  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
  const enrolled = members.ok
    ? await loadEnrolledOfPaths(
        svc,
        org.id,
        {
          ids: pathIds,
          assignments: counting,
          members: new Set(memberRows.map((m) => m.user_id)),
          stepsEach: Math.ceil(pathCourses.length / Math.max(1, pathIds.length)),
        },
        { left: ENROLLED_ROOM }
      )
    : members;
  const learners = enrolled.ok ? enrolled.learners : [];

  // Resolve emails.
  const userIds = new Set<string>();
  for (const m of memberRows) userIds.add(m.user_id);
  for (const a of counting) if (a.user_id) userIds.add(a.user_id);
  for (const l of learners) userIds.add(l.user_id);
  const emailByUser = await resolveEmails(svc, userIds);
  const memberOptions: MemberOption[] = memberRows.map((m) => ({
    user_id: m.user_id,
    email: emailByUser.get(m.user_id) ?? m.user_id.slice(0, 8),
    role: m.role,
  }));
  // The steps come in the order of step_number.
  const stepsOf = new Map(pathIds.map((id) => [id, pathCourses.filter((pc) => pc.path_id === id)]));
  const pathEnrollees: PathEnrollee[] = learners.map((l) => {
    const steps = stepsOf.get(l.path_id) ?? [];
    const open = steps.findIndex((s) => !l.done.has(s.course_id));
    return {
      path_id: l.path_id,
      user_id: l.user_id,
      email: emailByUser.get(l.user_id) ?? l.user_id.slice(0, 8),
      done: steps.filter((s) => l.done.has(s.course_id)).length,
      total: steps.length,
      via: l.via.map((v) => VIA_LABELS[v]),
      completed: l.completed,
      current: open >= 0 ? { index: open + 1, title: steps[open].title } : null,
    };
  });
  // The paths whose learners could not be read, or not all of them, with the words to show.
  const unreadText = enrolled.ok ? "" : reportFailureText(enrolled, "paths_index", org.id);
  const csvHoldsPath = (id: string) =>
    enrolled.ok && counting.length === pathAssignments.length && csvHolds(enrolled.total, (stepsOf.get(id) ?? []).length);
  const enrolledNotes: Record<string, string> = Object.fromEntries(
    enrolled.ok
      ? [...enrolled.cutPaths].map((id) => [id, reportCutText(pathEnrollees.filter((e) => e.path_id === id).length, csvHoldsPath(id))])
      : pathIds.map((id) => [id, unreadText])
  );

  // 0096: where each path belongs + master data for the pickers.
  const scopeMap = await loadScopes(supabase, org.id, paths.map((p) => ({ type: "path" as const, id: p.id })));
  const scopesByPath: Record<string, ContentScopes> = {};
  for (const p of paths) scopesByPath[p.id] = scopeMap.get(`path:${p.id}`) ?? { common: false, pairs: [] };
  const { data: optRows } = await loadFieldOptionRows(supabase, org.id).then((rows) => ({ data: rows }));
  const optList = (optRows ?? []) as Array<{ id: string; field: string; value: string; parent_id?: string | null }>;
  const verticalById = new Map(optList.filter((o) => o.field === "business_vertical").map((o) => [o.id, o.value]));
  const departmentsByVertical: Record<string, string[]> = {};
  for (const o of optList) {
    if (o.field !== "department" || !o.parent_id) continue;
    const v = verticalById.get(o.parent_id);
    if (v) (departmentsByVertical[v] ??= []).push(o.value);
  }
  const scopeOptions = { verticals: [...verticalById.values()].sort(), departmentsByVertical };

  const teamNameById = new Map(teamOptions.map((t) => [t.id, t.name]));
  const groupNameById = new Map(groupOptions.map((g) => [g.id, g.name]));
  for (const a of pathAssignments) {
    if (a.user_id) a.user_email = emailByUser.get(a.user_id) ?? null;
    if (a.team_id) a.team_name = teamNameById.get(a.team_id) ?? null;
    if (a.group_id) a.group_name = groupNameById.get(a.group_id) ?? null;
  }

  return (
    <LearningPathsClient
      orgSlug={orgSlug}
      paths={paths}
      pathCourses={pathCourses}
      pathAssignments={pathAssignments}
      pathEnrollees={pathEnrollees}
      enrolledNotes={enrolledNotes}
      courseOptions={courseOptions}
      memberOptions={memberOptions}
      teamOptions={teamOptions}
      groupOptions={groupOptions}
      scoringRules={scoringRules}
      scopesByPath={scopesByPath}
      scopeOptions={scopeOptions}
    />
  );
}
