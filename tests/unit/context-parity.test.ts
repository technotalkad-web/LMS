/**
 * The twins' parity, the TypeScript side (ADR 0024 step 62's row
 * "context-parity.test.ts"; build notes N16 and N17; twins contract 2, 3, 4
 * and 6): the cases of scripts/migration-rehearsal/fixtures/parity-*.cases.json,
 * read through the one loader both sides import
 * (scripts/migration-rehearsal/parity-cases.mjs), run through the TypeScript
 * twins. The rehearsal runs the same cases through the SQL rules
 * (assert-0107-parity.sql; the individual pair's in assert-0109.sql (5)), so
 * each case's `expect` is what both sides answer.
 *
 *   (a) pair 1, the official rule: contextResult() on the learner's rows of
 *       the course, any context, and the approved grants of the (learner,
 *       course); every field of the projection (contract 2.4), and for a
 *       writer case the writer's `done` against contextResult's;
 *   (b) pair 2, the path rule: pathProgress() on the path's steps (each
 *       step's rule resolved as the view resolves it: the step's own, else
 *       the course's), the rows and approved grants on the steps' courses,
 *       the learner's step facts, the completion row and the terms; every
 *       column of both views (contract 3.4, build notes N10 to N12, O1-d),
 *       and for a writer case the writer's done, passed_ever and
 *       passed_by_rule against the step's (the writer reads them from
 *       v_path_step_status, O1-c and O1-k, never from contextResult);
 *   (c) pair 3, the journey credit rule: creditedDaysFor() over the
 *       enrolment's credits and its pinned version's day_ids, then
 *       computeJourneyState() and resumableDayIdsFor() (step 45; N14, N18);
 *       every column of journey_credit_state's answer and finished. Phase 1
 *       held these cases on a dated pending list; phase 2 (P2-4) runs them
 *       and the list is gone (N17, contract A14). Each case's state block
 *       (ADR 0024 phase 7), which assert-0109.sql (12) compares with
 *       journey_enrollment_state, is compared field by field with
 *       computeJourneyState's answer at the file's now, blocked_failed's two
 *       inputs from contextResult() on the open day (journeyBlockInputsOf);
 *       the clock guard: every case's state is the same at the file's now
 *       and at 2999-12-31, so the database's later clock reads it too; the
 *       control: a state block with pct changed is reported on that field.
 *   (d) the files themselves: the five load, and the projection lists the
 *       loader enforces are the ones this test compares;
 *   (e) the loader refuses a file that could let a side pass by omission or
 *       disagree with the database's clock (a minimal file in a temporary
 *       folder, edited one rule at a time), and a state block outside the
 *       journey pair, or a journey case whose state block is missing or
 *       lacks a field;
 *   (f) the key twin: contextKeyOf() built from each fixture row's kind and
 *       tags gives the context_key the row names, which the SQL side compares
 *       with the generated column (contract 1.1);
 *   (g) H1 and H2 of the ADR's note of 2026-11-14: each pair's count of cases
 *       both sides run equals the loader's pinned BOTH_SIDED (the SQL side
 *       compares the same numbers in assert-0107-parity.sql, and the
 *       individual pair's in assert-0109.sql), the loader's
 *       ONE_SIDED names exactly the files' one-sided cases, and the loader
 *       refuses a one-sided case off that list and a launch case whose SQL
 *       call and resolver params disagree (in (e));
 *   (h) pair 5, the Individual status of the reports (ADR 0024 step 52):
 *       courseStatus() and officialDone() on contextResult()'s Individual
 *       rows, mapped by individualStatusOf to the status word and done side
 *       by side (the SQL side is v_individual_enrollment_status, in
 *       assert-0109.sql (5)):
 *       (h1) the word's truth table on every reachable (status, done) pair;
 *       (h2) the cases named "from official" are the official pair's
 *            Individual cases, row for row, on the same world;
 *       (h3) every case on every field, and each both-sided case reached
 *            the comparison;
 *       (h4) the control: a mapping that reads done from the word fails
 *            exactly the cases where the word and done part ways;
 *       (h5) assert-0109.sql's comparator p109_diff is assert-0107-parity.sql's
 *            par_diff renamed, character for character, and its pinned count
 *            is BOTH_SIDED.individual (the control: a changed body is told
 *            apart).
 *       The loader's refusals for this pair are in (e); a writer case reads
 *       its own refusal, "an individual case is no writer case", before its
 *       expect is read (three shapes: writer alone, writer with an
 *       expect.writer, writer on the TypeScript side only).
 *
 * The launch pair runs in launch-context-facts.test.ts, as the record names
 * it (step 62).
 *
 * Run:  npx tsx tests/unit/context-parity.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BOTH_SIDED, CASE_FILES, FIELDS, ONE_SIDED, loadCases } from "../../scripts/migration-rehearsal/parity-cases.mjs";
import {
  ContextKeyError,
  contextKeyOf,
  contextResult,
  type ContextAttempt,
  type ContextGrant,
  type ContextRef,
} from "../../lib/scoring/context";
import { pathProgress, type PathAttempt, type PathGrant, type PathStepFact, type PathStepInput } from "../../lib/paths/progress";
import {
  DEFAULT_POLICY,
  courseStatus,
  officialDone,
  type CourseStatus,
  type ScorableAttempt,
  type ScoringResult,
} from "../../lib/scoring/policy";
import {
  computeJourneyState,
  courseDaysOf,
  creditedDaysFor,
  parseVersionDays,
  resumableDayIdsFor,
} from "../../lib/journey/journey";

let pass = 0, fail = 0;
const ok = (n: string, problems: string[]) => {
  if (problems.length === 0) { pass++; console.log(`  ✓ ${n}`); }
  else { fail++; console.log(`  ✗ ${n}\n      ${problems.join("\n      ")}`); }
};

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
type ParityCase = {
  name: string;
  sides: Array<"ts" | "sql">;
  writer: boolean;
  given: Tables;
  call: Record<string, unknown>;
  expect: Record<string, unknown>;
  /** The journey pair's state block (ADR 0024 phase 7); absent elsewhere. */
  state?: Record<string, unknown>;
};
type ParityDoc = { pair: string; now: string; world: Tables; cases: ParityCase[] };

const load = (file: string) => loadCases(file) as unknown as ParityDoc;

// The comparator of contract 6.2 rule 5, as assert-0107-parity.sql's
// par_diff: objects key by key (a key on one side only is a mismatch), arrays
// in order, numbers at 4 decimals, an ISO time against an ISO time as an
// instant, anything else exactly.
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
function diff(p: string, want: unknown, got: unknown, out: string[] = []): string[] {
  if (isObj(want) && isObj(got)) {
    for (const k of [...new Set([...Object.keys(want), ...Object.keys(got)])].sort()) {
      if (!(k in want)) out.push(`${p}.${k}: not in expect (got ${JSON.stringify(got[k])})`);
      else if (!(k in got)) out.push(`${p}.${k}: expected ${JSON.stringify(want[k])}, not produced`);
      else diff(`${p}.${k}`, want[k], got[k], out);
    }
  } else if (Array.isArray(want) && Array.isArray(got)) {
    if (want.length !== got.length) out.push(`${p}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
    else want.forEach((w, i) => diff(`${p}[${i}]`, w, got[i], out));
  } else if (typeof want === "number" && typeof got === "number") {
    if (Math.round(want * 1e4) !== Math.round(got * 1e4)) out.push(`${p}: expected ${want}, got ${got}`);
  } else if (typeof want === "string" && typeof got === "string" && ISO_TIME.test(want) && ISO_TIME.test(got)) {
    if (Date.parse(want) !== Date.parse(got)) out.push(`${p}: expected ${want}, got ${got}`);
  } else if (JSON.stringify(want) !== JSON.stringify(got)) {
    out.push(`${p}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
  return out;
}
const only = (o: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k)));

// The rows a case sees: the pair's world and the case's own.
function tables(doc: ParityDoc, c: ParityCase) {
  return (t: string): Row[] => [...(doc.world[t] ?? []), ...(c.given[t] ?? [])];
}
const str = (x: unknown) => (typeof x === "string" ? x : null);
const num = (x: unknown) => (typeof x === "number" ? x : null);

// A course_attempts row as the twins read it; the loader makes every row name
// the columns whose table default the two sides could read differently.
function attemptOf(r: Row, courseOf: Map<string, string>): PathAttempt {
  return {
    id: String(r.id),
    course_version_id: String(r.course_version_id),
    course_id: courseOf.get(String(r.course_version_id)) ?? "",
    context_kind: r.context_kind as ContextAttempt["context_kind"],
    context_key: r.context_key as string,
    status: r.status as ContextAttempt["status"],
    completion_status: r.completion_status as ContextAttempt["completion_status"],
    success_status: r.success_status as ContextAttempt["success_status"],
    score: num(r.score),
    started_at: String(r.started_at),
    completed_at: str(r.completed_at),
    is_revision: r.is_revision === true,
    learning_path_id: str(r.learning_path_id),
    journey_enrollment_id: str(r.journey_enrollment_id),
    journey_day: num(r.journey_day),
    journey_day_id: str(r.journey_day_id),
    journey_version_id: str(r.journey_version_id),
  };
}
// An approved attempt_requests row; contextResult reads every grant it is
// given as approved, so the builder passes the approved ones only.
function grantsOf(rows: Row[], userId: string): PathGrant[] {
  return rows
    .filter((r) => r.user_id === userId && r.status === "approved")
    .map((r) => ({
      id: String(r.id),
      course_id: String(r.course_id),
      context_key: r.context_key as string,
      used_attempt_id: str(r.used_attempt_id),
      used_at: str(r.used_at),
      expires_at: str(r.expires_at),
      created_at: String(r.created_at),
      reissued_from: str(r.reissued_from),
    }));
}
function courseOfVersion(t: (n: string) => Row[]) {
  return new Map(t("course_versions").map((v) => [String(v.id), String(v.course_id)]));
}

// --- (a) the official rule -------------------------------------------------
function runOfficial(doc: ParityDoc, c: ParityCase): string[] {
  const t = tables(doc, c);
  const userId = String(c.call.user_id);
  const courseId = String(c.call.course_id);
  const courseOf = courseOfVersion(t);
  const attempts: ContextAttempt[] = t("course_attempts")
    .filter((r) => r.user_id === userId && courseOf.get(String(r.course_version_id)) === courseId)
    .map((r) => attemptOf(r, courseOf));
  const grants: ContextGrant[] = grantsOf(t("attempt_requests"), userId).filter((g) => g.course_id === courseId);
  const input = {
    key: String(c.call.context_key),
    attempts,
    grants,
    policy: DEFAULT_POLICY,
    passRequired: c.call.pass_required === true,
    now: doc.now,
  };
  if ("throws" in c.expect) {
    try {
      contextResult(input);
      return [`expected ${String(c.expect.throws)}, nothing was thrown`];
    } catch (e) {
      return e instanceof ContextKeyError && e.name === c.expect.throws ? [] : [`expected ${String(c.expect.throws)}, got ${String(e)}`];
    }
  }
  const r = contextResult(input);
  const s = r.scoring;
  const got = {
    official_attempt_id: s.officialAttempt?.id ?? null,
    official_status: s.officialStatus,
    official_score: s.officialScore,
    first_score: s.firstScore,
    best_score: s.bestScore,
    latest_score: s.latestScore,
    completed_attempts: s.completedAttempts,
    scored_attempts: s.scoredAttempts,
    practice_attempts: s.practiceAttempts,
    attempt_count: r.rows.filter((a) => !a.is_revision).length,
    live_attempt_count: r.officialRows.length,
    pass_required: input.passRequired,
    status: r.status,
    stored: r.stored,
    done: r.done,
    live_retake: r.liveRetake,
    unused_grant_id: r.unusedGrant?.id ?? null,
  };
  const out = diff("expect", only(c.expect, FIELDS.official.ts), got);
  // Contract 6.4: for an Individual row the writer's done is the official
  // attempt's done under the resolved rule, which is contextResult's.
  if (c.writer) diff("expect.writer.done", (c.expect.writer as Row).done, r.done, out);
  return out;
}

// --- (b) the path rule -----------------------------------------------------
function runPath(doc: ParityDoc, c: ParityCase): string[] {
  const t = tables(doc, c);
  const pathId = String(c.call.path_id);
  const userId = String(c.call.user_id);
  const courseOf = courseOfVersion(t);
  const coursePass = new Map(t("courses").map((x) => [String(x.id), x.pass_required === true]));
  const steps: PathStepInput[] = t("learning_path_courses")
    .filter((x) => x.path_id === pathId)
    .map((x) => ({
      course_id: String(x.course_id),
      step_number: Number(x.step_number),
      release_at: str(x.release_at),
      // the view's resolution by join: the step's own rule, else the course's
      pass_required: typeof x.pass_required === "boolean" ? x.pass_required : (coursePass.get(String(x.course_id)) ?? false),
    }));
  const stepCourses = new Set(steps.map((s) => s.course_id));
  // the reader passes rows on the current steps' courses only (contract 3.2)
  const attempts = t("course_attempts")
    .filter((r) => r.user_id === userId && stepCourses.has(courseOf.get(String(r.course_version_id)) ?? ""))
    .map((r) => attemptOf(r, courseOf));
  const grants = grantsOf(t("attempt_requests"), userId).filter((g) => stepCourses.has(g.course_id));
  const facts: PathStepFact[] = t("learning_path_step_completions")
    .filter((f) => f.path_id === pathId && f.user_id === userId)
    .map((f) => ({ path_id: String(f.path_id), course_id: String(f.course_id), done_at: String(f.done_at), rule_pass_required: f.rule_pass_required === true }));
  const done = t("learning_path_completions").find((x) => x.path_id === pathId && x.user_id === userId);
  const terms = c.expect.terms as { due_at: string | null; enrolled_at: string | null };
  const p = pathProgress({
    pathId,
    steps,
    attempts,
    grants,
    facts,
    completion: done ? { completed_at: String(done.completed_at), path_score: num(done.path_score) } : null,
    terms,
    now: doc.now,
  });
  const got = {
    steps: p.steps.map((s) => only(s, FIELDS.path.steps)),
    progress: only(p, FIELDS.path.progress),
    terms,
  };
  const out = diff("expect", only(c.expect, FIELDS.path.top), got);
  if (c.writer) {
    // The writer reads done, passed_ever and passed_by_rule for a path row
    // from v_path_step_status after its fact insert (O1-c); its twin is the
    // step's answer, never contextResult's done (O1-k).
    const w = c.expect.writer as Row;
    const row = t("course_attempts").find((r) => r.id === c.call.writer_attempt_id);
    const step = p.steps.find((s) => s.course_id === courseOf.get(String(row?.course_version_id)));
    if (!step) out.push("expect.writer: the writer's row is on no step of the path");
    else {
      diff("expect.writer.done", w.done, step.done, out);
      diff("expect.writer.passed_ever", w.passed_ever, step.passed_ever, out);
      diff("expect.writer.passed_by_rule", w.passed_by_rule, step.passed_by_rule, out);
    }
  }
  return out;
}

// --- (c) the journey credit rule ------------------------------------------------
// The TypeScript twin (ADR 0024 step 45, build notes N14, N17 and N18):
// creditedDaysFor() over the enrolment's credit rows and its pinned version's
// day_ids, computeJourneyState() on those day numbers and the version's course
// days, and resumableDayIdsFor() over the enrolment's attempts. The SQL side
// is journey_credit_state() with finished = required_days > 0 and next_day is
// null (assert-0107-parity.sql (P3)), and journey_enrollment_state() for the
// state block (assert-0109.sql (12)). The phase 1 dated list that held these
// cases pending (N17) is gone: phase 2 runs them here. Each case that reaches
// the comparison records the fields it compared, so the run below can prove
// every both-sided case was compared on every SQL field and every state field.
//
// The state block holds what computeJourneyState answers for the case at the
// file's now (ADR 0024 step 45): the same answer at
// 2999-12-31, so the database's later clock reads it too (the clock guard
// below). blocked_failed's two inputs come from journeyBlockInputsOf, a small
// pure mapper kept in this test: contextResult() on the open day's context
// and course with the day's resolved rule (the day's own boolean in the
// pinned version, else the course's); the day's official result failed when
// its status is failed and it is not done, and an unused journey grant is
// contextResult's unusedGrant.
const JOURNEY_STATE_FIELDS = ["days_total", "allowed_day", "current_day", "today_unlocked", "openable_day",
  "pending_days", "behind_days", "days_remaining", "pct", "blocked_failed"];
const journeyCompared = new Map<string, string[]>();
const stateCompared = new Map<string, string[]>();
function journeyBlockInputsOf(doc: ParityDoc, c: ParityCase, enr: Row, version: Row, dayIds: Record<string, unknown>,
  nextDay: number | null): { currentDayFailed: boolean; unusedJourneyGrant: boolean } {
  if (nextDay === null) return { currentDayFailed: false, unusedJourneyGrant: false };
  const t = tables(doc, c);
  const day = parseVersionDays(version.days, dayIds).get(nextDay);
  if (!day || !day.dayId || !day.course_id) return { currentDayFailed: false, unusedJourneyGrant: false };
  const raw = (Array.isArray(version.days) ? (version.days as Row[]) : [])
    .find((e) => String(e?.day) === String(nextDay) && typeof e?.course_id === "string" && e.course_id !== "");
  const coursePass = t("courses").find((x) => x.id === day.course_id)?.pass_required === true;
  const passRequired = typeof raw?.pass_required === "boolean" ? raw.pass_required : coursePass;
  const userId = String(enr.user_id);
  const courseOf = courseOfVersion(t);
  const attempts = t("course_attempts")
    .filter((r) => r.user_id === userId && courseOf.get(String(r.course_version_id)) === day.course_id)
    .map((r) => attemptOf(r, courseOf));
  const grants = grantsOf(t("attempt_requests"), userId).filter((g) => g.course_id === day.course_id);
  const r = contextResult({
    key: `journey:${String(enr.id)}:${day.dayId}`,
    attempts,
    grants,
    policy: DEFAULT_POLICY,
    passRequired,
    now: doc.now,
  });
  return { currentDayFailed: r.status === "failed" && !r.done, unusedJourneyGrant: r.unusedGrant !== null };
}
function runJourney(doc: ParityDoc, c: ParityCase, guard: string[] = []): string[] {
  const t = tables(doc, c);
  const enrollmentId = String(c.call.enrollment_id);
  const enr = t("journey_enrollments").find((e) => e.id === enrollmentId);
  if (!enr) return [`the case names no journey_enrollments row ${enrollmentId}`];
  const version = t("journey_versions").find((v) => v.id === enr.version_id);
  if (!version) return [`the enrolment's pinned version ${String(enr.version_id)} is not in the case`];
  const daysTotal = Number(version.days_total);
  // As credits-read.ts answers a version on a database with 0107: its map,
  // or {} when it has none (never the by-number fallback).
  const dayIds = version.day_ids !== null && typeof version.day_ids === "object" && !Array.isArray(version.day_ids)
    ? (version.day_ids as Record<string, unknown>)
    : {};
  const credits = t("journey_day_progress")
    .filter((p) => p.enrollment_id === enrollmentId)
    .map((p) => ({ day_id: str(p.day_id), day_number: Number(p.day_number), completed_at: str(p.completed_at) }));
  const creditedDays = creditedDaysFor({ days: version.days, days_total: daysTotal, day_ids: dayIds }, credits);
  const courseDays = courseDaysOf(version.days, daysTotal);
  const resumableDayIds = resumableDayIdsFor(enrollmentId, t("course_attempts").map((r) => ({
    journey_enrollment_id: str(r.journey_enrollment_id),
    context_kind: str(r.context_kind),
    status: str(r.status),
    is_revision: r.is_revision === true,
    journey_day_id: str(r.journey_day_id),
  })));
  const nextDay = courseDays.find((d) => !creditedDays.includes(d)) ?? null;
  const stateAt = (today: string) => computeJourneyState({
    startDate: String(enr.start_date),
    today,
    creditedDays,
    daysTotal,
    countSundays: false,
    courseDays,
    resumableDayIds,
    ...journeyBlockInputsOf(doc, c, enr, version, dayIds, nextDay),
  });
  const state = stateAt(doc.now.slice(0, 10));
  const byNumber = parseVersionDays(version.days, dayIds);
  const idOf = (n: number | null) => (n === null ? null : (byNumber.get(n)?.dayId ?? null));
  const credited = courseDays.filter((d) => creditedDays.includes(d));
  const got = {
    required_days: courseDays.length,
    credited_days: state.completedCount,
    credited,
    credited_day_ids: credited.map(idOf),
    next_day: state.nextDay,
    next_day_id: idOf(state.nextDay),
    finished: state.finished,
    resumable_day_ids: state.resumableDayIds,
  };
  const want = only(c.expect, FIELDS.journey.sql);
  journeyCompared.set(c.name, Object.keys(want).sort());
  const out = diff("expect", want, got);
  // the state block: computeJourneyState's answer, field by field
  const stateOf = (s: typeof state) => ({
    days_total: s.daysTotal,
    allowed_day: s.allowedDay,
    current_day: s.currentDay,
    today_unlocked: s.todayUnlocked,
    openable_day: s.openableDay,
    pending_days: s.pendingDays,
    behind_days: s.behindDays,
    days_remaining: s.daysRemaining,
    pct: s.pct,
    blocked_failed: s.blockedFailed,
  });
  const wantState = c.state ?? {};
  stateCompared.set(c.name, Object.keys(wantState).sort());
  diff("state", wantState, stateOf(state), out);
  // the clock guard: the same state at the file's now and at 2999-12-31
  if (JSON.stringify(stateOf(state)) !== JSON.stringify(stateOf(stateAt("2999-12-31")))) {
    guard.push(`${c.name}: the state at ${doc.now.slice(0, 10)} differs from the state at 2999-12-31`);
  }
  return out;
}

// --- (h) pair 5, the Individual status of the reports ---------------------
// ADR 0024 step 52's four words, the TypeScript twin of
// v_individual_enrollment_status (0109): courseStatus() and officialDone() on
// contextResult()'s Individual rows, mapped by individualStatusOf, which
// returns the word and done side by side. done is officialDone()'s and is
// never read from the word; completed_at and overdue read done, so a live
// granted retake over a done result reads in_progress, keeps its
// completed_at and is not overdue (ADR 0014 steps 7 and 10). Kept here until
// the Individual loader takes it.
type IndividualWord = "not_started" | "in_progress" | "completed" | "failed";
function wordOf(status: CourseStatus, done: boolean): IndividualWord {
  return status === "passed" || status === "completed" ? (done ? "completed" : "in_progress") : status;
}
function individualStatusOf(scoring: ScoringResult, officialRows: ScorableAttempt[], passRequired: boolean): { status: IndividualWord; done: boolean } {
  const done = officialDone(scoring, passRequired);
  return { status: wordOf(courseStatus(scoring, officialRows), done), done };
}
type IndividualMap = typeof individualStatusOf;
const individualCompared = new Map<string, string[]>();
function runIndividual(doc: ParityDoc, c: ParityCase, map: IndividualMap = individualStatusOf): string[] {
  const t = tables(doc, c);
  const userId = String(c.call.user_id);
  const courseId = String(c.call.course_id);
  const passRequired = c.call.pass_required === true;
  const courseOf = courseOfVersion(t);
  const attempts = t("course_attempts")
    .filter((r) => r.user_id === userId && courseOf.get(String(r.course_version_id)) === courseId)
    .map((r) => attemptOf(r, courseOf));
  const grants = grantsOf(t("attempt_requests"), userId).filter((g) => g.course_id === courseId);
  const r = contextResult({ key: "individual", attempts, grants, policy: DEFAULT_POLICY, passRequired, now: doc.now });
  const m = map(r.scoring, r.officialRows, passRequired);
  const enrolment = t("course_assignments").find((a) => a.user_id === userId && a.course_id === courseId);
  const dueAt = str(enrolment?.due_at);
  const got = {
    status: m.status,
    done: m.done,
    passed: r.scoring.officialStatus === "passed",
    official_score: r.scoring.officialScore,
    started_at: r.officialRows[0]?.started_at ?? null,   // officialRows are ordered by started_at, then id
    completed_at: m.done ? (r.scoring.officialAttempt?.completed_at ?? null) : null,
    due_at: dueAt,
    overdue: dueAt !== null && Date.parse(dueAt) < Date.parse(doc.now) && !m.done,
  };
  const want = only(c.expect, FIELDS.individual.ts);
  if (map === individualStatusOf) individualCompared.set(c.name, Object.keys(want).sort());
  return diff("expect", want, got);
}

// --- run ----------------------------------------------------------------------
const docs = new Map<string, ParityDoc>();
console.log("\n(d) the five files load through the one loader");
for (const f of CASE_FILES) {
  try {
    const d = load(f);
    docs.set(d.pair, d);
    ok(`${f}: ${d.cases.length} cases`, []);
  } catch (e) {
    ok(f, [String(e)]);
  }
}
ok("the loader's projection lists are the ones compared here", [
  ...(FIELDS.official.sql.every((k: string) => FIELDS.official.ts.includes(k)) ? [] : ["an official SQL field the TypeScript side does not compare"]),
  ...(FIELDS.path.top.join() === "steps,progress,terms" ? [] : ["the path projection's parts changed"]),
  ...(FIELDS.individual.sql.join() === FIELDS.individual.ts.join() ? [] : ["the individual pair's two sides compare different fields"]),
  ...(FIELDS.journey.state.join() === JOURNEY_STATE_FIELDS.join() ? [] : ["the journey state block's fields are not the ones compared here"]),
]);

const official = docs.get("official");
if (official) {
  console.log("\n(a) the official rule: contextResult()");
  for (const c of official.cases.filter((x) => x.sides.includes("ts"))) ok(c.name, runOfficial(official, c));
}
const pathDoc = docs.get("path");
if (pathDoc) {
  console.log("\n(b) the path rule: pathProgress()");
  for (const c of pathDoc.cases.filter((x) => x.sides.includes("ts"))) ok(c.name, runPath(pathDoc, c));
}
const journey = docs.get("journey");
if (journey) {
  console.log("\n(c) the journey credit rule: creditedDaysFor() and computeJourneyState()");
  const run = journey.cases.filter((x) => x.sides.includes("ts"));
  const guard: string[] = [];
  for (const c of run) ok(c.name, runJourney(journey, c, guard));
  ok("the clock guard: every case's state is the same at the file's now and at 2999-12-31", guard);
  ok("the TypeScript side runs every journey case both sides run (N17: nothing pending)",
    run.length === (BOTH_SIDED as Record<string, number>).journey ? [] : [`${run.length} run, ${(BOTH_SIDED as Record<string, number>).journey} pinned`]);
  // Counted from the comparisons made, not from the list filtered above: a
  // case skipped or answered before its comparison fails here.
  const bothSided = journey.cases.filter((x) => x.sides.length === 2).map((x) => x.name);
  const fields = [...FIELDS.journey.sql].sort().join();
  ok("…each of them reached the comparison, on every SQL field of journey_credit_state", [
    ...bothSided.filter((n) => !journeyCompared.has(n)).map((n) => `${n}: never compared`),
    ...bothSided.filter((n) => journeyCompared.has(n) && journeyCompared.get(n)?.join() !== fields).map((n) => `${n}: compared ${journeyCompared.get(n)?.join()}`),
    ...(bothSided.filter((n) => journeyCompared.has(n)).length === (BOTH_SIDED as Record<string, number>).journey ? [] : [`${bothSided.filter((n) => journeyCompared.has(n)).length} compared, ${(BOTH_SIDED as Record<string, number>).journey} pinned`]),
  ]);
  const stateFields = [...FIELDS.journey.state].sort().join();
  ok("…and each of them compared every field of its state block with computeJourneyState", [
    ...bothSided.filter((n) => stateCompared.get(n)?.join() !== stateFields).map((n) => `${n}: compared ${stateCompared.get(n)?.join() ?? "nothing"}`),
  ]);
  // the control: a state block with pct changed is told apart
  const first = run[0];
  const changed = first ? runJourney(journey, { ...first, state: { ...(first.state ?? {}), pct: Number(first.state?.pct) + 1 } }) : [];
  ok("control: a state block with pct changed is reported on that field alone",
    changed.length === 1 && changed[0].startsWith("state.pct: ") ? [] : [`reported ${JSON.stringify(changed)}`]);
}
const individual = docs.get("individual");
if (individual) {
  console.log("\n(h1) the Individual status word: wordOf() on every reachable (status, done) pair");
  const table: Array<[CourseStatus, boolean, IndividualWord]> = [
    ["not_started", false, "not_started"],
    ["in_progress", false, "in_progress"],
    ["in_progress", true, "in_progress"],
    ["failed", false, "failed"],
    ["failed", true, "failed"],
    ["completed", false, "in_progress"],
    ["completed", true, "completed"],
    ["passed", true, "completed"],
  ];
  for (const [status, done, word] of table) {
    ok(`${status}, done ${done}: ${word}`, wordOf(status, done) === word ? [] : [`got ${wordOf(status, done)}`]);
  }

  console.log("\n(h2) the cases named \"from official\" are the official pair's Individual cases, row for row");
  if (!official) ok("the official file is loaded", ["it is not"]);
  else {
    ok("the world is the official pair's", diff("world", official.world, individual.world));
    const mirrored = official.cases.filter((c) => c.sides.length === 2 && c.call.context_key === "individual");
    ok("the official pair has 13 Individual cases both sides run (pinned)", mirrored.length === 13 ? [] : [`it has ${mirrored.length}`]);
    for (const o of mirrored) {
      const name = `individual/from official: ${o.name.slice("official/".length)}`;
      const c = individual.cases.find((x) => x.name === name);
      ok(name, c ? [
        ...diff("given.course_attempts", o.given.course_attempts, c.given.course_attempts),
        ...diff("given.attempt_requests", o.given.attempt_requests, c.given.attempt_requests),
        ...["user_id", "course_id", "pass_required"].flatMap((k) =>
          c.call[k] === o.call[k] ? [] : [`call.${k}: ${JSON.stringify(c.call[k])}, the official case's ${JSON.stringify(o.call[k])}`]),
      ] : ["the case is missing"]);
    }
  }

  console.log("\n(h3) the Individual status: individualStatusOf() on contextResult()");
  for (const c of individual.cases.filter((x) => x.sides.includes("ts"))) ok(c.name, runIndividual(individual, c));
  // Counted from the comparisons made, as the journey block does.
  const bothSided = individual.cases.filter((x) => x.sides.length === 2).map((x) => x.name);
  const fields = [...FIELDS.individual.ts].sort().join();
  const pinned = (BOTH_SIDED as Record<string, number>).individual;
  ok("each both-sided case reached the comparison on every field", [
    ...(FIELDS.individual.ts.length === 8 ? [] : [`the projection has ${FIELDS.individual.ts.length} fields (expected 8)`]),
    ...bothSided.filter((n) => !individualCompared.has(n)).map((n) => `${n}: never compared`),
    ...[...individualCompared.keys()].filter((n) => !bothSided.includes(n)).map((n) => `${n}: compared, and not a both-sided case`),
    ...bothSided.filter((n) => individualCompared.has(n) && individualCompared.get(n)?.join() !== fields).map((n) => `${n}: compared ${individualCompared.get(n)?.join()}`),
    ...(individualCompared.size === pinned ? [] : [`${individualCompared.size} compared, ${pinned} pinned`]),
  ]);

  console.log("\n(h4) the control: a mapping that reads done from the word must fail");
  const fromWord: IndividualMap = (scoring, rows, pr) => {
    const w = wordOf(courseStatus(scoring, rows), officialDone(scoring, pr));
    return { status: w, done: w === "completed" };
  };
  const partWays = individual.cases.filter((c) => c.expect.done === true && c.expect.status !== "completed").map((c) => c.name).sort();
  ok("the word and done part ways in 6 cases (pinned)", partWays.length === 6 ? [] : [`in ${partWays.length}: ${partWays.join(" | ")}`]);
  const caught = individual.cases.filter((c) => runIndividual(individual, c, fromWord).length > 0).map((c) => c.name).sort();
  ok("done read from the word fails exactly those cases", diff("caught", partWays, caught));
}

// --- (h5) the SQL side's copy of the comparator ---------------------------------
// assert-0109.sql (5) carries its own scaffold, because assert-0107-parity.sql's
// functions are rolled back with that file; its comparator must stay the
// official pair's, so both sides of every pair compare alike.
const repoRoot = path.resolve(__dirname, "../..");
const readText = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), "utf8").replace(/\r\n/g, "\n");
function fnText(sql: string, name: string): string | null {
  const start = sql.indexOf(`create function pg_temp.${name}(`);
  if (start < 0) return null;
  const end = sql.indexOf("\n$$;", start);
  return end < 0 ? null : sql.slice(start, end + "\n$$;".length);
}
console.log("\n(h5) assert-0109.sql's p109_diff is assert-0107-parity.sql's par_diff renamed");
{
  const parity = readText("scripts/migration-rehearsal/assert-0107-parity.sql");
  const a0109 = readText("scripts/migration-rehearsal/assert-0109.sql");
  const original = fnText(parity, "par_diff");
  const copy = fnText(a0109, "p109_diff");
  const renamed = original === null ? null : original.split("par_diff").join("p109_diff");
  ok("p109_diff is par_diff with only its name changed", [
    ...(original === null ? ["assert-0107-parity.sql has no par_diff"] : []),
    ...(copy === null ? ["assert-0109.sql has no p109_diff"] : []),
    ...(renamed !== null && copy !== null && renamed !== copy ? ["the two bodies differ"] : []),
  ]);
  const pinnedSql = /n_ran <> (\d+)/.exec(a0109)?.[1] ?? null;
  const pinned = (BOTH_SIDED as Record<string, number>).individual;
  ok("assert-0109.sql (5) pins BOTH_SIDED.individual", pinnedSql === String(pinned) ? [] : [`it pins ${pinnedSql ?? "nothing"}, BOTH_SIDED.individual is ${pinned}`]);
  const changed = copy === null ? null : copy.replace("round(", "trunc(");
  ok("…the control: a body with round( changed to trunc( is told apart",
    changed !== null && changed !== copy && changed !== renamed ? [] : ["the changed body reads as the same"]);
}

// --- (f) the key twin: contextKeyOf() against the generated column -------------
// The SQL side compares every context_key a fixture row names with the value
// the database generates (assert-0107-parity.sql, par_put); here every such
// row of the five files is given to contextKeyOf() built from the row's kind
// and tags (twins contract 1.1), so the two keys are one string on both sides.
console.log("\n(f) contextKeyOf() gives every fixture row's generated key");
for (const d of docs.values()) {
  const rows: Array<[string, Row]> = [];
  for (const t of ["course_attempts", "attempt_requests"]) {
    for (const r of d.world[t] ?? []) rows.push([`world.${t}`, r]);
    for (const c of d.cases.filter((x) => x.sides.includes("sql"))) {
      for (const r of c.given[t] ?? []) rows.push([`${c.name}: ${t}`, r]);
    }
  }
  const problems: string[] = [];
  for (const [where, r] of rows) {
    const ref: ContextRef =
      r.context_kind === "path" ? { kind: "path", pathId: String(r.learning_path_id) }
      : r.context_kind === "journey" ? { kind: "journey", enrollmentId: String(r.journey_enrollment_id), dayId: String(r.journey_day_id) }
      : r.context_kind === "preview" ? { kind: "preview", runId: str(r.preview_run_id), dayId: str(r.journey_day_id) }
      : { kind: "individual" };
    let key: string;
    try {
      key = contextKeyOf(ref);
    } catch (e) {
      key = `threw ${String(e)}`;
    }
    if (key !== r.context_key) problems.push(`${where} ${String(r.id)}: contextKeyOf gives ${key}, the row says ${String(r.context_key)}`);
  }
  ok(`${d.pair}: ${rows.length} rows`, problems);
}

// --- (g) the both-sided counts and the one-sided list (H1) ------------------------
console.log("\n(g) H1: the cases both sides run, pinned per pair; the one-sided list exact");
{
  const counts: Record<string, number> = {};
  for (const d of docs.values()) counts[d.pair] = d.cases.filter((c) => c.sides.length === 2).length;
  const pinned = BOTH_SIDED as Record<string, number>;
  ok("each pair's both-sided count is the pinned BOTH_SIDED", [...new Set([...Object.keys(counts), ...Object.keys(pinned)])].sort()
    .flatMap((p) => (counts[p] === pinned[p] ? [] : [`${p}: ${counts[p] ?? "no file"} cases on both sides, pinned ${pinned[p] ?? "none"}`])));
  ok("the pinned counts (official 17, path 27, journey 17; launch 36 with the owner's O5 cases on 2026-11-14, 37 with P2-6's ruling A3 case; individual 25 with ADR 0024 phase 7's Individual status pair; official 19 and individual 27 with an earlier Preview and a second version)",
    JSON.stringify(pinned) === JSON.stringify({ official: 19, path: 27, journey: 17, launch: 37, individual: 27 }) ? [] : [`BOTH_SIDED is ${JSON.stringify(pinned)}`]);
  const oneSided = [...docs.values()].flatMap((d) => d.cases.filter((c) => c.sides.length === 1).map((c) => `${d.pair} ${c.sides[0]} ${c.name}`)).sort();
  const listed = Object.entries(ONE_SIDED as Record<string, Record<string, { side: string }>>)
    .flatMap(([pair, cases]) => Object.entries(cases).map(([name, v]) => `${pair} ${v.side} ${name}`)).sort();
  ok("ONE_SIDED names exactly the files' one-sided cases, each with its side", [
    ...oneSided.filter((x) => !listed.includes(x)).map((x) => `not on ONE_SIDED: ${x}`),
    ...listed.filter((x) => !oneSided.includes(x)).map((x) => `on ONE_SIDED, not a one-sided case of the files: ${x}`),
  ]);
}

// --- (e) the loader refuses a file that could pass by omission ------------------
console.log("\n(e) the loader's refusals (a minimal official file, written to a temporary folder)");
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parity-loader-"));
  const base = () => ({
    format: 1,
    pair: "official",
    now: "2026-06-01T00:00:00Z",
    ids: { "@L": "00000000-0000-0000-0107-010000000001", "@C": "00000000-0000-0000-0107-020000000001" },
    world: {},
    cases: [{
      name: "official/minimal",
      given: {},
      call: { user_id: "@L", course_id: "@C", context_key: "individual", pass_required: false },
      expect: Object.fromEntries(FIELDS.official.ts.map((k: string) => [k, k === "pass_required" ? false : null])) as Record<string, unknown>,
    }],
  });
  type Doc = ReturnType<typeof base>;
  const tryLoad = (name: string, edit: (d: Doc) => void): string | null => {
    const d = base();
    edit(d);
    const file = path.join(dir, `${name}.cases.json`);
    fs.writeFileSync(file, JSON.stringify(d));
    try {
      loadCases(file);
      return null;
    } catch (e) {
      return String(e);
    }
  };
  ok("the minimal file loads", tryLoad("ok", () => {}) === null ? [] : [String(tryLoad("ok", () => {}))]);
  const refusals: Array<[string, (d: Doc) => void, RegExp]> = [
    ["a projection field missing from expect", (d) => { delete d.cases[0].expect.unused_grant_id; }, /missing unused_grant_id/],
    ["a field outside the projection", (d) => { d.cases[0].expect.extra = 1; }, /not in the projection extra/],
    ["a time compared with now() inside the window", (d) => { d.world = { course_assignments: [{ release_at: "2026-01-01T00:00:00Z" }] }; }, /compared with now/],
    ["an upper-case uuid", (d) => { d.cases[0].call.course_id = "00000000-0000-0000-0107-0A0000000001"; }, /not lower case/],
    ["an unknown symbol", (d) => { d.cases[0].call.user_id = "@Nobody"; }, /unknown symbol @Nobody/],
    ["an id outside the parity range", (d) => { d.ids["@C"] = "00000000-0000-0000-0000-020000000001"; }, /is not 00000000-0000-0000-0107/],
    ["two symbols sharing one id", (d) => { d.ids["@C"] = d.ids["@L"]; }, /share/],
    ["a name without the pair's prefix", (d) => { d.cases[0].name = "minimal"; }, /does not start with "official\/"/],
    ["an attempt row that does not name its started_at", (d) => {
      (d.cases[0].given as Tables).course_attempts = [{ id: "@L", course_version_id: "@C", user_id: "@L", organization_id: "@C", context_kind: "individual",
        context_key: "individual", status: "in_progress", completion_status: "in_progress", success_status: "unknown" }];
    }, /does not name started_at/],
    ["call and expect disagreeing on the resolved rule", (d) => { d.cases[0].call.pass_required = true; }, /pass_required differ/],
    ["a one-sided case that is not on ONE_SIDED (H1)", (d) => { (d.cases[0] as Record<string, unknown>).sides = ["sql"]; }, /is not on ONE_SIDED/],
    ["a case on ONE_SIDED with the other side (H1)", (d) => {
      d.cases[0].name = "official/TypeScript only: a row with an empty context_key throws (step 41)";
      (d.cases[0] as Record<string, unknown>).sides = ["sql"];
    }, /is not on ONE_SIDED/],
  ];
  for (const [what, edit, re] of refusals) {
    const err = tryLoad(what.replace(/\W+/g, "-"), edit);
    ok(`refused: ${what}`, err !== null && re.test(err) ? [] : [`got ${err ?? "no error"}`]);
  }
  // the journey pair's state block (ADR 0024 phase 7): an official case
  // carrying one is refused, and so is a journey case (the real file's
  // first, edited) without one or with a field missing
  {
    const err = tryLoad("a-state-block-outside-the-journey-pair", (d) => { (d.cases[0] as Record<string, unknown>).state = {}; });
    ok("refused: a state block outside the journey pair",
      err !== null && /only a journey case carries state/.test(err) ? [] : [`got ${err ?? "no error"}`]);
  }
  const journeyRaw = readText("scripts/migration-rehearsal/fixtures/parity-journey.cases.json");
  const journeyEdits: Array<[string, (c: Record<string, unknown>) => void, RegExp]> = [
    ["a journey case without its state block", (c) => { delete c.state; }, /: state is not an object/],
    ["a journey case's state block with a field missing", (c) => { delete (c.state as Row).pct; }, /: state: missing pct/],
  ];
  for (const [what, edit, re] of journeyEdits) {
    const d = JSON.parse(journeyRaw) as { cases: Array<Record<string, unknown>> };
    edit(d.cases[0]);
    const file = path.join(dir, `${what.replace(/\W+/g, "-")}.cases.json`);
    fs.writeFileSync(file, JSON.stringify(d));
    let err: string | null = null;
    try {
      loadCases(file);
    } catch (e) {
      err = String(e);
    }
    ok(`refused: ${what}`, err !== null && re.test(err) ? [] : [`got ${err ?? "no error"}`]);
  }

  // H2: a minimal launch file, its SQL call and its resolver params edited
  // one rule at a time
  const launchBase = () => ({
    format: 1,
    pair: "launch",
    now: "2026-06-01T00:00:00Z",
    ids: {
      "@L": "00000000-0000-0000-0107-010000000001", "@O": "00000000-0000-0000-0107-0a0000000001",
      "@C": "00000000-0000-0000-0107-020000000001", "@P": "00000000-0000-0000-0107-050000000001",
      "@E": "00000000-0000-0000-0107-100000000001", "@D": "00000000-0000-0000-0107-0e0000000001",
    },
    world: {},
    cases: [{
      name: "launch/minimal",
      given: {},
      call: {
        user_id: "@L", org_id: "@O", course_id: "@C", path_id: null as string | null, enrollment_id: "@E" as string | null,
        day_id: "@D" as string | null, day: null as number | null, role: "user",
        params: { lp: null as string | null, journey: "@E" as string | null, day: "@D" as string | null, mode: null as string | null, run: null as string | null },
      },
      expect: { facts: { v: 1 }, decision: { kind: "refused", reason: "not_member" } } as Record<string, unknown>,
    }],
  });
  type LaunchDoc = ReturnType<typeof launchBase>;
  const tryLaunch = (name: string, edit: (d: LaunchDoc) => void): string | null => {
    const d = launchBase();
    edit(d);
    const file = path.join(dir, `${name}.cases.json`);
    fs.writeFileSync(file, JSON.stringify(d));
    try {
      loadCases(file);
      return null;
    } catch (e) {
      return String(e);
    }
  };
  ok("the minimal launch file loads", tryLaunch("launch-ok", () => {}) === null ? [] : [String(tryLaunch("launch-ok", () => {}))]);
  ok("…and an old link's day number, the call's day the same number", tryLaunch("launch-number", (d) => {
    d.cases[0].call.day_id = null; d.cases[0].call.day = 2; d.cases[0].call.params.day = "2";
  }) === null ? [] : ["refused"]);
  const launchRefusals: Array<[string, (d: LaunchDoc) => void, RegExp]> = [
    ["a path the call names and the params do not", (d) => { d.cases[0].call.path_id = "@P"; }, /call\.path_id .* differ/],
    ["an enrolment of the params that the call does not name", (d) => { d.cases[0].call.enrollment_id = null; }, /call\.enrollment_id .* differ/],
    ["a day id in the params with a null day id in the call", (d) => { d.cases[0].call.day_id = null; }, /call\.day_id .* differ/],
    ["an old link's number with a day id in the call", (d) => { d.cases[0].call.params.day = "2"; }, /call\.day_id .* differ/],
    ["an old link's number the call reads as another", (d) => {
      d.cases[0].call.day_id = null; d.cases[0].call.day = 3; d.cases[0].call.params.day = "2";
    }, /call\.day .* differ/],
    ["a preview asked for on a case the SQL side runs", (d) => { d.cases[0].call.params.mode = "preview"; }, /asks for a preview or names a run/],
  ];
  for (const [what, edit, re] of launchRefusals) {
    const err = tryLaunch(`launch-${what.replace(/\W+/g, "-")}`, edit);
    ok(`refused (H2): ${what}`, err !== null && re.test(err) ? [] : [`got ${err ?? "no error"}`]);
  }

  // Pair 5: a minimal individual file, its enrolment, call and expect edited
  // one rule at a time; the last three entries are writer cases, each refused
  // with the loader's own message before the expect check
  type IndividualCase = { name: string; given: Tables; call: Record<string, unknown>; expect: Record<string, unknown> };
  const individualBase = () => ({
    format: 1,
    pair: "individual",
    now: "2026-06-01T00:00:00Z",
    ids: {
      "@O": "00000000-0000-0000-0107-0a0000000001", "@L": "00000000-0000-0000-0107-010000000001",
      "@C": "00000000-0000-0000-0107-020000000001", "@V": "00000000-0000-0000-0107-040000000001",
      "@S": "00000000-0000-0000-0107-110000000001", "@A": "00000000-0000-0000-0107-0b0000000001",
    },
    world: {
      organizations: [{ id: "@O" }],
      users: [{ id: "@L", organization_id: "@O" }],
      courses: [{ id: "@C", organization_id: "@O", pass_required: true }],
      course_versions: [{ id: "@V", course_id: "@C" }],
    } as Tables,
    cases: [{
      name: "individual/minimal",
      given: {
        course_assignments: [{ id: "@S", course_id: "@C", organization_id: "@O", assignee_type: "user", user_id: "@L", due_at: "2000-01-01T00:00:00Z" }],
      },
      call: { user_id: "@L", course_id: "@C", pass_required: true },
      expect: {
        status: "not_started", done: false, passed: false, official_score: null, started_at: null, completed_at: null,
        due_at: "2000-01-01T00:00:00Z", overdue: true,
      },
    }] as IndividualCase[],
  });
  type IndividualDoc = ReturnType<typeof individualBase>;
  const tryIndividual = (name: string, edit: (d: IndividualDoc) => void): string | null => {
    const d = individualBase();
    edit(d);
    const file = path.join(dir, `${name}.cases.json`);
    fs.writeFileSync(file, JSON.stringify(d));
    try {
      loadCases(file);
      return null;
    } catch (e) {
      return String(e);
    }
  };
  ok("the minimal individual file loads", tryIndividual("individual-ok", () => {}) === null ? [] : [String(tryIndividual("individual-ok", () => {}))]);
  const individualRefusals: Array<[string, (d: IndividualDoc) => void, RegExp]> = [
    ["no enrolment row", (d) => { delete d.cases[0].given.course_assignments; }, /exactly one course_assignments row/],
    ["two enrolment rows", (d) => {
      d.cases[0].given.course_assignments.push({ ...d.cases[0].given.course_assignments[0] });
    }, /exactly one course_assignments row/],
    ["an enrolment with no due date", (d) => { d.cases[0].given.course_assignments[0].due_at = null; }, /no due date in the past/],
    ["an enrolment due in the future", (d) => {
      d.cases[0].given.course_assignments[0].due_at = "2999-01-01T00:00:00Z";
      d.cases[0].expect.due_at = "2999-01-01T00:00:00Z";
    }, /no due date in the past/],
    ["expect.due_at another instant than the enrolment's", (d) => { d.cases[0].expect.due_at = "1999-01-01T00:00:00Z"; },
      /expect\.due_at and the enrolment's due_at differ/],
    ["call.pass_required other than the course's", (d) => { d.cases[0].call.pass_required = false; },
      /call\.pass_required and the course's pass_required differ/],
    ["a completed attempt row that names no completed_at", (d) => {
      d.cases[0].given.course_attempts = [{ id: "@A", course_version_id: "@V", user_id: "@L", organization_id: "@O",
        context_kind: "individual", context_key: "individual", status: "completed", completion_status: "completed",
        success_status: "unknown", started_at: "2026-02-01T09:00:00Z", completed_at: null }];
    }, /is completed and names no completed_at/],
    ["a status outside the four words", (d) => { d.cases[0].expect.status = "passed"; }, /is not one of not_started/],
    ["expect without done", (d) => { delete d.cases[0].expect.done; }, /missing done/],
    ["a call that names a context key", (d) => { d.cases[0].call.context_key = "individual"; },
      /call holds exactly user_id, course_id and pass_required/],
    ["a writer case", (d) => { (d.cases[0] as Record<string, unknown>).writer = true; }, /an individual case is no writer case/],
    ["a writer case that carries expect.writer", (d) => {
      (d.cases[0] as Record<string, unknown>).writer = true;
      d.cases[0].expect.writer = Object.fromEntries(FIELDS.writer.map((k: string) => [k, null]));
    }, /an individual case is no writer case/],
    ["a writer case on the TypeScript side only", (d) => {
      (d.cases[0] as Record<string, unknown>).writer = true;
      (d.cases[0] as Record<string, unknown>).sides = ["ts"];
    }, /an individual case is no writer case/],
  ];
  for (const [what, edit, re] of individualRefusals) {
    const err = tryIndividual(`individual-${what.replace(/\W+/g, "-")}`, edit);
    ok(`refused (individual): ${what}`, err !== null && re.test(err) ? [] : [`got ${err ?? "no error"}`]);
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
