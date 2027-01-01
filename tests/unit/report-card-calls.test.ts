/**
 * The Report Card as it leaves the server: the steps a manager may not see
 * (ADR 0024, note of 2027-01-01, point 4), over the real pages with the
 * sign-in check stubbed and the props of the browser components printed.
 *
 * And its outbound calls (ADR 0024 step 49): one count for a run of
 * the refresh and for a page, kept where the calls leave, in the database
 * client's fetch. The real client runs against a small REST server in this
 * file, so every call is counted, the retried and the swallowed ones included.
 *
 * Run:  npx tsx tests/unit/report-card-calls.test.ts
 */
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { BATCH_CALLS, PAGE_CALLS, REPORT_CARD_CALLS, callsLeft, cardCalls, callsUpTo, limitedFetch } from "../../lib/manager/call-limit";
import { orgsNeedingCache, refreshOrgCache } from "../../lib/manager/cache";
import { computeLearnerInsights } from "../../lib/manager/insights";
import { loadManagerContext } from "../../lib/manager/access";
import { loadCoverage, scopeForManager } from "../../lib/manager/coverage";
import { hiddenStepsText, pathScore } from "../../lib/manager/derive";
import type { LearnerInsight } from "../../lib/manager/types";
import { WORKERS_SUBREQUEST_BUDGET } from "../../lib/integrations/webhook-hold";
import { TOO_LARGE, withinLimit } from "../../app/[org]/(learner)/team-performance/_components/within-limit";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) === JSON.stringify(want)) { pass++; console.log(`  ✓ ${n}`); }
  else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type World = { tables: Record<string, Row[]>; has0107: boolean };
type Sent = { method: string; table: string; body: unknown };

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://db.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
process.env.CRON_SECRET = "test-cron";
// tsx compiles the component's JSX to React.createElement.
(globalThis as { React?: unknown }).React = React;
// The pages: the viewer is BOSS, and a browser component prints the props it is sent.
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  const name = String(request);
  if (name === "@/lib/auth/require-org-access") return { requireOrgAccess: async () => ({ user: { id: BOSS }, org: { id: "org01", slug: "org01" }, role: "user", impersonation: null }) };
  const real = load.call(this, request, ...rest);
  if (!name.endsWith("/report-card-client")) return real;
  const printed = (label: string) => {
    const Printed = (props: Row) => React.createElement("script", { type: "application/json", "data-of": label }, JSON.stringify(props));
    return Printed;
  };
  return Object.fromEntries(Object.entries(real as Row).map(([k, v]) => [k, typeof v === "function" ? printed(k) : v]));
};

/* ---------------- the server ---------------- */
let world: World = { tables: {}, has0107: true };
let sent: Sent[] = [];
let lists = new Map<string, Row[]>();
/** A call the server refuses in its own way, by its number (from 1); 0: none. */
let platformLimit = 0;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? "GET").toUpperCase();
  const table = url.pathname.replace("/rest/v1/", "");
  if (platformLimit && sent.length + 1 >= platformLimit) throw new Error("Too many subrequests.");
  sent.push({ method, table, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
  const unknown = !world.has0107 && table === "course_attempts" ? /context_(?:key|kind)/.exec(url.search)?.[0] : undefined;
  if (unknown) return json({ code: "42703", message: `column course_attempts.${unknown} does not exist` }, 400);
  if (method === "POST" && !table.startsWith("rpc/")) return new Response(null, { status: 201 });
  if (method === "DELETE") return new Response(null, { status: 204 });
  // The rows a list asks for, filtered and in order, are worked out once for all of its pages.
  const list = new URL(url);
  list.searchParams.delete("offset");
  const ready = lists.get(list.href);
  let rows = ready ?? world.tables[table] ?? [];
  let offset = 0, limit = 1000;
  for (const [k, v] of url.searchParams) {
    if (k === "offset") offset = Number(v);
    else if (k === "limit") limit = Number(v);
    else if (ready || ["select", "order", "or"].includes(k)) continue;
    else if (v.startsWith("eq.")) rows = rows.filter((r) => !(k in r) || String(r[k]) === v.slice(3));
    else if (v.startsWith("gt.")) rows = rows.filter((r) => !(k in r) || String(r[k]) > v.slice(3));
    else if (v.startsWith("in.(")) { const set = new Set(v.slice(4, -1).split(",").map((x) => x.replace(/^"|"$/g, ""))); rows = rows.filter((r) => !(k in r) || set.has(String(r[k]))); }
  }
  const by = (url.searchParams.get("order") ?? "").split(",").map((x) => x.split(".")[0]).filter(Boolean);
  const text = (r: Row) => by.map((k) => (typeof r[k] === "number" ? String(r[k]).padStart(9, "0") : String(r[k] ?? ""))).join("|");
  if (by.length && !ready) rows = rows.map((r) => [text(r), r] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([, r]) => r);
  lists.set(list.href, rows);
  const total = rows.length;
  return json(rows.slice(offset, offset + Math.min(limit, 1000)), 200, { "content-range": `0-0/${total}` });
}) as typeof fetch;

/* ---------------- the world: 5 courses, 2 paths of 2 steps, a team, a dynamic group, n learners ---------------- */
const AT = "2026-10-01T00:00:00.000Z";
const uid = (i: number) => `u${String(i).padStart(4, "0")}`;
function worldOf(n: number, over: { has0107?: boolean; courses?: number; steps?: number; orgs?: number; paths?: number; attempts?: number } = {}): World {
  const orgs = Array.from({ length: over.orgs ?? 1 }, (_, i) => `org${String(i + 1).padStart(2, "0")}`);
  const courses = Array.from({ length: over.courses ?? 5 }, (_, i) => `c${i + 1}`);
  const perPath = over.steps ?? 2;
  const t: Record<string, Row[]> = {
    organizations: orgs.map((id) => ({ id, slug: id, enforce_content_mapping: false })),
    organization_members: [], profiles: [], course_attempts: [], v_path_enrollment_terms: [], v_path_step_status: [], learning_path_completions: [],
    courses: courses.map((id) => ({ id, title: id, is_active: true })), course_versions: courses.map((id) => ({ id: `v-${id}`, course_id: id, unit_count: null })),
    learning_paths: [], learning_path_courses: [], learning_path_assignments: [], course_assignments: [],
    org_groups: [], org_group_members: [], team_members: [],
  };
  for (const org of orgs) {
    const member = (u: string) => `${org}-${u}`;
    const paths = Array.from({ length: over.paths ?? 2 }, (_, i) => i + 1).map((p) => `${org}-p${p}`);
    t.organization_members.push({ organization_id: org, user_id: `${org}-boss`, status: "active", line_manager_id: null, indirect_manager_id: null, l3_manager_id: null, business_vertical: "V1" });
    t.learning_paths.push(...paths.map((id) => ({ organization_id: org, id, name: id, is_active: true })));
    for (const p of paths) for (let s = 0; s < perPath; s++) t.learning_path_courses.push({ path_id: p, course_id: courses[s % courses.length], step_number: s + 1, release_at: null });
    const row = (over: Row): Row => ({ organization_id: org, user_id: null, team_id: null, group_id: null, due_at: null, release_at: null, assigned_at: AT, ...over });
    t.course_assignments.push(row({ course_id: "c1", assignee_type: "org" }), row({ course_id: "c2", assignee_type: "team", team_id: `${org}-t` }), row({ course_id: "c3", assignee_type: "group", group_id: `${org}-g` }));
    t.learning_path_assignments.push(...paths.map((p) => row({ path_id: p, assignee_type: "org" })));
    t.org_groups.push({ id: `${org}-g`, organization_id: org, name: "G", group_type: "dynamic", rules: { verticals: ["V1"] }, is_active: true });
    for (let i = 1; i <= n; i++) {
      const u = member(uid(i));
      t.organization_members.push({ organization_id: org, user_id: u, status: "active", line_manager_id: `${org}-boss`, indirect_manager_id: null, l3_manager_id: null, business_vertical: "V1", l3: true });
      t.profiles.push({ id: u, first_name: u, last_name: null, email: null, avatar_url: null });
      t.team_members.push({ team_id: `${org}-t`, user_id: u });
      for (let a = 0; a < (over.attempts ?? 1); a++) t.course_attempts.push({
        organization_id: org, id: `${u}-a${a}`, user_id: u, course_version_id: "v-c1", context_kind: "individual", context_key: "individual", status: "completed", completion_status: "completed",
        success_status: "passed", score: 0.9, started_at: AT, completed_at: AT, last_activity_at: AT, progress_pct: 100, is_revision: false,
      });
      for (const p of paths) {
        t.v_path_enrollment_terms.push({ organization_id: org, user_id: u, path_id: p, enrolled_at: AT, due_at: null });
        for (let s = 0; s < Math.min(perPath, courses.length); s++) t.v_path_step_status.push({ organization_id: org, user_id: u, path_id: p, course_id: courses[s], step_number: s + 1, done: true, failed: false, retake_live: false, latest_result: "passed", latest_score: 0.8, official_attempt_id: null });
      }
    }
  }
  return { tables: t, has0107: over.has0107 ?? true };
}
const members = (w: World, org = "org01") => w.tables.organization_members.filter((m) => m.organization_id === org && m.line_manager_id).map((m) => m.user_id as string);

/** Runs `fn` with a client that counts on `limit` calls. */
async function counted<T>(w: World, limit: number, fn: (svc: SupabaseClient, calls: ReturnType<typeof callsUpTo>) => Promise<T>) {
  world = w;
  sent = [];
  lists = new Map();
  const calls = callsUpTo(limit);
  const svc = createClient("http://db.test", "test-key", { auth: { persistSession: false }, global: { fetch: limitedFetch(calls) } });
  const lines: string[] = [];
  const warn = console.warn;
  console.warn = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
  try {
    return { value: await fn(svc, calls), calls, sent: sent.length, lines };
  } finally {
    console.warn = warn;
  }
}
const written = () => sent.filter((s) => s.method === "POST" && s.table === "report_card_cache").map((s) => (s.body as Row[]).length);

/* ---------------- a step whose course the manager may not see (ADR 0024, note of 2027-01-01, point 4) ---------------- */

const BOSS = "org01-boss";
/**
 * Four learners on the path "Path One" of three steps: the course
 * "hidden-course" ("Hidden Title"), which the mapping gives to another
 * vertical than the manager's, c2 ("Beta") and c3 ("Gamma"). In it
 *   u1  failed the hidden step with 43 on 17 September, nothing else;
 *   u2  failed the hidden step with 43 and Beta with 61;
 *   u3  failed Beta with 61, passed the hidden step with 43 first time;
 *   u4  completed the path: 43, 70, 70.
 * u1 and u2 are led by m1, u3 and u4 by m2. `as`: where the viewer stands above them.
 */
function hiddenWorld(as: "l1" | "l2" | "l3", mapped = true): World {
  const HID = "2026-09-17T08:00:00.000Z";
  const org = "org01", people = ["u1", "u2", "u3", "u4"], courses = ["hidden-course", "c2", "c3"];
  const lead = (u: string) => (as === "l1" ? BOSS : u === "u1" || u === "u2" ? "m1" : "m2");
  const member = (user_id: string, over: Row = {}): Row => ({ organization_id: org, user_id, status: "active", designation: null, city: null, branch: null, department: null, date_of_joining: null, line_manager_id: null, indirect_manager_id: null, l3_manager_id: null, business_vertical: "V1", ...over });
  const RESULT: Record<string, Array<["failed" | "passed", number] | null>> = {
    u1: [["failed", 0.43], null, null], u2: [["failed", 0.43], ["failed", 0.61], null], u3: [["passed", 0.43], ["failed", 0.61], null], u4: [["passed", 0.43], ["passed", 0.7], ["passed", 0.7]],
  };
  const t: Record<string, Row[]> = {
    organizations: [{ id: org, slug: org, enforce_content_mapping: false }],
    organization_members: [member(BOSS), ...(as === "l1" ? [] : ["m1", "m2"].map((m) => member(m, { line_manager_id: as === "l2" ? BOSS : "m9", l3_manager_id: as === "l3" ? BOSS : null }))),
      ...people.map((u) => member(u, { line_manager_id: lead(u), ...(as === "l1" ? {} : { indirect_manager_id: as === "l2" ? BOSS : "m9", l3_manager_id: as === "l3" ? BOSS : null }) }))],
    profiles: [BOSS, "m1", "m2", ...people].map((id) => ({ id, first_name: id, last_name: null, email: null, avatar_url: null })),
    courses: [{ id: "hidden-course", title: "Hidden Title", is_active: true }, { id: "c2", title: "Beta", is_active: true }, { id: "c3", title: "Gamma", is_active: true }],
    course_versions: courses.map((id) => ({ id: `v-${id}`, course_id: id, unit_count: null })),
    learning_paths: [{ organization_id: org, id: "p1", name: "Path One", is_active: true }],
    learning_path_courses: courses.map((course_id, i) => ({ path_id: "p1", course_id, step_number: i + 1, release_at: null })),
    learning_path_assignments: people.map((user_id) => ({ organization_id: org, path_id: "p1", assignee_type: "user", user_id, team_id: null, group_id: null, due_at: "2026-12-24T00:00:00.000Z", assigned_at: AT })),
    course_assignments: [], course_attempts: [], v_path_step_status: [],
    v_path_enrollment_terms: people.map((user_id) => ({ organization_id: org, user_id, path_id: "p1", enrolled_at: AT, due_at: "2026-12-24T00:00:00.000Z" })),
    learning_path_completions: [{ organization_id: org, user_id: "u4", path_id: "p1", completed_at: AT }],
    content_scopes: mapped ? [{ organization_id: org, content_type: "course", content_id: "hidden-course", vertical: "V2", department: null }] : [],
  };
  // Everybody was last active in a journey, so "last active" is not the hidden step's date.
  for (const u of people) t.course_attempts.push({
    organization_id: org, id: `${u}-j`, user_id: u, course_version_id: "v-c3", context_kind: "journey", context_key: "journey:j1:1", learning_path_id: null, status: "completed", completion_status: "completed",
    success_status: "passed", score: 1, started_at: AT, completed_at: AT, last_activity_at: AT, progress_pct: 100, is_revision: false,
  });
  for (const u of people) RESULT[u].forEach((r, i) => {
    if (!r) return;
    const at = i === 0 ? HID : AT, id = `${u}-${i}`;
    t.course_attempts.push({
      organization_id: org, id, user_id: u, course_version_id: `v-${courses[i]}`, context_kind: "path", context_key: "path:p1", learning_path_id: "p1", status: "completed", completion_status: "completed",
      success_status: r[0], score: r[1], started_at: at, completed_at: at, last_activity_at: at, progress_pct: 100, is_revision: false,
    });
    t.v_path_step_status.push({ organization_id: org, user_id: u, path_id: "p1", course_id: courses[i], step_number: i + 1, done: r[0] === "passed", failed: r[0] === "failed", retake_live: false, latest_result: r[0], latest_score: r[1], official_attempt_id: id });
  });
  return { tables: t, has0107: true };
}
/** What the hidden step would tell: its title, its course, its score, its date. */
const TELLS = /Hidden Title|hidden-course|\b43\b|2026-09-17|17 Sep/;

async function hiddenStepCases() {
  console.log("\nA step whose course the manager may not see");
  const coverage = { pairs: [{ vertical: "V1", department: null }], hasVertical: true, enforce: false, label: "V1" };
  const people = ["u1", "u2", "u3", "u4"];
  const scopedOf = (mapped: boolean, content = "") => counted(hiddenWorld("l1", mapped), Infinity, async (svc) => {
    const raw = await computeLearnerInsights(svc, { orgId: "org01", orgSlug: "o", userIds: people, periodDays: null, content });
    return { raw, scoped: await scopeForManager(svc, { orgId: "org01", viewerId: BOSS, learners: raw.learners, catalog: raw.catalog, periodDays: null, nowMs: Date.now(), coverage }) };
  });
  const { raw, scoped } = (await scopedOf(true)).value;
  const all = (await scopedOf(false)).value.scoped;
  const figures = (l: LearnerInsight) => [l.avgScore, l.assessmentsWithResult, l.passedFirstTime, l.passedFirstTimeInPeriod];
  const own = (l: LearnerInsight) => l.paths.map((p) => [p.status, p.stepsDone, p.stepsTotal, p.dueAt?.slice(0, 10), p.overdue, p.completed]);
  const failedFlag = (l: LearnerInsight) => l.flags.filter((f) => f.kind === "failed").map((f) => f.detail);
  eq("the learners' card, as it is stored, keeps every step", raw.learners.map((l) => l.paths[0].steps?.map((s) => s.title)), people.map(() => ["Hidden Title", "Beta", "Gamma"]));
  eq("control: nobody hides it: all four tell it", all.learners.map((l) => TELLS.test(JSON.stringify(l))), [true, true, true, true]);
  eq("read for this manager: no title, course, score or date of it in any learner, nor in the catalog", [scoped.learners.filter((l) => TELLS.test(JSON.stringify({ ...l, paths: l.paths.map((p) => ({ ...p, lastActivity: null })) }))).length, TELLS.test(JSON.stringify(scoped.catalog))], [0, false]);
  eq("its score and first-time pass leave the averages and the counts", [all.learners.map(figures), scoped.learners.map(figures)],
    [[[43, 1, 0, 0], [52, 2, 0, 0], [52, 2, 1, 1], [61, 3, 3, 3]], [[null, 0, 0, 0], [61, 1, 0, 0], [61, 1, 0, 0], [70, 2, 2, 2]]]);
  eq("the path's own figures stay", scoped.learners.map(own), all.learners.map(own));
  eq("…and are these", scoped.learners.map(own), [["failed", 0], ["failed", 0], ["failed", 1], ["completed", 3]].map(([s, d]) => [[s, d, 3, "2026-12-24", s !== "completed", s === "completed"]]));
  eq("the path is still an item, completed or not", scoped.learners.map((l) => [l.assigned, l.completed]), [[1, 0], [1, 0], [1, 0], [1, 1]]);
  eq("that path's mean is not shown; the others' is", [scoped.learners.map((l) => pathScore(l.paths[0])), all.learners.map((l) => pathScore(l.paths[0]))], [[null, null, null, null], [43, 52, 52, 61]]);
  eq("the failed flag: only hidden, hidden and visible, only visible", scoped.learners.slice(0, 3).map(failedFlag),
    [["Path One · failed a step not shown to you"], ["Path One · failed: Beta and a step not shown to you"], ["Path One · failed: Beta"]]);
  eq("the line's words, one step and more", [hiddenStepsText(scoped.learners[0].paths[0]), hiddenStepsText({ hiddenSteps: 2 }), hiddenStepsText({})], ["1 step of this path is not shown to you.", "2 steps of this path are not shown to you.", null]);
  eq("no whole line is hidden, and the count says so", [...scoped.hiddenByUser.values()], []);
  eq("under the path's lens the same", (await scopedOf(true, "path:p1")).value.scoped.learners.map((l) => [l.avgScore, l.paths[0].steps?.map((s) => s.title)]), [[null, ["Beta", "Gamma"]], [61, ["Beta", "Gamma"]], [61, ["Beta", "Gamma"]], [70, ["Beta", "Gamma"]]]);
  {
    // A switched-off course is in no catalog: the step alone must bring its mapping in.
    const w = hiddenWorld("l1");
    w.tables.courses = w.tables.courses.map((c) => (c.id === "hidden-course" ? { ...c, is_active: false } : c));
    // In any order, so that the steps after it can still be started and the path stays an item.
    w.tables.learning_paths = w.tables.learning_paths.map((p) => ({ ...p, sequence_mode: "random" }));
    const r = await counted(w, Infinity, async (svc) => {
      const again = await computeLearnerInsights(svc, { orgId: "org01", orgSlug: "o", userIds: people, periodDays: null });
      return (await scopeForManager(svc, { orgId: "org01", viewerId: BOSS, learners: again.learners, catalog: again.catalog, periodDays: null, nowMs: Date.now(), coverage })).learners;
    });
    eq("the mapping of a step's course is read also when the course is in no catalog", r.value.map((l) => [l.paths[0].hiddenSteps, l.avgScore]), [[1, null], [1, 61], [1, 61], [1, 70]]);
  }

  console.log("\n…and what each page sends: its markup, and the props of its browser components");
  const params = (o: Row) => Promise.resolve({ org: "org01", ...o }) as never;
  const query = (o: Row) => Promise.resolve(o) as never;
  const D = "../../app/[org]/(learner)/team-performance/";
  type Page = { default: (p: { params: never; searchParams: never }) => Promise<React.ReactElement> };
  const person: Page = await import(`${D}[userId]/page`);
  const pages: Array<[string, "l1" | "l2" | "l3", Page, Row, Row]> = [
    ["the team page (L1)", "l1", await import(`${D}page`), {}, {}],
    ["the team page under the path's lens", "l1", await import(`${D}page`), {}, { content: "path:p1" }],
    ["the team page under the hidden course's lens", "l1", await import(`${D}page`), {}, { content: "course:hidden-course" }],
    ["the teams page (L2)", "l2", await import(`${D}page`), {}, {}],
    ["the organisation page (L3)", "l3", await import(`${D}page`), {}, {}],
    ["one team", "l2", await import(`${D}team/[managerId]/page`), { managerId: "m1" }, {}],
    ["two teams compared", "l2", await import(`${D}compare/page`), {}, { teams: "m1,m2" }],
    ...people.map((u): [string, "l1", Page, Row, Row] => [`the person's page, ${u}`, "l1", person, { userId: u }, {}]),
  ];
  for (const [name, as, mod, p, q] of pages) {
    const show = async (mapped: boolean) => (await counted(hiddenWorld(as, mapped), Infinity, async () => renderToStaticMarkup(await mod.default({ params: params(p), searchParams: query(q) })))).value;
    const html = await show(true);
    // The lens asked for stands in the address the viewer typed; the page ignores it.
    eq(`${name}: shown, and nothing of the hidden step`, [/Path One|u1|m1/.test(html), TELLS.exec(html)?.[0] ?? null], [true, null]);
    const open = await show(false);
    // The comparison names no step at all: its averages are what changes.
    const told = name === "two teams compared" ? open !== html : TELLS.test(open) || (/· average \d/.test(open) && !/· average \d/.test(html));
    eq("…control: with no mapping it tells it, or a figure made with it", told, true);
  }
  {
    const w = hiddenWorld("l1");
    const html = (await counted(w, Infinity, async () => renderToStaticMarkup(await person.default({ params: params({ userId: "u2" }), searchParams: query({}) })))).value;
    eq("the person's page says the words, and no mean of the path", [html.includes("1 step of this path is not shown to you."), html.includes("failed: Beta and a step not shown to you"), html.includes("· average"), html.includes("0/3 steps")], [true, true, false, true]);
  }
  {
    // What one person's page says of a learner, with the world changed a little.
    const of = async (userId: string, change: (t: Record<string, Row[]>) => void = () => {}) => {
      const w = hiddenWorld("l1", false);
      change(w.tables);
      return (await counted(w, Infinity, async () => renderToStaticMarkup(await person.default({ params: params({ userId }), searchParams: query({}) })))).value;
    };
    const NOTHING = "Nothing is flagged";
    const late = (due_at: string | null, at = new Date().toISOString()) => (t: Record<string, Row[]>) => {
      for (const r of [...t.v_path_enrollment_terms, ...t.learning_path_assignments]) Object.assign(r, { due_at, ...("enrolled_at" in r ? { enrolled_at: at } : { assigned_at: at }) });
      for (const a of t.course_attempts) if (a.context_kind === "journey") a.last_activity_at = new Date().toISOString();
    };
    const failed = await of("u2", late(null));
    eq("only a failed path is flagged: the page names it and never says that nothing is flagged",
      [failed.includes(NOTHING), failed.includes("Flagged: Path One · failed: Hidden Title, Beta. There is no suggested action for this; you can raise a support ticket.")], [false, true]);
    eq("the failed figure counts the failed steps of a path", [/2 failed · 0 passed/.test(failed), /0 failed · 3 passed/.test(await of("u4"))], [true, true]);
    const shut = await of("u1", (t) => { late(null)(t); for (const c of t.courses) if (c.id === "hidden-course") c.is_active = false; });
    eq("…also when that step's course was switched off since, and the path is no item any more", [/1 failed · 0 passed/.test(shut), shut.includes("No step is open now."), shut.includes("0 of 0 assigned")], [true, true, true]);
    const idle = await of("u4", (t) => { for (const a of t.course_attempts) a.last_activity_at = a.started_at = a.completed_at = "2026-01-01T00:00:00.000Z"; });
    eq("only inactivity is flagged: the same", [idle.includes(NOTHING), /Flagged: no activity for \d+ days\. There is no suggested action/.test(idle)], [false, true]);
    eq("nothing flagged: the sentence as it was", (await of("u4", late(null))).includes(NOTHING), true);
    const ahead = (t: Record<string, Row[]>) => { for (const s of t.learning_path_courses) if (s.course_id !== "hidden-course") s.release_at = "2099-01-01T00:00:00.000Z"; late("2026-10-02T00:00:00.000Z")(t); };
    const told = async (change: (t: Record<string, Row[]>) => void) => { const h = await of("u3", change); return [/No step is open (?:yet|now)\.|Every step is done\./.exec(h)?.[0] ?? null, h.includes("· overdue")]; };
    eq("a path the learner cannot go on with says why: a step still ahead (overdue stays), no step at all (and nothing of overdue)",
      [await told(ahead), await told((t) => { ahead(t); t.learning_path_courses = []; t.v_path_step_status = []; }), await told(late("2026-10-02T00:00:00.000Z"))],
      [["No step is open now.", true], ["No step is open yet.", false], [null, true]]);
    const off = (t: Record<string, Row[]>) => { t.learning_paths[0].is_active = false; };
    eq("a switched-off path carries the mark, an active one none", [/Path One<span[^>]*>Inactive</.test(await of("u4", off)), (await of("u4")).includes(">Inactive<")], [true, false]);
  }
  {
    // The stored card keeps the step; the page over the stored cards does not show it.
    const w = hiddenWorld("l3");
    const r = await counted(w, Infinity, (svc) => refreshOrgCache(svc, { id: "org01", slug: "o" }));
    const stored = sent.find((s) => s.method === "POST" && s.table === "report_card_cache")!.body as Row[];
    w.tables.report_card_cache = stored;
    const shown = await counted(w, Infinity, async () => renderToStaticMarkup(await pages[4][2].default({ params: params({}), searchParams: query({}) })));
    eq("the organisation page over the stored cards: read from them, every step stored, none told",
      [r.value.old_cards, TELLS.test(JSON.stringify(stored)), sent.some((s) => s.table === "course_attempts" && s.method === "GET"), TELLS.exec(shown.value)?.[0] ?? null], [0, true, false, null]);
  }
  eq("every page gives a card to the mapping rule before anything else has it", ["page.tsx", "compare/page.tsx", "[userId]/page.tsx", "team/[managerId]/page.tsx"].map((f) => {
    const src = fs.readFileSync(path.join(process.cwd(), "app/[org]/(learner)/team-performance", f), "utf8").replace(/scopeForManager\(svc, \{[^}]*\}\)/g, "");
    return /\b(raw|loaded|again)\.(learners|catalog)\b/.test(src);
  }), [false, false, false, false]);
}

async function main() {
  await hiddenStepCases();
  console.log("\nThe limit at the client's fetch");
  eq("the run 44, a batch 34, a page 37", [REPORT_CARD_CALLS, BATCH_CALLS, PAGE_CALLS], [44, 34, 37]);
  eq("…which follow from the one budget the plan change sets, and no number of their own stands beside it",
    [WORKERS_SUBREQUEST_BUDGET, { run: REPORT_CARD_CALLS, page: PAGE_CALLS }, /export const \{ run: REPORT_CARD_CALLS, page: PAGE_CALLS \} = cardCalls\(WORKERS_SUBREQUEST_BUDGET\);/.test(fs.readFileSync("lib/manager/call-limit.ts", "utf8"))],
    [50, cardCalls(WORKERS_SUBREQUEST_BUDGET), true]);
  eq("on the paid plan four fifths of it, sign-in and layout within", [cardCalls(1_000), cardCalls(10_000)], [{ run: 800, page: 787 }, { run: 8_000, page: 7_987 }]);
  {
    const r = await counted(worldOf(1), 2, async (svc, calls) => {
      const answers = [];
      for (let i = 0; i < 4; i++) answers.push(await svc.from("courses").select("id").limit(1));
      return { errors: answers.map((a) => a.error?.code ?? null), left: callsLeft(calls) };
    });
    eq("two calls, then an error at once and no call; it stays refused", [r.value, r.sent, r.calls.refused], [{ errors: [null, null, "CALL_LIMIT", "CALL_LIMIT"], left: 0 }, 2, true]);
  }
  {
    platformLimit = 2;
    const r = await counted(worldOf(1), 44, async (svc) => [(await svc.from("courses").select("id")).error?.code ?? null, (await svc.from("courses").select("title")).error?.code ?? null]);
    platformLimit = 0;
    eq("the platform's own refusal is the same answer", [r.value, r.calls.refused], [[null, "CALL_LIMIT"], true]);
  }
  {
    world = worldOf(1);
    const calls = callsUpTo(5);
    const f = limitedFetch(calls, { page: true });
    const u = "http://db.test/rest/v1/courses";
    await f(u); await f(u); await f(u, { signal: new AbortController().signal }); await f(u, { method: "POST", body: "[]" }); await f(u, { method: "POST", body: "[]" });
    eq("in a page an identical GET is one call; one with a signal and a write are their own", calls.made, 4);
  }

  console.log("\nCalls, by the real client (5 courses, 2 paths, 1 team, 1 dynamic group)");
  const card = async (n: number, has0107: boolean) => (await counted(worldOf(n, { has0107 }), Infinity, (svc) => computeLearnerInsights(svc, { orgId: "org01", orgSlug: "o", userIds: members(world), periodDays: 30 }))).sent;
  for (const [n, want] of CARD_CALLS) eq(`the card of ${n} learners, with 0107 and without`, [await card(n, true), await card(n, false)], want);
  const page = (svc: SupabaseClient, n: number) => (async () => {
    // What the team page reads, in its order.
    const ctx = await loadManagerContext(svc, "org01", "org01-boss");
    await svc.from("profiles").select("first_name").eq("id", "org01-boss").maybeSingle();
    const coverage = await loadCoverage(svc, "org01", "org01-boss");
    const raw = await computeLearnerInsights(svc, { orgId: "org01", orgSlug: "o", userIds: ctx.directIds, periodDays: 30 });
    await scopeForManager(svc, { orgId: "org01", viewerId: "org01-boss", learners: raw.learners, catalog: raw.catalog, periodDays: 30, nowMs: Date.now(), coverage });
    return raw.learners.length === n;
  })();
  for (const [n, want] of PAGE_READS) {
    const reads = async (has0107: boolean) => { const r = await counted(worldOf(n, { has0107 }), Infinity, (svc) => page(svc, n)); return r.value && r.sent; };
    eq(`the team page's own reads for ${n} learners, with 0107 and without`, [await reads(true), await reads(false)], want);
  }

  console.log("\nA page that cannot fit says so");
  {
    const shown = async (limit: number, render: (svc: SupabaseClient) => Promise<React.ReactElement>) => {
      const r = await counted(worldOf(100), Infinity, async () => renderToStaticMarkup(await withinLimit(render, callsUpTo(limit))));
      return [r.value.includes(TOO_LARGE), r.value.includes("figures of"), r.lines.length];
    };
    const body = (soft: boolean) => async (svc: SupabaseClient) => {
      const a = await svc.from("courses").select("id");
      const b = await svc.from("learning_paths").select("id");
      if (b.error && !soft) throw new Error(b.error.message);
      return React.createElement("p", null, `figures of ${(a.data ?? []).length + (b.data ?? []).length}`);
    };
    eq("with room: the page", await shown(2, body(true)), [false, true, 0]);
    eq("a refused read that the page swallowed: the words, never its figures", await shown(1, body(true)), [true, false, 1]);
    eq("a refused read that threw: the words", await shown(1, body(false)), [true, false, 1]);
    eq("any other error is the page's own", await shown(9, async () => { throw new Error("broken"); }).catch((e: Error) => e.message), "broken");
    eq("the words", TOO_LARGE, "This team is too large to show on one page right now. Please tell your administrator.");
    const DIR = "app/[org]/(learner)/team-performance/";
    eq("every page of the card reads through withinLimit and makes no client of its own",
      ["page.tsx", "compare/page.tsx", "[userId]/page.tsx", "team/[managerId]/page.tsx"].map((f) => {
        const src = fs.readFileSync(path.join(process.cwd(), DIR, f), "utf8");
        return /return withinLimit\(\(svc\) => \w+\(props, svc\)\);/.test(src) && !/createServiceClient|createClient\(/.test(src);
      }), [true, true, true, true]);
  }

  console.log("\nThe refresh: one count for the run, a batch whole or not at all");
  const refresh = (w: World, limit: number) => counted(w, limit, (svc, calls) => refreshOrgCache(svc, { id: "org01", slug: "o" }, Infinity, calls));
  {
    const r = await refresh(worldOf(299), REPORT_CARD_CALLS);
    const c = r.value;
    eq("300 members on the free plan: one batch, all four periods in one write, then it stops", [c.batches, c.learners, c.pending, c.old_cards, c.stopped, c.over, written()], [1, 100, 200, 200, true, false, [400]]);
    eq("…within the limit", r.sent <= REPORT_CARD_CALLS, true);
    const paid = await refresh(worldOf(299), 900);
    eq("…and with 900 calls everybody", [paid.value.batches, paid.value.learners, paid.value.old_cards, paid.value.stopped, written()], [3, 300, 0, false, [400, 400, 400]]);
  }
  {
    // Every limit at which a batch may begin but not end: nothing is written and nothing is counted as done.
    // The last call looks for people who left, so the batch itself needs one less.
    const wide = () => worldOf(99, { courses: 700, steps: 350 });
    const need = (await refresh(wide(), Infinity)).sent - 1;
    const tried: number[] = [], bad: number[] = [];
    for (let limit = BATCH_CALLS + 2; limit < need; limit++) {
      tried.push(limit);
      const r = await refresh(wide(), limit);
      if (written().length !== 0 || r.value.learners !== 0 || !r.value.over) bad.push(limit);
    }
    const whole = await refresh(wide(), need);
    const wrote = written();
    const small = await refresh(worldOf(99), BATCH_CALLS + 1);
    eq("34 free calls are needed after the two reads of the members and their cards (the third call looks for people who left)", [small.value.stopped, small.value.over, small.value.batches, small.sent], [true, false, 0, 3]);
    eq("no limit below its need writes a part of a batch, and each is said as 'over'", [tried.length >= 3, bad], [true, []]);
    eq("…and with just what it needs it is written", [whole.value.learners, wrote], [100, [400]]);
  }
  {
    // 900 courses, so the card needs more reads than the reserve: the batch begins and is refused.
    const r = await refresh(worldOf(99, { courses: 900, steps: 450 }), REPORT_CARD_CALLS);
    eq("a batch that does not fit: not written, said as 'over', logged with counts only", [written(), r.value.over, r.value.learners, r.lines.map((l) => JSON.parse(l).event)], [[], true, 0, ["report_card_cache_batch_over_limit"]]);
  }

  for (const [label, over, want] of SHAPES) {
    const r = await refresh(worldOf(99, over), Infinity);
    // Less the reads of the members, of their cards and of the people who left.
    eq(`a batch of 100 with ${label}: its calls, the write included`, r.sent - 3, want);
  }

  console.log("\nThe route");
  {
    const { POST } = await import("../../app/api/cron/report-card-refresh/route");
    const run = async (w: World) => {
      w.tables.organization_members.forEach((m) => { if (m.l3 === undefined) return; m.l3_manager_id = `${m.organization_id}-boss`; });
      const r = await counted(w, 0, async () => (await POST(new Request("http://app.test/api/cron/report-card-refresh", { method: "POST", headers: { "x-cron-secret": "test-cron" } }))).json());
      return { body: r.value as Row, sent: r.sent, heartbeat: sent.filter((s) => s.table === "cron_heartbeats").map((s) => (s.body as Row[] | Row)) };
    };
    for (const [n, orgs, want] of ROUTE_RUNS) {
      const r = await run(worldOf(n - 1, { orgs }));
      const b = r.body;
      eq(`${orgs} organisation(s) of ${n}: calls with the heartbeat, batches written, organisations skipped, no_room`, [r.sent, written().length, b.skipped, b.no_room], want);
      eq("…never more than 45", r.sent <= REPORT_CARD_CALLS + 1, true);
    }
    // The seven-organisation reading is the free plan's: under the paid plan's run every organisation gets its batch.
    const w = worldOf(49, { orgs: 12 });
    w.tables.organization_members.forEach((m) => { if (m.l3 !== undefined) m.l3_manager_id = `${m.organization_id}-boss`; });
    const paid = await counted(w, cardCalls(10_000).run, async (svc, calls) => {
      const out = [];
      for (const o of await orgsNeedingCache(svc)) out.push((await refreshOrgCache(svc, o, Infinity, calls)).old_cards);
      return out;
    });
    eq("12 organisations within the paid plan's run: each written, nobody left", [paid.value, paid.calls.refused, paid.sent], [Array(12).fill(0), false, 350]);
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

/** Learners, [calls with 0107, calls without]. */
const CARD_CALLS: Array<[number, [number, number]]> = [[10, [24, 23]], [100, [24, 23]], [150, [27, 23]], [300, [35, 29]]];
/**
 * With PAGE_CALLS: up to 150 people on the free plan where attempts have a
 * context. The names of the other managers (L2, L3) are one read more.
 */
const PAGE_READS: Array<[number, [number, number]]> = [[10, [30, 29]], [100, [30, 29]], [150, [33, 29]], [200, [38, 35]], [300, [41, 35]]];
/**
 * How a batch's calls grow: a page more for each 1,000 rows (a learner's step
 * with a result is a row) and for each 150 courses. Above about 9,000 such
 * rows for 100 people a batch takes more than BATCH_CALLS, which the last
 * shape does; it still fits the run's 44 where few organisations are listed.
 */
const SHAPES: Array<[string, Parameters<typeof worldOf>[1], number]> = [
  ["2 paths of 2 steps", {}, 25],
  ["5 paths of 4 steps, 8 attempts each", { courses: 20, paths: 5, steps: 4, attempts: 8 }, 26],
  ["10 paths of 5 steps, 12 attempts each", { courses: 50, paths: 10, steps: 5, attempts: 12 }, 30],
  ["10 paths of 5 steps, 30 attempts each", { courses: 50, paths: 10, steps: 5, attempts: 30 }, 31],
  ["10 paths of 8 steps, 12 attempts each", { courses: 80, paths: 10, steps: 8, attempts: 12 }, 33],
  ["10 paths of 10 steps, 30 attempts each", { courses: 100, paths: 10, steps: 10, attempts: 30 }, 36],
];
/** Members, organisations, [calls, batches, skipped, no_room]. */
const ROUTE_RUNS: Array<[number, number, [number, number, number, boolean]]> = [
  [100, 1, [32, 1, 0, false]], [300, 1, [32, 1, 0, false]], [50, 3, [34, 1, 2, false]], [50, 6, [37, 1, 5, false]],
  // Listing the organisations takes a call each: from the seventh on no batch can begin, and the run says so.
  [50, 7, [13, 0, 6, true]], [50, 12, [15, 0, 12, true]],
];

main().catch((e) => { console.error(e); process.exit(1); });
