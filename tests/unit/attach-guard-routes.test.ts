/**
 * The existing-account rules on the real routes (ADR 0038, decisions 1, 2
 * and 4), under a stubbed fetch and a stubbed next/headers, in the world of
 * tests/unit/org-membership.test.ts:
 *
 *   P1  POST /api/users               an existing account is added only when
 *                                     it already has a row here; an employee
 *                                     ID that another member here holds is
 *                                     refused before any account is made;
 *   P2  POST /api/users/bulk          the same rule per row, from one read
 *                                     before the first row; an ID taken by an
 *                                     earlier row of the file is refused too;
 *   P3  PUT /api/integrations/employees, create branch: an account found by
 *                                     email is linked only when it is a
 *                                     learner member here and nowhere else,
 *                                     and not a platform owner; its role is
 *                                     kept. A row here whose role is not a
 *                                     learner role is refused (403) in both
 *                                     branches; DELETE deactivates it;
 *   P4  POST /api/invitations/accept  an existing account with no row here is
 *                                     refused; the invitation stays open;
 *   P5  POST /api/super/tenants/[id]/admins: the platform owner adds an
 *                                     existing account as a member, with a
 *                                     reason when it has no row here.
 *
 * "Nothing written" means: no write to profiles, organization_members,
 * notification_log or invitations, no account made and no link made.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/attach-guard-routes.test.ts   (or npm run test:unit)
 */
import Module from "node:module";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Req = { method: string; table: string; select: string; query: URLSearchParams; prefer: string; body?: unknown };

const SUPABASE = "http://stub.supabase.test";
const ANON_KEY = "stub-anon-key";
const SERVICE_KEY = "stub-service-key";
const ME = { id: "u-me", aud: "authenticated", role: "authenticated", email: "caller@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: ME });

/* ---------------- the world behind the stub ---------------- */
const LIVE = { id: "o-live", name: "Live", slug: "live", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null as string | null };
const SECOND = { id: "o-second", name: "Second", slug: "second", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null as string | null };
const GONE = { id: "o-gone", name: "Gone", slug: "gone", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: "2026-11-01T00:00:00Z" as string | null };
type Account = { id: string; email: string };
let orgs: Row[] = [];
let members: Row[] = [];
/** The session (ME) holds a platform_owners row. */
let platformOwner = false;
/** The accounts that hold a platform_owners row, as the in.() read answers. */
let owners = new Set<string>();
let requests: Req[] = [];
let accounts: Account[] = [];
let invitations: Row[] = [];
let apiKeys: Row[] = [];
let authCalls: string[] = [];
/** The memberships read of lib/users/attach-guard.ts answers 500. */
let tiesReadFails = false;
/** The platform_owners read by a list of ids answers 500. */
let ownersReadFails = false;
/** The platform_audit_log write answers 500. */
let auditWriteFails = false;
/** The auth server's account list answers 500. */
let accountListFails = false;
/** Accounts listed before the people, so the people sit beyond the list's first page of 1,000. */
let filler = 0;
/** Addresses that have an account the list does not show: making one answers email_exists. */
let unlisted = new Set<string>();

const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }], get: () => undefined, set() {} }),
      headers: async () => new Headers({ host: "lms.test", "x-forwarded-proto": "https" }),
    };
  }
  return load.call(this, request, ...rest);
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);
const matches = (r: Row, q: URLSearchParams) =>
  [...q.entries()].every(([k, v]) => {
    if (RESERVED.has(k) || k.includes(".")) return true;
    const dot = v.indexOf(".");
    const op = v.slice(0, dot);
    const val = v.slice(dot + 1);
    const cell = r[k] === null || r[k] === undefined ? "null" : String(r[k]);
    if (op === "eq") return cell === val;
    if (op === "in") return val.replace(/^\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")).includes(cell);
    return true;
  });
/** Only the columns asked for, as PostgREST answers. */
const project = (r: Row, select: string) => {
  if (!select || select === "*") return r;
  const out: Row = {};
  for (const c of select.split(",")) out[c] = r[c] ?? null;
  return out;
};
const listed = (q: URLSearchParams) => (q.get("user_id") ?? "").startsWith("in.");
const isTiesRead = (q: URLSearchParams, select: string) => listed(q) && select === "user_id,organization_id,role,status";

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const h = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const p = url.pathname;
  const q = url.searchParams;
  const select = q.get("select") ?? "";
  const table = p.replace("/rest/v1/", "");
  const raw = typeof init?.body === "string" ? init.body : "";
  let body: unknown = null;
  if (raw) { try { body = JSON.parse(raw); } catch { body = raw; } }
  if (p.startsWith("/rest/v1/")) requests.push({ method, table, select, query: q, prefer: h.get("prefer") ?? "", body });
  if (p === "/auth/v1/user") return json(ME);
  if (p.startsWith("/auth/v1/")) return authServer(method, p, body, q);
  if (!p.startsWith("/rest/v1/")) return json({ message: "unexpected" }, 500);
  if (method !== "GET" && method !== "HEAD") return write(method, table, q, body, h.get("prefer") ?? "");
  const page = (rows: Row[]) => {
    const offset = Number(q.get("offset") ?? 0);
    const limit = q.has("limit") ? Number(q.get("limit")) : rows.length;
    return json(rows.slice(offset, offset + limit).map((r) => project(r, select)));
  };
  if (table === "organizations") return page(orgs.filter((r) => matches(r, q)));
  if (table === "organization_members") {
    if (tiesReadFails && isTiesRead(q, select)) return json({ code: "XX000", message: "stub read failure" }, 500);
    return page(members.filter((r) => matches(r, q)).sort((a, b) => `${a.user_id}|${a.organization_id}`.localeCompare(`${b.user_id}|${b.organization_id}`)));
  }
  if (table === "platform_owners") {
    if (listed(q)) {
      if (ownersReadFails) return json({ code: "XX000", message: "stub read failure" }, 500);
      return page([...owners].map((user_id) => ({ user_id })).filter((r) => matches(r, q)));
    }
    // The console guard's read of the session's own row.
    return json(platformOwner ? [{ user_id: ME.id, mfa_required: false }] : []);
  }
  if (table === "profiles") return json([{ must_change_password: false }]);
  if (table === "invitations") {
    return json(invitations.filter((r) => matches(r, q)).map((r) => {
      const o = orgs.find((x) => x.id === r.organization_id);
      return { ...r, organizations: o ? { name: o.name, slug: o.slug, deleted_at: o.deleted_at } : null };
    }));
  }
  if (table === "org_api_keys") {
    return json(apiKeys.filter((r) => matches(r, q)).map((r) => {
      const o = orgs.find((x) => x.id === r.organization_id);
      return { id: r.id, organization_id: r.organization_id, is_active: r.is_active, organizations: o ? { slug: o.slug, deleted_at: o.deleted_at } : null };
    }));
  }
  return json([]);
};

const userJson = (a: Account) => ({ id: a.id, aud: "authenticated", role: "authenticated", email: a.email, email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
/** The sign-in service's answer for an address that already has an account. */
const EXISTS = () => json({ code: 422, error_code: "email_exists", msg: "A user with this email address has already been registered" }, 422);
/**
 * The auth server: the admin user list (paged, the filler accounts first), a
 * new account, an invitation link, and a password sign-in.
 */
function authServer(method: string, p: string, body: unknown, q: URLSearchParams): Response {
  authCalls.push(`${method} ${p}`);
  if (p === "/auth/v1/admin/users" && method === "GET") {
    if (accountListFails) return json({ code: 500, error_code: "unexpected_failure", msg: "stub failure" }, 500);
    const page = Number(q.get("page") ?? 1);
    const perPage = Number(q.get("per_page") ?? 50);
    const all = [...Array.from({ length: filler }, (_, i) => ({ id: `u-fill-${i}`, email: `fill-${i}@example.test` })), ...accounts];
    return json({ users: all.slice((page - 1) * perPage, page * perPage).map(userJson), aud: "authenticated" });
  }
  if (p === "/auth/v1/admin/users" && method === "POST") {
    if (unlisted.has((body as { email: string }).email)) return EXISTS();
    const a = { id: `u-new-${accounts.length + 1}`, email: (body as { email: string }).email };
    accounts.push(a);
    return json(userJson(a));
  }
  if (p === "/auth/v1/admin/generate_link") {
    const email = (body as { email: string }).email;
    if (unlisted.has(email)) return EXISTS();
    let a = accounts.find((x) => x.email === email);
    if (!a) { a = { id: `u-new-${accounts.length + 1}`, email }; accounts.push(a); }
    return json({ ...userJson(a), action_link: "https://stub/verify", email_otp: "000000", hashed_token: "stub-hash", redirect_to: "", verification_type: "invite" });
  }
  if (p === "/auth/v1/token") {
    const a = accounts.find((x) => x.email === (body as { email?: string })?.email) ?? accounts[0];
    return json({ access_token: "stub-token-2", refresh_token: "r2", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: userJson(a) });
  }
  return json({ message: "unexpected" }, 500);
}
/**
 * A write. An upsert of a member row merges the columns it names into the
 * row it meets, or leaves that row as it is when it asks to ignore
 * duplicates; a new row takes the column default, status 'active'. An
 * update (any other method than POST and DELETE) changes the rows it matches.
 */
function write(method: string, table: string, q: URLSearchParams, body: unknown, prefer = ""): Response {
  if (table === "platform_audit_log" && method === "POST" && auditWriteFails) return json({ code: "XX000", message: "stub write failure" }, 500);
  if (table === "rpc/tenant_mail_status") return json([{ organization_id: (body as Row | null)?.p_org ?? null, state: null, state_changed_at: null, last_success_at: null, last_failure_at: null, last_error_code: null, failed_recipients: [], last_alert_at: null, alert_due_at: null, daily_limit: null, sent_24h: 0 }]);
  if (table === "organization_members" && method === "POST") {
    const ignoreDuplicates = /resolution=ignore-duplicates/.test(prefer);
    for (const rec of (Array.isArray(body) ? body : [body]) as Row[]) {
      const hit = members.find((r) => r.organization_id === rec.organization_id && r.user_id === rec.user_id);
      if (hit) { if (!ignoreDuplicates) Object.assign(hit, rec); }
      else members.push({ status: "active", ...rec });
    }
    return new Response(null, { status: 201 });
  }
  if (method !== "POST" && method !== "DELETE") {
    const rows = table === "organization_members" ? members : table === "invitations" ? invitations : [];
    for (const r of rows.filter((x) => matches(x, q))) Object.assign(r, body as Row);
    return new Response(null, { status: 204 });
  }
  return new Response(null, { status: 201 });
}

/* ---------------- the people ---------------- */
const OUTSIDER: Account = { id: "u-outsider", email: "outsider@example.test" }; // active learner in SECOND only
const LAPSED: Account = { id: "u-lapsed", email: "lapsed@example.test" }; // inactive learner in SECOND only
const NOWHERE: Account = { id: "u-nowhere", email: "nowhere@example.test" }; // no membership anywhere
const BOTH: Account = { id: "u-both", email: "both@example.test" }; // learner here and in SECOND
const HERE: Account = { id: "u-here", email: "here@example.test" }; // learner here only
const OWNER_HERE: Account = { id: "u-owner", email: "owner@example.test" }; // learner here, a platform_owners row
const ADMIN_HERE: Account = { id: "u-admin", email: "admin.here@example.test" }; // an inactive admin row here
const ANALYST_HERE: Account = { id: "u-analyst", email: "analyst@example.test" }; // a data analyst here only
const PEOPLE = [OUTSIDER, LAPSED, NOWHERE, BOTH, HERE, OWNER_HERE, ADMIN_HERE, ANALYST_HERE];
const API_KEY = `ambk_${"7c".repeat(24)}`;

const row = (org: { id: string }, role: string, status: string, user: string, employee_id: string | null = null): Row =>
  ({ organization_id: org.id, user_id: user, role, status, employee_id });
const PEOPLE_ROWS = (): Row[] => [
  row(SECOND, "user", "active", OUTSIDER.id),
  row(SECOND, "user", "inactive", LAPSED.id),
  row(LIVE, "user", "active", BOTH.id, "E-BOTH"),
  row(SECOND, "user", "active", BOTH.id),
  row(LIVE, "user", "active", HERE.id, "E-HERE"),
  row(LIVE, "user", "active", OWNER_HERE.id, "E-OWNER"),
  row(LIVE, "admin", "inactive", ADMIN_HERE.id, "E-ADMIN"),
  row(LIVE, "data_analyst", "active", ANALYST_HERE.id, "E-ANALYST"),
];

const world = (o: { sessionRow?: boolean; platformOwner?: boolean; invitations?: Row[]; apiKeys?: Row[]; extraMembers?: Row[]; extraAccounts?: Account[] } = {}) => {
  orgs = [LIVE, SECOND, GONE].map((x) => ({ ...x }));
  members = [...(o.sessionRow === false ? [] : [row(LIVE, "admin", "active", ME.id)]), ...PEOPLE_ROWS(), ...(o.extraMembers ?? [])].map((r) => ({ ...r }));
  platformOwner = o.platformOwner ?? false;
  owners = new Set([OWNER_HERE.id]);
  accounts = [...PEOPLE, ...(o.extraAccounts ?? [])].map((a) => ({ ...a }));
  invitations = (o.invitations ?? []).map((r) => ({ ...r }));
  apiKeys = (o.apiKeys ?? []).map((r) => ({ ...r }));
  authCalls = [];
  requests = [];
  tiesReadFails = false;
  ownersReadFails = false;
  auditWriteFails = false;
  accountListFails = false;
  filler = 0;
  unlisted = new Set();
};
const memberOf = (org: { id: string }, user: string) => members.find((r) => r.organization_id === org.id && r.user_id === user);
const idOf = (email: string) => accounts.find((a) => a.email === email)?.id ?? null;
const WATCHED = ["profiles", "organization_members", "notification_log", "invitations"];
/** What a refused request must not do. */
const sideEffects = () => ({
  writes: requests.filter((r) => r.method !== "GET" && r.method !== "HEAD" && WATCHED.includes(r.table)).map((r) => `${r.method} ${r.table}`),
  accountsMade: authCalls.filter((c) => c === "POST /auth/v1/admin/users").length,
  links: authCalls.filter((c) => c === "POST /auth/v1/admin/generate_link").length,
});
const NOTHING = { writes: [], accountsMade: 0, links: 0 };
/** Every write made to the data API, as "METHOD table". */
const allWrites = () => requests.filter((r) => r.method !== "GET" && r.method !== "HEAD").map((r) => `${r.method} ${r.table}`);
const tiesReads = () => requests.filter((r) => r.table === "organization_members" && r.method === "GET" && isTiesRead(r.query, r.select));
const ownersReads = () => requests.filter((r) => r.table === "platform_owners" && r.method === "GET" && listed(r.query));

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ANON_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  const realFetch = globalThis.fetch;
  const realError = console.error;
  const realWarn = console.warn;
  globalThis.fetch = stub as typeof fetch;
  console.error = () => {};
  console.warn = () => {};
  try {
    const g = await import("../../lib/users/attach-guard");
    const { hashApiKey } = await import("../../lib/integrations/auth");
    const usersRoute = await import("../../app/api/users/route");
    const bulkRoute = await import("../../app/api/users/bulk/route");
    const employeesRoute = await import("../../app/api/integrations/employees/route");
    const acceptRoute = await import("../../app/api/invitations/accept/route");
    const adminsRoute = await import("../../app/api/super/tenants/[id]/admins/route");
    const REFUSED = { error: g.ATTACH_REFUSED_MESSAGE, code: g.ATTACH_REFUSED_CODE };

    /* ---------------- P1 ---------------- */
    console.log("\nP1, POST /api/users");
    const add = async (email: string, employee_id: string, extra: Row = {}) => {
      const res = await usersRoute.POST(new Request("http://lms.test/api/users", {
        method: "POST",
        body: JSON.stringify({ orgSlug: LIVE.slug, first_name: "Added", email, employee_id, lms_role: "user", node_id: "N1", ...extra }),
      }));
      return { status: res.status, body: (await res.json()) as Row };
    };
    for (const [title, who] of [
      ["P1, an active member of another organisation: 409 platform_owner_must_add, nothing written, no account made", OUTSIDER],
      ["P1, an inactive member of another organisation: 409, nothing written", LAPSED],
      ["P1, an account with no membership anywhere: 409, nothing written", NOWHERE],
    ] as const) {
      world();
      const got = await add(who.email, "E-ADDED");
      eq(title, [got.status, got.body, sideEffects()], [409, REFUSED, NOTHING]);
      eq("…no row here", memberOf(LIVE, who.id) ?? null, null);
    }
    world();
    {
      const got = await add(BOTH.email, "E-BOTH", { grade: "G7" });
      eq("P1, a member here who also belongs to another organisation: 200, the row here is updated",
        [got.status, memberOf(LIVE, BOTH.id)?.grade, memberOf(LIVE, BOTH.id)?.employee_id], [200, "G7", "E-BOTH"]);
      eq("…the row in the other organisation is as it was", [memberOf(SECOND, BOTH.id)?.status, memberOf(SECOND, BOTH.id)?.grade ?? null], ["active", null]);
    }
    world();
    {
      const got = await add("fresh.p1@example.test", "E-HERE");
      eq("P1, a new address with an employee ID another member here uses: 409 with the employee ID sentence, no account made",
        [got.status, got.body, sideEffects()], [409, { error: g.EMPLOYEE_ID_TAKEN_MESSAGE }, NOTHING]);
    }
    world();
    {
      const got = await add(HERE.email, "E-HERE", { grade: "G2" });
      eq("P1, an existing member saved again under their own employee ID: 200", [got.status, memberOf(LIVE, HERE.id)?.grade], [200, "G2"]);
    }
    world();
    tiesReadFails = true;
    {
      const got = await add(OUTSIDER.email, "E-ADDED");
      eq("P1, the memberships read fails: 503, nothing written, no account made",
        [got.status, got.body, sideEffects()], [503, { error: g.CHECK_UNAVAILABLE_MESSAGE }, NOTHING]);
    }
    world();
    filler = 1000;
    {
      const got = await add(OUTSIDER.email, "E-ADDED");
      eq("P1, an account beyond the first page of the account list, in another organisation only: 409, nothing written, no account made",
        [got.status, got.body, sideEffects()], [409, REFUSED, NOTHING]);
    }
    world();
    accountListFails = true;
    {
      const got = await add("fresh.p1b@example.test", "E-FRESH");
      eq("P1, the account list cannot be read: 503, nothing written, no account made",
        [got.status, /Nothing was changed; try again/.test(String(got.body.error)), sideEffects()], [503, true, NOTHING]);
    }
    for (const [how, extra] of [["no password: an invitation link", {}], ["a password", { password: "A-long-password-1" }]] as const) {
      world();
      unlisted = new Set(["unlisted.p1@example.test"]);
      const got = await add("unlisted.p1@example.test", "E-UNLISTED", extra);
      eq(`P1, the sign-in service answers that the address already has an account (${how}): 409 with the sentence, never its own text, nothing written`,
        [got.status, got.body, sideEffects().writes], [409, REFUSED, []]);
    }

    /* ---------------- P2 ---------------- */
    console.log("\nP2, POST /api/users/bulk");
    const HEADER = "first_name,unique_id,email,lms_role,node_id,status";
    const line = (email: string, employeeId: string) => `Person,${employeeId},${email},user,N1,active`;
    const upload = async (lines: string[]) => {
      const res = await bulkRoute.POST(new Request("http://lms.test/api/users/bulk", {
        method: "POST",
        body: JSON.stringify({ orgSlug: LIVE.slug, csv: [HEADER, ...lines].join("\n") }),
      }));
      return { status: res.status, body: (await res.json()) as Row & { results?: Array<{ row: number; status: string; message?: string }> } };
    };
    world();
    {
      const FRESH = "fresh.p2@example.test";
      const got = await upload([line(OUTSIDER.email, "E-OUT"), line(NOWHERE.email, "E-NOWHERE"), line(FRESH, "E-FRESH")]);
      const results = got.body.results ?? [];
      eq("P2, a member of another organisation, an account with no membership and a new address: 200; the first two rows skipped with the sentence, the third created",
        [got.status, results.map((r) => r.status), results.slice(0, 2).map((r) => r.message)],
        [200, ["skipped", "skipped", "invited"], [g.ATTACH_REFUSED_MESSAGE, g.ATTACH_REFUSED_MESSAGE]]);
      eq("…no row here for the first two, and one for the new account", [memberOf(LIVE, OUTSIDER.id) ?? null, memberOf(LIVE, NOWHERE.id) ?? null, memberOf(LIVE, idOf(FRESH) ?? "")?.employee_id],
        [null, null, "E-FRESH"]);
      eq("…the only profile written is the new account's, and one account is made",
        [requests.filter((r) => r.table === "profiles" && r.method === "POST").map((r) => (r.body as Row).id), sideEffects().links], [[idOf(FRESH)], 1]);
      eq("…one memberships read, for the two accounts that existed before the file",
        tiesReads().map((r) => (r.query.get("user_id") ?? "").replace(/^in\.\(|\)$/g, "").split(",").sort()), [[NOWHERE.id, OUTSIDER.id].sort()]);
    }
    world();
    {
      const TWICE = "twice.p2@example.test";
      const got = await upload([line(TWICE, "E-TWICE"), line(TWICE, "E-TWICE")]);
      eq("P2, the same new address twice in one file: the second row updates the account the first row made",
        [got.status, (got.body.results ?? []).map((r) => r.status), sideEffects().links, members.filter((r) => r.user_id === idOf(TWICE)).length],
        [200, ["invited", "updated"], 1, 1]);
    }
    world();
    {
      const got = await upload([line("first.p2@example.test", "E-DUP"), line("second.p2@example.test", "E-DUP")]);
      const results = got.body.results ?? [];
      eq("P2, a row whose employee ID an earlier row of the file took: skipped with the employee ID sentence",
        [got.status, results.map((r) => r.status), results[1]?.message, idOf("second.p2@example.test"), sideEffects().links],
        [200, ["invited", "skipped"], g.EMPLOYEE_ID_TAKEN_MESSAGE, null, 1]);
    }
    world();
    {
      const got = await upload([line(HERE.email, "E-BOTH")]);
      eq("…a row whose employee ID another member here holds: skipped with the employee ID sentence, nothing written",
        [got.status, (got.body.results ?? []).map((r) => [r.status, r.message]), sideEffects()], [200, [["skipped", g.EMPLOYEE_ID_TAKEN_MESSAGE]], NOTHING]);
    }
    world();
    tiesReadFails = true;
    {
      const got = await upload([line(OUTSIDER.email, "E-OUT"), line("fresh.p2b@example.test", "E-FRESH")]);
      eq("P2, the memberships read fails: 503 before any row, nothing written",
        [got.status, got.body.error, got.body.results ?? null, sideEffects(), allWrites()], [503, g.CHECK_UNAVAILABLE_MESSAGE, null, NOTHING, []]);
    }
    world();
    filler = 1000;
    {
      const got = await upload([line(OUTSIDER.email, "E-OUT")]);
      eq("P2, an account beyond the first page of the account list, in another organisation only: skipped with the sentence, nothing written",
        [got.status, (got.body.results ?? []).map((r) => [r.status, r.message]), sideEffects()], [200, [["skipped", g.ATTACH_REFUSED_MESSAGE]], NOTHING]);
    }
    world();
    accountListFails = true;
    {
      const got = await upload([line("fresh.p2c@example.test", "E-FRESH")]);
      eq("P2, the account list cannot be read: 503 before any row, nothing written",
        [got.status, /Nothing was changed; try again/.test(String(got.body.error)), got.body.results ?? null, sideEffects(), allWrites()], [503, true, null, NOTHING, []]);
    }
    world();
    unlisted = new Set(["unlisted.p2@example.test"]);
    {
      const FRESH = "fresh.p2d@example.test";
      const got = await upload([line("unlisted.p2@example.test", "E-UNLISTED"), line(FRESH, "E-FRESH")]);
      const results = got.body.results ?? [];
      eq("P2, a row the sign-in service answers as already registered: skipped with the sentence, never its own text; the next row goes on",
        [got.status, results.map((r) => r.status), results[0]?.message, memberOf(LIVE, idOf(FRESH) ?? "")?.employee_id],
        [200, ["skipped", "invited"], g.ATTACH_REFUSED_MESSAGE, "E-FRESH"]);
    }

    /* ---------------- P3 ---------------- */
    console.log("\nP3, PUT /api/integrations/employees (create)");
    const keyWorld = () => world({ apiKeys: [{ id: "k-live", organization_id: LIVE.id, is_active: true, key_hash: hashApiKey(API_KEY) }] });
    const sync = async (body: Row) => {
      // Let the key check's usage stamp of the previous case land first.
      await new Promise((r) => setTimeout(r, 0));
      requests = [];
      authCalls = [];
      const res = await employeesRoute.PUT(new Request("http://lms.test/api/integrations/employees", {
        method: "PUT",
        headers: { authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify(body),
      }));
      return { status: res.status, body: (await res.json()) as Row };
    };
    const create = (email: string) => sync({ employee_id: "E-SYNC-NEW", email, first_name: "Sync" });
    for (const [title, who] of [
      ["P3, an account found by email with no row here: 409 platform_owner_must_add, nothing written", NOWHERE],
      ["…an account found by email with a row in another organisation only: 409, nothing written", OUTSIDER],
      ["P3, an account found by email with a learner row here and a row elsewhere: 409, nothing written", BOTH],
      ["P3, a platform owner found by email with a learner row here: 409, nothing written", OWNER_HERE],
    ] as const) {
      keyWorld();
      const before = JSON.stringify(members);
      const got = await create(who.email);
      eq(title, [got.status, got.body, sideEffects(), JSON.stringify(members) === before], [409, REFUSED, NOTHING, true]);
    }
    keyWorld();
    {
      const got = await create(ADMIN_HERE.email);
      eq("P3, an account found by email that holds an administrator row here: 403, nothing written",
        [got.status, got.body, sideEffects(), memberOf(LIVE, ADMIN_HERE.id)?.role, memberOf(LIVE, ADMIN_HERE.id)?.employee_id],
        [403, { error: "Admin accounts are not managed via the integration" }, NOTHING, "admin", "E-ADMIN"]);
    }
    keyWorld();
    {
      const before = JSON.stringify(memberOf(LIVE, ANALYST_HERE.id));
      const got = await create(ANALYST_HERE.email);
      eq("P3, an account found by email with a data analyst row here only: 403, nothing written",
        [got.status, got.body, sideEffects(), JSON.stringify(memberOf(LIVE, ANALYST_HERE.id)) === before],
        [403, { error: "Admin accounts are not managed via the integration" }, NOTHING, true]);
    }
    keyWorld();
    {
      members = members.map((r) => (r.user_id === ANALYST_HERE.id ? { ...r, status: "inactive" } : r));
      const before = JSON.stringify(members);
      const got = await sync({ employee_id: "E-ANALYST", first_name: "Again", phone: "+910000000000" });
      eq("P3, the update branch for a data analyst row: 403, nothing written",
        [got.status, got.body, sideEffects(), JSON.stringify(members) === before, memberOf(LIVE, ANALYST_HERE.id)?.status],
        [403, { error: "Admin accounts are not managed via the integration" }, NOTHING, true, "inactive"]);
    }
    keyWorld();
    {
      const got = await sync({ employee_id: "E-HERE", first_name: "Again" });
      eq("…the update branch for a learner row: 200, updated", [got.status, got.body.action], [200, "updated"]);
    }
    keyWorld();
    {
      await new Promise((r) => setTimeout(r, 0));
      requests = [];
      const res = await employeesRoute.DELETE(new Request("http://lms.test/api/integrations/employees", {
        method: "DELETE",
        headers: { authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify({ employee_id: "E-ANALYST" }),
      }));
      const got = { status: res.status, body: (await res.json()) as Row };
      eq("DELETE for a data analyst row: deactivated",
        [got.status, got.body.action, memberOf(LIVE, ANALYST_HERE.id)?.status, memberOf(LIVE, ANALYST_HERE.id)?.role], [200, "deactivated", "inactive", "data_analyst"]);
    }
    keyWorld();
    {
      const got = await create(HERE.email);
      const upserts = requests.filter((r) => r.table === "organization_members" && r.method === "POST").map((r) => (r.body as Row).role);
      eq("P3, an account found by email with a learner row here only: 200, the row keeps role user",
        [got.status, memberOf(LIVE, HERE.id)?.role, memberOf(LIVE, HERE.id)?.employee_id, upserts], [200, "user", "E-SYNC-NEW", ["user"]]);
    }
    keyWorld();
    {
      members = members.map((r) => (r.user_id === HERE.id ? { ...r, role: "member" } : r));
      const got = await create(HERE.email);
      eq("…a learner stored as member keeps role member", [got.status, memberOf(LIVE, HERE.id)?.role], [200, "member"]);
    }
    keyWorld();
    tiesReadFails = true;
    {
      const got = await create(HERE.email);
      eq("P3, the memberships read fails: 503, nothing written", [got.status, got.body, sideEffects()], [503, { error: g.CHECK_UNAVAILABLE_MESSAGE }, NOTHING]);
    }
    keyWorld();
    ownersReadFails = true;
    {
      const got = await create(HERE.email);
      eq("P3, the platform owners read fails: 503, nothing written", [got.status, got.body, sideEffects()], [503, { error: g.CHECK_UNAVAILABLE_MESSAGE }, NOTHING]);
    }
    keyWorld();
    {
      const FRESH = "fresh.p3@example.test";
      const got = await create(FRESH);
      eq("P3, a new address: 200, a new row with role user",
        [got.status, sideEffects().accountsMade, memberOf(LIVE, idOf(FRESH) ?? "")?.role, memberOf(LIVE, idOf(FRESH) ?? "")?.employee_id], [200, 1, "user", "E-SYNC-NEW"]);
    }
    keyWorld();
    {
      const got = await sync({ employee_id: "E-HERE", first_name: "Again" });
      eq("P3, the update branch by employee ID makes no account check",
        [got.status, got.body.action, tiesReads().length, ownersReads().length, authCalls.filter((c) => c.includes("/admin/users")).length], [200, "updated", 0, 0, 0]);
    }
    keyWorld();
    accountListFails = true;
    {
      const got = await create(HERE.email);
      eq("P3, the account list cannot be read: 503, nothing written", [got.status, got.body, sideEffects()], [503, { error: g.CHECK_UNAVAILABLE_MESSAGE }, NOTHING]);
    }
    keyWorld();
    filler = 1000;
    {
      const before = JSON.stringify(members);
      const got = await create(OUTSIDER.email);
      eq("P3, an account beyond the first page of the account list, in another organisation only: 409, nothing written",
        [got.status, got.body, sideEffects(), JSON.stringify(members) === before], [409, REFUSED, NOTHING, true]);
    }
    keyWorld();
    unlisted = new Set(["unlisted.p3@example.test"]);
    {
      const got = await create("unlisted.p3@example.test");
      eq("P3, the sign-in service answers that the address already has an account: 409 with the sentence, never its own text, nothing written",
        [got.status, got.body, sideEffects().writes], [409, REFUSED, []]);
    }

    /* ---------------- P4 ---------------- */
    console.log("\nP4, POST /api/invitations/accept");
    const invitation = (email: string): Row => ({
      id: "inv-1", token: "t-1", organization_id: LIVE.id, email, role: "user", accepted_at: null, expires_at: "2100-01-01T00:00:00Z",
    });
    const accept = async () => {
      const res = await acceptRoute.POST(new Request("http://lms.test/api/invitations/accept", { method: "POST", body: JSON.stringify({ token: "t-1", password: "a-long-password-1" }) }));
      return { status: res.status, body: (await res.json()) as Row };
    };
    const untouched = () => [sideEffects(), invitations[0]?.accepted_at ?? null, authCalls.filter((c) => c.startsWith("PUT ") || c === "POST /auth/v1/token")];
    for (const [title, who] of [
      ["P4, an invitation for a member of another organisation: 409 with the invitation sentence, no write, the invitation still open", OUTSIDER],
      ["P4, an invitation for an account with no membership anywhere: 409, no write, the invitation still open", NOWHERE],
    ] as const) {
      world({ invitations: [invitation(who.email)] });
      const got = await accept();
      eq(title, [got.status, got.body, ...untouched()], [409, { error: g.INVITE_REFUSED_MESSAGE, code: g.ATTACH_REFUSED_CODE }, NOTHING, null, []]);
      eq("…no row here", memberOf(LIVE, who.id) ?? null, null);
    }
    world({ invitations: [invitation(HERE.email)] });
    {
      const got = await accept();
      eq("P4, an invitation for an existing member here: accepted",
        [got.status, got.body.ok, typeof invitations[0].accepted_at, memberOf(LIVE, HERE.id)?.status], [200, true, "string", "active"]);
    }
    world({ invitations: [invitation(OUTSIDER.email)] });
    tiesReadFails = true;
    {
      const got = await accept();
      eq("P4, the memberships read fails: 503, no write, the invitation still open",
        [got.status, got.body, ...untouched()], [503, { error: g.CHECK_UNAVAILABLE_MESSAGE }, NOTHING, null, []]);
    }
    world({ invitations: [invitation(OUTSIDER.email)] });
    accountListFails = true;
    {
      const got = await accept();
      eq("P4, the account list cannot be read: 503, no write, the invitation still open",
        [got.status, got.body, ...untouched()], [503, { error: g.CHECK_UNAVAILABLE_MESSAGE }, NOTHING, null, []]);
    }
    world({ invitations: [invitation(OUTSIDER.email)] });
    filler = 1000;
    {
      const got = await accept();
      eq("P4, an account beyond the first page of the account list, in another organisation only: 409, no write, the invitation still open",
        [got.status, got.body, ...untouched()], [409, { error: g.INVITE_REFUSED_MESSAGE, code: g.ATTACH_REFUSED_CODE }, NOTHING, null, []]);
    }
    world({ invitations: [invitation("unlisted.p4@example.test")] });
    unlisted = new Set(["unlisted.p4@example.test"]);
    {
      const got = await accept();
      eq("P4, the sign-in service answers that the address already has an account: 409 with the invitation sentence, never its own text, no write, the invitation still open",
        [got.status, got.body, sideEffects().writes, invitations[0]?.accepted_at ?? null], [409, { error: g.INVITE_REFUSED_MESSAGE, code: g.ATTACH_REFUSED_CODE }, [], null]);
    }

    /* ---------------- P5 ---------------- */
    console.log("\nP5, POST /api/super/tenants/[id]/admins");
    // The platform owner (the session) holds no row in the tenant. RETURNING
    // has an inactive learner row here.
    const RETURNING: Account = { id: "u-returning", email: "returning@example.test" };
    const consoleWorld = () => world({ sessionRow: false, platformOwner: true, extraAccounts: [RETURNING], extraMembers: [row(LIVE, "user", "inactive", RETURNING.id)] });
    const url = `http://lms.test/api/super/tenants/${LIVE.id}/admins`;
    const ctx = () => ({ params: Promise.resolve({ id: LIVE.id }) });
    const consoleAdd = async (body: Row) => {
      const res = await adminsRoute.POST(new Request(url, { method: "POST", body: JSON.stringify(body) }), ctx());
      return { status: res.status, body: (await res.json()) as Row };
    };
    const audit = () => requests.filter((r) => r.table === "platform_audit_log" && r.method === "POST").map((r) => r.body as Row);
    consoleWorld();
    {
      const got = await consoleAdd({ email: OUTSIDER.email, role: "user" });
      eq("P5, role user for a member of another organisation without a reason: 409 reason_required, other_organisations 1, nothing written",
        [got.status, got.body, allWrites(), sideEffects()],
        [409, { error: g.REASON_REQUIRED_MESSAGE, code: g.REASON_REQUIRED_CODE, other_organisations: 1 }, [], NOTHING]);
    }
    consoleWorld();
    {
      const got = await consoleAdd({ email: OUTSIDER.email, role: "user", reason: "  QA: confirmed with both organisations  " });
      const profileWrites = requests.filter((r) => r.table === "profiles" && r.method === "POST");
      const a = audit()[0] ?? {};
      eq("P5, the same with a reason: 200, a row with role user, the profile left as it was, the audit row tenant.add_member with the reason",
        [got.status, memberOf(LIVE, OUTSIDER.id)?.role, memberOf(LIVE, OUTSIDER.id)?.status,
          profileWrites.map((r) => /resolution=ignore-duplicates/.test(r.prefer)),
          [a.action, a.target_id, (a.metadata as Row | undefined)?.reason, (a.metadata as Row | undefined)?.other_organisations]],
        [200, "user", "active", [true], ["tenant.add_member", LIVE.id, "QA: confirmed with both organisations", 1]]);
      eq("…the answer carries other_organisations and the reason and says the audit row was written; no account is made",
        [got.body.other_organisations, sideEffects().accountsMade, [got.body.reason, got.body.audited]], [1, 0, ["QA: confirmed with both organisations", true]]);
      eq("P5, an add with a reason: the answer carries the after-add steps", got.body.after_add_steps, g.AFTER_ADD_STEPS);
      eq("…no key of the answer names a password", Object.keys(got.body).filter((k) => /pass/i.test(k)), []);
    }
    consoleWorld();
    auditWriteFails = true;
    {
      const got = await consoleAdd({ email: OUTSIDER.email, role: "user", reason: "QA: confirmed with both organisations" });
      eq("P5, the audit row cannot be written: 200, the answer says audited false and carries the reason",
        [got.status, got.body.audited, got.body.reason, memberOf(LIVE, OUTSIDER.id)?.status, audit().length],
        [200, false, "QA: confirmed with both organisations", "active", 1]);
    }
    consoleWorld();
    {
      const got = await consoleAdd({ email: NOWHERE.email, role: "user" });
      eq("P5, an account with no membership, without a reason: 409 reason_required, other_organisations 0",
        [got.status, got.body, allWrites()], [409, { error: g.REASON_REQUIRED_MESSAGE, code: g.REASON_REQUIRED_CODE, other_organisations: 0 }, []]);
      const short = await consoleAdd({ email: NOWHERE.email, role: "user", reason: "  too short  " });
      eq("…a reason under 10 characters, once trimmed: the same answer", [short.status, short.body.code, allWrites()], [409, g.REASON_REQUIRED_CODE, []]);
    }
    consoleWorld();
    {
      const got = await consoleAdd({ email: "fresh.p5@example.test", role: "user", reason: "QA: a new person for this organisation" });
      eq("P5, role user for a new address: 400, no account made",
        [got.status, got.body, sideEffects(), allWrites()], [400, { error: g.NEW_MEMBER_REFUSED_MESSAGE }, NOTHING, []]);
    }
    consoleWorld();
    {
      const got = await consoleAdd({ email: RETURNING.email, role: "user" });
      eq("P5, an account with a row here: no reason needed",
        [got.status, memberOf(LIVE, RETURNING.id)?.status, memberOf(LIVE, RETURNING.id)?.role, got.body.other_organisations], [200, "active", "user", 0]);
      eq("…the audit row says tenant.add_member, with no reason", audit().map((a) => [a.action, (a.metadata as Row).reason]), [["tenant.add_member", null]]);
      eq("…an add without a reason carries no after-add steps", "after_add_steps" in got.body, false);
    }
    consoleWorld();
    {
      const got = await consoleAdd({ email: BOTH.email, role: "admin" });
      eq("…an administrator role for an account with a row here needs no reason either: tenant.add_admin",
        [got.status, memberOf(LIVE, BOTH.id)?.role, audit().map((a) => a.action)], [200, "admin", ["tenant.add_admin"]]);
    }
    consoleWorld();
    {
      const got = await consoleAdd({ email: LAPSED.email, role: "admin" });
      eq("…an administrator role for an account with no row here needs a reason too", [got.status, got.body.code, allWrites()], [409, g.REASON_REQUIRED_CODE, []]);
    }
    consoleWorld();
    tiesReadFails = true;
    {
      const got = await consoleAdd({ email: OUTSIDER.email, role: "user", reason: "QA: confirmed with both organisations" });
      eq("P5, the memberships read fails: 503, nothing written", [got.status, /try again/i.test(String(got.body.error)), allWrites(), sideEffects()], [503, true, [], NOTHING]);
    }
    consoleWorld();
    accountListFails = true;
    {
      const got = await consoleAdd({ email: OUTSIDER.email, role: "user", reason: "QA: confirmed with both organisations" });
      eq("P5, the account list cannot be read: 503, nothing written, no account made",
        [got.status, /try again/i.test(String(got.body.error)), allWrites(), sideEffects()], [503, true, [], NOTHING]);
    }
    consoleWorld();
    filler = 1000;
    {
      const got = await consoleAdd({ email: OUTSIDER.email, role: "user" });
      eq("P5, an account beyond the first page of the account list is found: 409 reason_required, other_organisations 1, no account made",
        [got.status, got.body.code, got.body.other_organisations, allWrites(), sideEffects()], [409, g.REASON_REQUIRED_CODE, 1, [], NOTHING]);
    }
  } finally {
    globalThis.fetch = realFetch;
    console.error = realError;
    console.warn = realWarn;
    (Module as unknown as { _load: (...a: unknown[]) => unknown })._load = load;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : "test crashed");
  process.exit(1);
});
