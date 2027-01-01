import {
  SEVERITY_RANK,
  type CommonStruggle,
  type OrgGap,
  type ExceptionAction,
  type TicketPerson,
  type ExceptionFlag,
  type ExceptionGroup,
  type ExceptionKind,
  type LearnerInsight,
  type LearnerStatus,
  type PeriodSummary,
  type Severity,
  type Signal,
  type Struggle,
  type TeamCard,
  type TeamException,
  type TeamScore,
  type Tone,
} from "./types";

/**
 * Manager Report Card — the RULES (§2, §3, §10 of the approved proposal;
 * decisions 4 and 5). Pure functions over LearnerInsight rows so they are
 * unit-testable and identical at every level (person, team, city, org).
 */

// ---------------------------------------------------------------------------
// Thresholds (decision 4/5) — one place to tune.
// ---------------------------------------------------------------------------

export const THRESHOLDS = {
  completion: { ok: 85, warn: 65 },
  assessment: { ok: 75, warn: 60 },
  journey: { ok: 80, warn: 60 },
  engagement: { ok: 70, warn: 50 },
  score: { ok: 80, warn: 65 },
  /** Stuck: in progress this many days with under `stuckPct` progress … */
  stuckDays: 10,
  stuckPct: 30,
  /** … or no activity on it for this many days. */
  stuckIdleDays: 7,
  notStartedDays: 7,
  inactiveDays: 7,
  inactiveHighDays: 14,
  journeyEscalateBehind: 3,
  activeWindowDays: 7,
  /** The analytics risk score at which a person "needs support". */
  needsSupportRisk: 5,
  watchRisk: 3,
} as const;

export const WEIGHTS = { completion: 35, assessment: 25, journey: 25, engagement: 15 } as const;

export const SEVERITY_META: Record<Severity, { label: string; tone: Tone }> = {
  critical: { label: "Critical", tone: "bad" },
  high: { label: "High", tone: "warn" },
  normal: { label: "Normal", tone: "warn" },
};

export const EXCEPTION_META: Record<
  ExceptionKind,
  { title: (n: number) => string; suggestion: string }
> = {
  failed: { title: (n) => `${n} failed an assessment`, suggestion: "Coach, then ask your admin for a retry" },
  overdue: { title: (n) => `${n} overdue`, suggestion: "Agree a catch-up date this week" },
  behind: { title: (n) => `${n} behind on journey`, suggestion: "Follow up; ask what is blocking" },
  stuck: { title: (n) => `${n} stuck on a course or learning path`, suggestion: "Unblock: content, time or access?" },
  not_started: { title: (n) => `${n} haven't started`, suggestion: "Nudge to start; confirm access" },
  inactive: { title: (n) => `${n} inactive 7+ days`, suggestion: "Check in; may be on leave or disengaged" },
  needs_support: { title: (n) => `${n} need manager support`, suggestion: "1:1 conversation this week" },
};

/**
 * What a manager's reminder is sent for (ADR 0024 step 49). The one place that
 * decides it for the buttons; the server decides again for each learner
 * (readCourseReminderLines in insights.ts). A journey has its own reminder.
 */
export const canRemind = (f: Pick<ExceptionFlag, "contentKind" | "contentId">): boolean => f.contentKind === "course" && f.contentId !== null;
/** The words beside flags of a learning path that would carry a reminder button if they were a course's. */
export const REMINDER_COURSES_ONLY = "Reminders are sent for Library courses only.";
const REMINDED: ExceptionKind[] = ["overdue", "stuck", "not_started"];
/** Whether these flags need the words: one of them is a learning path's. */
export const remindsLess = (flags: ExceptionFlag[]): boolean => flags.some((f) => f.contentKind === "path" && REMINDED.includes(f.kind));

export function toneFor(value: number | null, t: { ok: number; warn: number }): Tone {
  if (value === null) return "none";
  return value >= t.ok ? "ok" : value >= t.warn ? "warn" : "bad";
}

const pct = (num: number, den: number): number | null => (den > 0 ? Math.round((num / den) * 100) : null);
const mean = (xs: number[]): number | null =>
  xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;

// ---------------------------------------------------------------------------
// Per-person status (§4 roster)
// ---------------------------------------------------------------------------

/** Analytics risk score (v1 weights) over the person's flags — kept explainable. */
export function riskOf(flags: ExceptionFlag[], inactiveDays: number | null, maxNudges: number): number {
  let risk = 0;
  const has = (k: ExceptionKind) => flags.some((f) => f.kind === k);
  const behind = flags.filter((f) => f.kind === "behind");
  if (behind.length) risk += behind.some((f) => f.severity === "critical") ? 3 : 1;
  const overdue = flags.filter((f) => f.kind === "overdue").length;
  if (overdue) risk += Math.min(overdue, 3) * 2;
  if (has("failed")) risk += 2;
  if (inactiveDays !== null && inactiveDays >= THRESHOLDS.inactiveHighDays) risk += inactiveDays >= 21 ? 3 : 2;
  else if (has("not_started") && inactiveDays === null) risk += 2;
  if (maxNudges >= 3) risk += 2;
  return risk;
}

export function statusOf(flags: ExceptionFlag[], risk: number): LearnerStatus {
  const distinct = new Set(flags.filter((f) => f.kind !== "needs_support").map((f) => f.kind));
  if (risk >= THRESHOLDS.needsSupportRisk || distinct.size >= 2) return "needs_support";
  if (distinct.size >= 1 || risk >= THRESHOLDS.watchRisk) return "watch";
  return "on_track";
}

/**
 * ADR 0014:188: a learner whose
 * grant read failed carries no figure, so every team fold below leaves them
 * out, journeys and engagement included (one rule, no carve-out).
 */
const unreadable = (l: LearnerInsight) => l.historyUnavailable === true;
const notCounted = (n: number) => `${n} not counted (history unavailable)`;

/**
 * Worst-first ordering for the roster. Learners whose history could not be
 * read sort after every ranked learner, among themselves by name: their
 * risk and flags are never compared (none is computed).
 */
export function compareWorstFirst(a: LearnerInsight, b: LearnerInsight): number {
  const ua = unreadable(a) || a.status === "unavailable";
  const ub = unreadable(b) || b.status === "unavailable";
  if (ua || ub) return ua && ub ? a.name.localeCompare(b.name) : ua ? 1 : -1;
  const rank: Record<LearnerStatus, number> = { needs_support: 0, watch: 1, on_track: 2, unavailable: 3 };
  return (
    rank[a.status] - rank[b.status] ||
    b.risk - a.risk ||
    b.flags.length - a.flags.length ||
    a.name.localeCompare(b.name)
  );
}

// ---------------------------------------------------------------------------
// Team score (§2)
// ---------------------------------------------------------------------------

export function teamScore(learners: LearnerInsight[]): TeamScore {
  // ADR 0014:188: learners whose history could not be read are
  // out of every signal's denominator, and each note says how many.
  const counted = learners.filter((l) => !unreadable(l));
  const unavailable = learners.length - counted.length;
  const withCount = (note: string | null): string | null =>
    unavailable === 0 ? note : note ? `${note} · ${notCounted(unavailable)}` : notCounted(unavailable);

  const assigned = counted.reduce((s, l) => s + l.assigned, 0);
  const completed = counted.reduce((s, l) => s + l.completed, 0);
  const completion = pct(completed, assigned);

  const scores = counted.map((l) => l.avgScore).filter((v): v is number => v !== null);
  const assessment = mean(scores);
  const withResult = counted.reduce((s, l) => s + l.assessmentsWithResult, 0);
  const firstTime = counted.reduce((s, l) => s + l.passedFirstTime, 0);

  const journeyLearners = counted.filter((l) => l.journeys.some((j) => j.status === "active"));
  const onTrack = journeyLearners.filter((l) =>
    l.journeys.filter((j) => j.status === "active").every((j) => j.onTrack)
  ).length;
  const journey = pct(onTrack, journeyLearners.length);

  const active = counted.filter((l) => l.activeLast7d).length;
  const engagement = pct(active, counted.length);

  const signals: Signal[] = [
    {
      key: "completion",
      label: "Learning completion",
      value: completion,
      tone: toneFor(completion, THRESHOLDS.completion),
      display: completion === null ? "—" : `${completion}%`,
      note: withCount(assigned ? `${completed} of ${assigned} assigned items done` : "Nothing assigned yet"),
      weight: WEIGHTS.completion,
    },
    {
      key: "assessment",
      label: "Assessment performance",
      value: assessment,
      tone: toneFor(assessment, THRESHOLDS.assessment),
      display: assessment === null ? "—" : `${assessment} avg`,
      note: withCount(withResult ? `${firstTime} of ${withResult} passed first time` : "No assessments taken yet"),
      weight: WEIGHTS.assessment,
    },
    {
      key: "journey",
      label: "Journey progress",
      value: journey,
      tone: toneFor(journey, THRESHOLDS.journey),
      display: journey === null ? "—" : `${journey}% on track`,
      note: withCount(
        journeyLearners.length
          ? `${onTrack} of ${journeyLearners.length} journey learners on track`
          : "No active journey in this team"
      ),
      weight: WEIGHTS.journey,
    },
    {
      key: "engagement",
      label: "Engagement (7 days)",
      value: engagement,
      tone: toneFor(engagement, THRESHOLDS.engagement),
      display: engagement === null ? "—" : `${engagement}% active`,
      note: withCount(counted.length ? `${active} of ${counted.length} active this week` : null),
      weight: WEIGHTS.engagement,
    },
  ];

  // Weighted average over the signals that have data; a missing signal's
  // weight is redistributed (the proposal names journey; the same rule keeps
  // a brand-new team without assessments from scoring 0 on them).
  const live = signals.filter((s) => s.value !== null);
  const wsum = live.reduce((s, x) => s + x.weight, 0);
  // Engagement alone is not a learning score: with nothing assigned, no
  // assessment and no journey (e.g. a team of managers), there is no score.
  const hasLearningData = live.some((s) => s.key !== "engagement");
  const score = wsum > 0 && hasLearningData ? Math.round(live.reduce((s, x) => s + x.value! * x.weight, 0) / wsum) : null;
  const tone = toneFor(score, THRESHOLDS.score);
  const label = score === null ? "No data yet" : tone === "ok" ? "Good" : tone === "warn" ? "Needs attention" : "Needs support";
  return { score, tone, label, signals, unavailable };
}

// ---------------------------------------------------------------------------
// "What needs your attention" (§3): at most five groups, severity first.
// ---------------------------------------------------------------------------

const KIND_ORDER: ExceptionKind[] = ["needs_support", "failed", "overdue", "behind", "stuck", "not_started", "inactive"];

export function buildExceptions(
  learners: LearnerInsight[],
  opts: { orgSlug: string; max?: number; namesVisible?: boolean }
): ExceptionGroup[] {
  const max = opts.max ?? 5;
  const groups: ExceptionGroup[] = [];
  for (const kind of KIND_ORDER) {
    // One entry per learner (their worst flag of this kind) for the count,
    // people and severity; EVERY flag of the kind for the content tally and
    // the action targets (a learner can be failed/overdue on several modules).
    const hits: Array<{ l: LearnerInsight; f: ExceptionFlag }> = [];
    const all: Array<{ l: LearnerInsight; f: ExceptionFlag }> = [];
    for (const l of learners) {
      const mine = l.flags.filter((x) => x.kind === kind).sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
      if (mine.length) hits.push({ l, f: mine[0] });
      for (const f of mine) all.push({ l, f });
    }
    if (hits.length === 0) continue;
    hits.sort((a, b) => SEVERITY_RANK[a.f.severity] - SEVERITY_RANK[b.f.severity] || b.l.risk - a.l.risk);
    const severity = hits[0].f.severity;
    const tally = new Map<string, { id: string; kind: "course" | "path" | "journey"; title: string; n: number }>();
    for (const { f } of all) {
      if (!f.contentId || !f.contentKind) continue;
      const cur = tally.get(f.contentId) ?? { id: f.contentId, kind: f.contentKind, title: f.contentTitle ?? "", n: 0 };
      cur.n++;
      tally.set(f.contentId, cur);
    }
    const byCount = [...tally.values()].sort((a, b) => b.n - a.n || a.title.localeCompare(b.title));
    const content = byCount[0] ?? null;
    // The course most of them are flagged on: a reminder and a ticket are about a course, also when a path leads the list.
    const course = byCount.find((c) => canRemind({ contentKind: c.kind, contentId: c.id })) ?? null;
    const userIds = hits.map((h) => h.l.userId);
    const actions = actionsFor(kind, content, course, userIds, all, opts.orgSlug);
    groups.push({
      kind,
      severity,
      title: EXCEPTION_META[kind].title(hits.length),
      count: hits.length,
      people: hits.slice(0, 6).map(({ l, f }) => ({ userId: l.userId, name: opts.namesVisible === false ? "A team member" : l.name, detail: f.detail })),
      content,
      suggestion: EXCEPTION_META[kind].suggestion,
      actions,
      ...(remindsLess(all.map((h) => h.f)) ? { note: REMINDER_COURSES_ONLY } : {}),
    });
  }
  groups.sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      b.count - a.count ||
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
  );
  return groups.slice(0, max);
}

/** Distinct people (id + name) from flag hits, in first-seen order. */
function uniquePeople(hits: Array<{ l: LearnerInsight }>): TicketPerson[] {
  const seen = new Set<string>();
  const out: TicketPerson[] = [];
  for (const { l } of hits) {
    if (seen.has(l.userId)) continue;
    seen.add(l.userId);
    out.push({ userId: l.userId, name: l.name });
  }
  return out;
}

function actionsFor(
  kind: ExceptionKind,
  content: ExceptionGroup["content"],
  /** The most common course among the flags; null when they are all about something else. */
  course: ExceptionGroup["content"],
  userIds: string[],
  all: Array<{ l: LearnerInsight; f: ExceptionFlag }>,
  orgSlug: string
): ExceptionAction[] {
  const base = `/${orgSlug}/team-performance`;
  /** Learners with a flag of this kind on exactly this content. */
  const on = (c: { id: string }): string[] => [...new Set(all.filter((h) => h.f.contentId === c.id).map((h) => h.l.userId))];
  /** A course's button; it names the course when the group's title names something else (a learning path leads it). */
  const named = (label: string, c: { id: string; title: string }): string => (c.id === content?.id ? label : `${label} · ${c.title}`);
  const remind = (label: string, target: "course" | "start"): ExceptionAction[] =>
    course ? [{ kind: "remind", label: named(label, course), target, contentId: course.id, userIds: on(course) }] : [];
  switch (kind) {
    case "failed": {
      // Ask the admin for a retry on the most common failed module, for the
      // people who failed THAT module, have used their official window and
      // do not already hold an open grant (decision 12: the manager raises a
      // ticket; the admin grants).
      const eligible = course
        ? uniquePeople(all.filter(({ l, f }) => {
            if (f.contentId !== course.id) return false;
            const line = l.courses.find((c) => c.courseId === course.id);
            return !!line && line.limitReached && !line.openGrant;
          }))
        : [];
      return [
        ...(course && eligible.length
          ? [{ kind: "ticket" as const, label: named("Raise ticket · grant retry", course), category: "grant_retry" as const, people: eligible, content: { kind: "course" as const, id: course.id, title: course.title }, exception: "failed" as const }]
          : []),
        ...(content ? [{ kind: "link" as const, label: content.kind === "path" ? "View learning path" : "View module", href: `${base}?content=${content.kind}:${content.id}` }] : []),
      ];
    }
    case "overdue":
      return [
        ...remind("Send reminder", "course"),
        { kind: "link", label: "View overdue", href: `${base}?status=overdue` },
        ...(course
          ? [{ kind: "ticket" as const, label: named("Raise ticket · extend due date", course), category: "extend_due" as const, people: uniquePeople(all.filter((h) => h.f.contentId === course.id)), content: { kind: "course" as const, id: course.id, title: course.title }, exception: "overdue" as const }]
          : []),
      ];
    case "behind":
      return [
        ...(content ? [{ kind: "remind" as const, label: "Send reminder", target: "journey" as const, contentId: content.id, userIds: on(content) }] : []),
        { kind: "link", label: "View journey", href: content ? `${base}?content=journey:${content.id}` : base },
      ];
    case "stuck":
      return [
        ...remind("Send reminder", "course"),
        { kind: "link", label: "View learners", href: `${base}?status=stuck` },
      ];
    case "not_started":
      return remind("Send start reminder", "start");
    case "inactive":
      return [{ kind: "link", label: "View employees", href: `${base}?status=inactive` }];
    case "needs_support": {
      // The person with the highest risk opens first.
      const first = [...all].sort((a, b) => b.l.risk - a.l.risk)[0]?.l ?? null;
      void userIds;
      return first ? [{ kind: "report", label: `Open ${first.name.split(" ")[0]}'s report`, userId: first.userId }] : [];
    }
  }
}

// ---------------------------------------------------------------------------
// Where the team struggles (§10): pivot exceptions by content, benchmark.
// ---------------------------------------------------------------------------

export function buildStruggles(
  learners: LearnerInsight[],
  benchmark: Map<string, { failRate: number | null; enrolled: number }>,
  max = 5
): Struggle[] {
  const byCourse = new Map<string, Struggle>();
  const row = (id: string, title: string): Struggle => {
    const cur = byCourse.get(id);
    if (cur) return cur;
    const s: Struggle = { id, kind: "course", title, failed: 0, stuck: 0, notStarted: 0, overdue: 0, pending: 0, total: 0, teamFailRate: null, orgFailRate: null, diagnosis: null };
    byCourse.set(id, s);
    return s;
  };
  const enrolledByCourse = new Map<string, number>();
  const failedByCourse = new Map<string, number>();
  for (const l of learners) {
    // ADR 0014:188: an unreadable learner is in no denominator and no row.
    if (unreadable(l)) continue;
    for (const c of l.courses) {
      enrolledByCourse.set(c.courseId, (enrolledByCourse.get(c.courseId) ?? 0) + 1);
      if (c.status === "failed" || c.passRequiredUnmet) failedByCourse.set(c.courseId, (failedByCourse.get(c.courseId) ?? 0) + 1);
    }
    for (const f of l.flags) {
      if (f.contentKind !== "course" || !f.contentId) continue;
      const s = row(f.contentId, f.contentTitle ?? "");
      if (f.kind === "failed") s.failed++;
      else if (f.kind === "stuck") s.stuck++;
      else if (f.kind === "not_started") s.notStarted++;
      else if (f.kind === "overdue") s.overdue++;
      else continue;
      s.total++;
    }
  }
  // Journey days: pending missions among people behind.
  const byDay = new Map<string, Struggle>();
  for (const l of learners) {
    if (unreadable(l)) continue;
    for (const j of l.journeys) {
      if (j.status !== "active" || j.behind <= 0 || !j.nextModule) continue;
      const id = `${j.programId}:${j.day}`;
      const cur = byDay.get(id) ?? { id, kind: "journey-day" as const, title: `Day ${j.day} · ${j.nextModule}`, failed: 0, stuck: 0, notStarted: 0, overdue: 0, pending: 0, total: 0, teamFailRate: null, orgFailRate: null, diagnosis: null };
      cur.pending++;
      cur.total++;
      byDay.set(id, cur);
    }
  }
  for (const s of byCourse.values()) {
    const enrolled = enrolledByCourse.get(s.id) ?? 0;
    s.teamFailRate = pct(failedByCourse.get(s.id) ?? 0, enrolled);
    const b = benchmark.get(s.id);
    s.orgFailRate = b?.failRate ?? null;
    if (s.failed > 0 && s.teamFailRate !== null) {
      if (s.orgFailRate !== null && s.orgFailRate >= 20) s.diagnosis = "content";
      else if (s.orgFailRate === null || s.teamFailRate >= Math.max(15, s.orgFailRate * 2)) s.diagnosis = "team";
    } else if (s.notStarted > 0 && s.failed === 0 && s.stuck === 0) {
      s.diagnosis = "timing";
    }
  }
  return [...byCourse.values(), ...byDay.values()].sort((a, b) => b.total - a.total || a.title.localeCompare(b.title)).slice(0, max);
}

// ---------------------------------------------------------------------------
// "This period"
// ---------------------------------------------------------------------------

/**
 * The period card's sums, over the readable learners only (ADR 0014:188;
 * journey missions included, so the sums and the card's
 * "N not counted (history unavailable)" line agree).
 */
export function periodSummary(learners: LearnerInsight[], days: number | null): PeriodSummary {
  const counted = learners.filter((l) => !unreadable(l));
  const itemsCompleted = counted.reduce((s, l) => s + l.completedInPeriod, 0);
  const prev = counted.reduce((s, l) => s + l.completedInPrevPeriod, 0);
  return {
    days,
    itemsCompleted,
    passedFirstTime: counted.reduce((s, l) => s + l.passedFirstTimeInPeriod, 0),
    assessmentsWithResult: counted.reduce((s, l) => s + l.assessmentsWithResult, 0),
    journeyMissions: counted.reduce((s, l) => s + l.journeyDaysInPeriod, 0),
    completionsDelta: days === null ? null : itemsCompleted - prev,
    unavailable: learners.length - counted.length,
  };
}

/** Roster filter (§9 Status). */
export function matchesStatusFilter(l: LearnerInsight, filter: string): boolean {
  if (!filter) return true;
  if (filter === "on_track" || filter === "watch" || filter === "needs_support") return l.status === filter;
  return l.flags.some((f) => f.kind === filter);
}

// ---------------------------------------------------------------------------
// Phase 2 — L2 "team of teams" (§6): teams compared, team-level exceptions,
// common struggles. The same four signals, applied per team.
// ---------------------------------------------------------------------------

export type TeamInput = { managerId: string; managerName: string; memberIds: string[]; isOwn: boolean };

/** Score every team like a person; worst first (teams with no data last). */
export function teamCards(teams: TeamInput[], byId: Map<string, LearnerInsight>, periodDays: number | null): TeamCard[] {
  const cards: TeamCard[] = teams.map((t) => {
    const ls = t.memberIds.map((id) => byId.get(id)).filter((l): l is LearnerInsight => !!l);
    // People with at least one flag of the kind (a person failed on two modules counts once).
    const has = (k: ExceptionKind) => ls.filter((l) => l.flags.some((f) => f.kind === k)).length;
    const failedTally = new Map<string, NonNullable<TeamCard["topFailed"]>>();
    for (const l of ls) for (const f of l.flags) {
      if (f.kind !== "failed" || !f.contentId) continue;
      const cur = failedTally.get(f.contentId) ?? { id: f.contentId, kind: f.contentKind === "path" ? ("path" as const) : ("course" as const), title: f.contentTitle ?? "", n: 0 };
      cur.n++;
      failedTally.set(f.contentId, cur);
    }
    const topFailed = [...failedTally.values()].sort((a, b) => b.n - a.n || a.title.localeCompare(b.title))[0] ?? null;
    const summary = periodSummary(ls, periodDays);
    const score = teamScore(ls);
    return {
      managerId: t.managerId,
      managerName: t.managerName,
      isOwn: t.isOwn,
      size: ls.length,
      score,
      failed: has("failed"),
      overdue: has("overdue"),
      behind: has("behind"),
      stuck: has("stuck"),
      notStarted: has("not_started"),
      inactive: has("inactive"),
      needsSupport: ls.filter((l) => l.status === "needs_support").length,
      topFailed,
      completionsDelta: summary.completionsDelta,
      flagged: ls.filter((l) => l.flags.length > 0).map((l) => ({ userId: l.userId, name: l.name })),
      unavailable: score.unavailable,
    };
  });
  return cards.sort(compareTeamsWorstFirst);
}

export function compareTeamsWorstFirst(a: TeamCard, b: TeamCard): number {
  const sa = a.score.score, sb = b.score.score;
  if (sa === null && sb === null) return b.size - a.size || a.managerName.localeCompare(b.managerName);
  if (sa === null) return 1;
  if (sb === null) return -1;
  return sa - sb || b.needsSupport - a.needsSupport || a.managerName.localeCompare(b.managerName);
}

/** Severity of a team as a whole: the score tone, escalated by its critical counts. */
export function teamSeverity(c: TeamCard): Severity | null {
  const critical = c.failed + c.overdue;
  if (c.score.tone === "bad" || critical >= 3 || c.needsSupport >= 3) return "critical";
  if (c.score.tone === "warn" || critical >= 1 || c.behind >= 1 || c.needsSupport >= 1) return "high";
  if (c.stuck + c.notStarted + c.inactive >= 2) return "normal";
  return null;
}

/**
 * "What needs your attention" at L2: the teams that need intervention, worst
 * first, each with a one-line why and a suggested step ("review with the
 * manager this week"). Max five.
 */
export function buildTeamExceptions(
  cards: TeamCard[],
  opts: {
    orgSlug: string;
    max?: number;
    /** Email for the "Email <manager>" action — the caller decides who may see it (§12: direct reports only). */
    managerEmail?: (managerId: string) => string | null;
    /** Query string (e.g. "?period=90&content=course:x") appended to the team link so the opened page matches the card. */
    query?: string;
  }
): TeamException[] {
  const out: TeamException[] = [];
  for (const c of cards) {
    const severity = teamSeverity(c);
    if (!severity) continue;
    const journey = c.score.signals.find((s) => s.key === "journey");
    // "5 failed Objection Handling" only when all five failed that module;
    // otherwise say how many and name the most common one.
    const failedText = !c.failed
      ? ""
      : c.topFailed && c.topFailed.n === c.failed
        ? `${c.failed} failed ${c.topFailed.title}`
        : c.topFailed
          ? `${c.failed} failed (most on ${c.topFailed.title}: ${c.topFailed.n})`
          : `${c.failed} failed`;
    const parts = [
      failedText,
      c.overdue ? `${c.overdue} overdue` : "",
      c.behind ? `${c.behind} behind on journey` : "",
      journey && journey.value !== null && journey.tone !== "ok" ? `journey on track ${journey.value}%` : "",
      c.stuck ? `${c.stuck} stuck` : "",
      c.notStarted ? `${c.notStarted} not started` : "",
      c.inactive ? `${c.inactive} inactive` : "",
    ].filter(Boolean);
    const first = c.managerName.split(" ")[0];
    const email = opts.managerEmail?.(c.managerId) ?? null;
    out.push({
      managerId: c.managerId,
      managerName: c.managerName,
      isOwn: c.isOwn,
      severity,
      summary: parts.join(" · ") || `score ${c.score.score ?? "—"}`,
      suggestion:
        severity === "critical"
          ? c.isOwn ? "Work through the exceptions with your team this week" : `Review with ${first} this week`
          : c.isOwn ? "Keep an eye on the flagged people" : `Check in with ${first}`,
      actions: [
        { kind: "link", label: c.isOwn ? "Open your team" : "Open team report", href: `/${opts.orgSlug}/team-performance/team/${c.managerId}${opts.query ?? ""}` },
        ...(!c.isOwn && email ? [{ kind: "link" as const, label: `Email ${first}`, href: `mailto:${email}` }] : []),
        ...(c.flagged.length
          ? [{ kind: "ticket" as const, label: "Raise ticket", category: "other" as const, people: c.flagged.slice(0, 50), content: c.topFailed ? { kind: c.topFailed.kind, id: c.topFailed.id, title: c.topFailed.title } : null, exception: c.failed ? ("failed" as const) : null }]
          : []),
      ],
    });
  }
  out.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  return out.slice(0, opts.max ?? 5);
}

/**
 * Common struggles across teams (§6/§10): content flagged in several teams is
 * a content or training gap rather than one manager's problem.
 */
export function buildCommonStruggles(teams: TeamInput[], byId: Map<string, LearnerInsight>, max = 5): CommonStruggle[] {
  type Row = CommonStruggle & { teams: Set<string>; failingTeams: Set<string>; people: Set<string> };
  const rows = new Map<string, Row>();
  const touch = (id: string, kind: CommonStruggle["kind"], title: string, managerId: string, userId: string) => {
    const cur = rows.get(id) ?? { id, kind, title, teamsAffected: 0, teamsFailing: 0, teamsTotal: teams.length, learners: 0, failed: 0, stuck: 0, notStarted: 0, overdue: 0, pending: 0, diagnosis: null, teams: new Set<string>(), failingTeams: new Set<string>(), people: new Set<string>() };
    cur.teams.add(managerId);
    cur.people.add(userId);
    rows.set(id, cur);
    return cur;
  };
  for (const t of teams) {
    for (const id of t.memberIds) {
      const l = byId.get(id);
      // ADR 0014:188: an unreadable learner adds no row (their journeys included).
      if (!l || unreadable(l)) continue;
      for (const f of l.flags) {
        if (f.contentKind !== "course" || !f.contentId) continue;
        const row = f.kind === "failed" || f.kind === "stuck" || f.kind === "not_started" || f.kind === "overdue"
          ? touch(f.contentId, "course", f.contentTitle ?? "", t.managerId, l.userId)
          : null;
        if (!row) continue;
        if (f.kind === "failed") { row.failed++; row.failingTeams.add(t.managerId); }
        else if (f.kind === "stuck") row.stuck++;
        else if (f.kind === "not_started") row.notStarted++;
        else row.overdue++;
      }
      for (const j of l.journeys) {
        if (j.status !== "active" || j.behind <= 0 || !j.nextModule) continue;
        touch(`${j.programId}:${j.day}`, "journey-day", `Day ${j.day} · ${j.nextModule}`, t.managerId, l.userId).pending++;
      }
    }
  }
  const out = [...rows.values()].map(({ teams: set, failingTeams, people, ...r }) => {
    const teamsAffected = set.size;
    const teamsFailing = failingTeams.size;
    // Content gap (§10): the module FAILS in at least two teams and in at
    // least half of them. Any other spread is just "spread".
    const diagnosis: CommonStruggle["diagnosis"] =
      teamsFailing >= 2 && teamsFailing >= Math.ceil(teams.length / 2) ? "content" : teamsAffected >= 2 ? "spread" : null;
    return { ...r, teamsAffected, teamsFailing, learners: people.size, diagnosis };
  });
  return out
    .sort((a, b) => b.teamsAffected - a.teamsAffected || b.learners - a.learners || a.title.localeCompare(b.title))
    .slice(0, max);
}

// ---------------------------------------------------------------------------
// Phase 3 — L3 organisation view (§7): major learning gaps across the
// hierarchy, grouped by city (or L2 group). Content-level, no individuals.
// ---------------------------------------------------------------------------

/**
 * Rank content by how much of the hierarchy it holds back. `groupOf` maps a
 * learner to their city / L2 group so a gap can say "across 7 cities".
 */
export function buildOrgGaps(
  learners: LearnerInsight[],
  benchmark: Map<string, { failRate: number | null; enrolled: number }>,
  groupOf: (l: LearnerInsight) => string | null,
  groupsTotal: number,
  max = 5
): OrgGap[] {
  type Row = Omit<OrgGap, "groupsAffected" | "advice"> & { people: Set<string>; groups: Set<string>; withCourse: number; assigned: number };
  const rows = new Map<string, Row>();
  const row = (id: string, kind: OrgGap["kind"], title: string): Row => {
    const cur = rows.get(id) ?? { id, kind, title, learners: 0, failed: 0, notStarted: 0, stuck: 0, overdue: 0, pending: 0, failRate: null, orgFailRate: null, notStartedRate: null, groupsTotal, people: new Set<string>(), groups: new Set<string>(), withCourse: 0, assigned: 0 };
    rows.set(id, cur);
    return cur;
  };
  // Denominators per course across the hierarchy. ADR 0014:188: an
  // unreadable learner is in no denominator and no gap.
  for (const l of learners) {
    if (unreadable(l)) continue;
    for (const c of l.courses) {
      const r = row(c.courseId, "course", c.title);
      r.withCourse++;
      if (c.assignedAt !== null || c.dueAt !== null) r.assigned++;
    }
  }
  for (const l of learners) {
    if (unreadable(l)) continue;
    const g = groupOf(l);
    for (const f of l.flags) {
      if (!f.contentId) continue;
      let r: Row | null = null;
      if (f.contentKind === "course") {
        r = row(f.contentId, "course", f.contentTitle ?? "");
        if (f.kind === "failed") r.failed++;
        else if (f.kind === "not_started") r.notStarted++;
        else if (f.kind === "stuck") r.stuck++;
        else if (f.kind === "overdue") r.overdue++;
        else r = null;
      }
      if (!r) continue;
      r.people.add(l.userId);
      if (g) r.groups.add(g);
    }
    for (const j of l.journeys) {
      if (j.status !== "active" || j.behind <= 0 || !j.nextModule) continue;
      const r = row(`${j.programId}:${j.day}`, "journey-day", `Day ${j.day} · ${j.nextModule}`);
      r.pending++;
      r.people.add(l.userId);
      if (g) r.groups.add(g);
    }
  }
  const out: OrgGap[] = [];
  for (const r of rows.values()) {
    if (r.people.size === 0) continue;
    const failRate = r.kind === "course" && r.withCourse > 0 ? Math.round((r.failed / r.withCourse) * 100) : null;
    const notStartedRate = r.kind === "course" && r.assigned > 0 ? Math.round((r.notStarted / r.assigned) * 100) : null;
    const orgFailRate = r.kind === "course" ? benchmark.get(r.id)?.failRate ?? null : null;
    const across = r.groups.size >= 2 ? ` across ${r.groups.size} ${groupsTotal > 0 ? "of " + groupsTotal + " " : ""}groups` : "";
    let advice = "";
    if (r.kind === "journey-day") advice = `most-missed mission${across} — consider a lighter mission or a reminder tweak`;
    else if (failRate !== null && failRate >= THRESHOLDS.stuckPct && r.groups.size >= 2) advice = `${failRate}% fail rate${across} — review the content and assessment`;
    else if (failRate !== null && failRate >= 15) advice = `${failRate}% fail rate${across}${orgFailRate !== null && orgFailRate < failRate / 2 ? " — above the org, a coaching gap" : " — review the module"}`;
    else if (notStartedRate !== null && notStartedRate >= 30) advice = `${notStartedRate}% not started${across} — check the assignment timing and access`;
    else if (r.stuck >= 2) advice = `${r.stuck} stuck${across} — the module may be too long or unclear`;
    else advice = `${r.people.size} ${r.people.size === 1 ? "person" : "people"} flagged${across}`;
    const { people, groups, withCourse: _w, assigned: _a, ...rest } = r;
    void _w; void _a;
    out.push({ ...rest, learners: people.size, failRate, orgFailRate, notStartedRate, groupsAffected: groups.size, advice });
  }
  return out
    .sort((a, b) => b.learners - a.learners || b.failed - a.failed || b.groupsAffected - a.groupsAffected || a.title.localeCompare(b.title))
    .slice(0, max);
}
