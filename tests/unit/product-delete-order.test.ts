/**
 * The product deletes (ADR 0024 steps 40 and 85), on the real route code over
 * a stubbed fetch: who may ask, and the order count, dry run, purge, delete.
 *
 *   - Nothing is purged or deleted without `confirm`; `confirm` without the
 *     summary's hash is a 400; the hash of the request reaches the real call
 *     as it came, never the one of the dry run made in the same request; the
 *     person named in the call is the session's.
 *   - An attempt that must stay refuses before any purge call: a learner's, or
 *     an earlier staff attempt that is kept.
 *   - A call that is not answered cleanly (an error, a dropped connection, an
 *     answer that cannot be read) is a 503, a preview kept for review a 409,
 *     from the dry run and from the real call alike; the product stays.
 *   - A database without 0107 answers 503 and nothing is deleted.
 *   - The page's dialog never takes a summary for a delete.
 *   - The course's delete stays on the caller's session, and a caller who is
 *     no administrator reaches no count and no purge call.
 *   - A language's delete purges nothing: it names what the language holds and
 *     refuses, or deletes a language that holds no attempt at all.
 *
 * The journey program's delete has the same rule and is not built yet. The
 * database side (what a purge selects, the guards) is the migration
 * rehearsal's. No database, no network.
 *
 * Run:  node scripts/run-unit-tests.mjs product-delete-order   (or npm run test:unit)
 */
import Module from "node:module";
import { deletePathFlow, previewWords, type DeletePathDeps } from "../../app/[org]/(admin)/learning-paths/delete-path";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Who = "anonymous" | "learner" | "data_analyst" | "admin" | "super_owner";
const SUPABASE = "http://stub.supabase.test";
const SERVICE_KEY = "stub-service-key";
const USER = { id: "11111111-1111-4111-8111-111111111111", aud: "authenticated", role: "authenticated", email: "person@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: USER });
const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const PATH = "44444444-4444-4444-8444-444444444444";
const COURSE = "55555555-5555-4555-8555-555555555555";
const LANGUAGE = "66666666-6666-4666-8666-666666666666";
const VERSION = "77777777-7777-4777-8777-777777777777";
const SHOWN = "a".repeat(64); // the hash of the summary the admin saw
const FRESH = "b".repeat(64); // the hash of a dry run made later
const MISSING_KIND = { code: "42703", message: "column course_attempts.preview_kind does not exist" };
const MISSING_CONTEXT = { code: "42703", message: "column course_attempts.context_kind does not exist" };
const NO_FUNCTION = { code: "PGRST202", message: "Could not find the function public.purge_preview_data in the schema cache" };

/* ---------------- the world behind the stub ---------------- */
type Purge = "clean" | "empty" | "error" | "throws" | "kept" | "no counts" | "no excluded" | "excluded as text" | "no hash" | "the other kind of call";
const UNREADABLE = ["no counts", "no excluded", "excluded as text", "no hash", "the other kind of call"] as const;
type World = {
  who: Who;
  /** Attempts of the product by kind; `later`: what the second count of one request finds. */
  attempts: { learner: number; byRole: number; previews?: number };
  later?: { learner: number; byRole: number };
  countError?: boolean;
  no0107?: boolean;
  dry: Purge;
  real: Purge;
  /** What the product's own delete answers. */
  removal: "row" | "none" | "23503" | "other" | "learner history";
  /** The course's own read, or the language's versions read, fails. */
  readError?: boolean;
  /** The language belongs to another course than the address names. */
  otherCourse?: boolean;
  /** The by-role count alone fails. */
  kindError?: boolean;
  requests: number;
  completions: number;
  stepCompletions: number;
  recordsError?: boolean;
  org: string;
};
const base: World = { who: "admin", attempts: { learner: 0, byRole: 0 }, dry: "clean", real: "clean", removal: "row", requests: 0, completions: 0, stepCompletions: 0, org: ORG };
let world: World = base;
/** The steps a request took, in order, and what its purge calls carried. */
let steps: string[] = [];
let purges: Row[] = [];
/** The filters of each attempts count. */
let counts: string[] = [];

const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => (world.who === "anonymous" ? [] : [{ name: "sb-stub-auth-token", value: SESSION }]), get: () => undefined, set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  return load.call(this, request, ...rest);
};
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const ids = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `row-${i}` }));

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? "GET").toUpperCase();
  const bearer = new Headers(init?.headers).get("authorization") ?? "";
  const client = bearer.includes(SERVICE_KEY) ? "service" : "session";
  const q = url.searchParams;
  if (url.pathname === "/auth/v1/user") return json(USER);
  const table = url.pathname.replace("/rest/v1/", "");
  if (table === "organizations") return json([{ id: ORG, slug: "acme", name: "Acme", deleted_at: null }]);
  if (table === "organization_members") return json([{ role: world.who === "learner" ? "user" : world.who, status: "active", user_id: USER.id }]);

  if (table === "rpc/purge_preview_data") {
    const args = JSON.parse(String(init?.body)) as Row;
    purges.push({ ...args, client });
    const dry = args.p_dry_run === true;
    steps.push(dry ? "dry run" : "purge");
    const how = world.no0107 ? "missing" : dry ? world.dry : world.real;
    if (how === "missing") return json(NO_FUNCTION, 404);
    if (how === "error") return json({ code: dry ? "57014" : "40001", message: "the selection changed since the dry run" }, 500);
    if (how === "throws") throw new TypeError("fetch failed");
    const counts = how === "empty" ? { attempts: 0, test_runs: 0, statements: 0, total: 0 } : { attempts: 2, test_runs: 1, statements: 4, total: 7 };
    const answer: Row = { dry_run: how === "the other kind of call" ? !dry : dry, counts, excluded: how === "kept" ? 1 : how === "excluded as text" ? "0" : 0, selection_hash: FRESH };
    if (how === "no counts") delete answer.counts;
    if (how === "no excluded") delete answer.excluded;
    if (how === "no hash") delete answer.selection_hash;
    return json(answer);
  }
  if (table === "course_attempts") {
    if (method !== "GET") steps.push(`${method} course_attempts`);
    const kept = q.get("preview_kind") === "eq.legacy_role";
    const again = steps.includes("delete");
    counts.push([...q].filter(([k]) => !["select", "limit", "order", "offset"].includes(k)).map(([k, v]) => `${k}=${v}`).sort().join("&"));
    const byVersion = q.has("course_version_id") || q.has("course_versions.course_id") || q.has("course_versions.package_id");
    if (byVersion) {
      const all = world.attempts.learner + world.attempts.byRole + (world.attempts.previews ?? 0);
      const split = q.has("context_kind");
      if (!kept && !(split && world.no0107)) steps.push(client === "service" ? "count" : "count on the session");
      if (world.countError || (kept && world.kindError)) return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
      if (world.no0107 && (kept || split)) return json(kept ? MISSING_KIND : MISSING_CONTEXT, 400);
      const n = kept ? world.attempts.byRole : split ? world.attempts.learner : all;
      return json(ids(q.get("limit") === "1" ? Math.min(n, 1) : n), 200, { "content-range": n ? `0-0/${n}` : "*/0" });
    }
    if (!kept) steps.push(client === "service" ? "count" : "count on the session");
    if (world.countError) return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
    if (kept && world.no0107) return json(MISSING_KIND, 400);
    const held = again && world.later ? world.later : world.attempts;
    const n = kept ? held.byRole : held.learner + held.byRole;
    return json(ids(Math.min(n, 1)), 200, { "content-range": n ? `0-0/${n}` : "*/0" });
  }
  if (table === "learning_paths") {
    const mine = q.get("id") === `eq.${PATH}` && (!q.get("organization_id") || q.get("organization_id") === `eq.${world.org}`);
    if (method === "GET") return json(mine ? [{ id: PATH }] : []);
    steps.push(client === "session" && q.get("organization_id") === `eq.${ORG}` ? "delete" : `delete (${client}, ${q.get("organization_id")})`);
    if (world.removal === "23503") return json({ code: "23503", message: "violates foreign key constraint" }, 409);
    if (world.removal === "other") return json({ code: "42501", message: "refused" }, 403);
    return json(mine && world.removal === "row" ? [{ id: PATH }] : []);
  }
  if (table === "courses" || table === "course_packages") {
    const own = table === "courses" ? COURSE : LANGUAGE;
    const org = q.get("organization_id");
    const mine = (q.get("id") === `eq.${own}` || q.get("course_id") === `eq.${COURSE}`) && (!org || org === `eq.${world.org}`);
    if (method === "GET") {
      if (world.readError && client === "session") return json({ code: "57014", message: "timeout" }, 500);
      if (q.get("id") === "eq.not-a-uuid") return json({ code: "22P02", message: "invalid input syntax for type uuid" }, 400);
      return json(mine ? [table === "courses" ? { id: COURSE, organization_id: world.org, default_package_id: null } : { id: LANGUAGE, course_id: world.otherCourse ? OTHER_ORG : COURSE, is_active: true }] : []);
    }
    if (method === "PATCH") return json([]);
    steps.push(client === "session" ? "delete" : `delete (${client})`);
    if (world.removal === "learner history") return json({ code: "P0001", message: "learner_history_exists" }, 400);
    if (world.removal === "other") return json({ code: "42501", message: "refused" }, 403);
    // Row-level security: a caller who is no administrator deletes no row.
    const may = world.who === "admin" || world.who === "super_owner";
    return json(mine && may && world.removal === "row" ? [{ id: own }] : []);
  }
  if (table === "course_versions") {
    if (world.readError) return json({ code: "57014", message: "timeout" }, 500);
    return json([{ id: VERSION, package_id: LANGUAGE, course_id: COURSE }]);
  }
  if (table === "attempt_requests" || table === "learning_path_completions" || table === "learning_path_step_completions") {
    steps.push(`read ${table}`);
    if (world.recordsError) return json({ code: "57014", message: "timeout" }, 500);
    return json(ids(table === "attempt_requests" ? world.requests : table === "learning_path_completions" ? world.completions : world.stepCompletions));
  }
  throw new Error(`unexpected request: ${method} ${url.pathname}`);
};

type Handler = (r: Request, c: { params: Promise<never> }) => Promise<Response>;
type Answer = { status: number; body: Row; steps: string[]; purges: Row[] };
type Product = {
  name: string;
  run: (w: Partial<World>, body?: unknown) => Promise<Answer>;
  scope: Row;
  learner: string;
};

const NOT_CHECKED = "Preview data could not be checked. Nothing was deleted. Try again";
const FOR_REVIEW = "This item holds preview data that is kept for review and cannot be deleted yet";
const KEPT = "This item holds earlier staff attempts that are kept. Archive it instead";
const CONFIRMED = { orgSlug: "acme", confirm: true, selection_hash: SHOWN };

/** What every product delete keeps. */
async function order(p: Product) {
  console.log(`\n${p.name}: two requests`);
  const first = await p.run({}, { orgSlug: "acme" });
  eq("the first answers the summary and deletes nothing", [first.status, first.body, first.steps],
    [200, { deleted: false, counts: { attempts: 2, test_runs: 1, total: 7 }, selection_hash: FRESH }, ["count", "dry run"]]);
  eq("…the dry run: the product's scope and the session's person and organisation, on the service client", first.purges,
    [{ p_org: ORG, p_scope: p.scope, p_reason: "product_delete", p_actor: USER.id, p_dry_run: true, p_expect_hash: null, client: "service" }]);
  const empty = await p.run({ dry: "empty" }, { orgSlug: "acme" });
  eq("…a product with no preview data: still two requests", [empty.status, empty.body, empty.steps], [200, { deleted: false, counts: { attempts: 0, test_runs: 0, total: 0 }, selection_hash: FRESH }, ["count", "dry run"]]);
  const second = await p.run({}, CONFIRMED);
  eq("the confirmed one: count, dry run, purge, delete, in that order", [second.status, second.body, second.steps], [200, { ok: true, deleted: true }, ["count", "dry run", "purge", "delete"]]);
  eq("…the real call carries the request's hash, not the hash of its own dry run", second.purges[1],
    { p_org: ORG, p_scope: p.scope, p_reason: "product_delete", p_actor: USER.id, p_dry_run: false, p_expect_hash: SHOWN, client: "service" });
  const forged = await p.run({}, { ...CONFIRMED, p_actor: OTHER_ORG, actor: OTHER_ORG, actorId: OTHER_ORG, p_org: OTHER_ORG, organization_id: OTHER_ORG });
  eq("…a person or an organisation in the body changes nothing", forged.purges.map((x) => [x.p_actor, x.p_org]), [[USER.id, ORG], [USER.id, ORG]]);
  for (const confirm of ["true", 1, "yes", null]) {
    const r = await p.run({}, { ...CONFIRMED, confirm });
    eq(`confirm: ${JSON.stringify(confirm)} is no confirmation`, [r.status, r.body.deleted, r.steps], [200, false, ["count", "dry run"]]);
  }
  for (const hash of [undefined, null, "", "x", 5]) {
    const r = await p.run({}, { ...CONFIRMED, selection_hash: hash });
    eq(`confirm with the hash ${JSON.stringify(hash) ?? "left out"}: 400, no purge call and no delete`, [r.status, r.purges.length, r.steps.includes("delete")], [400, 0, false]);
  }

  console.log(`\n${p.name}: an attempt that must stay`);
  for (const [name, body] of [["the first request", { orgSlug: "acme" }], ["the confirmed one", CONFIRMED]] as const) {
    const learner = await p.run({ attempts: { learner: 1, byRole: 0 } }, body);
    eq(`${name}: a learner's attempt is a 409 before any purge call`, [learner.status, String(learner.body.error).includes(p.learner), learner.steps], [409, true, ["count"]]);
    const both = await p.run({ attempts: { learner: 1, byRole: 2 } }, body);
    eq(`${name}: …beside earlier staff attempts, the same`, [both.status, String(both.body.error).includes(p.learner), both.steps], [409, true, ["count"]]);
    const kept = await p.run({ attempts: { learner: 0, byRole: 1 } }, body);
    eq(`${name}: an earlier staff attempt alone: the "kept" 409, before any purge call`, [kept.status, kept.body.error, kept.steps], [409, KEPT, ["count"]]);
    const unread = await p.run({ countError: true }, body);
    eq(`${name}: a count that cannot be read: 503, before any purge call`, [unread.status, unread.steps], [503, ["count"]]);
  }

  console.log(`\n${p.name}: the purge call`);
  for (const how of ["error", "throws", ...UNREADABLE] as const) {
    for (const body of [{ orgSlug: "acme" }, CONFIRMED]) {
      const r = await p.run({ dry: how }, body);
      eq(`the dry run (${how}${"confirm" in body ? ", confirmed" : ""}): 503, nothing deleted`, [r.status, r.body.error, r.steps], [503, NOT_CHECKED, ["count", "dry run"]]);
    }
    const r = await p.run({ real: how }, CONFIRMED);
    eq(`the real call (${how}): 503, the product is not deleted`, [r.status, r.body.error, r.steps], [503, NOT_CHECKED, ["count", "dry run", "purge"]]);
  }
  for (const body of [{ orgSlug: "acme" }, CONFIRMED]) {
    const r = await p.run({ dry: "kept" }, body);
    eq(`a preview kept for review, in the dry run${"confirm" in body ? " of the confirmed request" : ""}: 409, no purge`, [r.status, r.body.error, r.steps], [409, FOR_REVIEW, ["count", "dry run"]]);
  }
  const late = await p.run({ real: "kept" }, CONFIRMED);
  eq("…in the real call: the same 409, the product is not deleted", [late.status, late.body.error, late.steps], [409, FOR_REVIEW, ["count", "dry run", "purge"]]);

  console.log(`\n${p.name}: a database without 0107`);
  for (const body of [{ orgSlug: "acme" }, CONFIRMED]) {
    const r = await p.run({ no0107: true }, body);
    eq(`${"confirm" in body ? "confirmed" : "first"}: 503, nothing deleted`, [r.status, r.body.error, r.steps.some((s) => /purge|delete/.test(s))], [503, NOT_CHECKED, false]);
    const held = await p.run({ no0107: true, attempts: { learner: 1, byRole: 0 } }, body);
    eq("…with attempts: the 409 of a learner's attempt", [held.status, String(held.body.error).includes(p.learner), held.purges.length], [409, true, 0]);
  }
}

async function pathDelete() {
  const mod = (await import("../../app/api/learning-paths/[id]/route")) as unknown as { DELETE: Handler };
  const send = async (w: Partial<World>, body?: unknown, id = PATH): Promise<Answer> => {
    world = { ...base, ...w };
    steps = [];
    purges = [];
    counts = [];
    const res = await mod.DELETE(
      new Request(`http://lms.test/api/learning-paths/${id}`, { method: "DELETE", ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }),
      { params: Promise.resolve({ id } as never) }
    );
    return { status: res.status, body: (await res.json()) as Row, steps, purges };
  };
  await order({ name: "the path delete", run: send, scope: { learning_path_id: PATH }, learner: "This Learning Path has learner attempts. Deactivate it instead." });

  await send({ attempts: { learner: 1, byRole: 1 } }, CONFIRMED);
  eq("every attempt with the path's tag is counted, whatever its kind, then the earlier staff ones", counts, [`learning_path_id=eq.${PATH}`, `learning_path_id=eq.${PATH}&preview_kind=eq.legacy_role`]);

  console.log("\nthe path delete: who may ask");
  for (const [who, status] of [["anonymous", 401], ["learner", 403], ["data_analyst", 403]] as const) {
    const r = await send({ who }, CONFIRMED);
    eq(`${who}: ${status}; no count, no purge call, no delete`, [r.status, r.steps], [status, []]);
  }
  eq("a super owner deletes as an admin does", (await send({ who: "super_owner" }, CONFIRMED)).status, 200);
  eq("another organisation's path: 404; no count, no purge call, no delete", ((r) => [r.status, r.steps])(await send({ org: OTHER_ORG }, CONFIRMED)), [404, []]);
  eq("an unknown path: the same 404", ((r) => [r.status, r.steps])(await send({}, CONFIRMED, OTHER_ORG)), [404, []]);
  for (const [name, body] of [["no body", undefined], ["a null body", null], ["no orgSlug", { confirm: true, selection_hash: SHOWN }], ["an orgSlug that is no text", { ...CONFIRMED, orgSlug: { x: 1 } }]] as const) {
    eq(`${name}: 400, nothing read or deleted`, ((r) => [r.status, r.steps])(await send({}, body)), [400, []]);
  }

  console.log("\nthe path delete: the delete itself");
  const gone = await send({ removal: "none" }, CONFIRMED);
  eq("no row came back: 404", [gone.status, gone.body.deleted ?? false], [404, false]);
  eq("another refusal of the database: 400", (await send({ removal: "other" }, CONFIRMED)).status, 400);
  const UP_TO = ["count", "dry run", "purge", "delete", "count"];
  const again = async (w: Partial<World>) => ((r) => [r.status, r.body.error, r.steps])(await send({ removal: "23503", ...w }, CONFIRMED));
  eq("23503, an attempt arrived: one re-count, 409, no second delete", await again({ later: { learner: 1, byRole: 0 } }), [409, "This Learning Path has learner attempts. Deactivate it instead.", UP_TO]);
  eq("…an earlier staff attempt: the \"kept\" 409", await again({ later: { learner: 0, byRole: 1 } }), [409, KEPT, UP_TO]);
  eq("…a learner's request", await again({ requests: 1 }), [409, "This item has learner records (requests or completions). Archive it instead", [...UP_TO, "read attempt_requests"]]);
  eq("…a completion", await again({ completions: 1 }), [409, "This item has learner records (requests or completions). Archive it instead", [...UP_TO, "read attempt_requests", "read learning_path_completions"]]);
  const ALL_READ = [...UP_TO, "read attempt_requests", "read learning_path_completions", "read learning_path_step_completions"];
  eq("…a completed step alone", await again({ stepCompletions: 1 }), [409, "This item has learner records (requests or completions). Archive it instead", ALL_READ]);
  eq("…none of them: preview data was added", await again({}), [409, "Preview data was added while deleting. Try again", ALL_READ]);
  eq("…the reason cannot be read: 503, no second delete", ((r) => [r[0], (r[2] as string[]).filter((s) => s === "delete").length])(await again({ recordsError: true })), [503, 1]);
}

async function courseDelete() {
  const mod = (await import("../../app/api/courses/[courseId]/route")) as unknown as { DELETE: Handler };
  const send = async (w: Partial<World>, body?: unknown, courseId = COURSE): Promise<Answer> => {
    world = { ...base, ...w };
    steps = [];
    purges = [];
    counts = [];
    const res = await mod.DELETE(
      new Request(`http://lms.test/api/courses/${courseId}`, { method: "DELETE", ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }),
      { params: Promise.resolve({ courseId } as never) }
    );
    return { status: res.status, body: (await res.json()) as Row, steps, purges };
  };
  await order({ name: "the course delete", run: send, scope: { course_id: COURSE }, learner: "learner attempts exist on this course" });

  await send({}, CONFIRMED);
  eq("the counts: the course's real attempts, then its earlier staff ones", counts, [`context_kind=neq.preview&course_version_id=in.(${VERSION})`, `course_versions.course_id=eq.${COURSE}&preview_kind=eq.legacy_role`]);
  for (const body of [undefined, null, CONFIRMED]) {
    const r = await send({ attempts: { learner: 3, byRole: 0 } }, body);
    eq(`a learner's attempts, ${body === undefined ? "no body" : body ? "confirmed" : "a null body"}: today's 409 and its count`, [r.status, r.body], [409, { error: "Cannot delete: 3 learner attempts exist on this course. Deactivate instead (PATCH { is_active: false }) to preserve history.", attempt_count: 3 }]);
  }
  eq("no body and no attempt: the summary, nothing deleted", ((r) => [r.status, r.body.deleted, r.steps])(await send({}, undefined)), [200, false, ["count", "dry run"]]);
  for (const w of [{ countError: true }, { kindError: true }]) {
    const r = await send(w, CONFIRMED);
    eq(`attempts that cannot be counted (${Object.keys(w)[0]}): 503 in fixed words, no purge call`, [r.status, r.body, r.steps], [503, { error: "Could not check learner history. Nothing was deleted. Try again" }, ["count"]]);
  }

  console.log("\nthe course delete: who may ask");
  for (const who of ["anonymous", "learner", "data_analyst"] as const) {
    const r = await send({ who }, CONFIRMED);
    eq(`${who}: no count and no purge call; the delete runs on the session, which removes no row`, [r.status, r.body, r.steps], [200, { ok: true }, ["delete"]]);
  }
  eq("a super owner deletes as an admin does", ((r) => [r.status, r.steps])(await send({ who: "super_owner" }, CONFIRMED)), [200, ["count", "dry run", "purge", "delete"]]);
  eq("a course that cannot be read: 503, nothing deleted", ((r) => [r.status, r.steps])(await send({ readError: true }, CONFIRMED)), [503, []]);
  for (const id of [OTHER_ORG, "not-a-uuid"]) eq(`an unknown course (${id === OTHER_ORG ? "a uuid" : id}): no count and no purge call`, (await send({}, CONFIRMED, id)).steps, ["delete"]);

  console.log("\nthe course delete: the delete itself");
  const late = await send({ removal: "learner history" }, CONFIRMED);
  eq("the learner-history guard refuses: 409, no second delete", [late.status, late.body.attempt_count, late.steps], [409, null, ["count", "dry run", "purge", "delete"]]);
  eq("another refusal of the database: 400", (await send({ removal: "other" }, CONFIRMED)).status, 400);
  eq("no row came back: 404, never \"deleted\"", ((r) => [r.status, r.body.deleted ?? false])(await send({ removal: "none" }, CONFIRMED)), [404, false]);
}

async function languageDelete() {
  console.log("\nthe language delete");
  const mod = (await import("../../app/api/courses/[courseId]/packages/[packageId]/route")) as unknown as { DELETE: Handler };
  const send = async (w: Partial<World>): Promise<Answer> => {
    world = { ...base, ...w };
    steps = [];
    purges = [];
    counts = [];
    const res = await mod.DELETE(new Request(`http://lms.test/api/courses/${COURSE}/packages/${LANGUAGE}?orgSlug=acme`, { method: "DELETE" }), { params: Promise.resolve({ courseId: COURSE, packageId: LANGUAGE } as never) });
    return { status: res.status, body: (await res.json()) as Row, steps, purges };
  };
  const LEARNER = (n: number) => ({ error: `Cannot delete: ${n} learner attempts exist on this language. Deactivate instead (PATCH { is_active: false }) to preserve history.`, attempt_count: n });
  const answer = async (attempts: World["attempts"], w: Partial<World> = {}) => ((r) => [r.status, r.body, r.steps.some((s) => /delete|purge|dry/.test(s))])(await send({ attempts, ...w }));
  eq("a learner's attempts: today's 409", await answer({ learner: 2, byRole: 0 }), [409, LEARNER(2), false]);
  eq("…beside every other kind: the same, and it counts the learner's alone", await answer({ learner: 2, byRole: 1, previews: 4 }), [409, LEARNER(2), false]);
  const STAFF = { error: "Earlier staff attempts are kept on this language. Deactivate it instead", attempt_count: 1 };
  eq("earlier staff attempts: the \"kept\" 409", await answer({ learner: 0, byRole: 1 }), [409, STAFF, false]);
  eq("…beside previews: the same", await answer({ learner: 0, byRole: 1, previews: 4 }), [409, STAFF, false]);
  eq("previews only: the 409 that names Preview Reports; nothing is purged", await answer({ learner: 0, byRole: 0, previews: 4 }),
    [409, { error: "Only preview data exists on this language. Delete this course's preview data in Preview Reports, then delete the language", attempt_count: 4 }, false]);
  eq("the counts are the language's own", counts, [`context_kind=neq.preview&course_version_id=in.(${VERSION})`, `course_versions.package_id=eq.${LANGUAGE}&preview_kind=eq.legacy_role`, `course_versions.package_id=eq.${LANGUAGE}`]);
  const clean = await send({});
  eq("no attempt: deleted, on the session, with no purge call", [clean.status, clean.body, clean.purges.length, clean.steps.filter((s) => /delete/.test(s))], [200, { ok: true }, 0, ["delete"]]);
  for (const [name, w] of [["the versions", { readError: true }], ["the attempts", { countError: true }], ["the earlier staff attempts", { kindError: true }]] as const) {
    const r = await send(w);
    eq(`${name} cannot be read: 503, nothing deleted`, [r.status, r.steps.includes("delete")], [503, false]);
  }
  eq("a database without 0107, with attempts: every one counts, today's 409", await answer({ learner: 2, byRole: 1 }, { no0107: true }), [409, LEARNER(3), false]);
  eq("…without: deleted, as today", ((r) => [r.status, r.body, r.steps.filter((s) => /delete/.test(s))])(await send({ no0107: true })), [200, { ok: true }, ["delete"]]);
  eq("a language of another course: 404, nothing counted or deleted", ((r) => [r.status, r.body, r.steps])(await send({ otherCourse: true, attempts: { learner: 2, byRole: 1, previews: 4 } })), [404, { error: "Package not found" }, []]);
  eq("a learner: 403, no count and no delete", ((r) => [r.status, r.steps])(await send({ who: "learner" })), [403, []]);
}

async function dialog() {
  console.log("\nthe path dialog");
  const NONE = { attempts: 0, test_runs: 0, total: 0 }, SOME = { attempts: 2, test_runs: 1, total: 7 };
  const summary = (counts: typeof NONE, selection_hash = SHOWN) => ({ status: 200, answer: { deleted: false, counts, selection_hash } });
  const DONE = { status: 200, answer: { deleted: true } }, BUSY = { status: 503, answer: { error: NOT_CHECKED } };
  /** Runs the flow over scripted answers; `yes`: the admin's answers, then always no. */
  const play = async (answers: Array<Awaited<ReturnType<DeletePathDeps["send"]>>>, yes: boolean[]) => {
    const asked: string[] = [], sent: Row[] = [];
    const result = await deletePathFlow("acme", "P", {
      confirm: async (o) => { asked.push(o.message); return yes[asked.length - 1] ?? false; },
      send: async (body) => { sent.push(body); const a = answers[sent.length - 1]; if (!a) throw new Error("one request too many"); return a; },
    });
    return { result, asked, sent };
  };
  const ASK = { orgSlug: "acme" }, OK = { orgSlug: "acme", confirm: true, selection_hash: SHOWN };
  const FIRST = 'Delete path "P"? Course assignments to this path will be removed.';
  eq("the words of a summary", [previewWords(SOME), previewWords(NONE)], ["This also deletes preview data: 2 previews, 1 test runs, 7 records in all", null]);
  eq("no: nothing is sent", await play([], [false]), { result: "cancelled", asked: [FIRST], sent: [] });
  eq("no preview data: one question, two requests", await play([summary(NONE), DONE], [true]), { result: "deleted", asked: [FIRST], sent: [ASK, OK] });
  eq("preview data: a second question names it", await play([summary(SOME), DONE], [true, true]),
    { result: "deleted", asked: [FIRST, 'This also deletes preview data: 2 previews, 1 test runs, 7 records in all. Delete path "P"?'], sent: [ASK, OK] });
  eq("…no to it: nothing is confirmed", ((r) => [r.result, r.sent])(await play([summary(SOME)], [true, false])), ["cancelled", [ASK]]);
  eq("a refusal shows the server's words", (await play([{ status: 409, answer: { error: KEPT } }], [true])).result, { error: KEPT });
  eq("a database without 0107: the plain 503 message, one request", ((r) => [r.result, r.sent.length])(await play([BUSY], [true])), [{ error: NOT_CHECKED }, 1]);
  const later = await play([summary(NONE), BUSY, summary(NONE, FRESH), DONE], [true, true]);
  eq("503 on the confirmed request: a new summary, and the admin is asked again before its hash is sent", [later.result, later.asked.length, later.sent[3]], ["deleted", 2, { ...OK, selection_hash: FRESH }]);
  eq("…it never goes on by itself", ((r) => [r.result, r.sent.length])(await play([summary(NONE), BUSY, summary(NONE)], [true, false])), ["cancelled", 3]);
  eq("a summary in answer to the confirmed request is not a delete", typeof (await play([summary(NONE), summary(NONE)], [true])).result, "object");
  eq("an ok without a summary is not one either", ((r) => [typeof r.result, r.sent.length])(await play([{ status: 200, answer: {} }], [true])), ["object", 1]);
  eq("no answer to the confirmed request: the admin is told to look", String(((await play([summary(NONE), { status: 0, answer: {} }], [true])).result as { error: string }).error).startsWith("The server did not answer"), true);
}

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  const realFetch = globalThis.fetch, realWarn = console.warn;
  globalThis.fetch = stub as typeof fetch;
  console.warn = () => {};
  try {
    await pathDelete();
    await courseDelete();
    await languageDelete();
    await dialog();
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
