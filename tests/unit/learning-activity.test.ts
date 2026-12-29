/**
 * Unit test for lib/attempts/learning-activity.ts (ADR 0024 step 28, phase 3
 * slice 1): the call of the SQL completion writer and the strict reading of
 * its answer.
 *
 * The fixtures are the answers record_learning_activity builds (migration
 * 0107, its answer section): every key is always there, null where the row
 * has no value, so an Individual row's three path fields, an incomplete
 * row's attempt_number and a call that paid nothing's xp are null. The key
 * list and the skip words are read from the migration here, so a renamed key
 * fails this file.
 *
 * Fail-closed is the point: anything that is not the writer's own shape is
 * `failed`, never `official` and never "not official".
 *
 * The real supabase-js client under a stubbed fetch. No database, no network.
 *
 * Run:  npx tsx tests/unit/learning-activity.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { UNREADABLE, WRITER_FAILED_EVENT, WRITER_FUNCTION, parseWriterAnswer, recordLearningActivity, recordLearningActivityInRequest, type WriterAnswer } from "../../lib/attempts/learning-activity";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
const uuid = (n: number) => `0a000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ATTEMPT = uuid(1), COURSE = uuid(2), PATH = uuid(3), ENROLMENT = uuid(4), DAY = uuid(5), NOTICE = uuid(6);
const AT = "2026-12-29T10:00:00.123456+00:00";

/** An Individual row's official completion, the call that claimed its message. */
const individual = (over: Row = {}): Row => ({
  activity: true, official: true, attempt_number: 1,
  context: { kind: "individual", learning_path_id: null, journey_enrollment_id: null, journey_day: null, journey_day_id: null },
  done: true, passed_ever: null, passed_by_rule: null, done_recorded_at: null,
  xp: { awarded: 50 }, journey_credited: false, journey_completed: false, path_completed: false,
  notices: [{ id: NOTICE, product_kind: "individual", instance_id: COURSE, event_type: "asset_completion" }],
  ...over,
});
/** A path's last step: the path completes in this call. */
const pathRow = (over: Row = {}): Row => individual({
  context: { kind: "path", learning_path_id: PATH, journey_enrollment_id: null, journey_day: null, journey_day_id: null },
  passed_ever: true, passed_by_rule: true, done_recorded_at: AT, path_completed: true,
  notices: [{ id: NOTICE, product_kind: "path", instance_id: PATH, event_type: "path_completion" }],
  ...over,
});
/** A journey's last day: no activity branch, the credit and the completion. */
const journeyRow = (over: Row = {}): Row => individual({
  activity: false, xp: null,
  context: { kind: "journey", learning_path_id: null, journey_enrollment_id: ENROLMENT, journey_day: 30, journey_day_id: DAY },
  journey_credited: true, journey_completed: true,
  notices: [{ id: NOTICE, product_kind: "journey", instance_id: ENROLMENT, event_type: "journey_completion" }],
  ...over,
});
/** A save of a row that is not complete yet. */
const openRow = (): Row => individual({ official: false, attempt_number: null, done: false, xp: null, notices: [] });
const without = (r: Row, key: string): Row => { const o = { ...r }; delete o[key]; return o; };
const FAILED: WriterAnswer = { kind: "failed", code: UNREADABLE };

function parsing() {
  console.log("\nthe writer's answers, each key read");
  eq("an Individual completion: official, its number, its one notice; the three path fields null; xp ignored", parseWriterAnswer(individual()), {
    kind: "answered", activity: true, official: true, attemptNumber: 1,
    context: { kind: "individual", learningPathId: null, journeyEnrollmentId: null, journeyDay: null, journeyDayId: null },
    done: true, passedEver: null, passedByRule: null, doneRecordedAt: null,
    journeyCredited: false, journeyCompleted: false, pathCompleted: false,
    notices: [{ id: NOTICE, productKind: "individual", instanceId: COURSE, eventType: "asset_completion" }],
  });
  eq("a path's last step: the path's id, the three path fields, path_completed", parseWriterAnswer(pathRow()), {
    kind: "answered", activity: true, official: true, attemptNumber: 1,
    context: { kind: "path", learningPathId: PATH, journeyEnrollmentId: null, journeyDay: null, journeyDayId: null },
    done: true, passedEver: true, passedByRule: true, doneRecordedAt: AT,
    journeyCredited: false, journeyCompleted: false, pathCompleted: true,
    notices: [{ id: NOTICE, productKind: "path", instanceId: PATH, eventType: "path_completion" }],
  });
  eq("a journey's last day: the enrolment, the day and its id, the credit and the completion, xp null", parseWriterAnswer(journeyRow()), {
    kind: "answered", activity: false, official: true, attemptNumber: 1,
    context: { kind: "journey", learningPathId: null, journeyEnrollmentId: ENROLMENT, journeyDay: 30, journeyDayId: DAY },
    done: true, passedEver: null, passedByRule: null, doneRecordedAt: null,
    journeyCredited: true, journeyCompleted: true, pathCompleted: false,
    notices: [{ id: NOTICE, productKind: "journey", instanceId: ENROLMENT, eventType: "journey_completion" }],
  });
  const open = parseWriterAnswer(openRow());
  eq("a row not complete yet: answered, not official, no number, no notice", open.kind === "answered" && [open.official, open.attemptNumber, open.notices], [false, null, []]);
  const practice = parseWriterAnswer(individual({ official: false, attempt_number: 3, notices: [] }));
  eq("a complete row beyond the official one: answered, not official, with its number", practice.kind === "answered" && [practice.official, practice.attemptNumber], [false, 3]);
  eq("a key a later migration adds is ignored", parseWriterAnswer(individual({ later: 1 })), parseWriterAnswer(individual()));

  console.log("\nthe skips");
  for (const reason of ["no_attempt", "preview", "revision", "abandoned"]) {
    eq(`skipped ${reason}`, parseWriterAnswer({ skipped: reason }), { kind: "skipped", reason });
  }
  eq("a skip word the writer does not have, or none, is unreadable", [parseWriterAnswer({ skipped: "other" }), parseWriterAnswer({ skipped: null }), parseWriterAnswer({ ...individual(), skipped: true })], [FAILED, FAILED, FAILED]);

  console.log("\nfail-closed: what is not the writer's shape is failed, never official and never a decision");
  for (const v of ["true", "false", 1, 0, null, {}]) {
    eq(`official ${JSON.stringify(v)} is not the boolean`, parseWriterAnswer(individual({ official: v })), FAILED);
  }
  for (const v of ["1", 1.5, 0, -1, true]) eq(`attempt_number ${JSON.stringify(v)} is not a completion order`, parseWriterAnswer(individual({ attempt_number: v })), FAILED);
  for (const v of [null, undefined, "", "ok", 7, true, [], [individual()], {}]) eq(`an answer that is ${JSON.stringify(v) ?? "undefined"}`.slice(0, 60), parseWriterAnswer(v), FAILED);
  for (const key of ["activity", "official", "attempt_number", "context", "done", "passed_ever", "passed_by_rule", "done_recorded_at", "journey_credited", "journey_completed", "path_completed", "notices"]) {
    eq(`${key} absent`, parseWriterAnswer(without(pathRow(), key)), FAILED);
  }
  for (const key of ["activity", "done", "passed_ever", "passed_by_rule", "journey_credited", "journey_completed", "path_completed"]) {
    eq(`${key} as a string`, parseWriterAnswer(pathRow({ [key]: "true" })), FAILED);
  }
  eq("done_recorded_at as a number", parseWriterAnswer(pathRow({ done_recorded_at: 5 })), FAILED);
  const ctx = pathRow().context as Row;
  for (const [what, c] of [
    ["not an object", "path"], ["with no kind", without(ctx, "kind")], ["with an empty kind", { ...ctx, kind: "" }],
    ["whose path id is not a uuid", { ...ctx, learning_path_id: "p1" }], ["without its path id key", without(ctx, "learning_path_id")],
    ["whose enrolment id is not a uuid", { ...ctx, journey_enrollment_id: 4 }], ["whose day id is not a uuid", { ...ctx, journey_day_id: "d" }],
    ["whose day is a string", { ...ctx, journey_day: "3" }],
  ] as Array<[string, unknown]>) {
    eq(`a context ${what}`, parseWriterAnswer(pathRow({ context: c })), FAILED);
  }
  const good = (individual().notices as Row[])[0];
  for (const [what, notices] of [
    ["not a list", good], ["a null notice", [null]], ["an id that is not a uuid", [{ ...good, id: "n1" }]], ["no id", [without(good, "id")]],
    ["an instance that is not a uuid", [{ ...good, instance_id: null }]], ["a product nobody knows", [{ ...good, product_kind: "bundle" }]],
    ["an event nobody knows", [{ ...good, event_type: "asset_reminder" }]], ["another product's event", [{ ...good, event_type: "path_completion" }]],
    ["a product named like an object's own key", [{ ...good, product_kind: "constructor" }]],
    ["one good and one malformed", [good, { ...good, id: 7 }]],
  ] as Array<[string, unknown]>) {
    eq(`notices: ${what}`, parseWriterAnswer(individual({ notices })), FAILED);
  }
}

function againstTheMigration() {
  console.log("\nthe answer as migration 0107 builds it");
  const sql = fs.readFileSync(path.resolve(__dirname, "../../supabase/migrations/0107_learning_contexts.sql"), "utf8").replace(/\r\n/g, "\n");
  const start = sql.indexOf("create or replace function public.record_learning_activity(p_attempt_id uuid, p_activity boolean)");
  const body = sql.slice(start, sql.indexOf("\n$$;", start));
  const answer = body.slice(body.indexOf("return jsonb_build_object(\n"));
  eq("the function is found", [start > 0, answer.length > 0], [true, true]);
  const keys = [...answer.matchAll(/^    '([a-z_]+)',/gm)].map((m) => m[1]).sort();
  eq("its keys are this file's fixture's", keys, Object.keys(individual()).sort());
  const context = [...(/'context',\s+jsonb_build_object\(([\s\S]*?)\),\n    'done'/.exec(answer)?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  eq("its context's keys too", context, Object.keys(individual().context as Row).sort());
  eq("its skip words are the four", [...body.matchAll(/jsonb_build_object\('skipped', '([a-z_]+)'\)/g)].map((m) => m[1]), ["no_attempt", "preview", "revision", "abandoned"]);
  const notices = [...body.matchAll(/v_notices \|\| jsonb_build_object\(([\s\S]*?)\);/g)].map((m) => [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]));
  eq("its notices: the three pairs of product and event", notices.map((n) => [n[0], n[1], n[2], n[3], n[4], n[5]]).sort(), [
    ["id", "product_kind", "individual", "instance_id", "event_type", "asset_completion"],
    ["id", "product_kind", "journey", "instance_id", "event_type", "journey_completion"],
    ["id", "product_kind", "path", "instance_id", "event_type", "path_completion"],
  ].sort());
}

/**
 * The rule behind `official` is the scoring view's, read through
 * official_attempt_in_context: one order for a learner, a course (so every
 * version of it) and a context, without Previews, revision visits and
 * abandoned rows. The rehearsal runs it; here its three lines are held.
 */
function theOfficialRule() {
  console.log("\nthe official rule as migration 0107 writes it");
  const sql = fs.readFileSync(path.resolve(__dirname, "../../supabase/migrations/0107_learning_contexts.sql"), "utf8").replace(/\r\n/g, "\n");
  const part = (from: string, to: string) => {
    const i = sql.indexOf(from);
    return i < 0 ? "" : sql.slice(i, sql.indexOf(to, i));
  };
  const fn = part("create or replace function public.official_attempt_in_context(", "\n$$;");
  eq("official_attempt_in_context answers the scoring view's official attempt of the learner, the course and the context",
    /select s\.official_attempt_id\s+from public\.v_context_attempt_scoring s\s+where s\.user_id = p_user\s+and s\.course_id = p_course\s+and s\.context_key = p_context_key;/.test(fn), true);
  const completed = part("create or replace view public.v_context_attempt_scoring ", "\nranked as (");
  eq("its order runs over the course, not one version", [completed.match(/partition by [^\n]+/g), completed.includes("join public.course_versions cv on cv.id = ca.course_version_id")],
    [["partition by cv.course_id, ca.user_id, ca.context_key"], true]);
  eq("…and leaves out a revision visit, a Preview and an abandoned row",
    ["not ca.is_revision", "ca.context_kind <> 'preview'", "ca.status <> 'abandoned'"].map((x) => completed.includes(x)), [true, true, true]);
  // The attempt number is the writer's own count, not the view's column.
  const count = part("select count(*) into v_attempt_number", ";");
  eq("the writer's attempt number counts over the course, the learner and the context",
    ["on cv2.id = ca2.course_version_id", "cv2.course_id = v_att.course_id", "ca2.user_id = v_att.user_id", "ca2.context_key = v_att.context_key"].map((x) => count.includes(x)), [true, true, true, true]);
  eq("…and leaves out the same three kinds of row",
    ["not ca2.is_revision", "ca2.context_kind <> 'preview'", "ca2.status <> 'abandoned'"].map((x) => count.includes(x)), [true, true, true]);
}

async function calling() {
  type Req = { method: string; path: string; body: unknown };
  let requests: Req[] = [];
  let reply: () => Response = () => new Response("null");
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const realFetch = globalThis.fetch, realWarn = console.warn;
  let lines: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    requests.push({ method: init?.method ?? "GET", path: url.pathname, body: JSON.parse(String(init?.body)) });
    return reply();
  }) as typeof fetch;
  console.warn = (...a: unknown[]) => { lines.push(a.join(" ")); };
  const svc = createClient("http://stub.supabase.test", "stub-service-key", { auth: { persistSession: false } });
  const call = async (r: () => Response, opts?: { retry?: boolean }) => {
    requests = []; lines = []; reply = r;
    return recordLearningActivity(svc, ATTEMPT, opts);
  };
  const lineOf = (code: string) => [{ event: WRITER_FAILED_EVENT, attempt_id: ATTEMPT, code }];
  const logged = () => lines.map((l) => JSON.parse(l));
  try {
    console.log("\nthe two argument forms, one call each");
    const a = await call(() => json(individual()));
    eq("the routes' form: one POST naming p_attempt_id only", requests, [{ method: "POST", path: `/rest/v1/rpc/${WRITER_FUNCTION}`, body: { p_attempt_id: ATTEMPT } }]);
    eq("…the answer parsed, nothing logged", [a, lines], [parseWriterAnswer(individual()), []]);
    await call(() => json(individual()), { retry: false });
    eq("retry false is the routes' form", requests.map((r) => r.body), [{ p_attempt_id: ATTEMPT }]);
    await call(() => json(individual({ activity: false })), { retry: true });
    eq("the retry form adds p_activity false", requests.map((r) => r.body), [{ p_attempt_id: ATTEMPT, p_activity: false }]);

    console.log("\na call that gives no usable answer: failed, one line with the id and a code");
    const missing = await call(() => json({ code: "PGRST202", message: "Could not find the function public.record_learning_activity(p_attempt_id) in the schema cache" }, 404));
    eq("a database without 0107 (PGRST202)", [missing, logged(), requests.length], [{ kind: "failed", code: "PGRST202" }, lineOf("PGRST202"), 1]);
    const raised = await call(() => json({ code: "P0001", message: "row of learner@example.test", details: "learner@example.test" }, 400));
    eq("an error the writer raises: its code, and none of its text", [raised, logged()], [{ kind: "failed", code: "P0001" }, lineOf("P0001")]);
    const net = await call(() => { throw new TypeError("fetch failed for learner@example.test"); });
    eq("a request that never got an answer: a fixed word", [net, logged()], [{ kind: "failed", code: "unknown" }, lineOf("unknown")]);
    lines = [];
    const thrower = { rpc: () => { throw new Error("client broke for learner@example.test"); } } as unknown as SupabaseClient;
    const threw = await recordLearningActivity(thrower, ATTEMPT);
    eq("a client that throws: answered, never thrown", [threw, logged()], [{ kind: "failed", code: "thrown" }, lineOf("thrown")]);
    const odd = await call(() => json(individual({ official: "true" })));
    eq("a 200 whose official is a string: failed, unreadable", [odd, logged()], [FAILED, lineOf(UNREADABLE)]);
    const none = await call(() => json(null));
    eq("a 200 with no answer: failed, unreadable", [none, logged()], [FAILED, lineOf(UNREADABLE)]);

    console.log("\na skip is an ordinary answer");
    const skipped = await call(() => json({ skipped: "preview" }));
    eq("a Preview's save: skipped, nothing logged", [skipped, lines], [{ kind: "skipped", reason: "preview" }, []]);

    console.log("\nthe routes' call: once more when it failed, and only then");
    const inRequest = async (...replies: Array<() => Response>) => {
      requests = []; lines = [];
      reply = () => (replies.length > 1 ? replies.shift()! : replies[0])();
      return recordLearningActivityInRequest(svc, ATTEMPT);
    };
    const bodies = () => requests.map((r) => r.body);
    const ONE = { p_attempt_id: ATTEMPT };
    const timeout = () => json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
    eq("an answer: one call", [(await inRequest(() => json(individual()))).kind, bodies(), lines], ["answered", [ONE], []]);
    for (const reason of ["preview", "no_attempt", "revision", "abandoned"]) {
      eq(`a skip (${reason}): one call, never a second`, [await inRequest(() => json({ skipped: reason }), () => json(individual())), bodies(), lines], [{ kind: "skipped", reason }, [ONE], []]);
    }
    eq("one failure, then an answer: the second's answer, in the routes' form both times, and one line",
      [await inRequest(timeout, () => json(individual())), bodies(), logged()], [parseWriterAnswer(individual()), [ONE, ONE], lineOf("57014")]);
    eq("a failure, then a skip: the skip stands", [await inRequest(timeout, () => json({ skipped: "abandoned" })), requests.length], [{ kind: "skipped", reason: "abandoned" }, 2]);
    eq("two failures: failed with the second's code, two lines, and no third call",
      [await inRequest(timeout, () => { throw new TypeError("fetch failed"); }, () => json(individual())), requests.length, logged()],
      [{ kind: "failed", code: "unknown" }, 2, [...lineOf("57014"), ...lineOf("unknown")]]);
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
  }
}

async function main() {
  parsing();
  againstTheMigration();
  theOfficialRule();
  await calling();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
