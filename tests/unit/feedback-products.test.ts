/**
 * The Learner Feedback section and its CSV on the two databases they meet
 * (ADR 0024 step 50, migration 0109; docs/ARCHITECTURE.md principle 6): with
 * 0109 a feedback row names its product, without it every product is one
 * list. The real section component and the real CSV route, under a stubbed
 * fetch that answers as PostgREST does.
 *   1. the section with 0109: the Library's figures and the Library's
 *      comments, and the sentence that says so; without it: today's merged
 *      list under today's words; the listed comments always equal the total;
 *   2. the two reads disagree (0109 pasted or taken back between them, or a
 *      stale schema cache): "could not be read", never one product's
 *      comments under another total;
 *   3. a failed read is never an empty section, and is never tried again in
 *      the other form;
 *   4. the CSV: Product and Learning path, filled with 0109 and empty
 *      without it; the path names are one read, of this organisation only;
 *      an unread name or a file that mixes both databases is refused;
 *   5. roles: only an administrator makes a feedback read;
 *   6. the request counts, and no log line with a name, an address or a
 *      comment.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/feedback-products.test.ts   (or npm run test:unit)
 */
import Module from "node:module";
import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Req = { method: string; path: string; query: URLSearchParams; body: Row | null };

const SUPABASE = "http://stub.supabase.test";
const ADMIN = { id: "u-admin", aud: "authenticated", role: "authenticated", email: "admin@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: ADMIN });
const COURSE = "10000000-0000-4000-8000-000000000001";
const PATH = "20000000-0000-4000-8000-00000000000a";
const PATH_ELSEWHERE = "20000000-0000-4000-8000-00000000000b";
const QUESTION = "https://lms.example/au/pkg-1/s4";
const BOOM = { code: "57014", message: "canceling statement: Asha asha@example.test Library words" };

// tsx compiles the section's JSX to React.createElement.
(globalThis as { React?: unknown }).React = React;
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ get: () => undefined, getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }], set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  return load.call(this, request, ...rest);
};

type Feedback = { id: string; who: "Asha" | "Ravi"; kind: "individual" | "path" | "journey"; path?: string; words: string; at: number; latest: boolean; latestOfAll: boolean; org?: string };
/** Asha answers in the Library, then in a path; Ravi in a path, then in a journey. */
const ROWS: Feedback[] = [
  { id: "r1", who: "Asha", kind: "individual", words: "Library words", at: 1, latest: true, latestOfAll: false },
  { id: "r2", who: "Ravi", kind: "path", path: PATH, words: "Path words of Ravi", at: 2, latest: true, latestOfAll: false },
  { id: "r3", who: "Asha", kind: "path", path: PATH, words: "Path words of Asha", at: 3, latest: true, latestOfAll: true },
  { id: "r4", who: "Ravi", kind: "journey", words: "Journey words", at: 4, latest: true, latestOfAll: true },
];

/** `summaryKnows`: the three-argument summary is there; `rowsKnow`: the view has its product columns. Both are true with 0109, neither without it. */
type World = {
  summaryKnows: boolean; rowsKnow: boolean; none: boolean; role: string; rows: Feedback[]; pathName: string;
  failSummary: Row | null; failView: Row | null; failNames: "error" | "throws" | null; viewFrom: ((offset: number) => boolean) | null;
  /** Whether the n-th read of the view (from 0) meets a database with 0109. */
  viewNth: ((n: number) => boolean) | null;
};
const WITH = { summaryKnows: true, rowsKnow: true };
const WITHOUT = { summaryKnows: false, rowsKnow: false };
const fresh = (): World => ({ ...WITH, none: false, role: "admin", rows: ROWS, pathName: "Onboarding, part 1", failSummary: null, failView: null, failNames: null, viewFrom: null, viewNth: null });
let world = fresh();
let requests: Req[] = [];
const unmatched: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const latestOf = (r: Feedback, products: boolean) => (products ? r.latest : r.latestOfAll);
const viewRow = (r: Feedback, products: boolean): Row => ({
  statement_row_id: r.id, statement_id: `st-${r.id}`, attempt_id: `at-${r.id}`, user_id: r.who, organization_id: r.org ?? "o1", course_id: COURSE, course_version_id: "v1",
  package_id: "p1", slot_language: "en", slot_display_name: "English", email: `${r.who.toLowerCase()}@example.test`, first_name: r.who, last_name: "Learner", employee_id: null,
  stored: `2026-12-01T10:00:0${r.at}.000Z`, responded_at: null, interaction_id: QUESTION, interaction_type: "long-fill-in", question: { "en-US": "What worked well?" },
  question_name: null, scale: null, choices: null, response: r.words, unanswered: false, is_latest: latestOf(r, products),
  ...(products ? { context_kind: r.kind, context_key: r.path ? `path:${r.path}` : r.kind, learning_path_id: r.path ?? null, journey_program_id: r.kind === "journey" ? "j1" : null } : {}),
});

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const q = url.searchParams;
  const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Row) : null;
  requests.push({ method: init?.method ?? "GET", path: url.pathname, query: q, body });
  switch (url.pathname) {
    case "/auth/v1/user":
      return json(ADMIN);
    case "/rest/v1/profiles":
      return json([{ must_change_password: false }]);
    case "/rest/v1/organizations":
      return json([{ id: "o1", name: "Acme", slug: "acme", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null }]);
    case "/rest/v1/organization_members":
      return json([{ role: world.role, status: "active" }]);
    case "/rest/v1/courses":
      return json(q.get("select")?.includes("reference_code") ? [{ id: COURSE, reference_code: "MOD0015" }] : [{ id: COURSE, title: "Course K", organization_id: "o1" }]);
    case "/rest/v1/platform_audit_log":
      return json(null, 201);
    case "/rest/v1/rpc/course_feedback_summary": {
      if (world.failSummary) return json(world.failSummary, 500);
      const three = !!body && "p_context_kind" in body;
      if (world.none || (three && !world.summaryKnows)) {
        return json({ code: "PGRST202", message: "Could not find the function public.course_feedback_summary in the schema cache" }, 404);
      }
      // With 0109 the one-argument form answers the Library as well.
      const products = world.summaryKnows || world.rowsKnow;
      const counted = world.rows.filter((r) => latestOf(r, products) && (!products || r.kind === (three ? body!.p_context_kind : "individual")));
      return json(counted.length === 0 ? [] : [{
        interaction_id: QUESTION, interaction_type: "long-fill-in", response: "__text__", learners: counted.length, responses: counted.length, first_at: null, last_at: null,
        question: { "en-US": "What worked well?" }, question_name: null, scale: null, choices: null, slot_languages: ["en"],
      }]);
    }
    case "/rest/v1/v_course_feedback_responses": {
      if (world.failView) return json(world.failView, 500);
      if (world.none) return json({ code: "PGRST205", message: "Could not find the table 'public.v_course_feedback_responses' in the schema cache" }, 404);
      const offset = Number(q.get("offset") ?? 0);
      const nth = requests.filter((r) => r.path === url.pathname).length - 1;
      const products = world.viewNth ? world.viewNth(nth) : world.viewFrom ? world.viewFrom(offset) : world.rowsKnow;
      if (q.has("context_kind") && !products) return json({ code: "42703", message: "column v_course_feedback_responses.context_kind does not exist" }, 400);
      let rows = world.rows.map((r) => viewRow(r, products));
      for (const k of ["course_id", "organization_id", "context_kind", "is_latest"]) {
        const want = q.get(k)?.replace(/^eq\./, "");
        if (want !== undefined) rows = rows.filter((r) => String(r[k]) === want);
      }
      if (q.get("order")?.startsWith("stored.desc")) rows = rows.slice().reverse();
      return json(rows.slice(offset, offset + Number(q.get("limit") ?? 1000)));
    }
    case "/rest/v1/learning_paths": {
      if (world.failNames === "throws") throw new TypeError("fetch failed for asha@example.test");
      if (world.failNames) return json(BOOM, 500);
      const org = q.get("organization_id")?.replace(/^eq\./, "");
      return json([{ id: PATH, organization_id: "o1", name: world.pathName }, { id: PATH_ELSEWHERE, organization_id: "o2", name: "Another organisation's path" }]
        .filter((p) => (org === undefined || p.organization_id === org) && (q.get("id") ?? "").includes(p.id)).map(({ id, name }) => ({ id, name })));
    }
  }
  unmatched.push(url.pathname);
  return json([]);
};

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  globalThis.fetch = stub as typeof fetch;
  let logs: string[] = [];
  const everyLog: string[] = [];
  console.warn = (...a: unknown[]) => { const l = a.map(String).join(" "); logs.push(l); everyLog.push(l); };
  try {
    const FeedbackSection = (await import("../../app/[org]/(admin)/library/[courseId]/reports/feedback-section")).default;
    const { GET } = await import("../../app/api/courses/[courseId]/feedback/export/route");

    const LIBRARY_ONLY = "From the feedback slides of KIVO modules · live · Library only · staff previews, revision visits and reset attempts excluded · each learner's newest answer is counted";
    const ELSEWHERE = "Feedback given inside a learning path or a journey is not shown here. It is in the CSV, marked by product.";
    const TODAY = "From the feedback slides of KIVO modules · live · staff previews, revision visits and reset attempts excluded · each learner's newest answer is counted";
    const section = async (w: Partial<World>) => {
      world = { ...fresh(), ...w };
      requests = []; logs = [];
      const el = await FeedbackSection({ orgSlug: "acme", orgId: "o1", courseId: COURSE, courseTitle: "Course K", role: world.role as "admin", slotCount: 1 });
      const html = el ? renderToStaticMarkup(el as ReactElement).replace(/&#x27;/g, "'").replace(/<!-- -->/g, "").replace(/\s+/g, " ") : "";
      return {
        html, calls: requests.length, reads: requests.map((r) => r.path.split("/").at(-1)),
        words: [html.includes(LIBRARY_ONLY), html.includes(ELSEWHERE), html.includes(TODAY)],
        comments: [...html.matchAll(/break-words">([^<]*)<\/p>/g)].map((m) => m[1]),
        total: Number(/· (\d+) comments?</.exec(html)?.[1] ?? 0),
        unreadable: html.includes("Learner feedback could not be read."), empty: html.includes("No learner feedback yet."),
        logs: logs.map((l) => JSON.parse(l) as Row),
      };
    };

    console.log("\n1. the section, with and without 0109");
    const w = await section(WITH);
    const o = await section(WITHOUT);
    eq("with 0109: the Library's comment under the Library's total", [w.comments, w.total], [["Library words"], 1]);
    eq("…under the words that say so", w.words, [true, true, false]);
    eq("without 0109: today's merged list under today's words", [o.comments, o.total, o.words], [["Journey words", "Path words of Asha"], 2, [false, false, true]]);
    const none = await section({ none: true });
    eq("a database without 0106: the sentence about 0106, as before", [none.html.includes("available after migration 0106 is applied"), none.words[2], none.logs], [true, true, []]);
    const pathOnly = await section({ rows: ROWS.filter((r) => r.kind !== "individual") });
    eq("answers in a path only: no figures, and the page says where they are", [pathOnly.empty, pathOnly.total, pathOnly.words[1]], [true, 0, true]);
    const foreign = await section({ rows: [...ROWS, { ...ROWS[0], id: "r9", words: "Another organisation's words", org: "o2" }] });
    eq("the comments read names the organisation: another's row is never listed", foreign.comments, ["Library words"]);

    console.log("\n2. the two reads disagree");
    for (const [label, world2] of [["the summary knows the products, the rows do not", { summaryKnows: true, rowsKnow: false }], ["the rows do, the summary does not", { summaryKnows: false, rowsKnow: true }]] as const) {
      const d = await section(world2);
      eq(`${label}: could not be read, no comment, no figure`, [d.unreadable, d.comments, d.total, d.empty, d.words.slice(0, 2)], [true, [], 0, false, [false, false]]);
      eq("…one log line, with the course and a code only", d.logs, [{ event: "feedback_read_failed", course_id: COURSE, code: "products_differ" }]);
    }
    const during = await section({ ...WITHOUT, viewNth: (n) => n >= 1 });
    eq("0109 pasted between the comments' two tries: could not be read, never every product's comments", [during.unreadable, during.comments, during.total, during.empty], [true, [], 0, false]);
    eq("…one log line, with the course and a code only", during.logs, [{ event: "feedback_read_failed", course_id: COURSE, code: "lens_changed" }]);

    console.log("\n3. a failed read");
    const fs = await section({ failSummary: BOOM });
    eq("the summary fails: said so, and one call only", [fs.unreadable, fs.empty, fs.reads.filter((r) => r === "course_feedback_summary").length], [true, false, 1]);
    const fv = await section({ failView: BOOM });
    eq("the comments fail: said so, and one read only", [fv.unreadable, fv.comments, fv.reads.filter((r) => r === "v_course_feedback_responses").length], [true, [], 1]);
    const other = await section({ failView: { code: "42703", message: "column v_course_feedback_responses.employee_id does not exist" } });
    eq("another missing column is a failure: no second read, never 'after migration 0106'", [other.unreadable, other.html.includes("0106"), other.reads.length], [true, false, 2]);
    eq("one log line each, with the course and the code only", [...fs.logs, ...fv.logs, ...other.logs],
      ["57014", "57014", "42703"].map((code) => ({ event: "feedback_read_failed", course_id: COURSE, code })));

    console.log("\n4. the CSV");
    const csv = async (part: Partial<World>) => {
      world = { ...fresh(), ...part };
      requests = []; logs = [];
      const res = await GET(new Request(`http://lms.test/api/courses/${COURSE}/feedback/export?orgSlug=acme`), { params: Promise.resolve({ courseId: COURSE }) });
      const text = await res.text();
      const lines = res.status === 200 ? text.replace(/^\uFEFF/, "").trimEnd().split("\r\n") : [];
      return {
        status: res.status, text, header: lines[0] ?? "", rows: lines.length - 1, products: lines.slice(1).map((l) => l.split(/,st-[^,]*,/)[1] ?? l), calls: requests.length,
        names: requests.filter((r) => r.path === "/rest/v1/learning_paths"), feedback: requests.filter((r) => r.path.endsWith("v_course_feedback_responses")),
        audits: requests.filter((r) => r.path === "/rest/v1/platform_audit_log").map((r) => r.body?.metadata), logs: logs.map((l) => JSON.parse(l) as Row),
      };
    };
    const cw = await csv(WITH);
    const co = await csv(WITHOUT);
    eq("both headers end in Product and Learning path", [cw.header === co.header, cw.header.split(",").slice(-3)], [true, ["Statement id", "Product", "Learning path"]]);
    eq("with 0109: every row says its product, a path's row its path", cw.products, ["Library,", 'Learning path,"Onboarding, part 1"', 'Learning path,"Onboarding, part 1"', "Journey,"]);
    eq("without 0109: the same rows, both cells empty", co.products, [",", ",", ",", ","]);
    eq("the path names: one read of this organisation's, only the paths in the file; none without 0109",
      [cw.names.map((r) => [r.query.get("organization_id"), r.query.get("id"), r.query.get("select")]), co.names.length], [[["eq.o1", `in.(${PATH})`, "id,name"]], 0]);
    const lib = await csv({ rows: [ROWS[0]] });
    eq("no path row: no read of the names", [lib.status, lib.names.length, lib.products], [200, 0, ["Library,"]]);
    eq("the rows read names the organisation", [cw, co].map((r) => r.feedback.map((x) => x.query.get("organization_id"))), [["eq.o1"], ["eq.o1"]]);
    eq("a path that is not this organisation's keeps its product and is never named", (await csv({ rows: [{ ...ROWS[1], path: PATH_ELSEWHERE }] })).products, ["Learning path,"]);
    eq("a path's name goes through the formula guard", (await csv({ rows: [ROWS[1]], pathName: "=SUM(1)" })).products, ["Learning path,'=SUM(1)"]);
    for (const failNames of ["error", "throws"] as const) {
      const n = await csv({ failNames });
      eq(`the names' read ${failNames === "error" ? "fails" : "throws"}: no file, no audit row, one log line with the code only`,
        [n.status, n.text, n.audits, n.logs.length, n.logs[0]?.event], [503, '{"error":"feedback_read_failed"}', [], 1, "feedback_read_failed"]);
    }
    const many = Array.from({ length: 1001 }, (_, i): Feedback => ({ ...ROWS[0], id: `m${i}` }));
    for (const [label, viewFrom] of [["pasted", (at: number) => at > 0], ["taken back", (at: number) => at === 0]] as const) {
      const m = await csv({ rows: many, viewFrom });
      eq(`0109 ${label} between two pages: no file that mixes the two`, [m.status, m.feedback.length, m.audits.length], [503, 2, 0]);
    }
    const long = await csv({ rows: many });
    eq("two pages of one database are one file", [long.status, long.rows, long.feedback.length], [200, 1001, 2]);
    eq("the audit row holds what it held", [cw.audits, co.audits], [[{ organizationId: "o1", rows: 4, from: null, to: null }], [{ organizationId: "o1", rows: 4, from: null, to: null }]]);

    console.log("\n5. roles");
    for (const role of ["data_analyst", "user"]) {
      const s = await section({ role });
      const c = await csv({ role });
      eq(`${role}: no section, the CSV is forbidden, no feedback read`, [s.html, s.calls, c.status, c.feedback.length + c.names.length], ["", 0, 403, 0]);
    }

    console.log("\n6. requests and log lines");
    eq("the section: 2 with 0109, 4 without", [w.calls, o.calls], [2, 4]);
    eq("the CSV: one more with 0109 when a path row is in it, else as without", [cw.calls - co.calls, lib.calls - co.calls], [1, 0]);
    eq("the whole CSV request, sign-in included", [cw.calls, co.calls], [9, 8]);
    eq("no log line holds a name, an address, a comment or a path's name", everyLog.filter((l) => /Asha|Ravi|example\.test|words|Onboarding/i.test(l)), []);
    eq("the stub answered every request", unmatched, []);
  } finally {
    globalThis.fetch = realFetch;
    console.warn = realWarn;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
