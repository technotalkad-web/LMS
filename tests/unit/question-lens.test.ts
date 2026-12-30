/**
 * Unit test for the lens of the two question report views (ADR 0024 step 49;
 * lib/interactions/lens.ts) and its two readers, the course Reports page and
 * Analytics, each rendered for real under a stubbed fetch:
 *   1. readWithLens: a database with 0109 and one without; the later read
 *      follows the first and never falls back twice; a change in between, in
 *      either direction, is an error; no error reads as an empty table;
 *   2. the course Reports page: one row a question and the note that is true
 *      for the database it reads, in both orders of the deploy and the paste;
 *      a failed read and a change between its two reads show the read error;
 *   3. Analytics: the ten hardest questions are ten questions, not one
 *      question once a product; the same errors;
 *   4. the calls of both pages: none more with 0109, one more without it;
 *   5. the source rule: no other read of the two views, and none without the
 *      lens.
 *
 * No database, no network. The stub answers the two views as PostgREST does:
 * the filters, the order, the limit and the selected columns.
 *
 * Run:  npx tsx tests/unit/question-lens.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QUESTION_LENS, readWithLens, type LensRead, type LensState } from "../../lib/interactions/lens";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
const SUPABASE = "http://stub.supabase.test";
const USER = { id: "u1", aud: "authenticated", role: "authenticated", email: "admin@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: USER });
const COURSE = "22222222-2222-4222-8222-222222222222";
/** Another organisation's course: the views hold every course, and the service role reads past row security. */
const ELSEWHERE = "33333333-3333-4333-8333-333333333333";
const BREAKDOWN = "mv_course_interaction_breakdown";
const TOP_WRONG = "mv_course_interaction_top_wrong";
const MISSING = { code: "42703", message: "column mv_course_interaction_breakdown.context_kind does not exist" };
const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" };
const S1 = "This breakdown counts official answers in every product together (Library, learning paths and journeys). Staff previews, revision visits and reset attempts are not counted.";
const TODAY = "This breakdown counts every attempt, staff previews and resets included.";
const S2 = "The question breakdown could not be read. Reload the page.";

(globalThis as { React?: unknown }).React = React;
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }], get: () => undefined, set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  // The feedback section is another reader with tests of its own; an async component is not rendered here.
  if (request === "./feedback-section") return { __esModule: true, default: () => null };
  const real = load.call(this, request, ...rest);
  if (request === "next/navigation") {
    return { ...(real as Row), useRouter: () => ({ push() {}, replace() {}, refresh() {} }), usePathname: () => "/acme", useSearchParams: () => new URLSearchParams() };
  }
  return real;
};

/* ---------------- the two views ---------------- */
type World = {
  /** Questions of the course, each answered in the Library and in a path. */
  questions: number;
  /** Whether the n-th request to the two views (from 0) meets a database with 0109. */
  lensAt: (n: number) => boolean;
  /** The view whose read fails. */
  failing: string | null;
};
let world: World = { questions: 2, lensAt: () => true, failing: null };
type Req = { table: string; query: URLSearchParams };
let requests: Req[] = [];
const views = () => requests.filter((r) => r.table === BREAKDOWN || r.table === TOP_WRONG);
/** Each request to the views: the view, its lens (null: none) and whether it asks for every column. */
const asked = () => views().map((r) => [r.table === BREAKDOWN ? "breakdown" : "wrong", r.query.get("context_kind"), r.query.get("select") === "*"]);

const id = (n: number) => `https://x.test/q/${String(n).padStart(2, "0")}`;
/** Question n: n% correct in `all`, so the hardest is question 1. A product's rows are harder still. */
function rowsOf(view: string, lens: boolean): Row[] {
  const kinds = lens ? ["individual", "path", "all"] : [null];
  return Array.from({ length: world.questions }, (_, i) => i + 1).flatMap((n) => kinds.flatMap((kind): Row[] => {
    const base = { course_id: COURSE, interaction_id: id(n), ...(kind ? { context_kind: kind } : {}) };
    if (view === BREAKDOWN) {
      const total = kind === "individual" ? 60 : kind === "path" ? 40 : 100;
      const rate = kind === null || kind === "all" ? n / 100 : 0;
      return [{ ...base, interaction_label: `Question ${n}`, total_responses: total, distinct_learners: total, correct_count: Math.round(total * rate), incorrect_count: total - Math.round(total * rate), correct_rate: rate }];
    }
    return [1, 2].map((rank) => ({ ...base, rank, response: `wrong ${rank} of ${n}${kind && kind !== "all" ? ` in ${kind}` : ""}`, freq: 10 - rank }));
  }));
}

/** The other course's rows: the hardest question of all, and a wrong answer to this course's first question that sorts first (rank 0), so a page that reads it shows it. */
function foreignRows(view: string, lens: boolean): Row[] {
  const kind = lens ? { context_kind: "all" } : {};
  return view === BREAKDOWN
    ? [{ ...rowsOf(view, lens)[0], ...kind, course_id: ELSEWHERE, interaction_id: id(99), interaction_label: "Question 99", correct_count: 0, correct_rate: 0 }]
    : [{ course_id: ELSEWHERE, interaction_id: id(1), ...kind, rank: 0, response: "wrong elsewhere", freq: 99 }];
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function answerView(view: string, q: URLSearchParams): Response {
  const lens = world.lensAt(views().length - 1);
  if (world.failing === view) return json(TIMEOUT, 500);
  if (q.has("context_kind") && !lens) return json({ ...MISSING, message: `column ${view}.context_kind does not exist` }, 400);
  let rows = [...rowsOf(view, lens), ...foreignRows(view, lens)];
  for (const [k, v] of q) {
    if (["select", "order", "limit", "offset"].includes(k)) continue;
    if (v.startsWith("eq.")) rows = rows.filter((r) => String(r[k]) === v.slice(3));
    else if (v.startsWith("in.")) { const list = v.slice(4, -1).split(",").map((x) => x.replace(/^"|"$/g, "")); rows = rows.filter((r) => list.includes(String(r[k]))); }
  }
  for (const o of (q.get("order") ?? "").split(",").filter(Boolean).reverse()) {
    const k = o.split(".")[0];
    rows = [...rows].sort((a, b) => (a[k]! < b[k]! ? -1 : a[k]! > b[k]! ? 1 : 0));
  }
  if (q.has("limit")) rows = rows.slice(0, Number(q.get("limit")));
  const columns = (q.get("select") ?? "*").split(",");
  return json(columns[0] === "*" ? rows : rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c]]))));
}
const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const table = url.pathname.replace("/rest/v1/", "");
  const q = url.searchParams;
  requests.push({ table, query: q });
  if (method === "HEAD") return new Response(null, { status: 200, headers: { "content-range": "*/0" } });
  switch (table) {
    case "/auth/v1/user": return json(USER);
    case "organizations": return json([{ id: "o1", name: "Acme", slug: "acme", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null }]);
    case "organization_members": return json([{ user_id: USER.id, role: "admin", status: "active" }]);
    case "profiles": return json([{ id: USER.id, must_change_password: false, first_name: "Ada", last_name: "Admin", email: USER.email }]);
    case "courses": return json([{ id: COURSE, title: "Course K", organization_id: "o1", is_active: true }]);
    case "course_versions": return json([{ id: "v1", course_id: COURSE, package_id: "k1" }]);
    case BREAKDOWN:
    case TOP_WRONG: return answerView(table, q);
  }
  return json([]);
};

const ALWAYS = () => true, NEVER = () => false;
const decode = (h: string) => h.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

async function helper() {
  console.log("\n1. readWithLens");
  type Ask = [string, string[]];
  /** A reader whose answers come from `script`, in order; it records the columns and the filters it was asked for. */
  const scripted = (script: Array<{ data?: unknown; error?: unknown }>) => {
    const asks: Ask[] = [];
    const read: LensRead = (columns, inLens) => {
      const filters: string[] = [];
      const q = { eq: (c: string, v: string) => (filters.push(`${c}=${v}`), q) };
      inLens(q);
      asks.push([columns, filters]);
      const a = script[asks.length - 1] ?? { error: { code: "too_many_reads" } };
      return Promise.resolve({ data: a.data ?? null, error: (a.error ?? null) as null });
    };
    return { asks, read };
  };
  const LENS: Ask = ["a, b", [`context_kind=${QUESTION_LENS}`]];
  const BARE: Ask = ["*", []];
  const ROW = { a: 1, b: 2 };
  const twice = async (script: Array<{ data?: unknown; error?: unknown }>) => {
    const s = scripted(script);
    const state: LensState = { applies: null };
    const first = await readWithLens<Row>(state, "a, b", s.read);
    const second = await readWithLens<Row>(state, "a, b", s.read);
    return { applies: state.applies, first: first.error?.code ?? first.data.length, second: second.error?.code ?? second.data.length, asks: s.asks };
  };
  eq("the lens is every product together", QUESTION_LENS, "all");
  eq("with 0109: both reads in the lens, one call each", await twice([{ data: [ROW] }, { data: [] }]), { applies: true, first: 1, second: 0, asks: [LENS, LENS] });
  eq("without: the first is tried in the lens, then as today; the second goes straight as today", await twice([{ error: MISSING }, { data: [ROW] }, { data: [ROW] }]),
    { applies: false, first: 1, second: 1, asks: [LENS, BARE, BARE] });
  eq("decided with, then a missing column: that error, and never a second fallback", await twice([{ data: [ROW] }, { error: MISSING }, { data: [ROW] }]),
    { applies: true, first: 1, second: "42703", asks: [LENS, LENS] });
  eq("decided without, then rows of several products: an error, never a mix", await twice([{ error: MISSING }, { data: [ROW] }, { data: [{ ...ROW, context_kind: "path" }] }]),
    { applies: false, first: 1, second: "lens_changed", asks: [LENS, BARE, BARE] });
  eq("…the same between the missing column and the read as today", (await twice([{ error: MISSING }, { data: [{ ...ROW, context_kind: "all" }] }, { data: [] }])).first, "lens_changed");
  eq("any other error decides nothing and is not retried", await twice([{ error: TIMEOUT }, { data: [ROW] }]), { applies: true, first: "57014", second: 1, asks: [LENS, LENS] });
  eq("another missing column is no database without 0109", (await twice([{ error: { code: "42703", message: "column x.rank does not exist" } }, { data: [] }])).first, "42703");
  eq("an answer with neither rows nor an error is an error", (await twice([{}, { data: [] }])).first, "empty_answer");
}

async function pages() {
  const reports = (await import("../../app/[org]/(admin)/library/[courseId]/reports/page")).default;
  const analytics = (await import("../../app/[org]/(admin)/analytics/page")).default;
  const warned: string[] = [];
  console.warn = (...m: unknown[]) => { warned.push(m.map(String).join(" ")); };
  const see = async (page: "reports" | "analytics", w: Partial<World>) => {
    world = { questions: 2, lensAt: ALWAYS, failing: null, ...w };
    requests = []; warned.length = 0;
    const tree = page === "reports"
      ? await reports({ params: Promise.resolve({ org: "acme", courseId: COURSE }) })
      : await analytics({ params: Promise.resolve({ org: "acme" }), searchParams: Promise.resolve({ content: `course:${COURSE}` }) });
    const html = decode(renderToStaticMarkup(tree as ReactElement));
    const at = html.indexOf(page === "reports" ? "Per-question breakdown" : "Hardest questions");
    const section = html.slice(at, html.indexOf("</section>", at));
    return {
      shown: [...section.matchAll(/Question (\d+)</g)].map((m) => Number(m[1])),
      has: (s: string) => section.includes(s),
      section, asked: asked(), all: requests.length,
      logs: warned.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as Row).filter((l) => l.event === "question_breakdown_unreadable"),
    };
  };
  const says = (r: { has: (s: string) => boolean }) => [S1, TODAY, S2, "No question data yet.", "No question-level data yet"].filter((s) => r.has(s));
  const IN = "eq.all";

  console.log("\n2. the course Reports page");
  const with0109 = await see("reports", {});
  eq("with 0109: each question once, every product's answers, and the new note", [with0109.shown, with0109.has("1 / 100"), with0109.has("wrong 1 of 2<"), with0109.has("+ 1 other wrong answer"), says(with0109)],
    [[1, 2], true, true, true, [S1]]);
  eq("…two reads, both in the lens", with0109.asked, [["breakdown", IN, false], ["wrong", IN, false]]);
  const without = await see("reports", { lensAt: NEVER });
  eq("without: the same table and today's note", [without.shown, without.has("1 / 100"), without.has("+ 1 other wrong answer"), says(without)], [[1, 2], true, true, [TODAY]]);
  eq("…the first read tried in the lens, then both as today", without.asked, [["breakdown", IN, false], ["breakdown", null, true], ["wrong", null, true]]);
  eq("…nothing logged in either", [with0109.logs, without.logs], [[], []]);
  for (const [what, w, calls] of [
    ["0109 pasted between the two reads", { lensAt: (n: number) => n >= 2 }, 3],
    ["0109 pasted inside the first read", { lensAt: (n: number) => n >= 1 }, 2],
    ["0109 reversed between the two reads", { lensAt: (n: number) => n < 1 }, 2],
    ["the breakdown cannot be read", { failing: BREAKDOWN }, 1],
    ["the wrong answers cannot be read", { failing: TOP_WRONG }, 2],
  ] as Array<[string, Partial<World>, number]>) {
    const r = await see("reports", w);
    eq(`${what}: the read error only, no table, no note`, [r.shown, says(r), r.asked.length], [[], [S2], calls]);
    eq("…one log line, with the course's id and the code", [r.logs.length, r.logs[0]?.where, r.logs[0]?.course_id, typeof r.logs[0]?.code], [1, "course_reports", COURSE, "string"]);
  }
  eq("no question answered: the empty words, with the note of the database", [says(await see("reports", { questions: 0 })), says(await see("reports", { questions: 0, lensAt: NEVER }))],
    [[S1, "No question data yet."], [TODAY, "No question data yet."]]);

  console.log("\n3. Analytics");
  const HARDEST = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const lensed = await see("analytics", { questions: 12 });
  eq("with 0109: the ten hardest are ten questions, not one once a product", [lensed.shown, lensed.has("1%"), lensed.has("wrong 1 of 1 · wrong 2 of 1<"), says(lensed)], [HARDEST, true, true, []]);
  eq("…both reads in the lens", lensed.asked, [["breakdown", IN, false], ["wrong", IN, false]]);
  const plain = await see("analytics", { questions: 12, lensAt: NEVER });
  eq("without: the same list", [plain.shown, plain.has("wrong 1 of 1 · wrong 2 of 1<"), says(plain)], [HARDEST, true, []]);
  for (const [what, w] of [
    ["0109 pasted between the two reads", { lensAt: (n: number) => n >= 2 }],
    ["0109 reversed between the two reads", { lensAt: (n: number) => n < 1 }],
    ["the breakdown cannot be read", { failing: BREAKDOWN }],
    ["the wrong answers cannot be read", { failing: TOP_WRONG }],
  ] as Array<[string, Partial<World>]>) {
    const r = await see("analytics", w);
    eq(`${what}: the read error, no list; one log line`, [r.shown, says(r), r.logs.map((l) => [l.where, l.course_id])], [[], [S2], [["learner_analytics", COURSE]]]);
  }
  const none = await see("analytics", { questions: 0 });
  eq("no question answered: the empty words, one read", [says(none), none.asked.length], [["No question-level data yet"], 1]);

  eq("another course's question and answers are on neither page, with 0109 or without it", [with0109, without, lensed, plain].map((r) => r.has("Question 99") || r.has("wrong elsewhere")), [false, false, false, false]);

  console.log("\n4. the calls of each page (the feedback section, the layouts and the middleware apart)");
  console.log(`   reports ${with0109.all} / ${without.all}, analytics ${lensed.all} / ${plain.all} (with / without 0109)`);
  eq("one more on a database without 0109, on both pages", [without.all - with0109.all, plain.all - lensed.all], [1, 1]);
}

/* ---------------- 5. the source rule ---------------- */
const root = path.resolve(__dirname, "../..");
/** Reads of the two views in a source that are not made through a readWithLens callback's `inLens`. */
function bareReads(src: string): number {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
  const named = (code.match(/["'`]mv_course_interaction_(?:breakdown|top_wrong)["'`]/g) ?? []).length;
  const lensed = (code.match(/readWithLens<[^;]*?>\([^;]*?\(columns, inLens\) =>\s*inLens\(svc\.from\("mv_course_interaction_(?:breakdown|top_wrong)"\)\.select\(columns\)/g) ?? []).length;
  return named - lensed;
}
function sources() {
  console.log("\n5. no other read of the two views");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (e.name !== "node_modules") walk(path.join(dir, e.name)); }
      else if (/\.tsx?$/.test(e.name)) files.push(path.join(dir, e.name));
    }
  };
  for (const d of ["app", "lib", "components"]) walk(path.join(root, d));
  const readers = files.map((f) => ({ f: path.relative(root, f).replace(/\\/g, "/"), src: fs.readFileSync(f, "utf8") })).filter((x) => /["'`]mv_course_interaction_/.test(x.src));
  eq("the readers", readers.map((x) => x.f).sort(), ["app/[org]/(admin)/analytics/page.tsx", "app/[org]/(admin)/library/[courseId]/reports/page.tsx"]);
  eq("…each read in the lens", readers.map((x) => bareReads(x.src)), [0, 0]);
  eq("control: a bare read is caught, one in the lens is not", [
    bareReads(`const { data } = await svc.from("mv_course_interaction_breakdown").select("*").eq("course_id", id);`),
    bareReads(`const r = await readWithLens<Row>(lens, "a", (columns, inLens) => svc.from("mv_course_interaction_top_wrong").select(columns));`),
    bareReads(`const r = await readWithLens<Row>(lens, "a", (columns, inLens) => inLens(svc.from("mv_course_interaction_top_wrong").select(columns)));`),
  ], [1, 1, 0]);
}

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  globalThis.fetch = stub as typeof fetch;
  try {
    await helper();
    await pages();
    sources();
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
