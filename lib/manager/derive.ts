import { THRESHOLDS, riskOf, statusOf } from "./report-card";
import type { CourseLine, ExceptionFlag, JourneyInsight, LearnerStatus, PathLine, Severity } from "./types";

/**
 * The per-learner aggregates and §3 exception flags, derived from the
 * content lines alone. Pure, so it runs both inside computeLearnerInsights
 * (live and the 15-minute precompute) and again at read time when a
 * manager's visibility rule hides some of the content (Phase 4c,
 * lib/manager/coverage.ts) — one rule set, applied twice, never two.
 */

export const DAY = 86400000;
export const daysAgo = (iso: string | null, nowMs: number): number | null =>
  iso ? Math.floor((nowMs - new Date(iso).getTime()) / DAY) : null;
export const fmtDay = (iso: string) => iso.slice(0, 10);
export const minIso = (a: string | null, b: string | null) => (!a ? b : !b ? a : a < b ? a : b);
export const maxIso = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

/**
 * What the card counts (ADR 0024 step 49). The one place that decides it:
 *   items    what "assigned", "completed" and "completed in the period" count.
 *            A Library course is one item, a learning path is one item, and a
 *            path is done when the whole path was completed. `from` is the
 *            first day it could be started: a course's assignment; a path's
 *            assignment or, if later, the day its step opened; none for a path
 *            without an assignment date or with nothing to start now;
 *   results  what the average score and "passed first time" count: each result
 *            on its own, of a Library course and of each step of a path.
 * A course a learner has in the Library and in a path is in both, each with
 * its own result. A path without a status (a database without 0107) and an
 * inactive one are neither. A path the learner can do nothing in (noItem) is no
 * item, but its results count: `itemPaths` and `resultPaths`. A step the
 * manager may not see is not on the line any more (coverage.ts), so its result
 * is in no figure; the path still counts.
 * An attempt made in a journey gives no result here: the results of a journey's
 * days are owed to release 2, from the journey's own rule.
 */
export function countedOf(lines: { courses: CourseLine[]; paths: PathLine[] }) {
  const resultPaths = lines.paths.filter((p) => p.status !== undefined && !p.inactive);
  const itemPaths = resultPaths.filter((p) => !p.noItem);
  const steps = resultPaths.flatMap((p) => p.steps ?? []);
  return {
    itemPaths,
    resultPaths,
    items: [
      ...lines.courses.map((c) => ({ assigned: c.isAssigned, done: c.done, from: c.assignedAt, completedAt: c.completedAt })),
      ...itemPaths.map((p) => ({ assigned: true, done: p.completed === true, from: p.assignedAt && p.canStart ? maxIso(p.assignedAt, p.canStartSince ?? null) : null, completedAt: p.completedAt ?? null })),
    ],
    results: [
      ...lines.courses.map((c) => ({ score: c.officialScore, passedFirstTime: c.passedFirstTime, completedAt: c.completedAt })),
      ...steps.map((s) => ({ score: s.score, passedFirstTime: s.passedFirstTime, completedAt: s.completedAt })),
    ],
  };
}

/**
 * The mean of the steps' scores, for the path's own line only: it is in no
 * total. None when a step is hidden from the manager: a mean of the others
 * would pass for the path's.
 */
export function pathScore(path: Pick<PathLine, "steps" | "hiddenSteps">): number | null {
  if (path.hiddenSteps) return null;
  const scores = (path.steps ?? []).flatMap((s) => (s.score === null ? [] : [s.score]));
  return scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
}

/** What a failed path's flag says: the failed steps the manager may see, and that there is another. */
function failedSteps(path: PathLine): string {
  const seen = (path.steps ?? []).filter((s) => s.failed).map((s) => s.title).join(", ");
  if (!path.hiddenFailed) return `failed: ${seen}`;
  return seen ? `failed: ${seen} and a step not shown to you` : "failed a step not shown to you";
}

/** The words under a path's steps; null when the manager may see them all. */
export function hiddenStepsText(path: Pick<PathLine, "hiddenSteps">): string | null {
  const n = path.hiddenSteps ?? 0;
  return n === 0 ? null : n === 1 ? "1 step of this path is not shown to you." : `${n} steps of this path are not shown to you.`;
}

/**
 * What a path line adds when the learner has nothing to do in the path now;
 * null when there is something, or the line says it in another way.
 */
export function pathWaitsText(p: PathLine): string | null {
  if (p.status === undefined || p.inactive || p.historyUnavailable || p.completed) return null;
  if (p.stepsTotal > 0 && p.stepsDone === p.stepsTotal) return "Every step is done.";
  if (p.canStart) return null;
  return p.noItem && p.status === "not_started" ? "No step is open yet." : "No step is open now.";
}

export type DeriveInput = {
  courses: CourseLine[];
  paths: PathLine[];
  journeys: JourneyInsight[];
  /** Person-level: last learning activity on ANY content (never filtered). */
  lastActive: string | null;
  periodDays: number | null;
  nowMs: number;
  /**
   * The learner's grant read failed (ADR 0014:188):
   * no figure is derived from the lines, which are text only.
   */
  historyUnavailable?: boolean;
};

export type Derived = {
  assigned: number;
  completed: number;
  completionPct: number | null;
  avgScore: number | null;
  assessmentsWithResult: number;
  passedFirstTime: number;
  inactiveDays: number | null;
  activeLast7d: boolean;
  flags: ExceptionFlag[];
  risk: number;
  status: LearnerStatus;
  completedInPeriod: number;
  passedFirstTimeInPeriod: number;
  journeyDaysInPeriod: number;
  completedInPrevPeriod: number;
};

export function deriveLearner(i: DeriveInput): Derived {
  const { courses, paths, journeys, lastActive, periodDays, nowMs } = i;
  const periodStart = periodDays === null ? null : new Date(nowMs - periodDays * DAY).toISOString();
  const prevStart = periodDays === null ? null : new Date(nowMs - 2 * periodDays * DAY).toISOString();
  const inPeriod = (iso: string | null | undefined) => !!iso && (periodStart === null || iso >= periodStart);
  const inPrev = (iso: string | null | undefined) => !!iso && prevStart !== null && periodStart !== null && iso >= prevStart && iso < periodStart;
  const activeCutoff = new Date(nowMs - THRESHOLDS.activeWindowDays * DAY).toISOString();

  const counted = countedOf({ courses, paths });
  const assignedItems = counted.items.filter((x) => x.assigned);
  const assigned = assignedItems.length;
  const completed = assignedItems.filter((x) => x.done).length;
  const scores = counted.results.flatMap((r) => (r.score === null ? [] : [r.score]));
  const avgScore = scores.length ? Math.round(scores.reduce((s, x) => s + x, 0) / scores.length) : null;
  const completedInPeriod = counted.items.filter((x) => inPeriod(x.completedAt)).length;
  const completedInPrevPeriod = counted.items.filter((x) => inPrev(x.completedAt)).length;
  const passedFirstTimeInPeriod = counted.results.filter((r) => r.passedFirstTime && inPeriod(r.completedAt)).length;
  const journeyDaysInPeriod = journeys.reduce((n, j) => n + (j.daysInPeriod ?? 0), 0);
  const inactiveDays = daysAgo(lastActive, nowMs);
  const activeLast7d = !!lastActive && lastActive >= activeCutoff;

  // ADR 0014:188, read strictly: with the
  // official-result chain unreadable, no completion, score, flag or status is
  // computed from the lines (a partial flag list would itself be a status).
  // What needs no grant stays: the assigned count, and the person-level
  // engagement and journey figures, of which the renderers print only Last
  // active for this learner.
  if (i.historyUnavailable) {
    return {
      assigned,
      completed: 0,
      completionPct: null,
      avgScore: null,
      assessmentsWithResult: 0,
      passedFirstTime: 0,
      inactiveDays,
      activeLast7d,
      flags: [],
      risk: 0,
      status: "unavailable",
      completedInPeriod: 0,
      passedFirstTimeInPeriod: 0,
      journeyDaysInPeriod,
      completedInPrevPeriod: 0,
    };
  }

  const startableFrom = assignedItems.reduce<string | null>((acc, x) => minIso(acc, x.from), null);

  /* ---- §3 exception rules ---- */
  const flags: ExceptionFlag[] = [];
  for (const c of courses) {
    if (c.status === "failed" || c.passRequiredUnmet) {
      flags.push({ kind: "failed", severity: "critical", contentId: c.courseId, contentKind: "course", contentTitle: c.title,
        detail: c.officialScore !== null ? `${c.title} · ${c.officialScore}%` : `${c.title} · not passed` });
    }
    if (c.overdue) {
      flags.push({ kind: "overdue", severity: "critical", contentId: c.courseId, contentKind: "course", contentTitle: c.title,
        detail: `${c.title} · due ${fmtDay(c.dueAt!)}` });
    }
    if (c.status === "in_progress") {
      const openDays = daysAgo(c.startedAt, nowMs) ?? 0;
      const idleDays = daysAgo(c.lastActivity, nowMs) ?? 0;
      if ((openDays >= THRESHOLDS.stuckDays && (c.progressPct ?? 0) < THRESHOLDS.stuckPct) || idleDays >= THRESHOLDS.stuckIdleDays) {
        flags.push({ kind: "stuck", severity: "high", contentId: c.courseId, contentKind: "course", contentTitle: c.title,
          detail: `${c.title} · opened ${openDays}d ago${c.progressPct !== null ? `, ${c.progressPct}%` : ""}${idleDays >= THRESHOLDS.stuckIdleDays ? `, idle ${idleDays}d` : ""}` });
      }
    }
    if (c.status === "not_started" && c.assignedAt && (daysAgo(c.assignedAt, nowMs) ?? 0) >= THRESHOLDS.notStartedDays) {
      flags.push({ kind: "not_started", severity: "normal", contentId: c.courseId, contentKind: "course", contentTitle: c.title,
        detail: `${c.title} · assigned ${daysAgo(c.assignedAt, nowMs)}d ago` });
    }
  }
  for (const pth of paths) {
    if (pth.inactive || pth.noItem) continue;
    const flag = (kind: ExceptionFlag["kind"], severity: Severity, detail: string) =>
      flags.push({ kind, severity, contentId: pth.pathId, contentKind: "path", contentTitle: pth.name, detail: `${pth.name} · ${detail}` });
    if (pth.status === "failed") flag("failed", "critical", failedSteps(pth));
    // The flags below ask the learner to go on, so they wait for a step that
    // can be started, and count no day before it opened. A database without
    // 0107 knows neither, and flags an overdue path as before.
    const canGoOn = pth.status === undefined || pth.canStart === true;
    const openDays = (from: string | null | undefined) => (from ? daysAgo(maxIso(from, pth.canStartSince ?? null), nowMs) ?? 0 : 0);
    if (pth.overdue && canGoOn) flag("overdue", "critical", `due ${fmtDay(pth.dueAt!)}`);
    if (pth.status === "in_progress" && canGoOn && openDays(pth.lastActivity) >= THRESHOLDS.stuckIdleDays) flag("stuck", "high", `no activity for ${daysAgo(pth.lastActivity ?? null, nowMs) ?? 0}d`);
    if (pth.status === "not_started" && canGoOn && openDays(pth.assignedAt) >= THRESHOLDS.notStartedDays) flag("not_started", "normal", `assigned ${daysAgo(pth.assignedAt ?? null, nowMs) ?? 0}d ago`);
  }
  for (const j of journeys) {
    if (j.status !== "active") continue;
    if (j.overdueDeadline || j.behind >= 1) {
      const sev: Severity = j.overdueDeadline || j.behind >= THRESHOLDS.journeyEscalateBehind ? "critical" : "high";
      flags.push({ kind: "behind", severity: sev, contentId: j.programId, contentKind: "journey", contentTitle: j.name,
        detail: j.overdueDeadline ? `${j.name} · past deadline` : `${j.behind} day${j.behind === 1 ? "" : "s"} behind · next: ${j.nextModule ?? `Day ${j.day}`}` });
    }
  }
  // lastActive skips revision visits (ADR 0014 step 12, insights.ts), so a
  // learner who only revisits turns inactive here.
  if (inactiveDays !== null && inactiveDays >= THRESHOLDS.inactiveDays) {
    flags.push({ kind: "inactive", severity: inactiveDays >= THRESHOLDS.inactiveHighDays ? "high" : "normal", contentId: null, contentKind: null, contentTitle: null, detail: `no activity for ${inactiveDays} days` });
  } else if (
    inactiveDays === null &&
    startableFrom &&
    (daysAgo(startableFrom, nowMs) ?? 0) >= THRESHOLDS.inactiveDays &&
    !flags.some((f) => f.kind === "not_started")
  ) {
    // Never active at all: one flag, not two — "not started" already says it
    // when there is an assignment to start.
    flags.push({ kind: "inactive", severity: "normal", contentId: null, contentKind: null, contentTitle: null, detail: "never active since being assigned" });
  }
  const maxNudges = Math.max(0, ...courses.map((c) => c.nudges));
  const risk = riskOf(flags, inactiveDays, maxNudges);
  const status = statusOf(flags, risk);
  if (status === "needs_support") {
    const distinct = [...new Set(flags.map((f) => f.kind))];
    flags.push({ kind: "needs_support", severity: "critical", contentId: null, contentKind: null, contentTitle: null,
      detail: distinct.map((k) => k.replace("_", " ")).join(" · ") });
  }

  return {
    assigned,
    completed,
    completionPct: assigned > 0 ? Math.round((completed / assigned) * 100) : null,
    avgScore,
    assessmentsWithResult: scores.length,
    passedFirstTime: counted.results.filter((r) => r.passedFirstTime).length,
    inactiveDays,
    activeLast7d,
    flags,
    risk,
    status,
    completedInPeriod,
    passedFirstTimeInPeriod,
    journeyDaysInPeriod,
    completedInPrevPeriod,
  };
}
