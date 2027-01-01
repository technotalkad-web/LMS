/**
 * Preview Reports as the three pages render it (ADR 0024 steps 82, 84 and 99;
 * readings R9, R25 and R26), on the real pages, guard and readers over a
 * stubbed fetch that holds rows and applies each read's own filters.
 *
 *   (a) who opens a page, and who sees Delete: an admin and a super owner; a
 *       data analyst reads everything and has no Delete; a view-only platform
 *       owner neither, nor an admin whose view-only session cannot be checked; a learner is sent away before any preview is read.
 *   (b) one organisation: every read names it, and no other's row shows.
 *   (c) earlier staff attempts: listed as kept, in no selection, on no other
 *       list, with no page and no Delete.
 *   (d) a read that failed says so and a database without 0107 says "not
 *       available yet"; neither shows an empty list.
 *   (e) each preview is judged on its own, under the course's rule.
 *   (f) the delete buttons, pressed: each sends its own selection and no wider one.
 *   (g) the calls one render makes, at their most: a page has at most 50, and
 *       sign-in and the layout take about 13 of them.
 *
 * No database, no network.
 *
 * Run:  node scripts/run-unit-tests.mjs preview-reports-pages   (or npm run test:unit)
 */
import Module from "node:module";
import { createHmac } from "node:crypto";
import * as React from "react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
const SUPABASE = "http://stub.supabase.test";
const SERVICE_KEY = "stub-service-key";
const SECRET = "stub-impersonation-secret";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = id(1), TESTER = id(2), FORMER = id(3), ORG = id(10), OTHER = id(11), COURSE = id(20), MUST_PASS = id(21), VIEWING = id(30);
const USER = { id: ME, aud: "authenticated", role: "authenticated", email: "me@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: USER });
const TITLES: Record<string, string> = { [COURSE]: "Course Alpha", [MUST_PASS]: "Course Bravo" };

// tsx compiles the pages' JSX to React.createElement: every element of a render is kept, for its props.
type El = ReactElement<Row>;
let built: El[] = [];
(globalThis as { React?: unknown }).React = {
  ...React,
  createElement: (...a: Parameters<typeof React.createElement>) => {
    const el = React.createElement(...a) as El;
    built.push(el);
    return el;
  },
};
/** The elements below this one that the same component made, itself first. */
const within = (node: unknown): El[] =>
  Array.isArray(node) ? node.flatMap(within) : React.isValidElement<Row>(node) ? [node, ...within(node.props.children)] : [];

type Role = "super_owner" | "admin" | "data_analyst" | "user";
type World = {
  role: Role;
  viewing: boolean;
  /** The view-only session's row: read, not read, or ended. */
  session?: "fails" | "ended";
  attempts: Row[];
  log: Row[];
  statements: Row[];
  people: Record<string, string>;
  /** Tables whose read answers an error. */
  failing: string[];
  no0107: boolean;
  webhook: boolean;
};
/** One attempt: a finished, passed course preview of the tester unless told otherwise. */
const attempt = (n: number, o: Row = {}): Row => {
  const course = (o.course as string | undefined) ?? COURSE;
  return {
    id: id(1000 + n), organization_id: ORG, user_id: TESTER, course_version_id: id(500), context_kind: "preview", preview_kind: "course",
    status: "passed", completion_status: "completed", success_status: "passed", score: 0.9,
    started_at: `2026-12-${String((n % 27) + 1).padStart(2, "0")}T10:00:00Z`, completed_at: `2026-12-${String((n % 27) + 1).padStart(2, "0")}T10:05:00Z`, last_activity_at: null, cmi_data: {},
    course_versions: { course_id: course, version_number: 3, manifest_type: "cmi5", courses: { title: TITLES[course] ?? `Course ${n}`, pass_required: course === MUST_PASS } },
    ...o,
  };
};
const deletion = (n: number, o: Row = {}): Row => ({
  id: id(3000 + n), organization_id: ORG, ran_at: "2026-12-30T08:00:00Z", reason: "manual", actor_user_id: FORMER, scope: { course_id: COURSE },
  counts: { attempts: 2, test_runs: 0, total: 18 }, attempt_ids: [id(4001), id(4002)], run_ids: [], excluded: [], ...o,
});
const base: World = {
  role: "admin", viewing: false, attempts: [attempt(1), attempt(2, { user_id: ME })], log: [], statements: [],
  people: { [ME]: "me@example.test", [TESTER]: "tester@example.test" }, failing: [], no0107: false, webhook: false,
};
let world = base;
type Req = { table: string; query: URLSearchParams; service: boolean };
let requests: Req[] = [];

const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    const viewing = { name: "lms_impersonation", value: `${VIEWING}.${createHmac("sha256", SECRET).update(VIEWING).digest("hex")}` };
    return {
      cookies: async () => ({
        getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }],
        get: (name: string) => (world.viewing && name === viewing.name ? viewing : undefined),
        set() {},
      }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  const real = load.call(this, request, ...rest);
  // The delete buttons are browser components: their router is never used while rendering.
  return request === "next/navigation" ? { ...(real as Row), useRouter: () => ({ push() {}, refresh() {} }) } : real;
};

/** A column of a row, through an embed when the name has a dot. */
const column = (row: Row, name: string): unknown => name.split(".").reduce<unknown>((v, k) => (v as Row | null)?.[k], row);
const NOT_FILTERS = new Set(["select", "order", "limit", "offset", "on_conflict"]);
/** The rows a read's own filters keep: eq, neq and in; a \`not.is.null\` on a JSON path keeps the rows marked as answers. */
function filtered(rows: Row[], q: URLSearchParams): Row[] {
  return rows.filter((row) => [...q].every(([k, v]) => {
    if (NOT_FILTERS.has(k)) return true;
    if (k.startsWith("raw->")) return row.answer === true;
    const value = String(column(row, k));
    if (v.startsWith("eq.")) return value === v.slice(3);
    if (v.startsWith("neq.")) return value !== v.slice(4);
    if (v.startsWith("in.")) return v.slice(4, -1).split(",").includes(value);
    if (v === "not.is.null") return column(row, k) != null;
    throw new Error(`filter not modelled: ${k}=${v}`);
  }));
}
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
/** A page of rows with its count, as PostgREST answers it; 416 past the end. */
function page(rows: Row[], q: URLSearchParams): Response {
  const from = Number(q.get("offset") ?? 0);
  if (from > 0 && from >= rows.length) return json({ code: "PGRST103", message: "Requested range not satisfiable" }, 416, { "content-range": `*/${rows.length}` });
  const order = (q.get("order") ?? "").split(",")[0];
  const sorted = order.startsWith("started_at") ? [...rows].sort((a, b) => String(a.started_at).localeCompare(String(b.started_at)) * (order.endsWith("desc") ? -1 : 1)) : rows;
  const out = sorted.slice(from, from + Number(q.get("limit") ?? 1000));
  return json(out, 200, { "content-range": `${out.length ? `${from}-${from + out.length - 1}` : "*"}/${rows.length}` });
}
let sent: Array<{ method?: string; type: string | null; body: Row }> = [];
const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  if (input === "/api/preview/purge") {
    sent.push({ method: init?.method, type: new Headers(init?.headers).get("content-type"), body: JSON.parse(String(init?.body)) });
    return json({ deleted: false, counts: { attempts: 0, test_runs: 0, total: 0 }, kept: 0, kept_ids: [], selection_hash: "a".repeat(64) });
  }
  const url = new URL(input instanceof Request ? input.url : String(input));
  const headers = new Headers(init?.headers);
  const q = url.searchParams;
  const table = url.pathname.replace("/rest/v1/", "");
  requests.push({ table, query: q, service: (headers.get("authorization") ?? "").includes(SERVICE_KEY) });
  const one = (row: Row) => json((headers.get("accept") ?? "").includes("vnd.pgrst.object") ? row : [row]);
  if ((init?.method ?? "GET").toUpperCase() !== "GET") throw new Error(`a page wrote: ${init?.method} ${table}`);
  if (table === "/auth/v1/user") return json(USER);
  if (table === "organizations") return json([{ id: ORG, slug: "acme", name: "Acme", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null }]);
  if (table === "organization_members") return json([{ role: world.role, status: "active", user_id: ME }]);
  if (table === "platform_impersonation_sessions" && world.session === "fails") return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
  if (table === "platform_impersonation_sessions") return one({ id: VIEWING, actor_user_id: ME, target_org_id: ORG, target_user_id: null, started_at: "2027-01-01T00:00:00Z", expires_at: "2100-01-01T00:00:00Z", ended_at: world.session === "ended" ? "2027-01-01T00:10:00Z" : null, revoked_at: null });
  if (table === "profiles" && q.get("select")?.includes("must_change_password")) return one({ must_change_password: false });
  if (world.failing.includes(table)) return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
  if (table === "profiles") return json(filtered(Object.entries(world.people).map(([id, email]) => ({ id, email })), q));
  if (table === "course_attempts") {
    if (world.no0107) return json({ code: "42703", message: "column course_attempts.context_kind does not exist" }, 400);
    return page(filtered(world.attempts, q), q);
  }
  if (table === "preview_purge_log") {
    if (world.no0107) return json({ code: "PGRST205", message: "Could not find the table 'public.preview_purge_log' in the schema cache" }, 404);
    return page(filtered(world.log, q), q);
  }
  if (table === "xapi_statements") return page(filtered(world.statements, q), q);
  if (table === "courses") return json(filtered(Object.entries(TITLES).map(([id, title]) => ({ id, title, organization_id: ORG })), q));
  if (table === "org_integration_settings") return json(world.webhook ? [{ organization_id: ORG }] : []);
  throw new Error(`unexpected request: ${table}`);
};

const decode = (s: string) => s.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const count = (html: string, what: string) => html.split(what).length - 1;
const DELETE_ONE = 'data-testid="preview-delete-one"';
const CHOICES = 'data-testid="preview-delete-choices"';
const shown = (html: string, testId: string) => [...html.matchAll(new RegExp(`data-testid="${testId}" data-\\w+="([^"]+)"`, "g"))].map((m) => m[1]);
const PREVIEW_TABLES = ["course_attempts", "preview_purge_log", "xapi_statements", "courses", "org_integration_settings"];

(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  process.env.IMPERSONATION_SECRET = SECRET;
  process.env.CRM_INTEGRATION = "on";
  globalThis.fetch = stub as typeof fetch;
  console.warn = () => {};
  console.error = () => {};
  type Page = (p: { params: Promise<Row>; searchParams: Promise<Row> }) => Promise<unknown>;
  const pages = {
    list: (await import("../../app/[org]/(admin)/preview-reports/page")).default as unknown as Page,
    one: (await import("../../app/[org]/(admin)/preview-reports/[attemptId]/page")).default as unknown as Page,
    data: (await import("../../app/[org]/(admin)/preview-reports/delete/page")).default as unknown as Page,
  };
  /** Opens a page: its markup, or where it sends the caller ("not found" for a page that is not there). */
  const open = async (which: keyof typeof pages, w: Partial<World> = {}, sp: Row = {}, attemptId = id(1001)) => {
    world = { ...base, ...w };
    requests = [];
    built = [];
    try {
      const tree = await pages[which]({ params: Promise.resolve({ org: "acme", attemptId }), searchParams: Promise.resolve(sp) });
      return { html: decode(renderToStaticMarkup(tree as ReactElement)), to: null, calls: requests.length, reads: requests.filter((r) => PREVIEW_TABLES.includes(r.table)) };
    } catch (e) {
      const digest = String((e as { digest?: unknown }).digest);
      if (!/^NEXT_(REDIRECT|HTTP_ERROR_FALLBACK;404)/.test(digest)) throw e;
      return { html: "", to: digest.startsWith("NEXT_REDIRECT") ? digest.split(";").slice(2, -2).join(";") : "not found", calls: requests.length, reads: requests.filter((r) => PREVIEW_TABLES.includes(r.table)) };
    }
  };

  console.log("\n(a) who opens the pages, and who sees Delete");
  const history = [deletion(1)];
  for (const role of ["admin", "super_owner"] as const) {
    const [list, one, data] = [await open("list", { role }), await open("one", { role }), await open("data", { role, log: history })];
    eq(`${role}: a Delete on each row, on the preview's page, and the selections`, [count(list.html, DELETE_ONE), count(one.html, DELETE_ONE), count(data.html, CHOICES)], [2, 1, 1]);
  }
  for (const [name, w] of [["a data analyst", { role: "data_analyst" }], ["a view-only platform owner", { role: "admin", viewing: true }], ["an admin whose view-only session cannot be checked", { role: "admin", viewing: true, session: "fails" }]] as Array<[string, Partial<World>]>) {
    const [list, one, data] = [await open("list", w), await open("one", w), await open("data", { ...w, log: history })];
    eq(`${name}: every preview, the answers and the history…`, [shown(list.html, "preview-row").length, one.html.includes("Course Alpha"), shown(data.html, "deletion-row").length, data.html.includes("Download ids")], [2, true, 1, true]);
    eq("…and no Delete anywhere", [list, one, data].map((p) => count(p.html, DELETE_ONE) + count(p.html, CHOICES) + count(p.html, ">Delete")), [0, 0, 0]);
  }
  for (const which of ["list", "one", "data"] as const) {
    eq(`a learner on "${which}": sent to the dashboard, nothing read`, ((r) => [r.to, r.reads.length])(await open(which, { role: "user" })), ["/acme/dashboard?denied=1", 0]);
  }
  const choices = await open("data", { attempts: [attempt(1), attempt(2, { user_id: ME }), attempt(3, { user_id: TESTER, course: MUST_PASS })] });
  eq("the admin's own previews are offered first", [...choices.html.matchAll(/<option[^>]*>([^<]+)/g)].map((m) => m[1]), ["me@example.test (you)", "tester@example.test", "Course Alpha", "Course Bravo"]);
  eq("…with the organisation's totals", /data-testid="preview-totals">([^<]+)/.exec(choices.html)?.[1], "This organisation has 3 previews. The oldest is from 2026-12-02 10:00 UTC.");

  console.log("\n(b) one organisation");
  const mixed = [attempt(1), attempt(2, { organization_id: OTHER, user_id: FORMER }), attempt(3, { organization_id: OTHER, preview_kind: "legacy_role" })];
  const logs = [deletion(1), deletion(2, { organization_id: OTHER })];
  const [mList, mData] = [await open("list", { attempts: mixed }), await open("data", { attempts: mixed, log: logs })];
  eq("only this organisation's rows show", [shown(mList.html, "preview-row"), shown(mData.html, "deletion-row"), shown(mData.html, "kept-row")], [[id(1001)], [id(3001)], []]);
  eq("another organisation's preview has no page", (await open("one", { attempts: mixed }, {}, id(1002))).to, "not found");
  // The fourth is another attempt's, in the same organisation.
  const STATEMENTS = [1, 2, 3, 4].map((n) => ({
    id: id(6000 + n), attempt_id: n === 4 ? id(1002) : id(1001), course_attempts: { organization_id: ORG }, answer: n > 1,
    raw: { object: { id: `q${n}`, definition: { interactionType: "choice", name: { en: `Question ${n}` } } }, result: { response: "b", success: n === 2 } },
  }));
  const mOne = await open("one", { statements: STATEMENTS, webhook: true });
  const all = [...mList.reads, ...mData.reads, ...mOne.reads];
  const named = (r: Req) => [r.query.get("organization_id"), r.query.get("course_attempts.organization_id")].includes(`eq.${ORG}`);
  eq("every read of the three pages names it", [all.length >= 10, all.filter((r) => !named(r)).map((r) => r.table)], [true, []]);
  eq("…and is made with the service role, after the role check", all.every((r) => r.service), true);

  console.log("\n(c) earlier staff attempts are kept");
  const KEPT = attempt(5, { preview_kind: "legacy_role", user_id: ME, course: MUST_PASS, score: 0.37 });
  const staff = [attempt(1), KEPT];
  const kept = await open("data", { attempts: staff });
  const section = kept.html.slice(kept.html.indexOf('data-testid="kept-attempts"'));
  eq("listed with the course, the person and the date, and the sentence", [shown(section, "kept-row"), section.includes("Course Bravo"), section.includes("me@example.test"), section.includes("2026-12-06 10:00 UTC"), section.includes("These are kept and cannot be deleted.")], [[id(1005)], true, true, true, true]);
  eq("…no score, no button, no link", [section.includes("37"), count(section, "<button"), count(section, "<a ")], [false, 0, 0]);
  eq("…in no selection: not its person, not its course, not in the total", [count(kept.html.slice(0, kept.html.indexOf('data-testid="kept-attempts"')), "Course Bravo"), kept.html.includes("(you)"), kept.html.includes("has 1 preview.")], [0, false, true]);
  eq("…not among the previews", shown((await open("list", { attempts: staff })).html, "preview-row"), [id(1001)]);
  eq("…and with no page of its own", (await open("one", { attempts: staff }, {}, id(1005))).to, "not found");
  eq("none kept: no empty place for them", (await open("data")).html.includes("Kept earlier"), false);

  const told = await open("data", { log: [deletion(1, { actor_user_id: ME, scope: { user_id: TESTER }, run_ids: [id(5001)], excluded: [{ attempt_id: id(4009), tables: ["xp_events"] }] })] });
  const deletedRow = /data-testid="deletion-row".*?<\/tr>/.exec(told.html)?.[0] ?? "";
  eq("the history: who deleted, and whose previews", [...deletedRow.matchAll(/<td[^>]*>(.*?)<\/td>/g)].slice(1, 3).map((c) => c[1]), ["me@example.test", "All previews by tester@example.test"]);
  const files = built.filter((el) => el.props.label === "Download ids").map((el) => [el.props.header, el.props.rows]);
  eq("…\"Download ids\" holds what was deleted, and none that was kept for review", [files, deletedRow.includes("1 kept for review")], [[[["kind", "id"], [["preview", id(4001)], ["preview", id(4002)], ["test run", id(5001)]]]], true]);

  console.log("\n(d) a failed read, and a database without 0107");
  const EMPTY = /No previews|Nothing was deleted yet|has no preview data|No answers are stored/;
  for (const which of ["list", "one", "data"] as const) {
    const [without, failed] = [await open(which, { no0107: true }), await open(which, { failing: ["course_attempts"] })];
    eq(`"${which}" without 0107: not available yet, not empty`, [without.html.includes("Not available yet"), EMPTY.test(without.html), count(without.html, DELETE_ONE) + count(without.html, CHOICES)], [true, false, 0]);
    const says = failed.html.includes("could not be read. Refresh the page to try again.");
    eq(`"${which}" when the previews cannot be read: says so, not empty`, [says, /No previews|has no preview data|Not available yet/.test(failed.html)], [true, false]);
  }
  const lost = await open("data", { failing: ["preview_purge_log"] });
  eq("the history cannot be read: says so, and the rest still shows", [lost.html.includes("The deletion history could not be read"), lost.html.includes("Nothing was deleted yet"), count(lost.html, CHOICES)], [true, false, 1]);
  const both = await open("data", { failing: ["course_attempts"] });
  eq("the kept attempts cannot be read: says so", both.html.includes("The earlier staff attempts could not be read"), true);
  eq("a preview's statements cannot be read: says so, not \"no answers\"", ((h) => [h.includes("This preview could not be read"), EMPTY.test(h)])((await open("one", { failing: ["xapi_statements"] })).html), [true, false]);
  const nameless = await open("data", { failing: ["profiles"], log: history });
  eq("names that cannot be read are not \"former members\"", [nameless.html.includes("Former member"), nameless.html.includes("Name not read")], [false, true]);
  eq("a person whose account is gone is", (await open("data", { log: history })).html.includes("Former member"), true);
  eq("no preview at all: the empty words, and no selections", ((a, b) => [a.html.includes("No previews"), b.html.includes("has no preview data"), count(b.html, CHOICES)])(await open("list", { attempts: [] }), await open("data", { attempts: [] })), [true, true, 0]);

  console.log("\n(e) each preview on its own, under the course's rule");
  const failedRow = { status: "failed", success_status: "failed", score: 0.2 };
  const openRow = { status: "in_progress", completion_status: "in_progress", success_status: "unknown", score: null, completed_at: null };
  const judged = await open("list", {
    attempts: [
      attempt(1, { ...failedRow, course: MUST_PASS }), attempt(2, { course: MUST_PASS }), attempt(3, { ...failedRow }), attempt(4, openRow), attempt(5, { ...openRow, status: "abandoned" }),
    ],
  });
  const cells = [...judged.html.matchAll(/data-testid="preview-row".*?<\/tr>/g)].map((m) => [...m[0].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((c) => c[1].replace(/<[^>]+>/g, "")).slice(4, 9));
  eq("status, result, score, time, rule (newest first)", cells, [
    ["Closed", "-", "-", "-", "-"], ["In progress", "-", "-", "-", "-"], ["Completed", "Failed", "20%", "5m 0s", "Yes"],
    ["Completed", "Passed", "90%", "5m 0s", "Yes"], ["Completed", "Failed", "20%", "5m 0s", "No, a pass is needed"],
  ]);
  eq("every row carries the mark", count(judged.html, ">Preview</span>"), 5);
  eq("the preview's page: its answers, and how much is stored", [mOne.html.includes("Question 2"), count(mOne.html, ">Correct</td>"), /Answers stored<\/dt><dd[^>]*>2</.test(mOne.html), /Statements stored<\/dt><dd[^>]*>3</.test(mOne.html)], [true, 1, true, true]);
  eq("…and no other attempt's: not its answers, not in the counts", [mOne.html.includes("Question 3"), mOne.html.includes("Question 4")], [true, false]);
  eq("the time is named for what it is", [count(judged.html, "Start to end"), /Start to end<\/dt><dd[^>]*>5m 0s</.test(mOne.html)], [1, true]);
  const scorm = attempt(1, { cmi_data: { "cmi.interactions.0.id": "scorm-q", "cmi.interactions.0.type": "choice", "cmi.interactions.0.result": "correct" } });
  (scorm.course_versions as Row).manifest_type = "scorm12";
  eq("…a SCORM course's from its own record", ((r) => [r.html.includes("scorm-q"), r.html.includes("Statements stored"), r.reads.map((x) => x.table)])(await open("one", { attempts: [scorm] })), [true, false, ["course_attempts", "org_integration_settings"]]);
  eq("what a completion would do: the CRM line follows the setting", [mOne.html.includes("one completion message."), (await open("one")).html.includes("no message, as the CRM connection is not set up."), (await open("one", { failing: ["org_integration_settings"] })).html.includes("the setting could not be read.")], [true, true, true]);
  eq("…the email line names its condition", mOne.html.includes("Email: the course completion message, if this organisation has its email set up."), true);
  eq("…and is not shown for a preview that is still open", (await open("one", { attempts: [attempt(1, openRow)] })).html.includes("completion would do"), false);
  eq("one tester, one course: the address filters the list", [
    shown((await open("list", {}, { tester: ME })).html, "preview-row"), shown((await open("list", { attempts: [attempt(1), attempt(2, { course: MUST_PASS })] }, { course: MUST_PASS })).html, "preview-row"),
  ], [[id(1002)], [id(1002)]]);

  console.log("\n(f) the delete buttons, pressed");
  const two = { attempts: [attempt(1), attempt(2, { user_id: ME, course: MUST_PASS })] };
  /** Presses a button of the last render, and answers what it sent. */
  const press = async (button: El | undefined) => {
    sent = [];
    await (button?.props.onClick as (() => unknown) | undefined)?.();
    return sent.map((s) => [s.method, s.type, s.body]);
  };
  const asks = (scope: Row) => [["POST", "application/json", { orgSlug: "acme", dry_run: true, scope }]];
  await open("data", two);
  // The button beside these words: the smallest box that holds both has one button.
  const beside = (words: string) =>
    built
      .filter((el) => el.type === "div" && within(el).some((e) => e.props.children === words))
      .map((el) => within(el).filter((e) => e.type === "button"))
      .find((buttons) => buttons.length === 1)?.[0];
  eq("one tester's previews: that tester", await press(beside("One tester's previews")), asks({ user_id: ME }));
  eq("one course's previews: that course", await press(beside("One course's previews")), asks({ course_id: COURSE }));
  eq("all preview data: the organisation", await press(beside("All preview data of this organisation")), asks({ organization: true }));
  await open("list", two);
  const ones = built.filter((el) => el.props["data-testid"] === "preview-delete-one");
  eq("a row's Delete: that preview", [await press(ones[0]), await press(ones[1])], [asks({ attempt_id: id(1002) }), asks({ attempt_id: id(1001) })]);

  console.log("\n(g) the calls of one render");
  const many = Array.from({ length: 1200 }, (_, i) => attempt(i, { user_id: id(7000 + i), course: id(9000 + i) }));
  const staffMany = Array.from({ length: 60 }, (_, i) => attempt(2000 + i, { preview_kind: "legacy_role", user_id: id(20000 + i) }));
  const logMany = Array.from({ length: 30 }, (_, i) => deletion(i, { actor_user_id: id(30000 + i), scope: i % 2 ? { user_id: id(40000 + i) } : { course_id: COURSE } }));
  const big = { attempts: [...many, ...staffMany], log: logMany, webhook: true, statements: STATEMENTS, viewing: true };
  const guard = (await open("list", { role: "user", viewing: false })).calls;
  eq("the page guard's own", guard, 4);
  const first = await open("list", big);
  eq("the list shows one page of 25", [shown(first.html, "preview-row").length, first.html.includes("Page 1 of 48")], [25, true]);
  const pastEnd = await open("list", { ...big, attempts: many.slice(0, 30), viewing: false }, { page: "9" });
  eq("a page that no longer exists shows the first", [shown(pastEnd.html, "preview-row").length, pastEnd.html.includes("Page 1 of 2"), pastEnd.calls - guard], [25, true, 3]);
  const most = await open("data", { ...big, viewing: false }, { history: "99", kept: "99" });
  eq("the delete page, 1,200 testers, both lists past their end: no more than it states", [most.calls - guard, shown(most.html, "deletion-row").length, shown(most.html, "kept-row").length], [14, 10, 25]);
  eq("…it says that the lists are not complete", most.html.includes("The two lists come from the newest previews only."), true);
  eq("one preview", (await open("one", { statements: STATEMENTS, webhook: true })).calls - guard, 5);
  const ended = await open("data", { ...big, session: "ended" }, { history: "99", kept: "99" });
  eq("the cookie of an ended view-only session: two calls more in the guard, two in the delete check", [ended.calls - most.calls, count(ended.html, CHOICES)], [4, 1]);
  // 37 = 50 less the 13 of sign-in and the layout.
  eq("every page stays far under what is left of the 50", [first.calls, most.calls, ended.calls].every((n) => n <= 37), true);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
