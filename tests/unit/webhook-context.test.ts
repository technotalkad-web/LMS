/**
 * Unit test for ADR 0024 step 31 on lib/integrations/webhook.ts: the context
 * in the completion webhook's payload, the organisation's scope, and the
 * terminal marker. fireCompletionWebhookForAttempt runs for real under a
 * stubbed PostgREST fetch that keeps one attempt row and honours the guards of
 * every update, so what is asserted is the row afterwards, the message, and
 * the number and order of the calls.
 *
 *   (i)   webhookScope;
 *   (ii)  the default scope: an Individual message, and an out-of-scope row
 *         marked once and never sent;
 *   (iii) a marked row is never sent;
 *   (iv)  the scope `all`: path and journey messages;
 *   (v)   a failed read of the step's facts or of the program;
 *   (vi)  a database without 0107: today's reads and today's payload;
 *   (vii) the call counts the header of lib/integrations/webhook-hold.ts uses;
 *   (viii) the CRM switched off (ADR 0033 step 3): the same reads, latch and
 *         marker, no request, and none later, when it is switched on, for
 *         what was latched or marked meanwhile. A row that took neither is
 *         still held, and is sent then. The other parts run with it on. The
 *         sweep with it off is webhook-hold-route.test.ts's (vii).
 *
 * The timing rules (first fire, re-fire, the latch's error branches) are
 * webhook-hold-route.test.ts's. No database, no network.
 *
 * Run:  npx tsx tests/unit/webhook-context.test.ts   (or npm run test:unit)
 */
import { fireCompletionWebhookForAttempt, webhookScope } from "../../lib/integrations/webhook";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

/* ---------------- the world behind the stub ---------------- */
type Row = Record<string, unknown>;
type Failure = { code: string; message: string };
const HOOK = "http://127.0.0.1:1/hook";
const T0 = "2026-12-20T08:00:00.000Z";
const T1 = "2026-12-20T09:00:00.000Z";
const TIMEOUT: Failure = { code: "57014", message: "canceling statement due to statement timeout" };
const noColumn = (name: string): Failure => ({ code: "42703", message: `column ${name} does not exist` });
const CONTEXT_COLUMNS = ["context_kind", "learning_path_id", "journey_enrollment_id", "journey_day_id", "journey_day", "webhook_skip_reason"];

let row: Row;
let settings: Row | null;
let step: Row | null;
let calls: Array<{ name: string; url: URL; body: string }> = [];
let logs: string[] = [];
/** An error a call answers, by the call's name. */
let failing: Record<string, Failure> = {};
/** Something another request does while the named call is answered. */
let during: { name: string; run: () => void } | null = null;
const unmatched: string[] = [];

const INDIVIDUAL = { context_kind: "individual", learning_path_id: null, journey_enrollment_id: null, journey_day_id: null, journey_day: null };
const PATH = { ...INDIVIDUAL, context_kind: "path", learning_path_id: "p1" };
const JOURNEY = { ...INDIVIDUAL, context_kind: "journey", journey_enrollment_id: "e1", journey_day_id: "d1", journey_day: 4 };

function reset(context: Row = INDIVIDUAL, contexts: string | null = "individual", extra: Row = {}) {
  row = {
    id: "a1", organization_id: "o1", user_id: "u1", score: 0.93, success_status: "passed", completed_at: T0,
    completion_webhook_at: null, webhook_skip_reason: null, ...context, ...extra,
  };
  settings = contexts === null ? null : { webhook_url: HOOK, webhook_secret: null, webhook_contexts: contexts };
  step = { passed_ever: true, passed_by_rule: true, done_recorded_at: T1 };
  calls = [];
  logs = [];
  failing = {};
  during = null;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? "GET").toUpperCase();
  const body = typeof init?.body === "string" ? init.body : "";
  const table = url.pathname.replace("/rest/v1/", "");
  const select = url.searchParams.get("select") ?? "";
  const answer = (name: string, data: () => unknown) => {
    calls.push({ name, url, body });
    if (during?.name === name) during.run();
    return failing[name] ? json(failing[name], failing[name].code === "57014" ? 500 : 400) : json(data());
  };
  if (url.hostname === "127.0.0.1") { calls.push({ name: "POST", url, body }); return new Response("ok"); }
  if (table === "course_attempts" && method === "PATCH") {
    const patch = JSON.parse(body) as Row;
    return answer("webhook_skip_reason" in patch ? "marker" : "latch", () => {
      const holds = [...url.searchParams].every(([k, v]) => k === "select" || (v === "is.null" ? row[k] === null : v === `eq.${String(row[k])}`));
      if (!holds) return [];
      Object.assign(row, patch);
      return [{ id: row.id }];
    });
  }
  if (table === "course_attempts") {
    const wide = select.includes("context_kind");
    return answer(wide ? "row" : "row, today's select", () => {
      const out: Row = { ...row, course_versions: { course_id: "c1", courses: { title: "Stub course" } } };
      if (!wide) for (const c of CONTEXT_COLUMNS) delete out[c];
      return [out];
    });
  }
  if (table === "org_integration_settings") {
    return answer(select.includes("webhook_contexts") ? "settings" : "settings, today's select", () => {
      if (!settings) return [];
      const { webhook_contexts, ...today } = settings;
      return [select.includes("webhook_contexts") ? { ...today, webhook_contexts } : today];
    });
  }
  if (table === "courses") return answer("code", () => [{ id: "c1", reference_code: "MOD0001" }]);
  if (table === "organizations") return answer("organisation", () => [{ slug: "qa-org" }]);
  if (table === "organization_members") return answer("member", () => [{ employee_id: "E1" }]);
  if (table === "profiles") return answer("profile", () => [{ email: "stub-address" }]);
  if (table === "v_path_step_status") return answer("step", () => (step ? [step] : []));
  if (table === "journey_enrollments") return answer("enrolment", () => [{ program_id: "g1" }]);
  unmatched.push(`${method} ${url.pathname} ${select}`);
  return json([]);
};

const names = () => calls.map((c) => c.name);
const count = (name: string) => names().filter((n) => n === name).length;
const messages = () => calls.filter((c) => c.name === "POST").map((c) => JSON.parse(c.body) as Row);
const sentNothing = (n: string) => eq(`${n}: no latch, no message`, [count("latch"), count("POST"), row.completion_webhook_at], [0, 0, null]);
/** The message's fields before step 31, in their order. */
const TODAY = {
  event: "course_completed", organization: "qa-org", employee_id: "E1", email: "stub-address", user_id: "u1", course_id: "c1",
  course_code: "MOD0001", course_title: "Stub course", score: 93, passed: true, completed_at: T0, attempt_number: 2, official: true,
};
const IDENTITY = ["code", "organisation", "member", "profile"];

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.supabase.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
  process.env.CRM_INTEGRATION = "on";
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  globalThis.fetch = stub as typeof fetch;
  console.warn = (...a: unknown[]) => { logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")); };
  try {
    console.log("\n(i) webhookScope");
    for (const contexts of ["individual", null, undefined, "ALL", "everything"]) {
      eq(`webhook_contexts ${String(contexts)}: Individual in, path, journey and preview out`,
        ["individual", "path", "journey", "preview"].map((k) => webhookScope(k, contexts)), ["in", "out", "out", "out"]);
    }
    eq("webhook_contexts all: every product context in, a preview and an unknown kind out",
      ["individual", "path", "journey", "preview", "other"].map((k) => webhookScope(k, "all")), ["in", "in", "in", "out", "out"]);

    console.log("\n(ii) the default scope");
    reset();
    eq("an Individual completion fires", await fireCompletionWebhookForAttempt("a1", 2), true);
    eq("…the whole message: today's fields, then the context and the number within it, no path field", messages(), [{
      ...TODAY,
      context: { kind: "individual", learning_path_id: null, journey_program_id: null, journey_enrollment_id: null, journey_day_id: null, journey_day: null },
      context_attempt_number: 2,
    }]);
    eq("…no marker, the latch set", [row.webhook_skip_reason, typeof row.completion_webhook_at], [null, "string"]);
    eq("…the row, the settings, then the identity reads, the latch, the message", [names().slice(0, 2), names().slice(2, 6).sort(), names().slice(6)], [["row", "settings"], [...IDENTITY].sort(), ["latch", "POST"]]);
    for (const [name, context] of [["path", PATH], ["journey", JOURNEY], ["preview", { ...INDIVIDUAL, context_kind: "preview" }]] as const) {
      for (const [scope, contexts] of [["individual", "individual"], ["no settings row", null]] as const) {
        reset(context, contexts);
        eq(`a ${name} completion, ${scope}: answers false`, await fireCompletionWebhookForAttempt("a1", 1), false);
        sentNothing(`a ${name} completion, ${scope}`);
        eq("…marked out_of_scope, in three calls", [row.webhook_skip_reason, names()], ["out_of_scope", ["row", "settings", "marker"]]);
      }
    }
    reset(PATH);
    await fireCompletionWebhookForAttempt("a1", 1);
    eq("the marker write names the marker alone, by id, while the marker and the latch are null",
      calls.filter((c) => c.name === "marker").map((c) => [JSON.parse(c.body), Object.fromEntries(c.url.searchParams)]),
      [[{ webhook_skip_reason: "out_of_scope" }, { id: "eq.a1", webhook_skip_reason: "is.null", completion_webhook_at: "is.null" }]]);
    reset(PATH, "individual");
    settings = { webhook_url: null, webhook_secret: null, webhook_contexts: "individual" };
    await fireCompletionWebhookForAttempt("a1", 1);
    eq("an organisation with no address: the path row is still marked", row.webhook_skip_reason, "out_of_scope");
    reset();
    settings = { webhook_url: null, webhook_secret: null, webhook_contexts: "individual" };
    eq("…and an Individual one still takes the latch, with no message", [await fireCompletionWebhookForAttempt("a1", 1), typeof row.completion_webhook_at, count("POST")], [true, "string", 0]);
    reset(PATH);
    failing = { marker: TIMEOUT };
    eq("the marker write failing: answers false, the row unmarked, so it is retried", [await fireCompletionWebhookForAttempt("a1", 1), row.webhook_skip_reason], [false, null]);
    sentNothing("the marker write failing");
    eq("…one log line, the attempt id and the code only", logs, ["[integrations] completion webhook (attempt) out_of_scope marker failed: a1 57014"]);
    reset(PATH, "individual", { completion_webhook_at: T1 });
    eq("a path row whose message went under `all`, the scope since narrowed: its re-fire sends nothing and marks nothing",
      [await fireCompletionWebhookForAttempt("a1", 1, { refireFrom: T1 }), row.completion_webhook_at, row.webhook_skip_reason, count("POST")], [false, T1, null, 0]);
    reset(PATH);
    failing = { settings: TIMEOUT };
    eq("a failed settings read decides nothing: false, no marker", [await fireCompletionWebhookForAttempt("a1", 1), names()], [false, ["row", "settings"]]);

    console.log("\n(iii) a marked row is never sent");
    for (const reason of ["pre_0107", "not_official", "out_of_scope"]) {
      for (const contexts of ["individual", "all"]) {
        reset(reason === "out_of_scope" ? PATH : INDIVIDUAL, contexts, { webhook_skip_reason: reason });
        eq(`${reason}, scope ${contexts}: false after one call`, [await fireCompletionWebhookForAttempt("a1", 1), names(), row.webhook_skip_reason], [false, ["row"], reason]);
      }
    }
    reset(INDIVIDUAL, "all", { webhook_skip_reason: "not_official", completion_webhook_at: T1 });
    eq("…a re-fire neither", [await fireCompletionWebhookForAttempt("a1", 1, { refireFrom: T1 }), names()], [false, ["row"]]);
    reset(PATH);
    await fireCompletionWebhookForAttempt("a1", 1);
    settings = { webhook_url: HOOK, webhook_secret: null, webhook_contexts: "all" };
    calls = [];
    eq("marked under `individual`, the scope then opened to `all`: still nothing", [await fireCompletionWebhookForAttempt("a1", 1), names()], [false, ["row"]]);

    for (const [what, moment] of [["the settings are read", "settings"], ["the last read before the latch", "profile"]] as const) {
      reset(INDIVIDUAL, "all");
      during = { name: moment, run: () => { row.webhook_skip_reason = "not_official"; } };
      eq(`marked while ${what}, after the row was read: the latch is asked for and not taken, no message`,
        [await fireCompletionWebhookForAttempt("a1", 1), count("latch"), row.completion_webhook_at, count("POST"), row.webhook_skip_reason], [false, 1, null, 0, "not_official"]);
    }
    reset(INDIVIDUAL, "all");
    await fireCompletionWebhookForAttempt("a1", 1);
    const latchFilters = () => Object.fromEntries([...(calls.find((c) => c.name === "latch")?.url.searchParams ?? [])].filter(([k]) => k !== "select"));
    eq("the first fire's latch asks for a null latch and a null marker", latchFilters(), { id: "eq.a1", completion_webhook_at: "is.null", webhook_skip_reason: "is.null" });
    reset(INDIVIDUAL, "all", { completion_webhook_at: T1 });
    await fireCompletionWebhookForAttempt("a1", 1, { refireFrom: T1 });
    eq("…a re-fire's asks for the caller's value alone", latchFilters(), { id: "eq.a1", completion_webhook_at: `eq.${T1}` });

    console.log("\n(iv) the scope `all`");
    reset(INDIVIDUAL, "all");
    await fireCompletionWebhookForAttempt("a1", 2);
    eq("an Individual message keeps its attempt_number and carries no path field",
      [messages()[0]?.attempt_number, messages()[0]?.context_attempt_number, Object.keys(messages()[0] ?? {}).filter((k) => /passed_|done_/.test(k))], [2, 2, []]);
    reset(PATH, "all");
    eq("a path completion fires", await fireCompletionWebhookForAttempt("a1", 2), true);
    const pathMessage = {
      ...TODAY,
      attempt_number: null,
      context: { kind: "path", learning_path_id: "p1", journey_program_id: null, journey_enrollment_id: null, journey_day_id: null, journey_day: null },
      context_attempt_number: 2,
      passed_ever: true, passed_by_rule: true, done_recorded_at: T1,
    };
    eq("…attempt_number null, the number within the context, the step's three facts", messages(), [pathMessage]);
    eq("…the facts read by path, learner and course", calls.filter((c) => c.name === "step").map((c) => ["path_id", "user_id", "course_id"].map((k) => c.url.searchParams.get(k))), [["eq.p1", "eq.u1", "eq.c1"]]);
    eq("…no marker", row.webhook_skip_reason, null);
    reset(PATH, "all", { success_status: "failed" });
    await fireCompletionWebhookForAttempt("a1", 2, { pathFacts: { passedEver: true, passedByRule: false, doneRecordedAt: null } });
    eq("the caller's facts are used and the view is not read: a failed retake after an earlier pass", [messages()[0]?.passed, messages()[0]?.passed_ever, messages()[0]?.passed_by_rule, messages()[0]?.done_recorded_at, count("step")], [false, true, false, null, 0]);
    reset(PATH, "all");
    step = null;
    await fireCompletionWebhookForAttempt("a1", 1);
    eq("no row in the view (the learner has left the path): sent, as the writer reads it", [messages()[0]?.passed_ever, messages()[0]?.passed_by_rule, messages()[0]?.done_recorded_at], [false, false, null]);
    reset(JOURNEY, "all");
    eq("a journey completion fires", await fireCompletionWebhookForAttempt("a1", 1, { pathFacts: { passedEver: true, passedByRule: true, doneRecordedAt: T1 } }), true);
    eq("…attempt_number null, its program, enrolment and day, and no path field even when facts are given", messages(), [{
      ...TODAY,
      attempt_number: null,
      context: { kind: "journey", learning_path_id: null, journey_program_id: "g1", journey_enrollment_id: "e1", journey_day_id: "d1", journey_day: 4 },
      context_attempt_number: 1,
    }]);
    reset(PATH, "all", { completion_webhook_at: T1 });
    eq("a path re-fire moves the latch from the caller's value and sends", [await fireCompletionWebhookForAttempt("a1", 1, { refireFrom: T1 }), row.completion_webhook_at !== T1, count("POST")], [true, true, 1]);
    reset(PATH, "all");
    const both = [await fireCompletionWebhookForAttempt("a1", 1), await fireCompletionWebhookForAttempt("a1", 1)];
    eq("two calls for the same path row: one message", [both, count("POST")], [[true, false], 1]);

    console.log("\n(v) a failed read of the step's facts or of the program");
    for (const [name, context, call] of [["the step's facts", PATH, "step"], ["the program", JOURNEY, "enrolment"]] as const) {
      reset(context, "all");
      failing = { [call]: TIMEOUT };
      eq(`${name}, a first fire: false, retried`, await fireCompletionWebhookForAttempt("a1", 1), false);
      sentNothing(name);
      eq("…no marker", row.webhook_skip_reason, null);
      reset(context, "all", { completion_webhook_at: T1 });
      failing = { [call]: TIMEOUT };
      eq(`${name}, a re-fire: the message still goes`, [await fireCompletionWebhookForAttempt("a1", 1, { refireFrom: T1 }), count("POST"), messages()[0]?.passed], [true, 1, true]);
      const m = messages()[0] ?? {};
      eq("…the unread fields null, never a wrong false",
        call === "step" ? [m.passed_ever, m.passed_by_rule, m.done_recorded_at] : [(m.context as Row).journey_program_id], call === "step" ? [null, null, null] : [null]);
    }

    console.log("\n(vi) a database without 0107");
    for (const column of ["context_kind", "journey_day_id", "webhook_skip_reason"]) {
      reset(PATH);
      failing = { row: noColumn(`course_attempts.${column}`) };
      eq(`the row select naming ${column} as missing: read once more as today, and it fires`, [await fireCompletionWebhookForAttempt("a1", 2), names().slice(0, 3)], [true, ["row", "row, today's select", "settings, today's select"]]);
      eq("…today's payload, byte for byte", calls.find((c) => c.name === "POST")?.body, JSON.stringify(TODAY));
      eq("…no marker is ever written there, and the latch does not name its column", [count("marker"), row.webhook_skip_reason, calls.find((c) => c.name === "latch")?.url.searchParams.has("webhook_skip_reason")], [0, null, false]);
    }
    reset(PATH, "all");
    failing = { settings: noColumn("org_integration_settings.webhook_contexts") };
    eq("the settings column alone missing: read once more, and the scope is individual", [await fireCompletionWebhookForAttempt("a1", 1), names(), row.webhook_skip_reason], [false, ["row", "settings", "settings, today's select", "marker"], "out_of_scope"]);
    reset();
    failing = { row: TIMEOUT };
    eq("any other error on the row is not a missing column: false, never read again", [await fireCompletionWebhookForAttempt("a1", 1), names()], [false, ["row"]]);
    reset();
    failing = { row: noColumn("course_attempts.score") };
    eq("…nor is a missing column of an earlier migration", [await fireCompletionWebhookForAttempt("a1", 1), names()], [false, ["row"]]);

    console.log("\n(vii) the call counts");
    const cost = async (context: Row, contexts: string, extra: Row = {}, before: () => void = () => {}) => {
      reset(context, contexts, extra);
      before();
      await fireCompletionWebhookForAttempt("a1", 1);
      return calls.length;
    };
    const measured = {
      individual: await cost(INDIVIDUAL, "individual"),
      path: await cost(PATH, "all"),
      journey: await cost(JOURNEY, "all"),
      outOfScope: await cost(PATH, "individual"),
      marked: await cost(PATH, "all", { webhook_skip_reason: "out_of_scope" }),
      without0107: await cost(INDIVIDUAL, "individual", {}, () => { failing = { row: noColumn("course_attempts.context_kind") }; }),
    };
    console.log(`  measured: ${JSON.stringify(measured)}`);
    eq("Individual 8, path and journey 9, out of scope 3, marked 1, without 0107 9", measured, { individual: 8, path: 9, journey: 9, outOfScope: 3, marked: 1, without0107: 9 });

    console.log("\n(viii) the CRM switched off");
    /** Runs a call with the switch absent, then sets it on again. */
    const off = async (attempt: () => Promise<boolean>) => {
      delete process.env.CRM_INTEGRATION;
      try { return await attempt(); } finally { process.env.CRM_INTEGRATION = "on"; }
    };
    for (const [name, context, contexts] of [["an Individual completion", INDIVIDUAL, "individual"], ["a path completion under `all`", PATH, "all"], ["a journey completion under `all`", JOURNEY, "all"]] as const) {
      reset(context, contexts);
      await fireCompletionWebhookForAttempt("a1", 1);
      const on = names();
      reset(context, contexts);
      eq(`${name}: true, the latch taken, no request`, [await off(() => fireCompletionWebhookForAttempt("a1", 1)), typeof row.completion_webhook_at, count("POST")], [true, "string", 0]);
      eq("…every other call is the one made with the switch on, and the POST is the only one missing", [[...names()].sort(), on.at(-1)], [on.slice(0, -1).sort(), "POST"]);
      const latch = row.completion_webhook_at;
      eq("…switched on later, a second call sends nothing and leaves the latch as it is", [await fireCompletionWebhookForAttempt("a1", 1), count("POST"), row.completion_webhook_at === latch], [false, 0, true]);
    }
    reset(PATH);
    eq("a completion out of scope: marked, no request", [await off(() => fireCompletionWebhookForAttempt("a1", 1)), row.webhook_skip_reason, count("POST")], [false, "out_of_scope", 0]);
    settings = { webhook_url: HOOK, webhook_secret: null, webhook_contexts: "all" };
    eq("…switched on later and the scope opened: still nothing", [await fireCompletionWebhookForAttempt("a1", 1), count("POST"), row.completion_webhook_at], [false, 0, null]);
    reset(INDIVIDUAL, "individual", { completion_webhook_at: T1 });
    eq("a second message (a pass after a fail): the latch moves, no request", [await off(() => fireCompletionWebhookForAttempt("a1", 1, { refireFrom: T1 })), row.completion_webhook_at !== T1, count("POST")], [true, true, 0]);
    eq("…switched on later, the same second message does not go", [await fireCompletionWebhookForAttempt("a1", 1, { refireFrom: T1 }), count("POST")], [false, 0]);
    reset();
    failing = { profile: TIMEOUT };
    eq("a failed read before the latch: as with the switch on, the row stays for the sweep", [await off(() => fireCompletionWebhookForAttempt("a1", 1)), row.completion_webhook_at, count("POST")], [false, null, 0]);
    failing = {};
    eq("…and it is sent once the switch is on", [await fireCompletionWebhookForAttempt("a1", 1), typeof row.completion_webhook_at, count("POST")], [true, "string", 1]);
    reset(INDIVIDUAL, "individual", { completion_webhook_at: T1 });
    eq("an attempt latched while it was off that passes once it is on: its second message is sent", [await fireCompletionWebhookForAttempt("a1", 1, { refireFrom: T1 }), count("POST")], [true, 1]);

    console.log("\nthe stub");
    eq("every request was one the stub knows", unmatched, []);
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
