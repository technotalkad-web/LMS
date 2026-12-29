// scripts/migration-rehearsal/parity-cases.mjs — the one loader of the twins'
// parity fixtures (ADR 0024 steps 62 and 63; build notes N16 and N17; the
// twins contract, section 6). Both sides import it: run.mjs's `cases` step
// binds each resolved file as one jsonb parameter into a temporary table that
// assert-0107-parity.sql expands (the SQL side), and the unit tests
// tests/unit/context-parity.test.ts and tests/unit/launch-context-facts.test.ts
// run the same cases through the TypeScript twins. Node built-ins only.
//
// The five files, under fixtures/: parity-official (pair 1, the official
// rule), parity-path (pair 2, the path rule), parity-journey (pair 3, the
// journey credit rule; its TypeScript side runs since phase 2, P2-4, N17),
// parity-launch (pair 4, launch_context's facts and the resolver's decision)
// and parity-individual (pair 5, below).
//
// Pair 5 is the Individual status of the reports (ADR 0024 step 52). Its SQL
// side is assert-0109.sql (5), because the view it reads,
// v_individual_enrollment_status, arrives with 0109, so assert-0107-parity.sql
// never loads it; its TypeScript side is context-parity.test.ts (h). An
// individual case is no writer case (refused before its expect is read); its
// call holds exactly user_id, course_id and pass_required, and pass_required
// is the course's; it gives exactly one course_assignments row, a released
// user row for the call's learner and course that names its id,
// organization_id and due_at, with a due date at or before 2001-01-01 (so
// overdue shows done on the SQL side)
// that expect.due_at repeats; every attempt row that is completed or passed
// names its completed_at; expect.status is one of the four words and
// expect.done, expect.passed and expect.overdue are booleans; the world
// holds no course_assignments (the enrolments are per case).
//
// What the loader enforces, so that neither side can pass by omission:
//   - format 1, a known pair, `now` an ISO time (the TypeScript side's now);
//   - ids: every symbol `@Name` maps to a lower-case uuid of the form
//     00000000-0000-0000-0107-xxxxxxxxxxxx, no uuid twice, so a fixture id
//     never collides with seed.sql or another assert file's rows;
//   - symbols: in every string value at any depth each `@Name` token is
//     replaced by its uuid (keys are never replaced); an unknown token fails;
//     after it, no upper-case uuid is left anywhere (contract 1.1: the two
//     sides order ids alike only on lower-case hex);
//   - times compared with now(): every `release_at`, `due_at` and
//     `expires_at` is null, at or before 2001-01-01 or at or after
//     2999-01-01 (contract 1.5), so the database's clock and the file's `now`
//     agree on every such comparison;
//   - cases: unique names that start with the pair (`official/` ...), sides
//     a non-empty subset of ts and sql (default both), `writer` a boolean;
//   - expect: exactly the fields of the pair's projection (FIELDS below), at
//     every level the projection names, so a field one side compares cannot
//     be missing and a field neither side compares cannot be there. A
//     `writer` case also carries expect.writer with exactly its fields. A
//     journey case also carries a top-level `state` with exactly the fields
//     of FIELDS.journey.state (computeJourneyState's answer at the file's
//     now, compared with journey_enrollment_state in assert-0109.sql (12));
//     no other pair carries the key. assert-0107-parity.sql compares expect
//     whole and never reads state.
//   - attempt and grant rows name the columns whose table defaults the two
//     sides would otherwise read differently (ROW_REQUIRED);
//   - one side alone (H1 of the ADR's note of 2026-11-14): a case that names
//     one side runs there only if ONE_SIDED lists it, by name, with that
//     side; any other case runs on both sides, so no case goes one-sided by
//     a word in `sides`. BOTH_SIDED pins each pair's count of cases both
//     sides run; the unit tests and assert-0107-parity.sql compare with it
//     (assert-0109.sql for the individual pair);
//   - a launch case's two halves agree (H2 of the same note): the SQL call's
//     path_id, enrollment_id, day_id and day are the resolver's params lp,
//     journey and day as the resolver reads them (trimmed, empty is absent,
//     a uuid day is the day id, digits are an old link's day number), and a
//     case the SQL side runs asks for no preview and names no run.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const PAIRS = ["official", "path", "journey", "launch", "individual"];

export const ID_RE = /^00000000-0000-0000-0107-[0-9a-f]{12}$/;
const SYMBOL_RE = /@[A-Za-z][A-Za-z0-9_]*/g;
const UUID_ANY = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;
const TIME_KEYS = new Set(["release_at", "due_at", "expires_at"]);
const PAST = Date.parse("2001-01-01T00:00:00Z");
const FUTURE = Date.parse("2999-01-01T00:00:00Z");

// The projection of each pair (twins contract 2.4, 3.4, 4.3, 5.3; build notes
// N10, N11, N12, O1-d, O1-e; the path steps' passed_in_window, appended last
// by the ADR 0024 note of 2026-11-14, O4-b, for the owner's O4 labels).
// `sql` = what the SQL side compares, `ts` = what
// the TypeScript side compares; expect holds exactly their union.
export const FIELDS = {
  official: {
    sql: [
      "official_attempt_id", "official_status", "official_score", "first_score", "best_score", "latest_score",
      "completed_attempts", "scored_attempts", "practice_attempts", "attempt_count", "live_attempt_count",
      "pass_required",
    ],
    ts: [
      "official_attempt_id", "official_status", "official_score", "first_score", "best_score", "latest_score",
      "completed_attempts", "scored_attempts", "practice_attempts", "attempt_count", "live_attempt_count",
      "pass_required", "status", "stored", "done", "live_retake", "unused_grant_id",
    ],
  },
  path: {
    top: ["steps", "progress", "terms"],
    steps: [
      "course_id", "step_number", "release_at", "pass_required", "passed_ever", "passed_by_rule", "done_recorded_at",
      "latest_result", "latest_score", "done", "official_attempt_id", "retake_live", "failed", "open_attempt",
      "passed_in_window",
    ],
    progress: [
      "steps_total", "steps_done", "next_step", "next_course_id", "path_score", "completed", "status", "due_at",
      "enrolled_at", "started_at", "completed_at", "overdue",
    ],
    terms: ["due_at", "enrolled_at"],
  },
  journey: {
    sql: [
      "required_days", "credited_days", "credited", "credited_day_ids", "next_day", "next_day_id", "finished",
      "resumable_day_ids",
    ],
    // the case's top-level state block (ADR 0024 phase 7): what
    // computeJourneyState answers at the file's now, which
    // journey_enrollment_state answers on the SQL side (assert-0109.sql (12))
    state: [
      "days_total", "allowed_day", "current_day", "today_unlocked", "openable_day", "pending_days", "behind_days",
      "days_remaining", "pct", "blocked_failed",
    ],
  },
  launch: { top: ["facts", "decision"] },
  // the Individual status (ADR 0024 step 52): both sides compare every field
  individual: {
    sql: ["status", "done", "passed", "official_score", "started_at", "completed_at", "due_at", "overdue"],
    ts: ["status", "done", "passed", "official_score", "started_at", "completed_at", "due_at", "overdue"],
  },
  // record_learning_activity's answer for a case marked writer (contract 6.4;
  // build notes N13, O1-c, O1-e). fact_written: a path row's step holds its
  // learning_path_step_completions row after the call (its done_at is the
  // call's now(), so only its presence is pinned).
  writer: ["official", "done", "passed_ever", "passed_by_rule", "path_completed", "attempt_number", "fact_written"],
};

// The cases one side runs alone (H1), by pair and name, each with its side
// and its reason. tests/unit/context-parity.test.ts checks that the list
// names exactly the files' one-sided cases.
export const ONE_SIDED = {
  official: {
    "official/TypeScript only: a row with an empty context_key throws (step 41)": {
      side: "ts",
      why: "the generated column never holds an empty key, so no SQL row can carry one",
    },
    "official/TypeScript only: a preview key keeps its previews and drops abandoned and revision rows (contract A1)": {
      side: "ts",
      why: "contract A1: the SQL views read no official result of a preview key",
    },
  },
  path: {},
  journey: {},
  launch: {
    "launch/TypeScript only: both product parameters are refused before any fact is read": {
      side: "ts",
      why: "the conflict row: the page makes no launch_context call (step 22)",
    },
  },
  individual: {},
};

// Each pair's count of cases both sides run (H1), pinned on 2026-11-14 after
// ruling A1 and H5 changed the launch pair, and raised the same day by the
// eight launch cases of the owner's O5 answer (28 to 36), then by ADR 0024
// P2-6's ruling A3 case (36 to 37),
// on 2026-12-01 by ADR 0024 phase 7's Individual status pair (individual 25),
// and on 2026-12-29 by an earlier Preview and a second version of the course,
// each in the official and the Individual pair (17 to 19, 25 to 27);
// a case added on both sides raises the number here in the same change.
export const BOTH_SIDED = { official: 19, path: 27, journey: 17, launch: 37, individual: 27 };

const UUID_LOWER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The resolver's reading of a launch parameter: trimmed, an empty one absent.
const launchParam = (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

// H2: a launch case's SQL call and the resolver's params name one launch.
function launchProblems(c) {
  const call = c.call;
  const params = isObject(call.params) ? call.params : null;
  if (!params) return [`${c.name}: call.params is not an object`];
  const out = [];
  const same = (what, sqlValue, paramValue) => {
    if ((sqlValue ?? null) !== paramValue) {
      out.push(`${c.name}: call.${what} ${JSON.stringify(sqlValue ?? null)} and the params' ${JSON.stringify(paramValue)} differ`);
    }
  };
  same("path_id", call.path_id, launchParam(params.lp));
  same("enrollment_id", call.enrollment_id, launchParam(params.journey));
  const day = launchParam(params.day);
  if (day === null) {
    same("day_id", call.day_id, null);
    same("day", call.day, null);
  } else if (UUID_LOWER.test(day)) {
    same("day_id", call.day_id, day);
    same("day", call.day, null);
  } else if (/^[0-9]{1,6}$/.test(day)) {
    same("day_id", call.day_id, null);
    same("day", call.day, Number(day));
  } else {
    same("day_id", call.day_id, null);
    same("day", call.day, null);
  }
  if (c.sides.includes("sql") && (launchParam(params.mode) !== null || launchParam(params.run) !== null)) {
    out.push(`${c.name}: a case the SQL side runs asks for a preview or names a run, which launch_context does not take`);
  }
  return out;
}

// Columns a row must name, because a table default would be read by SQL and
// not by TypeScript (started_at defaults to now(), the statuses to their
// defaults): the fixture says them, so both sides read the same row.
const ROW_REQUIRED = {
  course_attempts: [
    "id", "course_version_id", "user_id", "organization_id", "context_kind", "context_key", "status",
    "completion_status", "success_status", "started_at",
  ],
  attempt_requests: ["id", "organization_id", "user_id", "course_id", "status", "context_kind", "context_key", "created_at"],
};

class ParityFixtureError extends Error {
  constructor(file, message) {
    super(`${path.basename(file)}: ${message}`);
    this.name = "ParityFixtureError";
  }
}

const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

function sameKeys(have, want) {
  const a = [...have].sort().join(",");
  const b = [...want].sort().join(",");
  return a === b;
}

function keyProblem(where, obj, want) {
  if (!isObject(obj)) return `${where} is not an object`;
  const keys = Object.keys(obj);
  if (sameKeys(keys, want)) return null;
  const missing = want.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !want.includes(k));
  return `${where}: ${missing.length ? `missing ${missing.join(", ")}` : ""}${missing.length && extra.length ? "; " : ""}${extra.length ? `not in the projection ${extra.join(", ")}` : ""}`;
}

// Replace every symbol in every string value, at any depth; keys stay.
function resolve(value, ids, file, where) {
  if (typeof value === "string") {
    return value.replace(SYMBOL_RE, (tok) => {
      if (!Object.prototype.hasOwnProperty.call(ids, tok)) throw new ParityFixtureError(file, `${where}: unknown symbol ${tok}`);
      return ids[tok];
    });
  }
  if (Array.isArray(value)) return value.map((v, i) => resolve(v, ids, file, `${where}[${i}]`));
  if (isObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = resolve(v, ids, file, `${where}.${k}`);
    return out;
  }
  return value;
}

function walk(value, visit, where = "") {
  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      visit(null, v, `${where}[${i}]`);
      walk(v, visit, `${where}[${i}]`);
    });
  } else if (isObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      visit(k, v, `${where}.${k}`);
      walk(v, visit, `${where}.${k}`);
    }
  }
}

function checkTimesAndIds(doc, file) {
  walk(doc, (k, v, where) => {
    if (TIME_KEYS.has(k) && v !== null && v !== undefined) {
      const t = typeof v === "string" ? Date.parse(v) : Number.NaN;
      if (!Number.isFinite(t) || (t > PAST && t < FUTURE)) {
        throw new ParityFixtureError(file, `${where}: ${JSON.stringify(v)} is compared with now(); use null, a time at or before 2001-01-01 or at or after 2999-01-01`);
      }
    }
    if (typeof v === "string") {
      for (const m of v.matchAll(UUID_ANY)) {
        if (m[0] !== m[0].toLowerCase()) throw new ParityFixtureError(file, `${where}: the uuid ${m[0]} is not lower case`);
      }
    }
  });
}

function checkRows(tables, file, where) {
  if (tables === undefined) return;
  if (!isObject(tables)) throw new ParityFixtureError(file, `${where} is not an object of tables`);
  for (const [table, rows] of Object.entries(tables)) {
    if (!Array.isArray(rows)) throw new ParityFixtureError(file, `${where}.${table} is not a list of rows`);
    for (const [i, r] of rows.entries()) {
      if (!isObject(r)) throw new ParityFixtureError(file, `${where}.${table}[${i}] is not a row`);
      for (const col of ROW_REQUIRED[table] ?? []) {
        if (!(col in r)) throw new ParityFixtureError(file, `${where}.${table}[${i}] does not name ${col}`);
      }
    }
  }
}

function checkExpect(doc, c, file) {
  const e = c.expect;
  const where = `${c.name}: expect`;
  const problems = [];
  const writerKeys = c.writer ? ["writer"] : [];
  if (doc.pair === "official") {
    if (c.sides.length === 1 && c.sides[0] === "ts" && isObject(e) && "throws" in e) {
      problems.push(keyProblem(where, e, ["throws"]));
    } else {
      problems.push(keyProblem(where, e, [...FIELDS.official.ts, ...writerKeys]));
    }
  } else if (doc.pair === "path") {
    problems.push(keyProblem(where, e, [...FIELDS.path.top, ...writerKeys]));
    if (isObject(e)) {
      if (!Array.isArray(e.steps)) problems.push(`${where}.steps is not a list`);
      else e.steps.forEach((s, i) => problems.push(keyProblem(`${where}.steps[${i}]`, s, FIELDS.path.steps)));
      problems.push(keyProblem(`${where}.progress`, e.progress, FIELDS.path.progress));
      problems.push(keyProblem(`${where}.terms`, e.terms, FIELDS.path.terms));
    }
  } else if (doc.pair === "journey") {
    problems.push(keyProblem(where, e, FIELDS.journey.sql));
  } else if (doc.pair === "launch") {
    problems.push(keyProblem(where, e, FIELDS.launch.top));
    if (isObject(e) && e.facts === null && c.sides.includes("sql")) problems.push(`${where}.facts is null on a case the SQL side runs`);
  } else if (doc.pair === "individual") {
    problems.push(keyProblem(where, e, FIELDS.individual.ts));
  }
  if (c.writer && isObject(e)) problems.push(keyProblem(`${where}.writer`, e.writer, FIELDS.writer));
  const bad = problems.filter(Boolean);
  if (bad.length) throw new ParityFixtureError(file, bad.join("; "));
}

const INDIVIDUAL_WORDS = ["not_started", "in_progress", "completed", "failed"];

// Pair 5 (ADR 0024 step 52): what the SQL side needs to read the same answer
// the TypeScript side computes. The view has no done column, so every case is
// due in the past and overdue shows done; the enrolment is the case's own.
function individualProblems(doc, c, file) {
  const fail = (message) => {
    throw new ParityFixtureError(file, message);
  };
  const name = c.name;
  const call = c.call;
  if (Object.keys(call).sort().join(",") !== "course_id,pass_required,user_id") {
    fail(`${name}: call holds exactly user_id, course_id and pass_required`);
  }
  const course = [...(doc.world.courses ?? []), ...(c.given.courses ?? [])].find((x) => x.id === call.course_id);
  if (!course || typeof course.pass_required !== "boolean" || course.pass_required !== call.pass_required) {
    fail(`${name}: call.pass_required and the course's pass_required differ`);
  }
  const enrolments = c.given.course_assignments ?? [];
  if (enrolments.length !== 1) {
    fail(`${name}: an individual case gives exactly one course_assignments row (it gives ${enrolments.length})`);
  }
  const e = enrolments[0];
  if (e.assignee_type !== "user" || e.user_id !== call.user_id || e.course_id !== call.course_id) {
    fail(`${name}: the enrolment is a user row for the call's learner and course`);
  }
  for (const col of ["id", "organization_id", "due_at"]) {
    if (!(col in e)) fail(`${name}: the enrolment does not name ${col}`);
  }
  if (e.release_at !== undefined && e.release_at !== null) fail(`${name}: the enrolment is released (release_at null)`);
  const due = typeof e.due_at === "string" ? Date.parse(e.due_at) : Number.NaN;
  if (!Number.isFinite(due) || due > PAST) {
    fail(`${name}: the enrolment carries no due date in the past (every individual case is due at or before 2001-01-01, so overdue shows done on the SQL side)`);
  }
  const want = c.expect;
  if (typeof want.due_at !== "string" || Date.parse(want.due_at) !== due) {
    fail(`${name}: expect.due_at and the enrolment's due_at differ`);
  }
  for (const r of [...(doc.world.course_attempts ?? []), ...(c.given.course_attempts ?? [])]) {
    if ((r.completion_status === "completed" || r.success_status === "passed") && (r.completed_at === undefined || r.completed_at === null)) {
      fail(`${name}: course_attempts row ${r.id} is completed and names no completed_at`);
    }
  }
  if (!INDIVIDUAL_WORDS.includes(want.status)) {
    fail(`${name}: expect.status ${JSON.stringify(want.status)} is not one of not_started, in_progress, completed, failed`);
  }
  for (const k of ["done", "passed", "overdue"]) {
    if (typeof want[k] !== "boolean") fail(`${name}: expect.${k} is not a boolean`);
  }
  if ((doc.world.course_assignments ?? []).length > 0) fail("world: the individual pair's enrolments are per case");
}

/**
 * Read, validate and resolve one cases file. `file` is a path relative to
 * this folder (as expectations.json names it) or an absolute path.
 */
export function loadCases(file) {
  const abs = path.isAbsolute(file) ? file : path.join(HERE, file);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(abs, "utf8"));
  } catch (e) {
    throw new ParityFixtureError(abs, `cannot be read as JSON: ${e?.message ?? e}`);
  }
  if (raw.format !== 1) throw new ParityFixtureError(abs, `format ${JSON.stringify(raw.format)} (expected 1)`);
  if (!PAIRS.includes(raw.pair)) throw new ParityFixtureError(abs, `unknown pair ${JSON.stringify(raw.pair)}`);
  if (typeof raw.now !== "string" || !Number.isFinite(Date.parse(raw.now))) throw new ParityFixtureError(abs, "now is not an ISO time");
  if (!isObject(raw.ids)) throw new ParityFixtureError(abs, "ids is not an object");
  const seen = new Map();
  for (const [sym, id] of Object.entries(raw.ids)) {
    if (!/^@[A-Za-z][A-Za-z0-9_]*$/.test(sym)) throw new ParityFixtureError(abs, `ids: ${sym} is not a symbol (@Name)`);
    if (typeof id !== "string" || !ID_RE.test(id)) throw new ParityFixtureError(abs, `ids: ${sym} = ${JSON.stringify(id)} is not 00000000-0000-0000-0107-<12 lower-case hex>`);
    if (seen.has(id)) throw new ParityFixtureError(abs, `ids: ${sym} and ${seen.get(id)} share ${id}`);
    seen.set(id, sym);
  }
  if (!Array.isArray(raw.cases) || raw.cases.length === 0) throw new ParityFixtureError(abs, "cases is empty");

  const doc = {
    $comment: raw.$comment,
    format: 1,
    pair: raw.pair,
    now: raw.now,
    ids: raw.ids,
    world: resolve(raw.world ?? {}, raw.ids, abs, "world"),
    cases: [],
  };
  checkRows(doc.world, abs, "world");
  const names = new Set();
  for (const [i, c0] of raw.cases.entries()) {
    if (!isObject(c0)) throw new ParityFixtureError(abs, `cases[${i}] is not an object`);
    const name = c0.name;
    if (typeof name !== "string" || !name.startsWith(`${raw.pair}/`)) {
      throw new ParityFixtureError(abs, `cases[${i}]: the name ${JSON.stringify(name)} does not start with "${raw.pair}/"`);
    }
    if (names.has(name)) throw new ParityFixtureError(abs, `two cases are named ${JSON.stringify(name)}`);
    names.add(name);
    const sides = c0.sides ?? ["ts", "sql"];
    if (!Array.isArray(sides) || sides.length === 0 || sides.some((s) => s !== "ts" && s !== "sql") || new Set(sides).size !== sides.length) {
      throw new ParityFixtureError(abs, `${name}: sides ${JSON.stringify(c0.sides)} (a non-empty subset of ts, sql)`);
    }
    if (c0.writer !== undefined && typeof c0.writer !== "boolean") throw new ParityFixtureError(abs, `${name}: writer is not a boolean`);
    const known = new Set(["name", "$comment", "sides", "writer", "given", "call", "expect", "state"]);
    const unknown = Object.keys(c0).filter((k) => !known.has(k));
    if (unknown.length) throw new ParityFixtureError(abs, `${name}: unknown key ${unknown.join(", ")}`);
    if (!isObject(c0.call)) throw new ParityFixtureError(abs, `${name}: call is not an object`);
    const c = {
      name,
      sides: [...sides].sort(),
      writer: c0.writer === true,
      given: resolve(c0.given ?? {}, raw.ids, abs, `${name}.given`),
      call: resolve(c0.call, raw.ids, abs, `${name}.call`),
      expect: resolve(c0.expect, raw.ids, abs, `${name}.expect`),
    };
    // Pair 5 has no writer case. Refused here, before the expect check, which
    // would otherwise refuse the case first for its missing expect.writer.
    if (raw.pair === "individual" && c.writer) throw new ParityFixtureError(abs, `${name}: an individual case is no writer case`);
    if (c.writer && !c.sides.includes("sql")) throw new ParityFixtureError(abs, `${name}: a writer case runs on the SQL side`);
    if (c.sides.length === 1) {
      const allowed = ONE_SIDED[raw.pair]?.[name];
      if (!allowed || allowed.side !== c.sides[0]) {
        throw new ParityFixtureError(abs, `${name}: runs on the ${c.sides[0]} side only and is not on ONE_SIDED with that side (H1: every other case runs on both sides)`);
      }
    }
    if (raw.pair === "launch") {
      const bad = launchProblems(c);
      if (bad.length) throw new ParityFixtureError(abs, bad.join("; "));
    }
    if (raw.pair === "official" && !(isObject(c.expect) && "throws" in c.expect) && c.call.pass_required !== c.expect?.pass_required) {
      // TypeScript reads the resolved rule from call; SQL asserts that
      // instance_pass_required() answers expect's (contract 1.4)
      throw new ParityFixtureError(abs, `${name}: call.pass_required and expect.pass_required differ`);
    }
    // the journey pair's state block (ADR 0024 phase 7): a journey case
    // carries exactly its fields; no other pair carries the key
    if (raw.pair === "journey") {
      const bad = keyProblem(`${name}: state`, c0.state, FIELDS.journey.state);
      if (bad) throw new ParityFixtureError(abs, bad);
      c.state = resolve(c0.state, raw.ids, abs, `${name}.state`);
    } else if (c0.state !== undefined) {
      throw new ParityFixtureError(abs, `${name}: only a journey case carries state`);
    }
    checkRows(c.given, abs, `${name}.given`);
    checkExpect(doc, c, abs);
    if (raw.pair === "individual") individualProblems(doc, c, abs);
    doc.cases.push(c);
  }
  checkTimesAndIds(doc, abs);
  return doc;
}

/** The five files, in pair order, as expectations.json and the tests name them. */
export const CASE_FILES = PAIRS.map((p) => `fixtures/parity-${p}.cases.json`);
