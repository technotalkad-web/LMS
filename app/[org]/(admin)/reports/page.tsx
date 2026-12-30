import { resolveEmails } from "@/lib/users/emails";
import Link from "next/link";
import { fetchReferenceCodes } from "@/lib/reference-codes";
import { redirect } from "next/navigation";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import { officialStatuses, countsByCourse, hasOfficialResult, EMPTY_STATUS_COUNTS, attemptCounts, excludeAbandoned } from "@/lib/scoring/status";
import { isRevisionAttempt } from "@/lib/scoring/policy";
import { readPagedWithOptionalColumn } from "@/lib/scoring/attempt-kind";
import { readWithContextFilter, withoutPreviews, type ContextFilterState } from "@/lib/scoring/context-read";
import { canViewReports } from "@/lib/auth/permissions";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import {
  AlertTriangle,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  GraduationCap,
  Map as MapIcon,
  RotateCcw,
  TrendingUp,
  Users as UsersIcon,
} from "lucide-react";
import {
  AdminPageHeader,
  Card,
  EmptyState,
  KpiCard,
  KpiStrip,
  StatusPill,
} from "@/components/admin";
import { CsvButton } from "./_components/csv-button";
import { fetchByIds } from "@/lib/db/chunked";
import { aldsP4Enabled } from "@/lib/alds/flag";
import { D1_SENTENCE, isAnalyticsTier, questionAnalyticsLabel, type AnalyticsTier } from "@/lib/alds/tier";
import { NOT_APPLIED_CSV_HEADER, NOT_APPLIED_REPORT_LIMIT, NOT_APPLIED_SECTION_TITLE, notAppliedReportRows } from "@/lib/xapi/ignored-pass";

type Course = {
  id: string;
  /** Human-readable reference code, MOD0015 (null before migration 0079). */
  code?: string | null;
  title: string;
  slug: string;
  status: "draft" | "published" | "archived";
  current_version_id: string | null;
};

type Version = {
  id: string;
  course_id: string;
  manifest_type: "scorm12" | "cmi5" | "xapi";
};

type Attempt = {
  id: string;
  user_id: string;
  course_version_id: string;
  /** ADR 0004 step 11: 'abandoned' attempts are never in progress. */
  status: string | null;
  /** ADR 0014 (0103): a revision visit's row is never an attempt, a learner in progress or an activity date. */
  is_revision?: boolean | null;
  completion_status: "in_progress" | "completed";
  success_status: "unknown" | "passed" | "failed";
  score: number | null;
  started_at: string;
  completed_at: string | null;
  progress_pct?: number | null;
};

type Assignment = {
  course_id: string;
  assignee_type: "user" | "team" | "org";
  user_id: string | null;
  team_id: string | null;
  due_at: string | null;
};

type Member = { user_id: string; role: string };
type Team = { id: string; name: string };
type TeamLink = { team_id: string; user_id: string };

interface CourseRow {
  course: Course;
  standard: string;
  /** ALDS P4 "Question analytics" label; null = column not shown (flag off or tier unreadable). Display only (D1). */
  questionAnalytics: string | null;
  /** Attempts that were not reset (ADR 0004 step 11). */
  attempts: number;
  /** Reset (abandoned) attempts, shown as "· N reset". */
  resetAttempts: number;
  learners: number;
  completed: number;
  passed: number;
  failed: number;
  inProgress: number;
  avgScore: number | null;
  /** 0075: mean progress % of open attempts (null = no signal). */
  avgProgress: number | null;
  lastActivity: string | null;
}

interface AtRiskRow {
  user_id: string;
  email: string;
  course_id: string;
  course_title: string;
  due_at: string;
  daysOverdue: number;
}

interface TeamSummary {
  team_id: string;
  team_name: string;
  members: number;
  /** Attempts that were not reset (ADR 0004 step 11). */
  attempts: number;
  /** Reset (abandoned) attempts, shown as "· N reset". */
  resetAttempts: number;
  learnersActive: number;
  completed: number;
  passed: number;
  completionRate: number;
}

export default async function ReportsPage({
  params,
}: {
  params: Promise<{ org: string }>;
}) {
  const { org: orgSlug } = await params;
  const { org, role } = await requireOrgAccess(orgSlug);

  if (!canViewReports(role)) {
    redirect(`/${orgSlug}/dashboard?denied=1`);
  }

  // Aggregate with the service role AFTER the role gate (as Learner Analytics
  // does): the SELECT policies on course_attempts / organization_members /
  // course_assignments admit admins only, so a Data Analyst reading through
  // their own session would see every KPI as 0 with no error.
  const supabase = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  const { data: courseRows } = await supabase
    .from("courses")
    .select("id, title, slug, status, current_version_id")
    .eq("organization_id", org.id)
    .order("updated_at", { ascending: false });
  const courses = (courseRows ?? []) as Course[];

  const courseIds = courses.map((c) => c.id);
  // Human-readable codes (0079), fail-soft before the migration.
  const courseCodes = await fetchReferenceCodes(supabase, "courses", courseIds);
  for (const c of courses) c.code = courseCodes.get(c.id) ?? null;
  const { data: versionRows } = courseIds.length
    ? await supabase
        .from("course_versions")
        .select("id, course_id, manifest_type")
        .in("course_id", courseIds)
    : { data: [] };
  const versions = (versionRows ?? []) as Version[];

  // ALDS P4 (ADR 0005 step 11, note (g)): the "Question analytics" column,
  // from a separate read of the analytics tier. Flag off or any read error
  // (0100 not applied) → null and the column is not shown. Display only: no
  // KPI, status or score below reads it (D1).
  let tierByVersion: Map<string, AnalyticsTier | null> | null = null;
  if (aldsP4Enabled() && courseIds.length > 0) {
    try {
      const tierRows = await fetchByIds<{ id: string; analytics_tier: string | null }>(
        supabase,
        "course_versions",
        "id, analytics_tier",
        "course_id",
        courseIds
      );
      tierByVersion = new Map(tierRows.map((r) => [r.id, isAnalyticsTier(r.analytics_tier) ? r.analytics_tier : null]));
    } catch {
      tierByVersion = null;
    }
  }

  // Paginate the unbounded reads. Supabase caps a single response at 1000 rows,
  // which silently truncated every KPI once an org crossed ~1000 attempts /
  // members / assignments — wrong numbers with no error. (C1) Aggregation stays
  // in JS; for very large tenants the next optimization is the per-course
  // matviews (mv_course_*, refreshed by the now-working cron).
  const fetchAll = async <T,>(
    make: (from: number, to: number) => PromiseLike<{ data: T[] | null }>
  ): Promise<T[]> => {
    const PAGE = 1000;
    let from = 0;
    const all: T[] = [];
    for (;;) {
      const { data } = await make(from, from + PAGE - 1);
      const rows = data ?? [];
      all.push(...rows);
      if (rows.length < PAGE) break;
      from += PAGE;
      if (from >= 500_000) break; // safety ceiling
    }
    return all;
  };

  // ADR 0014 step 7: the attempts select names is_revision through the
  // narrower-select fallback (a database without 0103 has no revision rows),
  // paged by readPagedWithOptionalColumn: the first page decides the column
  // list for every later page. As fetchAll does, a failed page ends the read
  // with the rows read so far, and 500 pages (500,000 rows) is the ceiling.
  // The pages are taken in id order: range pages without an order are not
  // guaranteed to be disjoint, and attempt rows are updated on every progress
  // write, so a row could be counted twice or missed.
  // ADR 0024 steps 49 and 80 (P2-3): a preview moves no number here. Both
  // attempts reads drop `context_kind = 'preview'` rows, one decision for the
  // page (`previews`); on a database without 0107 the filter's
  // missing-column error reads today's select once (readWithContextFilter).
  const ATTEMPT_COLUMNS =
    "id, user_id, course_version_id, status, completion_status, success_status, score, started_at, completed_at, progress_pct";
  const previews: ContextFilterState = { applies: null };
  const { data: attemptRows, error: attemptsErr } = await readPagedWithOptionalColumn<unknown>(
    "is_revision",
    (columns, f, t) =>
      readWithContextFilter(previews, (apply) =>
        withoutPreviews(supabase.from("course_attempts").select(columns).eq("organization_id", org.id), apply).order("id").range(f, t)
      ),
    ATTEMPT_COLUMNS,
    { maxPages: 500 }
  );
  const attempts = attemptRows as Attempt[];

  // ADR 0017 step 14: every attempt whose new-engine guard held a pass, however
  // old: a separate, light read, because the attempts read above never names the
  // column and fetchAll discards errors. The ceiling is expected never to bind; a
  // full page is logged. Before 0104 the read answers `{ error }`, and the
  // section, its card and the marker are not rendered at all. The same when the
  // attempts read ended early: the rows are joined to it, and the section's empty
  // state says every such attempt is listed.
  const { data: ignoredRows, error: ignoredErr } = await readWithContextFilter(previews, (apply) =>
    withoutPreviews(supabase.from("course_attempts").select("id, ignored_pass").eq("organization_id", org.id), apply)
      .eq("success_status", "failed")
      .not("ignored_pass", "is", null)
      .order("ignored_pass->>last_at", { ascending: false })
      .limit(NOT_APPLIED_REPORT_LIMIT)
  );
  if ((ignoredRows ?? []).length >= NOT_APPLIED_REPORT_LIMIT) {
    console.warn(JSON.stringify({ event: "ignored_pass_reports_truncated", organization_id: org.id }));
  }
  const notAppliedRows =
    ignoredErr || attemptsErr
      ? null
      : notAppliedReportRows((ignoredRows ?? []) as Array<{ id: string; ignored_pass: unknown }>, attempts);
  const notAppliedAttemptIds = new Set((notAppliedRows ?? []).map((r) => r.attempt.id));

  const members = await fetchAll<Member>((f, t) =>
    supabase
      .from("organization_members")
      .select("user_id, role")
      .eq("organization_id", org.id)
      .range(f, t)
  );

  const assignments = courseIds.length
    ? await fetchAll<Assignment>((f, t) =>
        supabase
          .from("course_assignments")
          .select("course_id, assignee_type, user_id, team_id, due_at")
          .eq("organization_id", org.id)
          .range(f, t)
      )
    : [];

  const { data: teamRows } = await supabase
    .from("teams")
    .select("id, name")
    .eq("organization_id", org.id);
  const teams = (teamRows ?? []) as Team[];

  const { data: teamMemberRows } = teams.length
    ? await supabase
        .from("team_members")
        .select("team_id, user_id")
        .in(
          "team_id",
          teams.map((t) => t.id)
        )
    : { data: [] };
  const teamLinks = (teamMemberRows ?? []) as TeamLink[];

  const userIdSet = new Set<string>();
  for (const m of members) userIdSet.add(m.user_id);
  for (const a of attempts) userIdSet.add(a.user_id);
  for (const a of assignments) if (a.user_id) userIdSet.add(a.user_id);
  const emailByUser = new Map<string, string>();
  if (userIdSet.size > 0) {
    const svc = createServiceClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } }
    );
    for (const [id, email] of await resolveEmails(svc, userIdSet)) emailByUser.set(id, email);
  }

  // 0083: extra official attempts granted (approved requests + bulk grants).
  // Fail-soft (0) before the migration lands.
  let extraAttemptsGranted = 0;
  try {
    const svcGrants = createServiceClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } }
    );
    const { count } = await svcGrants
      .from("attempt_requests")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .eq("status", "approved");
    extraAttemptsGranted = count ?? 0;
  } catch {
    /* pre-0083 */
  }

  const versionsByCourse = new Map<string, Version[]>();
  const versionById = new Map<string, Version>();
  for (const v of versions) {
    versionById.set(v.id, v);
    const arr = versionsByCourse.get(v.course_id) ?? [];
    arr.push(v);
    versionsByCourse.set(v.course_id, arr);
  }
  const courseById = new Map(courses.map((c) => [c.id, c]));
  const memberIds = new Set(members.map((m) => m.user_id));
  const teamUserIds = new Map<string, Set<string>>();
  for (const tl of teamLinks) {
    const s = teamUserIds.get(tl.team_id) ?? new Set<string>();
    s.add(tl.user_id);
    teamUserIds.set(tl.team_id, s);
  }

  // Decision 1 (Phase 0a): per-course "failed" = learners whose OFFICIAL
  // attempt failed — not a count of failed attempt rows, which included
  // practice runs. Resolved once for every (learner, course) pair.
  const officialByPair = await officialStatuses(
    supabase,
    org.id,
    attempts.flatMap((a) => {
      const cid = versionById.get(a.course_version_id)?.course_id;
      return cid ? [{ ...a, course_id: cid }] : [];
    })
  );
  const officialCounts = countsByCourse(officialByPair);
  // ADR 0004 step 11: a pair whose only attempts were reset is not started,
  // so it never enters the "attempted" denominators of the completion rates.
  const officialPairs = [...officialByPair.values()].filter((v) => v.status !== "not_started");
  // Activity (learners, last activity, attempt counts) comes from the attempts
  // that were not reset; reset ones are shown as a "· N reset" suffix.
  const liveAttempts = excludeAbandoned(attempts);

  const rows: CourseRow[] = courses.map((c) => {
    const courseVersions = versionsByCourse.get(c.id) ?? [];
    const versionIds = new Set(courseVersions.map((v) => v.id));
    const myAttempts = attempts.filter((a) => versionIds.has(a.course_version_id));
    // Decision 1 (Phase 0a): Completed / Passed / Failed are LEARNER counts
    // from each learner's OFFICIAL attempt (a practice run never counts), so
    // the three columns share one unit and agree with the report matviews.
    const oc = officialCounts.get(c.id) ?? EMPTY_STATUS_COUNTS;
    const completed = oc.completed + oc.passed + oc.failed;
    const passed = oc.passed;
    const failed = oc.failed;
    // ADR 0004 step 11: an abandoned (reset) attempt is never in progress;
    // ADR 0014: nor is a revision visit's open row.
    const inProgress = myAttempts.filter(
      (a) =>
        a.completion_status !== "completed" &&
        a.success_status !== "passed" &&
        a.status !== "abandoned" &&
        !isRevisionAttempt(a)
    ).length;
    const myLive = excludeAbandoned(myAttempts);
    // A reset attempt can carry a mid-run score; it never counts (ADR 0004 step 11).
    const scored = myLive.filter((a) => typeof a.score === "number");
    const avgScore =
      scored.length === 0
        ? null
        : scored.reduce((s, a) => s + (a.score ?? 0), 0) / scored.length;
    // 0075: how far the still-open attempts are, on average (null = the
    // package reports no progress signal).
    const openWithProgress = myAttempts.filter(
      (a) =>
        a.completion_status !== "completed" &&
        a.success_status !== "passed" &&
        a.status !== "abandoned" &&
        !isRevisionAttempt(a) &&
        typeof a.progress_pct === "number"
    );
    const avgProgress =
      openWithProgress.length === 0
        ? null
        : Math.round(openWithProgress.reduce((s, a) => s + (a.progress_pct ?? 0), 0) / openWithProgress.length);
    const myCounts = attemptCounts(myAttempts);
    const lastActivity =
      myLive
        .map((a) => a.completed_at ?? a.started_at)
        .filter((x): x is string => !!x)
        .sort()
        .pop() ?? null;

    const currentVersion = c.current_version_id
      ? versionById.get(c.current_version_id)
      : courseVersions[0];

    return {
      course: c,
      standard: currentVersion?.manifest_type ?? "-",
      questionAnalytics: tierByVersion
        ? currentVersion
          ? questionAnalyticsLabel(tierByVersion.get(currentVersion.id), currentVersion.manifest_type)
          : "-"
        : null,
      attempts: myCounts.live,
      resetAttempts: myCounts.reset,
      learners: new Set(myLive.map((a) => a.user_id)).size,
      completed,
      passed,
      failed,
      inProgress,
      avgScore,
      avgProgress,
      lastActivity,
    };
  });

  const now = Date.now();
  const courseCompletedBy = new Map<string, Set<string>>();
  for (const a of attempts) {
    if (a.completion_status === "completed" || a.success_status === "passed") {
      const v = versionById.get(a.course_version_id);
      if (!v) continue;
      const s = courseCompletedBy.get(v.course_id) ?? new Set<string>();
      s.add(a.user_id);
      courseCompletedBy.set(v.course_id, s);
    }
  }

  type Pair = { user_id: string; course_id: string; due_at: string };
  const dueByPair = new Map<string, Pair>();
  function offer(user_id: string, course_id: string, due_at: string | null) {
    if (!due_at) return;
    const key = `${user_id}|${course_id}`;
    const cur = dueByPair.get(key);
    if (!cur || cur.due_at > due_at) dueByPair.set(key, { user_id, course_id, due_at });
  }
  for (const a of assignments) {
    if (!a.due_at) continue;
    if (a.assignee_type === "user" && a.user_id) {
      offer(a.user_id, a.course_id, a.due_at);
    } else if (a.assignee_type === "team" && a.team_id) {
      const teamUsers = teamUserIds.get(a.team_id) ?? new Set<string>();
      for (const uid of teamUsers) offer(uid, a.course_id, a.due_at);
    } else if (a.assignee_type === "org") {
      for (const uid of memberIds) offer(uid, a.course_id, a.due_at);
    }
  }
  const atRisk: AtRiskRow[] = [];
  for (const p of dueByPair.values()) {
    const dueTime = new Date(p.due_at).getTime();
    if (dueTime >= now) continue;
    const done = courseCompletedBy.get(p.course_id)?.has(p.user_id) ?? false;
    if (done) continue;
    const course = courseById.get(p.course_id);
    if (!course) continue;
    atRisk.push({
      user_id: p.user_id,
      email: emailByUser.get(p.user_id) ?? p.user_id.slice(0, 8),
      course_id: p.course_id,
      course_title: course.title,
      due_at: p.due_at,
      daysOverdue: Math.floor((now - dueTime) / (1000 * 60 * 60 * 24)),
    });
  }
  atRisk.sort((a, b) => b.daysOverdue - a.daysOverdue);

  const teamSummaries: TeamSummary[] = teams.map((t) => {
    const memberSet = teamUserIds.get(t.id) ?? new Set<string>();
    const teamAttempts = attempts.filter((a) => memberSet.has(a.user_id));
    const teamCounts = attemptCounts(teamAttempts);
    // Learner×course results under the OFFICIAL rule (decision 1): one unit
    // for completed / passed, and a rate over the pairs the team attempted.
    const teamPairs = officialPairs.filter((v) => memberSet.has(v.user_id));
    const completed = teamPairs.filter((v) => hasOfficialResult(v.status)).length;
    const passed = teamPairs.filter((v) => v.status === "passed").length;
    const learnersActive = new Set(excludeAbandoned(teamAttempts).map((a) => a.user_id)).size;
    const completionRate = teamPairs.length === 0 ? 0 : completed / teamPairs.length;
    return {
      team_id: t.id,
      team_name: t.name,
      members: memberSet.size,
      attempts: teamCounts.live,
      resetAttempts: teamCounts.reset,
      learnersActive,
      completed,
      passed,
      completionRate,
    };
  });

  const totals = {
    courses: courses.length,
    coursesWithActivity: rows.filter((r) => r.attempts > 0).length,
    attempts: liveAttempts.length,
    // attemptCounts: the abandoned rows only. `attempts.length - liveAttempts.length`
    // would also count revision rows (excluded from liveAttempts) as resets.
    resetAttempts: attemptCounts(attempts).reset,
    learnersWithActivity: new Set(liveAttempts.map((a) => a.user_id)).size,
    totalUsers: members.length,
    // Learner×course results under the OFFICIAL rule (decision 1).
    completed: officialPairs.filter((v) => hasOfficialResult(v.status)).length,
    passed: officialPairs.filter((v) => v.status === "passed").length,
  };
  // Of the learner×course pairs attempted, the share with an official result;
  // of those with a result, the share that passed.
  const completionRate = officialPairs.length === 0 ? 0 : totals.completed / officialPairs.length;
  const passRate = totals.completed === 0 ? 0 : totals.passed / totals.completed;

  // The Avg score KPI folds the rows that count for scoring (excludeAbandoned),
  // as the per-course Avg score does: a revision visit is never scored
  // (ADR 0014) and a reset attempt never counts (ADR 0004 step 11), so neither
  // row's score enters it.
  const scoredAll = liveAttempts.filter((a) => typeof a.score === "number");
  const avgScoreOverall =
    scoredAll.length === 0
      ? null
      : scoredAll.reduce((s, a) => s + (a.score ?? 0), 0) / scoredAll.length;

  const courseCsvRows = rows.map((r) => [
    r.course.code ?? "",
    r.course.title,
    r.standard,
    r.attempts,
    r.learners,
    r.completed,
    r.passed,
    r.failed,
    r.avgScore === null ? "" : (r.avgScore * 100).toFixed(2) + "%",
    r.avgProgress === null ? "" : r.avgProgress + "%",
    r.lastActivity ? new Date(r.lastActivity).toISOString().slice(0, 10) : "",
  ]);
  const atRiskCsvRows = atRisk.map((r) => [
    r.email,
    r.course_title,
    new Date(r.due_at).toISOString().slice(0, 10),
    r.daysOverdue,
  ]);
  const notAppliedCsvRows = (notAppliedRows ?? []).map((r) => {
    const v = versionById.get(r.attempt.course_version_id);
    const course = v ? courseById.get(v.course_id) : null;
    return [
      emailByUser.get(r.attempt.user_id) ?? r.attempt.user_id.slice(0, 8),
      course?.title ?? "",
      "Failed",
      r.attempt.score === null ? "" : fmtPct(r.attempt.score),
      r.ignoredPasses,
      r.lastAt ?? "",
      r.attempt.id,
    ];
  });
  const teamCsvRows = teamSummaries.map((t) => [
    t.team_name,
    t.members,
    t.attempts,
    t.learnersActive,
    t.completed,
    t.passed,
    (t.completionRate * 100).toFixed(1) + "%",
  ]);

  const recent = [...attempts]
    .sort((a, b) => (b.started_at > a.started_at ? 1 : -1))
    .slice(0, 20);

  const reportModules: Array<{
    title: string;
    description: string;
    icon: React.ReactNode;
    href: string;
    badge?: string;
  }> = [
    {
      title: "Course performance",
      description: "Per-course attempts, learners, pass/fail breakdowns.",
      icon: <BookOpen className="w-5 h-5" />,
      href: `#per-course`,
      badge: `${rows.length}`,
    },
    {
      title: "Team breakdown",
      description: "Compare engagement and completion across teams.",
      icon: <UsersIcon className="w-5 h-5" />,
      href: `#per-team`,
      badge: `${teamSummaries.length}`,
    },
    {
      title: "At-risk learners",
      description: "Members overdue on at least one assigned course.",
      icon: <AlertTriangle className="w-5 h-5" />,
      href: `#at-risk`,
      badge: `${atRisk.length}`,
    },
    ...(notAppliedRows
      ? [
          {
            title: NOT_APPLIED_SECTION_TITLE,
            description: "Passes received after a final fail on the same attempt and not applied.",
            icon: <AlertTriangle className="w-5 h-5" />,
            href: `#not-applied`,
            badge: `${notAppliedRows.length}`,
          },
        ]
      : []),
    {
      title: "Recent attempts",
      description: "Live feed of the latest course launches and results.",
      icon: <TrendingUp className="w-5 h-5" />,
      href: `#recent`,
    },
    {
      title: "Learning paths",
      description: "Track progress through multi-course curricula.",
      icon: <MapIcon className="w-5 h-5" />,
      href: `/${orgSlug}/learning-paths`,
    },
    {
      title: "Certificates",
      description: "Issued certificates and learner credentials.",
      icon: <Award className="w-5 h-5" />,
      href: `/${orgSlug}/library`,
    },
  ];

  return (
    <div>
      <AdminPageHeader
        title="Reports"
        description={`Track learner progress and engagement across ${org.name}.`}
      />

      <KpiStrip>
        <KpiCard
          label="Active learners"
          value={totals.learnersWithActivity}
          icon={<GraduationCap className="w-4 h-4" />}
        />
        <KpiCard
          label="Completions"
          value={totals.completed}
          icon={<CheckCircle2 className="w-4 h-4" />}
          accent="text-emerald-600"
        />
        <KpiCard
          label="Avg score"
          value={avgScoreOverall === null ? "-" : fmtPct(avgScoreOverall)}
          icon={<BarChart3 className="w-4 h-4" />}
        />
        <KpiCard
          label="Pass rate"
          value={fmtPct(passRate)}
          icon={<TrendingUp className="w-4 h-4" />}
        />
        <KpiCard
          label="Overdue"
          value={atRisk.length}
          icon={<AlertTriangle className="w-4 h-4" />}
          accent={atRisk.length > 0 ? "text-red-600" : undefined}
        />
        <KpiCard
          label="Extra attempts granted"
          value={extraAttemptsGranted}
          icon={<RotateCcw className="w-4 h-4" />}
        />
      </KpiStrip>

      <h2 className="serif text-xl mb-3 text-ink">Report modules</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 mb-10">
        {reportModules.map((m) => (
          <Link
            key={m.title}
            href={m.href}
            className="group bg-paper border border-line rounded-xl p-4 transition-all hover:border-ink/30 hover:shadow-sm flex items-start gap-3"
          >
            <div className="shrink-0 w-10 h-10 rounded-lg bg-canvas border border-line flex items-center justify-center text-ink">
              {m.icon}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="serif text-lg text-ink truncate">{m.title}</h3>
                {m.badge && (
                  <span className="text-[11px] font-semibold text-muted bg-canvas border border-line px-1.5 py-0.5 rounded-full tabular-nums">
                    {m.badge}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted mt-0.5">{m.description}</p>
            </div>
            <ChevronRight className="w-4 h-4 text-muted group-hover:text-ink shrink-0 mt-2 transition-colors" />
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-10">
        <KpiCard label="Total users" value={totals.totalUsers} />
        <KpiCard
          label="Active courses"
          value={`${totals.coursesWithActivity} / ${totals.courses}`}
        />
        <KpiCard
          label="Attempts"
          value={totals.attempts}
          trend={totals.resetAttempts > 0 ? `+ ${totals.resetAttempts} reset` : undefined}
        />
        <KpiCard label="Completion rate" value={fmtPct(completionRate)} />
      </div>

      <section id="at-risk" className="mb-10 scroll-mt-6">
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="serif text-xl text-ink">At-risk learners</h2>
          <CsvButton
            filename="at-risk.csv"
            header={["Learner", "Course", "Due", "Days overdue"]}
            rows={atRiskCsvRows}
          />
        </div>
        <p className="text-xs text-muted mb-3">
          The Attention Center counts overdue learning differently, so its number may not match this list.
        </p>
        {atRisk.length === 0 ? (
          <Card className="p-0">
            <EmptyState
              icon={<CheckCircle2 className="w-5 h-5" />}
              title="Nobody is overdue"
              description="All assigned courses are on track. Nice work."
            />
          </Card>
        ) : (
          <Card className="overflow-x-auto">
            <div className="max-h-[70vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="bg-canvas text-xs uppercase tracking-wide text-muted sticky top-0 z-10">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">Learner</th>
                  <th className="text-left px-4 py-2 font-medium">Course</th>
                  <th className="text-right px-4 py-2 font-medium">Due</th>
                  <th className="text-right px-4 py-2 font-medium">Overdue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {atRisk.slice(0, 50).map((r, i) => (
                  <tr key={i} className="hover:bg-canvas/50">
                    <td className="px-4 py-3 text-xs">{r.email}</td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/${orgSlug}/library/${r.course_id}`}
                        className="hover:underline"
                      >
                        {r.course_title}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-muted whitespace-nowrap">
                      {new Date(r.due_at).toISOString().slice(0, 10)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-red-700 font-medium">
                      {r.daysOverdue}d
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            {atRisk.length > 50 && (
              <div className="px-4 py-2 text-xs text-muted text-center bg-canvas border-t border-line">
                Showing 50 of {atRisk.length}. Use CSV download for the full list.
              </div>
            )}
          </Card>
        )}
      </section>

      {notAppliedRows && (
        <section id="not-applied" className="mb-10 scroll-mt-6" data-testid="not-applied-section">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="serif text-xl text-ink">{NOT_APPLIED_SECTION_TITLE}</h2>
            <CsvButton
              filename="passed-results-not-applied.csv"
              header={NOT_APPLIED_CSV_HEADER}
              rows={notAppliedCsvRows}
            />
          </div>
          {notAppliedRows.length === 0 ? (
            <Card className="p-0">
              <EmptyState
                icon={<CheckCircle2 className="w-5 h-5" />}
                title="No passed result was held back"
                description="Every attempt that holds an ignored pass is listed here, however old it is."
              />
            </Card>
          ) : (
            <Card className="overflow-x-auto">
              <div className="max-h-[70vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="bg-canvas text-xs uppercase tracking-wide text-muted sticky top-0 z-10">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium">Learner</th>
                    <th className="text-left px-4 py-2 font-medium">Course</th>
                    <th className="text-left px-4 py-2 font-medium">Recorded result</th>
                    <th className="text-right px-4 py-2 font-medium">Score</th>
                    <th className="text-right px-4 py-2 font-medium">Ignored passes</th>
                    <th className="text-right px-4 py-2 font-medium">Last ignored</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {notAppliedRows.slice(0, 50).map((r) => {
                    const v = versionById.get(r.attempt.course_version_id);
                    const course = v ? courseById.get(v.course_id) : null;
                    return (
                      <tr key={r.attempt.id} className="hover:bg-canvas/50" data-testid="not-applied-row">
                        <td className="px-4 py-3 text-xs">
                          {emailByUser.get(r.attempt.user_id) ?? r.attempt.user_id.slice(0, 8)}
                        </td>
                        <td className="px-4 py-3">
                          {course ? (
                            <Link
                              href={`/${orgSlug}/courses/${course.id}/attempts/${r.attempt.id}`}
                              className="hover:underline"
                            >
                              {course.title}
                            </Link>
                          ) : (
                            "-"
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <ResultPill
                            completion={r.attempt.completion_status}
                            success={r.attempt.success_status}
                            status={r.attempt.status}
                            revision={false}
                          />
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {r.attempt.score === null ? "-" : fmtPct(r.attempt.score)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">{r.ignoredPasses}</td>
                        <td className="px-4 py-3 text-right text-xs text-muted whitespace-nowrap">
                          {r.lastAt ? new Date(r.lastAt).toISOString().slice(0, 10) : "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
              {notAppliedRows.length > 50 && (
                <div className="px-4 py-2 text-xs text-muted text-center bg-canvas border-t border-line">
                  Showing 50 of {notAppliedRows.length}. Use CSV download for the full list.
                </div>
              )}
            </Card>
          )}
        </section>
      )}

      <section id="per-course" className="mb-10 scroll-mt-6">
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="serif text-xl text-ink">Per course</h2>
          <CsvButton
            filename="per-course.csv"
            header={[
              "Code",
              "Course",
              "Standard",
              "Attempts",
              "Learners",
              "Completed (learners)",
              "Passed (learners)",
              "Failed (learners)",
              "Avg score",
              "Avg progress (in progress)",
              "Last activity",
            ]}
            rows={courseCsvRows}
          />
        </div>
        {rows.length === 0 ? (
          <Card className="p-0">
            <EmptyState
              icon={<BookOpen className="w-5 h-5" />}
              title="No courses yet"
              description="Once courses get attempts, data lands here."
            />
          </Card>
        ) : (
          <Card className="overflow-x-auto">
            <div className="max-h-[70vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="bg-canvas text-xs uppercase tracking-wide text-muted sticky top-0 z-10">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">Course</th>
                  <th className="text-left px-4 py-2 font-medium">Std</th>
                  {tierByVersion && (
                    <th className="text-left px-4 py-2 font-medium" title={D1_SENTENCE} data-testid="question-analytics-header">
                      Question analytics
                    </th>
                  )}
                  <th className="text-right px-4 py-2 font-medium">Attempts</th>
                  <th className="text-right px-4 py-2 font-medium">Learners</th>
                  <th className="text-right px-4 py-2 font-medium" title="Learners whose official attempt has a result">Completed</th>
                  <th className="text-right px-4 py-2 font-medium" title="Learners whose official attempt passed (practice runs never count)">Passed</th>
                  <th className="text-right px-4 py-2 font-medium" title="Learners whose official attempt failed (practice runs never count)">Failed</th>
                  <th className="text-right px-4 py-2 font-medium">Avg score</th>
                  <th className="text-right px-4 py-2 font-medium" title="Average progress of learners still in progress">Avg progress</th>
                  <th className="text-right px-4 py-2 font-medium">Last activity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => (
                  <tr key={r.course.id} className="hover:bg-canvas/50">
                    <td className="px-4 py-3">
                      <Link
                        href={`/${orgSlug}/library/${r.course.id}`}
                        className="text-ink hover:underline"
                      >
                        {r.course.code && (
                          <span className="font-mono text-xs text-muted mr-2">{r.course.code}</span>
                        )}
                        {r.course.title}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">{r.standard}</td>
                    {tierByVersion && (
                      <td className="px-4 py-3 text-xs text-muted whitespace-nowrap" data-testid="question-analytics">
                        {r.questionAnalytics}
                      </td>
                    )}
                    <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                      {r.attempts}
                      <ResetSuffix n={r.resetAttempts} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.learners}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.completed}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700">
                      {r.passed}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-red-700">
                      {r.failed}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.avgScore === null ? "-" : fmtPct(r.avgScore)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.avgProgress === null ? "-" : `${r.avgProgress}%`}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-muted whitespace-nowrap">
                      {r.lastActivity
                        ? new Date(r.lastActivity).toISOString().slice(0, 10)
                        : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </Card>
        )}
        {tierByVersion && rows.length > 0 && (
          <p className="mt-2 text-xs text-muted" data-testid="question-analytics-d1">
            Question analytics: certified KIVO cmi5 packages only. {D1_SENTENCE}
          </p>
        )}
      </section>

      <section id="per-team" className="mb-10 scroll-mt-6">
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="serif text-xl text-ink">Per team</h2>
          <CsvButton
            filename="per-team.csv"
            header={[
              "Team",
              "Members",
              "Attempts",
              "Active learners",
              "Completed",
              "Passed",
              "Completion rate",
            ]}
            rows={teamCsvRows}
          />
        </div>
        {teamSummaries.length === 0 ? (
          <Card className="p-0">
            <EmptyState
              icon={<UsersIcon className="w-5 h-5" />}
              title="No teams yet"
              description="Create teams to compare engagement across departments."
            />
          </Card>
        ) : (
          <Card className="overflow-x-auto">
            <div className="max-h-[70vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="bg-canvas text-xs uppercase tracking-wide text-muted sticky top-0 z-10">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">Team</th>
                  <th className="text-right px-4 py-2 font-medium">Members</th>
                  <th className="text-right px-4 py-2 font-medium">Attempts</th>
                  <th className="text-right px-4 py-2 font-medium">Active</th>
                  <th className="text-right px-4 py-2 font-medium">Completed</th>
                  <th className="text-right px-4 py-2 font-medium">Passed</th>
                  <th className="text-right px-4 py-2 font-medium">Completion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {teamSummaries.map((t) => (
                  <tr key={t.team_id} className="hover:bg-canvas/50">
                    <td className="px-4 py-3">{t.team_name}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{t.members}</td>
                    <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                      {t.attempts}
                      <ResetSuffix n={t.resetAttempts} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {t.learnersActive}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{t.completed}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700">
                      {t.passed}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {fmtPct(t.completionRate)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </Card>
        )}
      </section>

      <section id="recent" className="scroll-mt-6">
        <h2 className="serif text-xl text-ink mb-3">Recent attempts</h2>
        {recent.length === 0 ? (
          <Card className="p-0">
            <EmptyState
              icon={<TrendingUp className="w-5 h-5" />}
              title="No attempts yet"
              description="Launches and completions will appear here in real time."
            />
          </Card>
        ) : (
          <Card className="overflow-x-auto">
            <div className="max-h-[70vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="bg-canvas text-xs uppercase tracking-wide text-muted sticky top-0 z-10">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">When</th>
                  <th className="text-left px-4 py-2 font-medium">Learner</th>
                  <th className="text-left px-4 py-2 font-medium">Course</th>
                  <th className="text-left px-4 py-2 font-medium">Result</th>
                  <th className="text-right px-4 py-2 font-medium">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {recent.map((a) => {
                  const v = versionById.get(a.course_version_id);
                  const course = v ? courseById.get(v.course_id) : null;
                  const detailHref = course
                    ? `/${orgSlug}/courses/${course.id}/attempts/${a.id}`
                    : null;
                  // ADR 0014: a revision visit is never an attempt, never in
                  // progress and never scored. The feed lists every launch,
                  // which the ADR does not name, so the row stays, labelled
                  // "Review visit" with no score.
                  const revision = isRevisionAttempt(a);
                  return (
                    <tr key={a.id} className="hover:bg-canvas/50">
                      <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                        {detailHref ? (
                          <Link href={detailHref} className="hover:underline">
                            {new Date(a.started_at)
                              .toISOString()
                              .slice(0, 16)
                              .replace("T", " ")}
                          </Link>
                        ) : (
                          new Date(a.started_at)
                            .toISOString()
                            .slice(0, 16)
                            .replace("T", " ")
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {emailByUser.get(a.user_id) ?? a.user_id.slice(0, 8)}
                      </td>
                      <td className="px-4 py-3">
                        {course ? (
                          <Link
                            href={`/${orgSlug}/library/${course.id}`}
                            className="hover:underline"
                          >
                            {course.code && (
                              <span className="font-mono text-xs text-muted mr-2">{course.code}</span>
                            )}
                            {course.title}
                          </Link>
                        ) : (
                          "-"
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <ResultPill
                          completion={a.completion_status}
                          success={a.success_status}
                          status={a.status}
                          revision={revision}
                        />
                        {notAppliedAttemptIds.has(a.id) && (
                          <span
                            className="ml-2 text-[10px] uppercase tracking-wide text-red-700"
                            data-testid="not-applied-marker"
                          >
                            Not applied
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {revision ? (
                          "-"
                        ) : detailHref ? (
                          <Link href={detailHref} className="hover:underline">
                            {a.score === null ? "-" : fmtPct(a.score)}
                          </Link>
                        ) : a.score === null ? (
                          "-"
                        ) : (
                          fmtPct(a.score)
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </Card>
        )}
      </section>
    </div>
  );
}

function ResultPill({
  completion,
  success,
  status,
  revision,
}: {
  completion: "in_progress" | "completed";
  success: "unknown" | "passed" | "failed";
  status: string | null;
  /** A revision visit's row (ADR 0014): "Review visit", before any result. */
  revision: boolean;
}) {
  if (revision) {
    return <StatusPill tone="neutral">Review visit</StatusPill>;
  }
  if (success === "passed") {
    return <StatusPill tone="success">Passed</StatusPill>;
  }
  if (success === "failed") {
    return <StatusPill tone="suspended">Failed</StatusPill>;
  }
  if (completion === "completed") {
    return <StatusPill tone="neutral">Completed</StatusPill>;
  }
  // ADR 0004 step 10: an abandoned attempt is a neutral, terminal "reset",
  // never "In progress" (same wording as the learner course page).
  if (status === "abandoned") {
    return <StatusPill tone="neutral">Reset — module updated</StatusPill>;
  }
  return <StatusPill tone="warning">In progress</StatusPill>;
}

/** "· N reset" after an attempt count (ADR 0004 step 11); nothing when N = 0. */
function ResetSuffix({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span
      className="text-muted text-xs"
      title="Attempts reset by a module update or language switch: never in progress, never official"
    >
      {" "}· {n} reset
    </span>
  );
}

function fmtPct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}
