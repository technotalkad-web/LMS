/**
 * Unit test for one rule on every path that writes the role of an existing
 * member of the caller's organisation: only a super owner (or a legacy
 * owner) may change the row of a super owner or a legacy owner, and only a
 * super owner may make someone a super owner. The edit route,
 * app/api/users/[userId]/route.ts, holds the rule; its answers are the
 * answers to match, read from that route in this file.
 *
 *   (a) POST /api/users, the add of a person whose account and row exist:
 *       an administrator naming a super owner or a legacy owner gets the
 *       edit route's 403 and body, and nothing is written for that person
 *       (no profile, no row); a super owner or a legacy owner may; an
 *       administrator may change an ordinary member's role; an
 *       administrator naming the role super_owner gets the edit route's
 *       other 403 and nothing is written; a failed read of the person's
 *       row answers 503 and writes nothing;
 *   (b) POST /api/users/bulk: the same, row by row. A refused row is
 *       reported as skipped with the edit route's sentence, nothing is
 *       written for that person, and the file's other rows go on; a failed
 *       read of who holds those roles answers 503 before any row;
 *   (c) POST /api/invitations/accept: the invitation acts for the person
 *       who made it (invited_by), with the role their membership here holds
 *       while it counts. An invitation to a super owner's or a legacy
 *       owner's address that no super owner here made gets the edit route's
 *       403 and body, with no write, no account change and no sign-in, and
 *       that check reads no platform owner; one a super owner made is
 *       applied. An invitation naming super_owner or owner is applied when a
 *       super owner here made it. The console's invitation of a new
 *       organisation's first super owner is made by a platform owner, who
 *       holds no row there: a platform owner's invitation naming super_owner
 *       is applied only to a new address. An existing account with no row
 *       here gets ADR 0038's 409 platform_owner_must_add, with nothing
 *       written: the platform owner adds such a person from the console. To
 *       a person who holds a row here, at any status, and for the legacy
 *       role owner, it gets the edit route's appoint answer, with nothing
 *       written. The role of a row the
 *       person already holds is written only after the password test
 *       passes. When it does not pass, no role is written, the invitation
 *       stays open, and the answer follows what the sign-in service says:
 *       401 with a sentence to try again for a wrong password, 429 when it
 *       limits the rate, 503 when it gives no verdict. A failed read of that
 *       row, or of the platform owners, answers 503 with nothing written;
 *   (d) PUT /api/integrations/employees, the sync's create of a new
 *       employee_id: when the address belongs to an account that is a super
 *       owner, a legacy owner or an administrator here (at any status), the
 *       answer is the sync's 403 for administrator accounts and nothing is
 *       written for that person (no account change, no profile, no row); an
 *       ordinary member's row takes the new employee_id; a failed read of
 *       the account's row answers 503 and writes nothing.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/member-role-rule.test.ts   (or npm run test:unit)
 */
import Module from "node:module";
import { createHash } from "node:crypto";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Req = { method: string; table: string; select: string; query: URLSearchParams; body: unknown };
type Account = { id: string; email: string; password: string };
type Answer = { status: number; body: Row };

const SUPABASE = "http://stub.supabase.test";
const ANON_KEY = "stub-anon-key";
const SERVICE_KEY = "stub-service-key";
/** The signed-in caller of the add, the import and the edit route. */
const ME = { id: "u-me", aud: "authenticated", role: "authenticated", email: "caller@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: ME });

const LIVE = { id: "o-live", name: "Live", slug: "live", deleted_at: null as string | null, allowed_email_domains: null, require_manager_fields: false };
// The people of LIVE: S holds super_owner and O the legacy owner role; T and
// B are learners; AD is an administrator and SO a super owner, who make
// invitations in (c).
const S: Account = { id: "u-s", email: "super@example.test", password: "s-password-1" };
const O: Account = { id: "u-o", email: "owner@example.test", password: "o-password-1" };
const T: Account = { id: "u-t", email: "target@example.test", password: "t-password-1" };
const B: Account = { id: "u-b", email: "bystander@example.test", password: "b-password-1" };
const AD: Account = { id: "u-ad", email: "admin@example.test", password: "ad-password-1" };
const SO: Account = { id: "u-so", email: "second-owner@example.test", password: "so-password-1" };
const EMPLOYEE_ID: Record<string, string> = { [S.id]: "E-S", [O.id]: "E-O", [T.id]: "E-T", [B.id]: "E-B", [AD.id]: "E-AD", [SO.id]: "E-SO" };
// Two makers of invitations in (c) who hold no row in LIVE: PO is a platform
// owner and X is not.
const PO: Account = { id: "u-po", email: "platform-owner@example.test", password: "po-password-1" };
const X: Account = { id: "u-x", email: "outsider@example.test", password: "x-password-1" };
/** The organisation's sync key in (d), and the hash the key table holds. */
const API_KEY = `ambk_${"0123456789abcdef".repeat(3)}`;
const API_KEY_ROW = { id: "key-1", organization_id: LIVE.id, is_active: true, key_hash: createHash("sha256").update(API_KEY).digest("hex") };

/* ---------------- the world behind the stub ---------------- */
let orgs: Row[] = [];
let members: Row[] = [];
let accounts: Account[] = [];
let invitations: Row[] = [];
let platformOwners: Row[] = [];
let requests: Req[] = [];
/** Every call, data API and auth server alike, in order, as "METHOD path". */
let calls: string[] = [];
let failRead: (table: string, q: URLSearchParams) => boolean = () => false;
/** What the sign-in service answers to a password, when a case sets it; null tests the password. */
let tokenAnswer: null | (() => Response) = null;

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
    if (RESERVED.has(k)) return true;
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
  for (const c of select.split(",")) out[c.trim()] = r[c.trim()] ?? null;
  return out;
};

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
  if (p === "/auth/v1/user") return json(ME);
  calls.push(`${method} ${p}`);
  if (p.startsWith("/auth/v1/")) return authServer(method, p, body);
  if (!p.startsWith("/rest/v1/")) return json({ message: "unexpected" }, 500);
  requests.push({ method, table, select, query: q, body });
  if (method !== "GET") return write(method, table, q, body, h.get("prefer") ?? "");
  if (failRead(table, q)) return json({ code: "XX000", message: "stub read failure" }, 500);
  const page = (rows: Row[]) => {
    const offset = Number(q.get("offset") ?? 0);
    const limit = q.has("limit") ? Number(q.get("limit")) : rows.length;
    return json(rows.slice(offset, offset + limit).map((r) => project(r, select)));
  };
  if (table === "organizations") return page(orgs.filter((r) => matches(r, q)));
  if (table === "organization_members") {
    return page(members.filter((r) => matches(r, q)).sort((a, b) => String(a.user_id).localeCompare(String(b.user_id))));
  }
  if (table === "profiles") return json([{ must_change_password: false }]);
  if (table === "platform_owners") return page(platformOwners.filter((r) => matches(r, q)));
  if (table === "org_api_keys") {
    // The organisation is embedded as PostgREST embeds a to-one relation.
    return json([API_KEY_ROW].filter((r) => matches(r, q)).map((r) => {
      const o = orgs.find((x) => x.id === r.organization_id);
      return { ...r, organizations: o ? { slug: o.slug, deleted_at: o.deleted_at } : null };
    }));
  }
  if (table === "invitations") {
    // The organisation is embedded as PostgREST embeds a to-one relation.
    return json(invitations.filter((r) => matches(r, q)).map((r) => {
      const o = orgs.find((x) => x.id === r.organization_id);
      return { ...r, organizations: o ? { deleted_at: o.deleted_at } : null };
    }));
  }
  return json([]);
};

const userJson = (a: { id: string; email: string }) => ({ id: a.id, aud: "authenticated", role: "authenticated", email: a.email, email_confirmed_at: "2026-01-01T00:00:00Z", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
/** The auth server: the admin list of accounts, a new account, and a password sign-in that tests the password. */
function authServer(method: string, p: string, body: unknown): Response {
  if (p === "/auth/v1/admin/users" && method === "GET") return json({ users: accounts.map(userJson), aud: "authenticated" });
  if (p === "/auth/v1/admin/users" && method === "POST") {
    const b = body as { email: string; password?: string };
    const a = { id: `u-new-${accounts.length + 1}`, email: b.email, password: b.password ?? "" };
    accounts.push(a);
    return json(userJson(a));
  }
  if (p === "/auth/v1/token") {
    if (tokenAnswer) return tokenAnswer();
    const b = (body ?? {}) as { email?: string; password?: string };
    const a = accounts.find((x) => x.email === b.email);
    if (!a || a.password !== b.password) {
      return json({ code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400);
    }
    return json({ access_token: "stub-token-2", refresh_token: "r2", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: userJson(a) });
  }
  return json({ message: "unexpected" }, 500);
}
/**
 * A write. An insert or upsert of a member row merges into the row it meets
 * (or leaves it when it asks to ignore duplicates); a new row starts active.
 * An update changes the rows it matches. A function call answers null (no
 * plan limit).
 */
function write(method: string, table: string, q: URLSearchParams, body: unknown, prefer: string): Response {
  if (table.startsWith("rpc/")) return json(null);
  if (table === "organization_members" && method === "POST") {
    const ignoreDuplicates = /resolution=ignore-duplicates/.test(prefer);
    for (const rec of (Array.isArray(body) ? body : [body]) as Row[]) {
      const hit = members.find((r) => r.organization_id === rec.organization_id && r.user_id === rec.user_id);
      if (hit) { if (!ignoreDuplicates) Object.assign(hit, rec); }
      else members.push({ status: "active", ...rec });
    }
    return new Response(null, { status: 201 });
  }
  if (method === "PATCH") {
    const rows = table === "organization_members" ? members : table === "invitations" ? invitations : [];
    for (const r of rows.filter((x) => matches(x, q))) Object.assign(r, body as Row);
    return new Response(null, { status: 204 });
  }
  return new Response(null, { status: 201 });
}

const row = (a: { id: string }, role: string, status = "active"): Row => ({
  organization_id: LIVE.id, user_id: a.id, role, status, employee_id: EMPLOYEE_ID[a.id] ?? null,
});
/**
 * LIVE with its six people, and the caller's row when a role is given; PO is
 * the one platform owner. extraAccounts are accounts that hold no row in LIVE.
 */
const world = (o: { callerRole?: string; invitations?: Row[]; failRead?: (table: string, q: URLSearchParams) => boolean; extraAccounts?: Account[] } = {}) => {
  orgs = [{ ...LIVE }];
  members = [
    ...(o.callerRole ? [row(ME, o.callerRole)] : []),
    row(S, "super_owner"), row(O, "owner"), row(T, "user"), row(B, "user"), row(AD, "admin"), row(SO, "super_owner"),
  ];
  accounts = [S, O, T, B, AD, SO, ...(o.extraAccounts ?? [])].map((a) => ({ ...a }));
  invitations = (o.invitations ?? []).map((r) => ({ ...r }));
  platformOwners = [{ user_id: PO.id }];
  requests = [];
  calls = [];
  failRead = o.failRead ?? (() => false);
  tokenAnswer = null;
};
const memberOf = (a: { id: string }) => members.find((r) => r.organization_id === LIVE.id && r.user_id === a.id);
const snapshot = (a: { id: string }) => ({ ...memberOf(a) });
/** Every data write other than a function call, as "METHOD table". */
const writes = () => requests.filter((r) => r.method !== "GET" && !r.table.startsWith("rpc/")).map((r) => `${r.method} ${r.table}`);
/** True when a write names that person, in its body or in its filter. */
const namesPerson = (r: Req, id: string) =>
  ((Array.isArray(r.body) ? r.body : [r.body]) as Array<Row | null>).some((b) => !!b && (b.id === id || b.user_id === id)) ||
  r.query.get("user_id") === `eq.${id}` || r.query.get("id") === `eq.${id}`;
const writesFor = (a: { id: string }) => requests.filter((r) => r.method !== "GET" && namesPerson(r, a.id)).map((r) => `${r.method} ${r.table}`);
/** Calls to the auth server other than reading the list of accounts. */
const accountCalls = () => calls.filter((c) => c.includes("/auth/v1/") && c !== "GET /auth/v1/admin/users");
/** True when the platform owners were read, whatever the read answered. */
const platformOwnersRead = () => requests.some((r) => r.table === "platform_owners");

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ANON_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  const realFetch = globalThis.fetch;
  const realError = console.error;
  globalThis.fetch = stub as typeof fetch;
  console.error = () => {};
  try {
    const editRoute = await import("../../app/api/users/[userId]/route");
    const usersRoute = await import("../../app/api/users/route");
    const bulkRoute = await import("../../app/api/users/bulk/route");
    const acceptRoute = await import("../../app/api/invitations/accept/route");
    const employeesRoute = await import("../../app/api/integrations/employees/route");

    const answer = async (res: Response): Promise<Answer> => ({ status: res.status, body: (await res.json()) as Row });
    const editUser = async (a: Account, body: Row) =>
      answer(await editRoute.PATCH(
        new Request(`http://lms.test/api/users/${a.id}?orgSlug=${LIVE.slug}`, { method: "PATCH", body: JSON.stringify(body) }),
        { params: Promise.resolve({ userId: a.id }) }
      ));

    console.log("\nthe answers to match, from the edit route");
    world({ callerRole: "admin" });
    const modifyAnswer = await editUser(S, { lms_role: "user" });
    eq("an administrator changing a super owner's role: 403, only super owners", modifyAnswer,
      { status: 403, body: { error: "Only super owners can modify another super owner" } });
    eq("…nothing is written", [writes(), memberOf(S)?.role], [[], "super_owner"]);
    world({ callerRole: "admin" });
    const appointAnswer = await editUser(T, { lms_role: "super_owner" });
    eq("an administrator naming super_owner: 403, only super owners appoint", appointAnswer,
      { status: 403, body: { error: "Only super owners can appoint other super owners" } });
    eq("…nothing is written", [writes(), memberOf(T)?.role], [[], "user"]);

    console.log("\n(a) POST /api/users: the add of a person who is already a member");
    {
      const addPerson = async (a: Account, lmsRole: string) =>
        answer(await usersRoute.POST(new Request("http://lms.test/api/users", {
          method: "POST",
          body: JSON.stringify({ orgSlug: LIVE.slug, first_name: "Person", email: a.email, employee_id: EMPLOYEE_ID[a.id], lms_role: lmsRole, node_id: "node-1" }),
        })));

      for (const [who, a, lmsRole] of [
        ["a super owner", S, "user"],
        ["a super owner", S, "admin"],
        ["a legacy owner", O, "data_analyst"],
      ] as Array<[string, Account, string]>) {
        world({ callerRole: "admin" });
        const before = snapshot(a);
        const got = await addPerson(a, lmsRole);
        eq(`an administrator adds ${who} again with role ${lmsRole}: the edit route's answer`, got, modifyAnswer);
        eq("…nothing is written for that person (no profile, no row) and nothing else", [writesFor(a), writes()], [[], []]);
        eq("…the row is as it was", memberOf(a), before);
      }
      for (const callerRole of ["super_owner", "owner"]) {
        world({ callerRole });
        const got = await addPerson(S, "admin");
        eq(`${callerRole === "owner" ? "a legacy owner" : "a super owner"} adds a super owner again with role admin: 200, the row takes the role`,
          [got.status, memberOf(S)?.role], [200, "admin"]);
      }
      world({ callerRole: "admin" });
      {
        const got = await addPerson(T, "data_analyst");
        eq("an administrator adds an ordinary member again with role data_analyst: 200, the row takes the role",
          [got.status, memberOf(T)?.role, memberOf(T)?.status], [200, "data_analyst", "active"]);
      }
      world({ callerRole: "admin" });
      {
        const before = snapshot(T);
        const got = await addPerson(T, "super_owner");
        eq("an administrator names super_owner for a member: the edit route's answer", got, appointAnswer);
        eq("…nothing is written, the row is as it was", [writes(), memberOf(T)], [[], before]);
      }
      world({ callerRole: "super_owner" });
      {
        const got = await addPerson(T, "super_owner");
        eq("a super owner names super_owner for a member: 200, the row takes the role", [got.status, memberOf(T)?.role], [200, "super_owner"]);
      }
      world({ callerRole: "admin", failRead: (table, q) => table === "organization_members" && q.get("user_id") === `eq.${T.id}` });
      {
        const before = snapshot(T);
        const got = await addPerson(T, "data_analyst");
        eq("the read of the person's row fails: 503, try again", [got.status, /Nothing was changed; try again/.test(String(got.body.error))], [503, true]);
        eq("…nothing is written, the row is as it was", [writes(), memberOf(T)], [[], before]);
      }
    }

    console.log("\n(b) POST /api/users/bulk: the import, row by row");
    {
      const HEADER = "first_name,unique_id,email,lms_role,node_id";
      const line = (a: Account, lmsRole: string) => `Person,${EMPLOYEE_ID[a.id]},${a.email},${lmsRole},node-1`;
      const upload = async (lines: string[]) => {
        const got = await answer(await bulkRoute.POST(new Request("http://lms.test/api/users/bulk", {
          method: "POST",
          body: JSON.stringify({ orgSlug: LIVE.slug, csv: [HEADER, ...lines].join("\n") }),
        })));
        const results = ((got.body.results ?? []) as Array<{ row: number; status: string; message?: string }>)
          .map((r) => [r.row, r.status, r.message ?? null]);
        return { ...got, results, summary: got.body.summary as Row | undefined };
      };

      world({ callerRole: "admin" });
      {
        const beforeS = snapshot(S);
        const beforeO = snapshot(O);
        const got = await upload([line(S, "user"), line(O, "admin"), line(T, "data_analyst"), line(B, "admin")]);
        eq("an administrator's file names a super owner, a legacy owner and two learners: 200; the first two rows skipped with the edit route's sentence, the others updated",
          [got.status, got.results], [200, [
            [1, "skipped", modifyAnswer.body.error],
            [2, "skipped", modifyAnswer.body.error],
            [3, "updated", null],
            [4, "updated", null],
          ]]);
        eq("…the summary counts them", [got.summary?.skipped, got.summary?.updated], [2, 2]);
        eq("…nothing is written for the super owner or the legacy owner", [writesFor(S), writesFor(O)], [[], []]);
        eq("…their rows are as they were", [memberOf(S), memberOf(O)], [beforeS, beforeO]);
        eq("…the other rows go on: the learners take their roles", [memberOf(T)?.role, memberOf(B)?.role], ["data_analyst", "admin"]);
      }
      for (const callerRole of ["super_owner", "owner"]) {
        world({ callerRole });
        const got = await upload([line(S, "user"), line(T, "admin")]);
        eq(`${callerRole === "owner" ? "a legacy owner" : "a super owner"}'s file names a super owner and a learner: both updated, the rows take the roles`,
          [got.status, got.results, memberOf(S)?.role, memberOf(T)?.role], [200, [[1, "updated", null], [2, "updated", null]], "user", "admin"]);
      }
      world({ callerRole: "admin" });
      {
        const beforeT = snapshot(T);
        const got = await upload([line(T, "super_owner"), line(B, "data_analyst")]);
        eq("an administrator's file names super_owner for a learner: that row skipped, the next row updated",
          [got.status, got.results], [200, [[1, "skipped", "only super owners can grant super_owner"], [2, "updated", null]]]);
        eq("…nothing is written for that learner, the row is as it was", [writesFor(T), memberOf(T)], [[], beforeT]);
        eq("…the other row goes on", memberOf(B)?.role, "data_analyst");
      }
      world({ callerRole: "super_owner" });
      {
        const got = await upload([line(T, "super_owner")]);
        eq("a super owner's file names super_owner for a learner: updated, the row takes the role", [got.results, memberOf(T)?.role], [[[1, "updated", null]], "super_owner"]);
      }
      world({ callerRole: "admin", failRead: (table, q) => table === "organization_members" && q.has("role") });
      {
        const beforeT = snapshot(T);
        const got = await upload([line(T, "data_analyst")]);
        eq("the read of who holds the super owner roles fails: 503, try again, before any row",
          [got.status, /Nothing was changed; try again/.test(String(got.body.error)), got.results], [503, true, []]);
        eq("…nothing is written, the row is as it was", [writes(), memberOf(T)], [[], beforeT]);
      }
    }

    console.log("\n(c) POST /api/invitations/accept");
    {
      const invitation = (to: { email: string }, role: string, by: Account | null): Row => ({
        id: "inv-1", token: "t-1", organization_id: LIVE.id, email: to.email, role, invited_by: by?.id ?? null,
        accepted_at: null, expires_at: "2100-01-01T00:00:00Z",
      });
      const accept = async (password: string) =>
        answer(await acceptRoute.POST(new Request("http://lms.test/api/invitations/accept", {
          method: "POST", body: JSON.stringify({ token: "t-1", password }),
        })));
      const stamped = () => typeof invitations[0]?.accepted_at === "string";
      const signInTried = () => calls.includes("POST /auth/v1/token");
      /** The member role write comes after the password test. */
      const roleAfterPassword = () => {
        const signIn = calls.indexOf("POST /auth/v1/token");
        const roleWrite = calls.indexOf("PATCH /rest/v1/organization_members");
        return signIn >= 0 && roleWrite > signIn;
      };

      for (const [who, a, role] of [
        ["a super owner", S, "user"],
        ["a super owner", S, "admin"],
        ["a legacy owner", O, "data_analyst"],
      ] as Array<[string, Account, string]>) {
        world({ invitations: [invitation(a, role, AD)] });
        const before = snapshot(a);
        const got = await accept(a.password);
        eq(`an administrator's invitation (role ${role}) to ${who}'s address, the right password: the edit route's answer`, got, modifyAnswer);
        eq("…no write, no account change, no sign-in, the invitation left open",
          [writes(), accountCalls(), stamped()], [[], [], false]);
        eq("…the row is as it was", memberOf(a), before);
      }
      world({ invitations: [invitation(S, "admin", SO)] });
      {
        const got = await accept(S.password);
        eq("a super owner's invitation (role admin) to a super owner's address, the right password: accepted, the row takes the role, signed in, stamped",
          [got.status, got.body.ok, memberOf(S)?.role, signInTried(), stamped()], [200, true, "admin", true, true]);
        eq("…the role is written after the password test", roleAfterPassword(), true);
      }
      world({ invitations: [invitation(S, "admin", SO)] });
      {
        const before = snapshot(S);
        const got = await accept("not-the-password");
        eq("the same invitation, a wrong password: 401, the invitation still open, try again",
          got, { status: 401, body: { error: "The password didn't match your existing account. The invitation is still open; try again." } });
        eq("…no role write and no stamp (the one member request is the insert that leaves a row already there as it is), the invitation left open, the row as it was",
          [writes(), stamped(), memberOf(S)], [["POST organization_members"], false, before]);
      }
      world({ invitations: [invitation(S, "admin", SO)] });
      {
        memberOf(SO)!.status = "inactive";
        const got = await accept(S.password);
        eq("a super owner's invitation whose maker's row is inactive: the edit route's answer", got, modifyAnswer);
        eq("…no write, no sign-in", [writes(), signInTried()], [[], false]);
      }
      world({ invitations: [invitation(S, "admin", null)] });
      {
        const got = await accept(S.password);
        eq("an invitation that names no maker, to a super owner's address: the edit route's answer", got, modifyAnswer);
        eq("…no write, no sign-in", [writes(), signInTried()], [[], false]);
      }

      world({ invitations: [invitation(T, "admin", AD)] });
      {
        const got = await accept(T.password);
        eq("an administrator's invitation (role admin) to a learner, the right password: accepted, the row takes the role, stamped",
          [got.status, got.body.ok, memberOf(T)?.role, memberOf(T)?.status, stamped()], [200, true, "admin", "active", true]);
        eq("…the role is written after the password test", roleAfterPassword(), true);
      }
      world({ invitations: [invitation(T, "admin", AD)] });
      {
        const before = snapshot(T);
        const got = await accept("not-the-password");
        eq("the same invitation, a wrong password: 401, the invitation still open, try again",
          got, { status: 401, body: { error: "The password didn't match your existing account. The invitation is still open; try again." } });
        eq("…no role write and no stamp (the one member request is the insert that leaves a row already there as it is), the invitation left open, the row as it was",
          [writes(), stamped(), memberOf(T)], [["POST organization_members"], false, before]);
      }

      world({ invitations: [invitation(T, "super_owner", AD)] });
      {
        const before = snapshot(T);
        const got = await accept(T.password);
        eq("an administrator's invitation naming super_owner, to a learner: the edit route's answer", got, appointAnswer);
        eq("…no write, no account change, no sign-in, the invitation left open, the row as it was",
          [writes(), accountCalls(), stamped(), memberOf(T)], [[], [], false, before]);
      }
      const NEWCOMER = { email: "newcomer@example.test" };
      world({ invitations: [invitation(NEWCOMER, "super_owner", AD)] });
      {
        const got = await accept("a-long-password-1");
        eq("an administrator's invitation naming super_owner, to a new address: the edit route's answer", got, appointAnswer);
        eq("…no account is made, nothing is written", [accountCalls(), writes(), accounts.length], [[], [], 6]);
      }
      world({ invitations: [invitation(T, "super_owner", SO)] });
      {
        const got = await accept(T.password);
        eq("a super owner's invitation naming super_owner, to a learner, the right password: accepted, the row takes the role",
          [got.status, got.body.ok, memberOf(T)?.role], [200, true, "super_owner"]);
      }
      world({ invitations: [invitation(NEWCOMER, "user", AD)] });
      {
        const got = await accept("a-long-password-1");
        const made = accounts.find((x) => x.email === NEWCOMER.email);
        eq("an administrator's invitation (role user) to a new address: accepted, a new active row with that role, signed in, stamped",
          [got.status, got.body.ok, made ? memberOf(made)?.role : null, made ? memberOf(made)?.status : null, signInTried(), stamped()],
          [200, true, "user", "active", true, true]);
      }

      // The console's invitation of a new organisation's first super owner:
      // made by a platform owner, who holds no row here.
      world({ invitations: [invitation(NEWCOMER, "super_owner", PO)] });
      {
        const got = await accept("a-long-password-1");
        const made = accounts.find((x) => x.email === NEWCOMER.email);
        eq("a platform owner's invitation naming super_owner, to a new address: accepted, a new active super_owner row, signed in, stamped",
          [got.status, got.body.ok, made ? memberOf(made)?.role : null, made ? memberOf(made)?.status : null, signInTried(), stamped()],
          [200, true, "super_owner", "active", true, true]);
      }
      world({ invitations: [invitation(NEWCOMER, "super_owner", PO)], failRead: (table) => table === "platform_owners" });
      {
        const got = await accept("a-long-password-1");
        eq("the same invitation, the read of the platform owners fails: 503, try again", [got.status, /try again/i.test(String(got.body.error))], [503, true]);
        eq("…no account is made, nothing is written, no sign-in, the invitation left open",
          [accountCalls(), writes(), accounts.length, stamped()], [[], [], 6, false]);
      }
      world({ invitations: [invitation(X, "super_owner", PO)], extraAccounts: [X] });
      {
        // ADR 0038: an existing account that holds no row here is added by
        // the platform owner from the console, never by an invitation.
        const got = await accept(X.password);
        eq("a platform owner's invitation naming super_owner, to an existing account with no row here, the right password: 409 platform_owner_must_add",
          got, {
            status: 409,
            body: {
              error: "This invitation cannot be accepted for this address. Ask the person who invited you to contact the platform owner.",
              code: "platform_owner_must_add",
            },
          });
        eq("…no row here, no write, no account change, no sign-in, the invitation left open",
          [memberOf(X) ?? null, writes(), accountCalls(), signInTried(), stamped()], [null, [], [], false, false]);
      }
      world({ invitations: [invitation(T, "super_owner", PO)] });
      {
        const before = snapshot(T);
        const got = await accept(T.password);
        eq("a platform owner's invitation naming super_owner, to a learner who holds an active row here, the right password: the edit route's appoint answer", got, appointAnswer);
        eq("…no write, no account change, the invitation left open, the row as it was",
          [writes(), accountCalls(), stamped(), memberOf(T)], [[], [], false, before]);
      }
      world({ invitations: [invitation(T, "super_owner", PO)] });
      {
        memberOf(T)!.status = "inactive";
        const before = snapshot(T);
        const got = await accept(T.password);
        eq("the same, the learner's row inactive: the edit route's appoint answer", got, appointAnswer);
        eq("…no write, the invitation left open, the row as it was", [writes(), stamped(), memberOf(T)], [[], false, before]);
      }
      world({ invitations: [invitation(NEWCOMER, "owner", PO)] });
      {
        const got = await accept("a-long-password-1");
        eq("a platform owner's invitation naming the legacy role owner, to a new address: the edit route's appoint answer", got, appointAnswer);
        eq("…no account is made, nothing is written, the invitation left open",
          [accountCalls(), writes(), accounts.length, stamped()], [[], [], 6, false]);
      }
      world({ invitations: [invitation(NEWCOMER, "super_owner", X)] });
      {
        const got = await accept("a-long-password-1");
        eq("an invitation naming super_owner made by someone who is neither a super owner here nor a platform owner: the edit route's answer", got, appointAnswer);
        eq("…no account is made, nothing is written, the invitation left open",
          [accountCalls(), writes(), accounts.length, stamped()], [[], [], 6, false]);
      }
      world({ invitations: [invitation(S, "admin", PO)] });
      {
        const before = snapshot(S);
        const got = await accept(S.password);
        eq("a platform owner's invitation (role admin) to a super owner's address, the right password: the edit route's answer", got, modifyAnswer);
        eq("…no write, no sign-in, the row as it was, the platform owners not read",
          [writes(), signInTried(), memberOf(S), platformOwnersRead()], [[], false, before, false]);
      }
      world({ invitations: [invitation(S, "super_owner", PO)] });
      {
        const before = snapshot(S);
        const got = await accept(S.password);
        eq("a platform owner's invitation naming super_owner, to a super owner's address: the edit route's answer", got, modifyAnswer);
        eq("…no write, no account change, no sign-in, the invitation left open, the row as it was",
          [writes(), accountCalls(), signInTried(), stamped(), memberOf(S)], [[], [], false, false, before]);
      }
      world({ invitations: [invitation(S, "admin", AD)], failRead: (table) => table === "platform_owners" });
      {
        const before = snapshot(S);
        const got = await accept(S.password);
        eq("an administrator's invitation (role admin) to a super owner's address, the read of the platform owners failing: the edit route's answer, not 503", got, modifyAnswer);
        eq("…no write, no sign-in, the row as it was, the platform owners not read",
          [writes(), signInTried(), memberOf(S), platformOwnersRead()], [[], false, before, false]);
      }
      world({ invitations: [invitation(S, "admin", SO)], failRead: (table) => table === "platform_owners" });
      {
        const got = await accept(S.password);
        eq("a super owner's invitation (role admin) to a super owner's address, the read of the platform owners failing: accepted, the row takes the role, stamped",
          [got.status, got.body.ok, memberOf(S)?.role, stamped()], [200, true, "admin", true]);
      }
      world({ invitations: [invitation(S, "admin", X)] });
      {
        const before = snapshot(S);
        const got = await accept(S.password);
        eq("the same invitation made by someone who is neither a super owner here nor a platform owner: the edit route's answer", got, modifyAnswer);
        eq("…no write, no sign-in, the row as it was", [writes(), signInTried(), memberOf(S)], [[], false, before]);
      }
      world({ invitations: [invitation(T, "admin", AD)], failRead: (table, q) => table === "organization_members" && q.get("user_id") === `eq.${T.id}` });
      {
        const before = snapshot(T);
        const got = await accept(T.password);
        eq("the read of the invitee's row fails: 503, try again", [got.status, /try again/i.test(String(got.body.error))], [503, true]);
        eq("…no write, no account change, no sign-in, the invitation left open, the row as it was",
          [writes(), accountCalls(), stamped(), memberOf(T)], [[], [], false, before]);
      }

      // For a person who already holds a row here, the answer follows what
      // the sign-in service says to their password. In each, no role is
      // written (the one member request is the insert that leaves a row
      // already there as it is), the invitation stays open and the row is as
      // it was.
      const TOO_MANY = { status: 429, body: { error: "Too many tries. Wait a minute and try again." } };
      const NO_VERDICT = { status: 503, body: { error: "Could not check your password right now. Nothing was changed; try again." } };
      const WRONG = { status: 401, body: { error: "The password didn't match your existing account. The invitation is still open; try again." } };
      const RATE_LIMITED: [string, () => Response, Answer] = ["429 over_request_rate_limit",
        () => json({ code: 429, error_code: "over_request_rate_limit", msg: "Request rate limit reached" }, 429), TOO_MANY];
      const SERVER_FAILURE: [string, () => Response, Answer] = ["500 unexpected_failure",
        () => json({ code: 500, error_code: "unexpected_failure", msg: "Unexpected failure" }, 500), NO_VERDICT];
      const serviceAnswers: Array<[string, () => Response, Answer]> = [
        RATE_LIMITED,
        ["429 with a body that carries no code", () => json({ msg: "Too many requests" }, 429), TOO_MANY],
        ["400 over_request_rate_limit", () => json({ code: 400, error_code: "over_request_rate_limit", msg: "Request rate limit reached" }, 400), TOO_MANY],
        SERVER_FAILURE,
        ["503", () => json({ msg: "Service unavailable" }, 503), NO_VERDICT],
        ["no answer (the network call fails)", () => { throw new TypeError("fetch failed"); }, NO_VERDICT],
        ["400 email_not_confirmed", () => json({ code: 400, error_code: "email_not_confirmed", msg: "Email not confirmed" }, 400), NO_VERDICT],
        ["200 with a body that carries no session", () => json({}), NO_VERDICT],
        ["400 invalid_grant with no code", () => json({ error: "invalid_grant", error_description: "Invalid login credentials" }, 400), WRONG],
      ];
      for (const [said, answerToken, want] of serviceAnswers) {
        world({ invitations: [invitation(T, "admin", AD)] });
        tokenAnswer = answerToken;
        const before = snapshot(T);
        const got = await accept(T.password);
        eq(`an administrator's invitation (role admin) to a learner, the sign-in service answers ${said}: ${want.status}`, got, want);
        eq("…no role write and no stamp, the invitation left open, the row as it was",
          [writes(), stamped(), memberOf(T)], [["POST organization_members"], false, before]);
      }
      for (const [said, answerToken, want] of [RATE_LIMITED, SERVER_FAILURE]) {
        world({ invitations: [invitation(S, "admin", SO)] });
        tokenAnswer = answerToken;
        const before = snapshot(S);
        const got = await accept(S.password);
        eq(`a super owner's invitation (role admin) to a super owner's address, the sign-in service answers ${said}: ${want.status}`, got, want);
        eq("…no role write and no stamp, the invitation left open, the row still super_owner",
          [writes(), stamped(), memberOf(S), memberOf(S)?.role], [["POST organization_members"], false, before, "super_owner"]);
      }
      world({ invitations: [invitation(NEWCOMER, "user", AD)] });
      {
        tokenAnswer = RATE_LIMITED[1];
        const got = await accept("a-long-password-1");
        const made = accounts.find((x) => x.email === NEWCOMER.email);
        eq("an administrator's invitation (role user) to a new address, the sign-in service answers 429: accepted with a manual sign-in, a new active row with that role, stamped",
          [got.status, got.body.ok, got.body.needsManualSignIn, made ? memberOf(made)?.role : null, made ? memberOf(made)?.status : null, stamped()],
          [200, true, true, "user", "active", true]);
      }
    }

    console.log("\n(d) PUT /api/integrations/employees: the sync's create of a new employee_id");
    {
      const ADMIN_REFUSED = { status: 403, body: { error: "Admin accounts are not managed via the integration" } };
      const sync = async (email: string) =>
        answer(await employeesRoute.PUT(new Request("http://lms.test/api/integrations/employees", {
          method: "PUT",
          headers: { authorization: `Bearer ${API_KEY}` },
          body: JSON.stringify({ employee_id: "E-NEW-1", email, first_name: "Person" }),
        })));
      /** The data writes other than the key's use stamp, which every sync makes. */
      const syncWrites = () => writes().filter((w) => !w.endsWith(" org_api_keys"));

      for (const [who, a] of [
        ["a super owner", S],
        ["a legacy owner", O],
        ["an administrator", AD],
      ] as Array<[string, Account]>) {
        world();
        const before = snapshot(a);
        const got = await sync(a.email);
        eq(`a new employee_id with ${who}'s address: 403, administrator accounts are not managed here`, got, ADMIN_REFUSED);
        eq("…no account change, nothing is written (no profile, no row)", [accountCalls(), syncWrites(), writesFor(a)], [[], [], []]);
        eq("…the row is as it was", memberOf(a), before);
      }
      world();
      {
        memberOf(AD)!.status = "inactive";
        const before = snapshot(AD);
        const got = await sync(AD.email);
        eq("a new employee_id with the address of an administrator whose row is inactive: 403", got, ADMIN_REFUSED);
        eq("…nothing is written, the row is as it was", [syncWrites(), memberOf(AD)], [[], before]);
      }
      world();
      {
        const got = await sync(T.email);
        eq("a new employee_id with an ordinary member's address: 200, created, the row takes the employee_id",
          [got.status, got.body.action, got.body.user_id, memberOf(T)?.role, memberOf(T)?.status, memberOf(T)?.employee_id],
          [200, "created", T.id, "user", "active", "E-NEW-1"]);
        eq("…the profile and the row are written", syncWrites(), ["POST profiles", "POST organization_members"]);
      }
      world();
      {
        const got = await sync("joiner@example.test");
        const made = accounts.find((x) => x.email === "joiner@example.test");
        eq("a new employee_id with a new address: 200, created, an account and a new active learner row",
          [got.status, got.body.action, made ? memberOf(made)?.role : null, made ? memberOf(made)?.status : null],
          [200, "created", "user", "active"]);
      }
      // The sync reads the account's rows in every organisation at once
      // (lib/users/attach-guard.ts): any read of rows naming that account fails.
      world({ failRead: (table, q) => table === "organization_members" && [`eq.${T.id}`, `in.(${T.id})`].includes(q.get("user_id") ?? "") });
      {
        const before = snapshot(T);
        const got = await sync(T.email);
        eq("the read of the account's row fails: 503, try again", [got.status, /Nothing was changed; try again/.test(String(got.body.error))], [503, true]);
        eq("…no account change, nothing is written, the row is as it was", [accountCalls(), syncWrites(), memberOf(T)], [[], [], before]);
      }
    }
  } finally {
    globalThis.fetch = realFetch;
    console.error = realError;
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
