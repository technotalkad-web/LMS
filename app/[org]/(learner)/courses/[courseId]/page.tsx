import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Eye,
  PlayCircle,
  ChevronRight,
} from "lucide-react";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import { canManage, canViewReports } from "@/lib/auth/permissions";
import { learnerCanAccessCourse } from "@/lib/auth/course-access";
import { createClient } from "@/lib/supabase/server";
import { languageDisplay } from "@/lib/i18n/languages";
import { isRevisionAttempt, latestResetRetake } from "@/lib/scoring/policy";
import { grantSnapshotFor, fetchPassRequired, isSchemaMissing, type GrantSnapshot } from "@/lib/scoring/attempt-kind";
import { individualResultOf, readWithContextFilter, withoutPreviews, type ContextFilterState } from "@/lib/scoring/context-read";
import {
  officialHistory,
  officialRetakeState,
  type HistoryEntry,
  type HistoryGrantInfo,
} from "@/lib/scoring/official-history";
import { LocalDateTime } from "@/components/ui/local-datetime";
import { courseEntryOf, type CourseEntry, type CourseHolder, type LaunchContextFacts } from "@/lib/attempts/launch-context";
import { requestDecision, resultStands } from "@/lib/attempts/request-decision";
import { fetchMyRevisits } from "@/lib/attempts/revision-visits";
import { journeysEnabled } from "@/lib/journey/flag";
import { courseProgress } from "@/lib/courses/progress-view";
import {
  ChangeLanguageMenu,
  type ChangeLanguageOption,
} from "./change-language-menu";
import { RequestAttemptButton } from "./request-attempt-button";
import { isReadyVersion } from "@/lib/courses/default-rule";
import {
  NOTICE_NO_REQUEST_LINE,
  ignoredPassCount,
  notAppliedNotice,
  readIgnoredRecord,
} from "@/lib/xapi/ignored-pass";

type Version = {
  id: string;
  version_number: number;
  manifest_type: "scorm12" | "cmi5" | "xapi";
  launch_url: string;
  manifest_data: { title?: string; description?: string; masteryScore?: number };
  uploaded_at: string;
  package_id: string | null;
  /** 0077 — undefined before the migration (= ready). */
  upload_status?: string | null;
};

type Course = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  status: "draft" | "published" | "archived";
  current_version_id: string | null;
  organization_id: string;
  thumbnail_url: string | null;
  thumbnail_pos_x: number | null;
  thumbnail_pos_y: number | null;
  /** 0072 — optional so pre-migration rows read as "visible". */
  show_attempts_history?: boolean;
  visibility?: string | null;
};

type Attempt = {
  id: string;
  course_version_id: string;
  /** 'abandoned' = reset (module updated, language switched or a retake started): terminal, never in progress. */
  status: "in_progress" | "completed" | "passed" | "failed" | "abandoned";
  completion_status: "in_progress" | "completed";
  success_status: "unknown" | "passed" | "failed";
  score: number | null;
  started_at: string;
  completed_at: string | null;
  /** 0075 — undefined before the migration. */
  progress_pct?: number | null;
  /** 0103 (ADR 0014): a revision visit's row; undefined before the migration (= false). */
  is_revision?: boolean | null;
  /** 0107 (ADR 0024): the row's product context; undefined on a database without it. */
  context_kind?: string | null;
  context_key?: string | null;
  learning_path_id?: string | null;
};

export default async function CourseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; courseId: string }>;
  /**
   * ?switch=<lang>: opens the menu's confirm for that language (before ADR 0024 P2-9 the launch page sent rule (1) here; it now goes to the launch's own picker).
   * ?retry=1: the launch page refused this launch (ADR 0014 step 3: fail closed); the learner may retry.
   * ?choose=1: a plain Start of a course held in several products came back here to choose one (courseEntryOf).
   */
  searchParams: Promise<{ switch?: string; retry?: string; choose?: string }>;
}) {
  const { org: orgSlug, courseId } = await params;
  const { switch: switchParam, retry: retryParam, choose: chooseParam } = await searchParams;
  const { org, user, role, impersonation } = await requireOrgAccess(orgSlug);
  // ADR 0024 step 23 (D7, the owner's R6 answer): the role no longer decides
  // who may start this course. Without the mode every role is a learner with
  // real rows; Preview is a mode the report-viewing roles choose, through a
  // link that carries `?mode=preview` (tests/unit/preview-mode-sites.test.ts).
  // `isAdmin` stays for what an admin sees about the course: the attempts
  // section when it is hidden from learners, its badge and the Library link.
  const isAdmin = canManage(role);
  const canPreview = canViewReports(role);

  const supabase = await createClient();
  // select("*") for 0072 deploy safety (show_attempts_history).
  const { data: course } = await supabase
    .from("courses")
    .select("*")
    .eq("id", courseId)
    .eq("organization_id", org.id)
    .maybeSingle();
  if (!course) redirect(`/${orgSlug}/dashboard`);
  // An inactive course is hidden from every role: the launch refuses it in
  // either mode, so there is nothing to start or preview here (ADR 0024 P2-5
  // item 4 moved this off the role).
  if ((course as { is_active?: boolean }).is_active === false) {
    redirect(`/${orgSlug}/dashboard`);
  }
  const c = course as Course;

  // Entitlement: only assigned (direct/org/team) or org_public courses are
  // viewable by learners — closes the private/unassigned-course IDOR. The
  // same rule holds for every role (ADR 0024 step 23): no role opens a
  // course it is not enrolled in. A report-viewing role is refused here and
  // offered a preview instead (step 23, "Buttons"); everyone else goes to
  // the dashboard's notices as before.
  //
  // Impersonation (P2-5 item 3c): requireOrgAccess reads the organisation
  // under the caller's own session before its impersonation branch, so a
  // platform owner who is not a member of this organisation is sent to
  // /select-org first. In practice the impersonation answer here is for a
  // platform owner who is also a member, enrolled or not. The launch refuses
  // that caller's Start, so the page offers the preview only, with its own
  // line (never "not enrolled").
  const access = await learnerCanAccessCourse({
    supabase,
    orgId: org.id,
    userId: user.id,
    courseId: c.id,
    // This page has no mode: it shows the caller's own record, so it never
    // passes without an entitlement (the launch alone takes ?mode=preview).
    preview: false,
    visibility: c.visibility ?? null,
  });
  const previewOnly = !access.allowed || impersonation !== null;
  // Entitled, but not released yet: every role sees the card that says so,
  // with the date and no Start.
  const notReleased = impersonation === null && !access.allowed && access.upcomingAt !== null;
  // Any other viewer that may not preview goes to the dashboard's notices
  // before any further read.
  if (previewOnly && !canPreview && !notReleased) {
    redirect(
      access.upcomingAt
        ? `/${orgSlug}/dashboard?upcoming=${c.id}`
        : `/${orgSlug}/dashboard?denied=course`
    );
  }

  // select("*") for 0077 deploy safety (upload_status).
  const { data: versions, error: versionsErr } = await supabase
    .from("course_versions")
    .select("*")
    .eq("course_id", c.id)
    .order("version_number", { ascending: false });
  const list = (versions ?? []) as Version[];
  // Without a course default: the newest finished version, never an
  // unfinished or failed upload (ADR 0008 D1 keeps failed rows).
  const current = list.find((v) => v.id === c.current_version_id) ?? list.find((v) => isReadyVersion(v.upload_status));
  const versionIds = list.map((v) => v.id);

  // Multi-language packages for this course (#158 Phase 3). The
  // ChangeLanguageMenu silently renders nothing if there are <2 active
  // packages, so this fetch is cheap noise on monolingual courses. Every
  // package is read (the menu keeps the active ones) so the page knows when
  // the course has languages but all of them are hidden: the launch page
  // then sends learners straight back here (ADR 0008 step 13), so the
  // Launch button is replaced by a "Not available right now" state.
  const { data: pkgRows } = await supabase
    .from("course_packages")
    .select("id, language, display_name, is_active, current_version_id")
    .eq("course_id", c.id);
  const allPkgs = (pkgRows ?? []) as Array<{
    id: string;
    language: string | null;
    display_name: string | null;
    is_active: boolean | null;
    current_version_id: string | null;
  }>;
  const activePkgs = allPkgs.filter((p) => p.is_active === true);
  const noActiveLanguage = allPkgs.length > 0 && activePkgs.length === 0;

  // The preview-only card (not enrolled, not released yet, or an
  // impersonation). Its "Preview instead" is gated like the Preview beside
  // Start: a version to run and an active language. Without them the launch
  // would send the viewer straight back here, so the card says why instead.
  if (previewOnly) {
    return (
      <div className="max-w-4xl mx-auto space-y-6">
        <Link
          href={`/${orgSlug}/dashboard`}
          className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"
        >
          <ArrowLeft className="w-4 h-4" /> Back to dashboard
        </Link>
        <div
          className="bg-paper border border-line rounded-2xl shadow-sm p-7 sm:p-9 space-y-4"
          data-testid={impersonation ? "impersonation-preview-only" : "not-enrolled"}
        >
          <h1 className="text-2xl font-semibold leading-tight">{c.title}</h1>
          {/* A preview's refusal and its "Back to course" land here
              (no ?lp= or ?journey= to return to), so the retry notice
              shows on this card too. */}
          {retryParam && (
            <p
              className="text-xs text-red-900 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
              role="alert"
              data-testid="launch-retry-notice"
            >
              Could not open the course. Please try again.
            </p>
          )}
          <p className="text-sm text-ink">
            {impersonation
              ? "You're impersonating, so this course opens as a preview only."
              : access.upcomingAt
                ? "Not released to you yet."
                : "You're not enrolled in this course."}
            {notReleased && access.upcomingAt && (
              <>
                {" "}
                <LocalDateTime iso={access.upcomingAt} prefix="Unlocks " />
              </>
            )}
          </p>
          {canPreview && current && !noActiveLanguage ? (
            <>
              <Link
                href={`/${orgSlug}/courses/${c.id}/launch?mode=preview`}
                data-testid="preview-instead"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-paper border border-line hover:border-ink text-ink px-5 py-3 rounded-xl text-sm font-medium transition-colors"
              >
                <Eye className="w-4 h-4" /> Preview instead
              </Link>
              <p className="text-xs text-muted">A preview is not an official record.</p>
            </>
          ) : canPreview ? (
            <p className="text-sm text-muted" data-testid="preview-unavailable">
              {current
                ? "Not available right now: every language of this course is hidden."
                : "This course doesn't have a version yet."}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  const languageOptions: ChangeLanguageOption[] = activePkgs.map((p) => ({
    id: p.id,
    language: p.language,
    display_label:
      p.display_name ??
      languageDisplay(p.language, "native") ??
      p.language ??
      "Default",
  }));
  // Package → language, for the switch confirmation copy (ALDS P4).
  const packageLanguageOf = new Map(languageOptions.map((o) => [o.id, o.language]));
  let savedLanguage: string | null = null;
  if (languageOptions.length >= 2) {
    const { data: prefRow } = await supabase
      .from("course_language_preferences")
      .select("language")
      .eq("user_id", user.id)
      .eq("course_id", c.id)
      .maybeSingle();
    savedLanguage = (prefRow?.language as string | undefined) ?? null;
  }

  // ADR 0024 P2-5: one person can now hold a preview row and a real row of
  // this course (a Preview by mode, or a staff member's by-role row since the
  // 0107 paste). This page is the caller's own record, so the read drops
  // `context_kind = 'preview'` rows: the official result, the Start label and
  // the "Request another attempt" button follow the real attempts only (step
  // 23: the button follows the attempt's context, not the role). On a
  // database without 0107 the filter's missing-column error reads today's
  // select once (readWithContextFilter; step 72's fallback, no preview split).
  const previews: ContextFilterState = { applies: null };
  const attemptsResp = versionIds.length
    ? await readWithContextFilter(previews, (apply) =>
        withoutPreviews(
          supabase
            .from("course_attempts")
            // select("*") for 0075 deploy safety (progress_pct).
            .select("*")
            .eq("user_id", user.id)
            .in("course_version_id", versionIds),
          apply
        ).order("started_at", { ascending: false })
      )
    : { data: [] as Attempt[], error: null };
  const allAttempts = attemptsResp.data as Attempt[] | null;
  const versionById = new Map(list.map((v) => [v.id, v]));

  // ADR 0014 step 7 (strict reads): one strict grant read, used two ways.
  // On a failed read the history block and the row markers read "History
  // unavailable. Please reload." (a record is never guessed), while the
  // result card and the launch labels take empty retake ids for this one
  // render (display only), and the step 8 notice and ADR 0017's notice stay
  // absent. The learner's own attempt_requests rows are readable through RLS
  // (0083).
  let snapshot: GrantSnapshot | null = null;
  let historyUnavailable = false;
  try {
    // With each grant's context, unless the read above found no 0107.
    snapshot = await grantSnapshotFor(supabase, user.id, c.id, undefined, undefined, previews.applies !== false);
  } catch {
    historyUnavailable = true;
  }
  const passRequired = (await fetchPassRequired(supabase, [c.id])).has(c.id);
  // ADR 0024 step 42: this page is the course on its own, so every result,
  // label, button and list below reads the Individual rows only. A path's and
  // a journey's result live on their own pages. On a database without 0107 the
  // rows are not divided and all of them are read, as before.
  const individual = individualResultOf({
    attempts: versionsErr || attemptsResp.error ? null : allAttempts,
    grants: snapshot?.rows ?? [],
    passRequired,
  });
  if (!individual.ok) {
    // The rows could not be read: say so. "Not started" and a Start would be a guess.
    console.warn(JSON.stringify({ event: "course_results_unreadable", where: "course_page", user_id: user.id }));
    return (
      <div className="max-w-4xl mx-auto space-y-6">
        <Link
          href={`/${orgSlug}/dashboard`}
          className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"
        >
          <ArrowLeft className="w-4 h-4" /> Back to dashboard
        </Link>
        <div className="bg-paper border border-line rounded-2xl shadow-sm p-7 sm:p-9 space-y-4" data-testid="course-result-unreadable">
          <h1 className="text-2xl font-semibold leading-tight">{c.title}</h1>
          <p className="text-sm text-ink">
            Your result on this course could not be loaded right now. Refresh the page to try again.
          </p>
        </div>
      </div>
    );
  }
  const { scoring, retakeIds, unusedGrant } = individual.result;
  // The page's order (newest first), the Individual rows only.
  const ownIds = new Set(individual.result.rows.map((r) => r.id));
  const attempts = (allAttempts ?? []).filter((a) => ownIds.has(a.id));
  // ADR 0014 step 10: a granted retake is running. The CTA resumes it, the
  // review notice is hidden, and the official score card keeps the standing
  // result.
  const liveRetake = individual.result.liveRetake;
  // ADR 0014 step 7: the official-result chain (one definition for every
  // surface) and its retake state.
  const history = officialHistory(attempts, snapshot?.rows ?? []);
  const retakeState = officialRetakeState(history);
  // The service client serves two calls: "Revisited N times" (revision_visits
  // is deny-all, 0103), scoped to the signed-in user's own id and this course,
  // and launch_context (0107: only the service role may execute it), called as
  // the launch page calls it, with the user and the organisation
  // requireOrgAccess answered and nothing from the address. The call is a
  // POST, so Next never memoizes it.
  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
  const [revisits, factsAnswer] = await Promise.all([
    fetchMyRevisits(svc, user.id, c.id),
    svc
      .rpc("launch_context", {
        p_user: user.id,
        p_org: org.id,
        p_course: c.id,
        p_path: null,
        p_enrollment: null,
        p_day_id: null,
        p_day: null,
      })
      .abortSignal(new AbortController().signal),
  ]);
  // Where else the learner holds the course, and what Start may do. Null on a
  // database without 0107 (the function is missing) and when the call failed:
  // no line, no chooser, today's Start, and the launch decides.
  let entry: CourseEntry | null = null;
  const facts = factsAnswer.data as LaunchContextFacts | null;
  if (!factsAnswer.error && facts && facts.v === 1) {
    try {
      entry = courseEntryOf({
        courseId: c.id,
        role,
        facts,
        now: new Date().toISOString(),
        choose: chooseParam === "1",
        ownReleaseAt: access.ownReleaseAt ?? null,
      });
    } catch {
      entry = null;
    }
  }
  if (entry === null && !(factsAnswer.error && isSchemaMissing(factsAnswer.error))) {
    console.warn(JSON.stringify({ event: "course_holders_unreadable", course_id: c.id, code: factsAnswer.error?.code ?? null }));
  }
  const start: CourseEntry["start"] = entry?.start ?? (access.ownReleaseAt ? "upcoming" : "start");
  const notReleasedAt = entry ? entry.upcomingAt : access.ownReleaseAt ?? null;
  // Start opens the course on its own. When it goes into a path or a journey
  // instead, that product's attempt decides, so the Individual result's words
  // ("Review course", "Start granted attempt") would promise the wrong thing.
  const plainStart = start === "start" && (entry === null || entry.own);

  // The names of those paths, in one read on the learner's own session. The
  // same read tells which paths are active for the attempts list of a database
  // without 0107, whose rows of an inactive path open nothing any more.
  const taggedPaths = individual.contextColumns ? [] : attempts.map((a) => a.learning_path_id).filter((id): id is string => !!id);
  const heldPaths = (entry?.holders ?? []).flatMap((h) => (h.kind === "path" ? [h.pathId] : []));
  const pathIds = [...new Set([...heldPaths, ...taggedPaths].map((id) => id.toLowerCase()))];
  type PathRow = {
    id: string;
    name: string | null;
    learning_path_courses: Array<{ step_number: number; courses: { is_active: boolean | null } | Array<{ is_active: boolean | null }> | null }> | null;
  };
  const pathById = new Map<string, PathRow>();
  if (pathIds.length > 0) {
    const { data: pathRows } = await supabase
      .from("learning_paths")
      .select("id, name, learning_path_courses(step_number, courses(is_active))")
      .eq("organization_id", org.id)
      .eq("is_active", true)
      .in("id", pathIds);
    for (const p of (pathRows ?? []) as unknown as PathRow[]) pathById.set(p.id.toLowerCase(), p);
  }
  // One line or button per holder. A path whose name cannot be read is left out.
  const holderLines = (entry?.holders ?? []).flatMap((h) => {
    const label = holderLabel(h, h.kind === "path" ? pathById.get(h.pathId) : undefined);
    return label === null ? [] : [{ holder: h, label }];
  });
  // Each line links to its product's page. While Journeys is switched off that
  // page answers "not found" (ADR 0033 step 2), so its line is left out. The
  // chooser's button stays: the launch never reads the switch (step 5).
  const productLines = holderLines.flatMap(({ holder, label }) => {
    const line = { key: holderKey(holder), label };
    if (holder.kind === "path") return [{ ...line, href: `/${orgSlug}/paths/${holder.pathId}`, link: "Open path" }];
    return journeysEnabled() ? [{ ...line, href: `/${orgSlug}/journey`, link: "Open journey" }] : [];
  });

  // 0083: this learner's extra-attempt request/grant state for the course. A
  // live (approved, unexpired, unused) grant unblocks the launch — the launch
  // gate turns it into a fresh official retake — and suppresses the
  // revisit messaging. Fail-soft (no state) on a pre-0083 database.
  let attemptRequestState: "none" | "pending" | "granted" | "rejected" = "none";
  let grantExpiresAt: string | null = null;
  let requestRejectionNote: string | null = null;
  let hasUnusedGrant = false;
  try {
    const { data: arRows } = await supabase
      .from("attempt_requests")
      // select("*") for 0107 deploy safety (context_key).
      .select("*")
      .eq("user_id", user.id)
      .eq("course_id", c.id)
      .order("created_at", { ascending: false });
    const reqs = ((arRows ?? []) as Array<{
      context_key?: string | null;
      status: string;
      used_at: string | null;
      expires_at: string | null;
      decision_note: string | null;
      // A path's or a journey's request is not this page's.
    }>).filter((r) => (r.context_key ?? "individual") === "individual");
    const nowMs = Date.now();
    const liveGrant = reqs.find(
      (r) => r.status === "approved" && !r.used_at && (!r.expires_at || new Date(r.expires_at).getTime() > nowMs)
    );
    const pending = reqs.find((r) => r.status === "pending");
    if (liveGrant) {
      attemptRequestState = "granted";
      grantExpiresAt = liveGrant.expires_at;
      hasUnusedGrant = true;
    } else if (pending) {
      attemptRequestState = "pending";
    } else if (reqs[0]?.status === "rejected") {
      attemptRequestState = "rejected";
      requestRejectionNote = reqs[0].decision_note;
    }
  } catch {
    /* pre-0083 */
  }
  // The strict grant read's own answer, when the request read above failed.
  if (!hasUnusedGrant && unusedGrant !== null) {
    attemptRequestState = "granted";
    grantExpiresAt = unusedGrant.expires_at;
    hasUnusedGrant = true;
  }

  // ADR 0014 step 11 (1): the learner may ask for another official attempt
  // once an official result exists and no granted retake is live (the rule
  // POST /api/attempt-requests checks too: requestDecision), with no open
  // request or grant already. A pass is not a refusal: the modal warns.
  // With the history unavailable the page cannot tell whether a retake is
  // live, so the button is hidden for this render (the route stays the
  // backstop). ADR 0014 step 9 retired the block rule, so nothing refuses a
  // launch here any more. ADR 0024 step 23: the button follows the
  // attempt's context, not the role. `attempts` holds the Individual rows only, so an
  // admin's or analyst's real attempt can ask for another one, as any
  // learner's can.
  const canRequestAttempt =
    !historyUnavailable &&
    requestDecision({ scoring, attempts }) === "ok" &&
    (attemptRequestState === "none" || attemptRequestState === "rejected");
  // ADR 0017 step 16: the official attempt's record comes with select("*"). The
  // notice reaches every learner, whether or not the attempts history is shown,
  // and only when a pass was really ignored and the grant read was clean: it is a
  // claim about the record, and without the retake ids an older row can read as
  // official (ADR 0014 step 7: absent, never wrong).
  const officialRecord = (scoring.officialAttempt as { ignored_pass?: unknown } | null)?.ignored_pass;
  const notAppliedText =
    !historyUnavailable && scoring.officialStatus === "failed" && ignoredPassCount(officialRecord) > 0
      ? notAppliedNotice(
          readIgnoredRecord(officialRecord)?.failed ?? {
            score: scoring.officialScore,
            at: scoring.officialAttempt?.completed_at,
          }
        )
      : null;
  // The modal's warning when the official result stands (passed, or
  // completed on a module without a pass mark).
  const standingResult: { kind: "passed" | "completed"; scorePct: number | null } | null = resultStands(scoring, passRequired)
    ? {
        kind: scoring.officialStatus === "passed" ? "passed" : "completed",
        scorePct: scoring.officialScore === null ? null : Math.round(scoring.officialScore * 100),
      }
    : null;

  // Sticky completion: a course that was ever completed/passed stays
  // "complete" even after the learner relaunches it (which opens a fresh
  // in-progress attempt). Only show "Resume" when there's an open attempt and
  // the course has never been finished. Otherwise "Relaunch" / "Launch".
  // 0081: completion follows the OFFICIAL attempt; revision runs never count.
  const isComplete = scoring.officialAttempt !== null;
  // ADR 0004 step 10: in progress = an attempt whose STATUS is in_progress.
  // An abandoned attempt keeps completion_status 'in_progress' but is dead,
  // so it never offers "Resume" (the learner would land on 0 %).
  // Only an attempt the launch can resume counts: its version belongs to an
  // ACTIVE language slot (or to no slot: legacy courses launch through
  // current_version_id). An in-progress attempt on a deactivated slot is
  // closed at the next launch (step 9 rule 3) and the learner starts on an
  // active slot, so offering "Resume" there would land them on 0 %.
  const activePackageIds = new Set(languageOptions.map((o) => o.id));
  const resumable = (a: Attempt) => {
    const pkg = versionById.get(a.course_version_id)?.package_id ?? null;
    return pkg === null || activePackageIds.has(pkg);
  };
  // A revision visit's row is never an attempt in progress (ADR 0014 step 7).
  const isInProgress =
    !isComplete &&
    attempts.some((a) => a.status === "in_progress" && !isRevisionAttempt(a) && resumable(a));

  // A one-line note when the learner's latest attempt was reset by an admin
  // action: its package was deactivated or its version is no longer that
  // language's current version (replaced with force-restart). A reset the
  // learner chose (language switch, granted retake) gets no note.
  // The newest NON-REVISION row (the list is ordered started_at desc): a
  // stale revision row the launch page closed is abandoned and newest, and
  // would otherwise read as a reset (ADR 0014 step 7).
  let resetByAdmin = false;
  const latestAttempt = attempts.find((a) => !isRevisionAttempt(a));
  if (latestAttempt?.status === "abandoned") {
    const pkgOfLatest = allPkgs.find((p) => p.id === versionById.get(latestAttempt.course_version_id)?.package_id);
    resetByAdmin =
      !!pkgOfLatest && (pkgOfLatest.is_active === false || pkgOfLatest.current_version_id !== latestAttempt.course_version_id);
  }

  // ADR 0014 step 8: the learner's newest non-revision attempt is a granted
  // retake that a forced restart reset, and no granted retake is live. The
  // notice sits above the request button and is hidden once a request is
  // pending or a grant is live. retakeIds are empty when the strict grant
  // read failed, so the notice is then absent, never wrong.
  const showResetRetakeNotice =
    latestResetRetake(attempts, retakeIds) && attemptRequestState !== "pending" && !hasUnusedGrant;

  const manifestDescription = current?.manifest_data?.description ?? "";
  const description = c.description || manifestDescription;

  // 0072: admins can hide the attempts history from learners. Admins still
  // see it (with a badge) so they can preview what they've hidden.
  const attemptsHidden = c.show_attempts_history === false;
  const showAttemptsSection = isAdmin || !attemptsHidden;

  // ADR 0014 step 7: "My attempts" lists official attempts and granted
  // retakes only (a revision visit is counted in the line under the header),
  // each row carrying its place in the chain. The "Official result history"
  // block reads the same chain; while a retake runs its first line carries
  // the retake's progress (a per-course display, so courseProgress gets the
  // retake ids).
  const attemptRows = attempts.filter((a) => !isRevisionAttempt(a));
  // A learner who holds the course only inside a path or a journey and never
  // took it on its own has no list here: "No attempts yet" would read as if
  // the attempts made there were lost.
  const ownListShown = attemptRows.length > 0 || entry === null || entry.own;
  // The attempt page opens nothing to a learner for an attempt of a path that
  // is not active (ADR 0024 O5-d), or whose activity cannot be read. Such rows reach this list only on a
  // database without 0107; they are listed without a link.
  const closedAttempt = (a: Attempt): boolean =>
    !individual.contextColumns && !!a.learning_path_id && !pathById.has(a.learning_path_id.toLowerCase());
  const markers = historyUnavailable ? new Map<string, string[]>() : attemptMarkers(history, retakeState.current);
  const runningPct =
    retakeState.state === "in_progress" ? courseProgress(attempts, undefined, { retakeIds: scoring.retakeIds }).pct : null;
  const historyLines = historyUnavailable ? [] : officialHistoryLines(history, retakeState.current, runningPct);
  const showHistoryBlock = historyUnavailable ? attemptRows.length > 0 : historyLines.length > 0;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <Link
        href={`/${orgSlug}/dashboard`}
        className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="w-4 h-4" /> Back to dashboard
      </Link>

      {/* No overflow-hidden here: it clipped the language dropdown that
          opens from the launch row. The hero clips itself instead. */}
      <div className="bg-paper border border-line rounded-2xl shadow-sm">
        {/* Hero banner */}
        <div className="relative bg-gradient-to-br from-slate-800 to-slate-950 text-white p-7 sm:p-9 overflow-hidden rounded-t-2xl">
          {c.thumbnail_url ? (
            <>
              {/* Hero stays cover (it's a darkened backdrop behind text) but
                  honors the admin's chosen focal point. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={c.thumbnail_url}
                alt=""
                className="absolute inset-0 w-full h-full object-cover"
                style={{
                  objectPosition: `${c.thumbnail_pos_x ?? 50}% ${c.thumbnail_pos_y ?? 50}%`,
                }}
              />
              <div className="absolute inset-0 bg-gradient-to-br from-slate-900/85 to-slate-900/95" />
            </>
          ) : (
            <BookOpen
              className="absolute -top-10 -right-10 w-64 h-64 text-white/5 pointer-events-none"
              strokeWidth={0.5}
            />
          )}
          <div className="relative">
            {/* Not for a learner who holds the course only inside a path or a journey. */}
            {(entry === null || entry.own) && (
              <div className="inline-flex items-center gap-1.5 bg-white/15 backdrop-blur-sm text-[10px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full mb-3">
                Individual Course
              </div>
            )}
            <h1 className="text-2xl sm:text-3xl font-semibold leading-tight">
              {c.title}
            </h1>
          </div>
        </div>

        {/* Body */}
        <div className="p-7 sm:p-9 space-y-7">
          {description && (
            <div>
              <h2 className="font-semibold mb-2">About this course</h2>
              <p className="text-muted text-sm leading-relaxed whitespace-pre-wrap">
                {description}
              </p>
            </div>
          )}

          {/* Learner-friendly result + status. Only the OFFICIAL score is
              shown — no scoring windows, attempt counts or rule internals. */}
          <div className="space-y-3">
            {scoring.officialAttempt && (
              <div className="border border-line rounded-xl p-4 sm:p-5 bg-canvas/40 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] uppercase tracking-wide text-muted">
                    Official score
                  </div>
                  <div className="text-2xl font-semibold tabular-nums leading-tight">
                    {pct(scoring.officialScore)}
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                    scoring.officialStatus === "passed"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : scoring.officialStatus === "failed"
                        ? "bg-red-50 text-red-700 border-red-200"
                        : "bg-slate-50 text-slate-700 border-slate-200"
                  }`}
                >
                  {scoring.officialStatus === "passed"
                    ? "Passed"
                    : scoring.officialStatus === "failed"
                      ? "Not passed"
                      : "Completed"}
                </span>
                {notAppliedText && (
                  <div className="w-full text-sm text-ink" data-testid="not-applied-notice">
                    <p>{notAppliedText}</p>
                    {!canRequestAttempt && (
                      <p className="mt-1 text-xs text-muted" data-testid="not-applied-contact">
                        {NOTICE_NO_REQUEST_LINE}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* ADR 0014 step 7: the official-result history, under the
                official score and OUTSIDE the hideable attempts section.
                Text, not links: the attempt page refuses a learner when the
                attempts history is hidden. The grant line names "your
                administrator", never a name or email. */}
            {showHistoryBlock && (
              <div
                className="border border-line rounded-xl p-4 sm:p-5"
                data-testid="official-result-history"
              >
                <div className="text-[11px] uppercase tracking-wide text-muted mb-2">
                  Official result history
                </div>
                {historyUnavailable ? (
                  <p className="text-sm text-muted">History unavailable. Please reload.</p>
                ) : (
                  <ul className="space-y-2 text-sm">
                    {historyLines.map((line) => (
                      <li key={line.key} data-testid="official-history-line">
                        <div className={line.current ? "text-ink font-medium" : "text-muted"}>{line.text}</div>
                        {line.grant && (
                          <div className="text-xs text-muted mt-0.5">{grantLine(line.grant)}</div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* ADR 0014 step 3: the launch page refused this launch (a read it
                could not make, or a launch kind the row disagreed with) and
                wrote nothing; a retry decides again. */}
            {retryParam && (
              <p
                className="text-xs text-red-900 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
                role="alert"
                data-testid="launch-retry-notice"
              >
                Could not open the course. Please try again.
              </p>
            )}
            {plainStart && hasUnusedGrant && (
              <p className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                You&apos;ve been granted another attempt. Launch the course to start
                fresh — your new result replaces the previous one.
                {grantExpiresAt ? (
                  <> Use it before{" "}
                    <strong>{new Date(grantExpiresAt).toLocaleDateString()}</strong>.</>
                ) : null}
              </p>
            )}
            {plainStart && !hasUnusedGrant && !liveRetake && isComplete && (
              <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Review only. Your result does not change.
              </p>
            )}
            {attemptRequestState === "pending" && (
              <p className="text-xs text-sky-900 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2">
                Your request for another attempt is under review.
              </p>
            )}
            {resetByAdmin && !isInProgress && !isComplete && (
              <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                Your earlier progress was reset because the module was updated. Launch the course to start the current version.
              </p>
            )}
            {attemptRequestState === "rejected" && (
              <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                A previous attempt request was declined.
                {requestRejectionNote ? <> Note: {requestRejectionNote}</> : null}
              </p>
            )}
            {showResetRetakeNotice && (
              <p
                className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
                data-testid="retake-reset-notice"
              >
                Your retake was reset when the module was updated. Request another attempt to continue.
              </p>
            )}
          </div>

          {/* Where else the learner holds the course (ADR 0024 step 42). Each
              line names the product and links to it, with no result: the
              path rule has one home, the path's page. */}
          {start === "start" && productLines.length > 0 && (
            <ul className="space-y-2" data-testid="course-holders">
              {productLines.map(({ key, label, href, link }) => (
                <li
                  key={key}
                  className="border border-line rounded-xl px-4 py-1.5 flex flex-wrap items-center justify-between gap-x-3 text-sm"
                >
                  <span className="min-w-0 break-words py-1.5">
                    {entry?.own ? "Also in " : "In "}
                    {label}
                  </span>
                  <Link
                    href={href}
                    className="inline-flex items-center min-h-11 font-medium text-indigo-700 hover:text-indigo-900"
                  >
                    {link}
                  </Link>
                </li>
              ))}
            </ul>
          )}

          {notReleasedAt && (
            <p className="text-sm text-ink" data-testid="course-not-released">
              Not released to you yet. <LocalDateTime iso={notReleasedAt} prefix="Unlocks " />
            </p>
          )}

          {/* Launch CTA */}
          <div className="pt-4 border-t border-line flex flex-wrap items-center gap-3">
            {current && noActiveLanguage ? (
              <button
                type="button"
                disabled
                data-testid="launch-unavailable"
                title="Every language of this course is hidden right now."
                className="w-full sm:w-auto inline-flex items-center justify-center gap-3 bg-canvas text-muted border border-line px-7 py-3.5 rounded-xl font-semibold cursor-not-allowed"
              >
                <PlayCircle className="w-5 h-5" />
                Not available right now
              </button>
            ) : current && start === "upcoming" ? null : current && start === "choose" ? (
              <div className="w-full space-y-3" data-testid="course-chooser">
                {holderLines.length > 0 ? (
                  <>
                    <p className="text-sm font-medium text-ink">Open this course in:</p>
                    <div className="flex flex-col sm:flex-row sm:flex-wrap gap-3">
                      {holderLines.map(({ holder, label }) => (
                        <Link
                          key={holderKey(holder)}
                          href={`/${orgSlug}/courses/${c.id}/launch?${holderQuery(holder)}`}
                          className="w-full sm:w-auto min-w-0 min-h-11 inline-flex items-center justify-center gap-3 bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-3 rounded-xl text-sm font-semibold transition shadow-sm"
                        >
                          <PlayCircle className="w-5 h-5 shrink-0" />
                          <span className="min-w-0 break-words">{label.charAt(0).toUpperCase() + label.slice(1)}</span>
                        </Link>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-ink">This course could not be shown right now. Refresh the page to try again.</p>
                )}
              </div>
            ) : current ? (
              <Link
                // A plain Start, or `?lp=` of the "Everyone" path that alone
                // grants the course (lib/auth/course-access.ts
                // everyonePathStart; ADR 0024 ruling A3 enrols the learner).
                href={`/${orgSlug}/courses/${c.id}/launch${access.startPathId ? `?lp=${encodeURIComponent(access.startPathId)}` : ""}`}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-3 bg-indigo-600 hover:bg-indigo-700 text-white px-7 py-3.5 rounded-xl font-semibold transition shadow-sm"
              >
                <PlayCircle className="w-5 h-5" />
                {!plainStart
                  ? "Launch course"
                  : liveRetake
                  ? "Resume course"
                  : hasUnusedGrant
                    ? "Start granted attempt"
                    : isComplete
                      ? "Review course"
                      : isInProgress
                        ? "Resume course"
                        : "Launch course"}
              </Link>
            ) : (
              <div className="text-sm text-muted">
                This course doesn&apos;t have a version yet.
              </div>
            )}
            {current && !noActiveLanguage && plainStart && hasUnusedGrant && (
              <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-100 text-emerald-800 border border-emerald-200">
                Official retake
              </span>
            )}
            {/* ADR 0024 step 23: Preview for the report-viewing roles, beside
                Start. It opens the course on its own (no product parameter)
                and writes no official record. */}
            {canPreview && current && !noActiveLanguage && (
              <Link
                href={`/${orgSlug}/courses/${c.id}/launch?mode=preview`}
                data-testid="preview-launch"
                title="Opens the course as a preview: not an official record"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-paper border border-line hover:border-ink text-ink px-5 py-3 rounded-xl text-sm font-medium transition-colors"
              >
                <Eye className="w-4 h-4" /> Preview
              </Link>
            )}
            {canRequestAttempt && (
              <RequestAttemptButton orgSlug={orgSlug} courseId={c.id} standingResult={standingResult} />
            )}
            {/* Phase 3: Change language — auto-hides if <2 active packages.
                ADR 0024 P2-9: it switches the Individual course, so its
                inProgress is the Individual rows only. Not shown while a plain
                Start is not: a switch opens the course as one would. */}
            {start === "start" && (
              <ChangeLanguageMenu
                orgSlug={orgSlug}
                courseId={c.id}
                options={languageOptions}
                currentLanguage={savedLanguage}
                initialSwitch={switchParam ?? null}
                inProgress={attempts
                  .filter((a) => a.status === "in_progress" && !isRevisionAttempt(a))
                  .map((a) => ({
                    language: packageLanguageOf.get(
                      versionById.get(a.course_version_id)?.package_id ?? ""
                    ) ?? null,
                    grantedRetake: retakeIds.has(a.id),
                  }))}
              />
            )}
            {isAdmin && (
              <Link
                href={`/${orgSlug}/library/${c.id}`}
                className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink"
              >
                Manage in admin Library <ChevronRight className="w-3 h-3" />
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Attempts — hidden from learners when the admin turned the course's
          "show attempt history" toggle off (0072). */}
      {showAttemptsSection && ownListShown && (
      <section className="bg-paper border border-line rounded-2xl overflow-hidden shadow-sm">
        <header className="px-6 py-4 border-b border-line">
          <h2 className="font-semibold flex items-center gap-2">
            My attempts
            {isAdmin && attemptsHidden && (
              <span className="px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-amber-100 text-amber-800 border border-amber-200">
                Hidden from learners
              </span>
            )}
          </h2>
          <p className="text-xs text-muted mt-0.5">
            Your history with this course. Click any row for the per-question
            breakdown.
          </p>
          {/* ADR 0014 step 7: revision visits are counted, never listed. */}
          {!revisits.failed && revisits.count > 0 && (
            <p className="text-xs text-muted mt-1" data-testid="revisit-count">
              {revisits.count === 1 ? "Revisited 1 time" : `Revisited ${revisits.count} times`}
              {revisits.last && isoDate(revisits.last) ? ` · last on ${isoDate(revisits.last)}` : ""}
            </p>
          )}
          {historyUnavailable && attemptRows.length > 0 && (
            <p className="text-xs text-muted mt-1" data-testid="attempt-markers-unavailable">
              History unavailable. Please reload.
            </p>
          )}
        </header>
        {attemptRows.length === 0 ? (
          <div className="p-8 text-center text-muted text-sm">
            {noActiveLanguage ? (
              <>No attempts yet.</>
            ) : (
              <>No attempts yet. Click <strong>Launch course</strong> to start.</>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {attemptRows.map((a, i) => (
              <AttemptRow
                key={a.id}
                attempt={a}
                number={attemptRows.length - i}
                markers={markers.get(a.id) ?? []}
                version={versionById.get(a.course_version_id)}
                orgSlug={orgSlug}
                courseId={c.id}
                closed={closedAttempt(a)}
              />
            ))}
          </ul>
        )}
      </section>
      )}
    </div>
  );
}

/** A holder's words; null when the path's name could not be read. */
function holderLabel(
  h: CourseHolder,
  path?: { name: string | null; learning_path_courses: Array<{ step_number: number; courses: { is_active: boolean | null } | Array<{ is_active: boolean | null }> | null }> | null }
): string | null {
  if (h.kind === "journey") return `your journey: Day ${h.dayNumber}`;
  if (!path?.name) return null;
  // The number the path's page shows: a step whose course is inactive is not
  // shown there and does not count.
  const shown = (path.learning_path_courses ?? []).filter((s) => {
    const course = Array.isArray(s.courses) ? s.courses[0] : s.courses;
    return course?.is_active === true && s.step_number <= h.stepNumber;
  }).length;
  return `Learning Path: ${path.name} · Step ${shown || h.stepNumber}`;
}

const holderKey = (h: CourseHolder): string => (h.kind === "path" ? h.pathId : `${h.enrollmentId}:${h.dayNumber}`);

/** The launch inside one holder, from the ids launch_context answered. */
function holderQuery(h: CourseHolder): string {
  return new URLSearchParams(h.kind === "path" ? { lp: h.pathId } : { journey: h.enrollmentId, day: h.dayId ?? String(h.dayNumber) }).toString();
}

function pct(v: number | null): string {
  return v === null ? "—" : `${Math.round(v * 100)}%`;
}

/** YYYY-MM-DD (the attempt rows' date form); null for a missing or unreadable timestamp. */
function isoDate(iso: string | null | undefined): string | null {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
}

function sortKey(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(t) ? t : 0;
}

/** "N %" in the ADR 0014 step 7 wording; null when the attempt has no score. */
function scorePctText(score: number | null): string | null {
  return score === null ? null : `${Math.round(score * 100)} %`;
}

const RESULT_WORD: Record<HistoryEntry["status"], string> = {
  passed: "Passed",
  failed: "Not passed",
  completed: "Completed",
};

type HistoryLine = { key: string; text: string; current: boolean; grant: HistoryGrantInfo | null };

/**
 * The "Official result history" block's lines (ADR 0014 step 7), newest
 * first: each chain entry ("<date> · N % · Passed · Official result", or
 * "… · Replaced by a granted retake on <date>" once superseded), each reset
 * retake in date order among them ("<date> · Granted retake, reset by a
 * module update"), and, while a granted retake runs, a first line carrying
 * its progress and the standing result. A retake's line carries its grant.
 */
function officialHistoryLines(
  history: ReturnType<typeof officialHistory>,
  current: HistoryEntry | null,
  runningPct: number | null
): HistoryLine[] {
  const dated: Array<{ at: number; line: HistoryLine }> = [];
  for (const e of history.entries) {
    const by = e.supersededBy ? history.entries.find((x) => x.attemptId === e.supersededBy) ?? null : null;
    const byDate = by ? isoDate(by.completedAt) : null;
    const tail = e.supersededBy
      ? `Replaced by a granted retake${byDate ? ` on ${byDate}` : ""}`
      : "Official result";
    const text = [isoDate(e.completedAt), scorePctText(e.score), RESULT_WORD[e.status], tail].filter(Boolean).join(" · ");
    dated.push({ at: sortKey(e.completedAt), line: { key: e.attemptId, text, current: !e.supersededBy, grant: e.grant } });
  }
  for (const r of history.reset) {
    const text = [isoDate(r.startedAt), "Granted retake, reset by a module update"].filter(Boolean).join(" · ");
    dated.push({ at: sortKey(r.startedAt), line: { key: `reset-${r.attemptId}`, text, current: false, grant: r.grant } });
  }
  dated.sort((a, b) => b.at - a.at);
  const lines = dated.map((d) => d.line);
  if (history.running) {
    const previous = current
      ? [scorePctText(current.score), RESULT_WORD[current.status], isoDate(current.completedAt)].filter(Boolean).join(", ")
      : "";
    const text =
      `Official retake in progress${runningPct === null ? "" : ` · ${runningPct} %`}` +
      (previous ? ` — your previous result (${previous}) stays in your history until you finish` : "");
    lines.unshift({ key: `running-${history.running.attemptId}`, text, current: true, grant: history.running.grant });
  }
  return lines;
}

/** "Granted by your administrator on <date>" with the admin's note, never a name or email (ADR 0014:230). */
function grantLine(grant: HistoryGrantInfo): string {
  const date = isoDate(grant.decidedAt);
  const note = grant.decisionNote?.trim();
  return `Granted by your administrator${date ? ` on ${date}` : ""}${note ? `: ${note}` : ""}`;
}

/**
 * "My attempts" row markers (ADR 0014 step 7): the current official
 * result, every superseded one, each granted retake with "in progress" or
 * its result, and a retake a forced restart reset.
 */
function attemptMarkers(history: ReturnType<typeof officialHistory>, current: HistoryEntry | null): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (id: string, label: string) => out.set(id, [...(out.get(id) ?? []), label]);
  for (const e of history.entries) {
    add(e.attemptId, current && e.attemptId === current.attemptId ? "Official result" : "Previous official result");
    if (e.kind === "retake") add(e.attemptId, `Granted retake · ${RESULT_WORD[e.status]}`);
  }
  if (history.running) add(history.running.attemptId, "Granted retake · in progress");
  for (const r of history.reset) add(r.attemptId, "Granted retake, reset by a module update");
  return out;
}

function AttemptRow({
  attempt,
  number,
  markers,
  version,
  orgSlug,
  courseId,
  closed,
}: {
  attempt: Attempt;
  number: number;
  markers: string[];
  version: Version | undefined;
  orgSlug: string;
  courseId: string;
  /** The attempt's own page would not open: the row is text. */
  closed: boolean;
}) {
  const score =
    attempt.score === null
      ? "—"
      : `${(attempt.score * 100).toFixed(0)}%`;
  const date = new Date(attempt.started_at).toISOString().slice(0, 10);
  const duration =
    attempt.completed_at && attempt.started_at
      ? formatDuration(
          new Date(attempt.completed_at).getTime() -
            new Date(attempt.started_at).getTime()
        )
      : "—";

  const layout = "flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 sm:px-6 py-3.5";
  const cells = (
    <>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
          <span className="text-xs text-muted tabular-nums w-7 shrink-0">
            #{number}
          </span>
          <CompletionPill completion={attempt.completion_status} status={attempt.status} />
          {attempt.status === "in_progress" &&
            attempt.completion_status === "in_progress" &&
            typeof attempt.progress_pct === "number" && (
              <span
                title="How far through the module this attempt is"
                className="px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-amber-50 text-amber-800 border border-amber-200 shrink-0"
              >
                {attempt.progress_pct}% done
              </span>
            )}
          <SuccessPill success={attempt.success_status} />
          {markers.map((m) => (
            <span
              key={m}
              data-testid="attempt-marker"
              className="px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-indigo-50 text-indigo-800 border border-indigo-200 shrink-0"
            >
              {m}
            </span>
          ))}
          {version && (
            <span className="text-xs text-muted shrink-0">
              v{version.version_number}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 sm:gap-5 text-xs text-muted shrink-0 ml-auto pl-10 sm:pl-0">
          <span className="font-medium text-ink">{score}</span>
          <span>{date}</span>
          <span className="hidden sm:inline tabular-nums">{duration}</span>
        </div>
    </>
  );
  return (
    <li>
      {closed ? (
        <div className={layout}>{cells}</div>
      ) : (
        <Link
          href={`/${orgSlug}/courses/${courseId}/attempts/${attempt.id}`}
          className={`${layout} hover:bg-canvas/40 transition-colors`}
        >
          {cells}
        </Link>
      )}
    </li>
  );
}

function CompletionPill({
  completion,
  status,
}: {
  completion: "in_progress" | "completed";
  status: Attempt["status"];
}) {
  // ADR 0004 step 10: an abandoned attempt is neutral and terminal, never
  // "In progress". ADR 0014 step 7: the cause of a close is not stored, so
  // the pill says what is true of every close (the forced-restart notice
  // already names a module update).
  if (status === "abandoned" && completion !== "completed") {
    return (
      <span
        title="This attempt was closed before it finished and does not count"
        className="px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-slate-100 text-slate-600 border border-slate-200"
      >
        Closed — not counted
      </span>
    );
  }
  if (completion === "completed") {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-ink text-canvas">
        Completed
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-canvas text-muted border border-line">
      In progress
    </span>
  );
}

function SuccessPill({
  success,
}: {
  success: "unknown" | "passed" | "failed";
}) {
  if (success === "passed") {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-emerald-100 text-emerald-800 border border-emerald-200">
        Passed
      </span>
    );
  }
  if (success === "failed") {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-red-100 text-red-800 border border-red-200">
        Failed
      </span>
    );
  }
  return null;
}

function formatDuration(ms: number): string {
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return `${min}m ${sec}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}
