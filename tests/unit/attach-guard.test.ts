/**
 * lib/users/attach-guard.ts (ADR 0038, decision 2): the one helper for the
 * existing-account checks.
 *
 *   - readMemberships reads an account's rows in every organisation, of every
 *     role and status, from organization_members: chunks of 150 ids, pages
 *     of 1000 rows, filtered by user_id alone. Any error, thrown call or
 *     answer that is not a list answers { ok: false }, never "no rows";
 *   - readPlatformOwnerIds reads platform_owners in chunks of 150, and an id
 *     is an owner only when its own row comes back;
 *   - findAccountByEmail and readAccounts read the auth server's account
 *     list in pages of 1,000 until a short page (findAccountByEmail also
 *     stops at the page that holds the address), at most 10 pages; more
 *     than that, an error, a thrown call or an answer that is not a list
 *     answers { ok: false }, never "no account"; isAlreadyRegistered reads
 *     the auth server's error code alone;
 *   - the pure rules: attachRefused (the interim rule of decision 1),
 *     employeeSyncDecision (lines 2 to 4 of the P3 table: any role here
 *     that is not a learner role answers admin_here), isLearnerRole,
 *     crmSignInRefused (line 5 of the P6 table) and otherOrganisationCount.
 *
 * supabase-js under a stubbed fetch. No database, no network.
 *
 * Run:  npx tsx tests/unit/attach-guard.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = { user_id: string; organization_id: string; role: string; status: string };
type Req = { method: string; path: string; query: URLSearchParams };

const SUPABASE = "http://stub.supabase.test";
const HERE = "o-here";
const OTHER = "o-other";
const GONE = "o-gone"; // an organisation that is deleted: the rows carry no deletion, and none is read

/* ---------------- the stub ---------------- */
let requests: Req[] = [];
/** What a read of a table answers, given its ids and its offset. */
let answer: (table: string, ids: string[], offset: number) => Response = () => json([]);
let fetchThrows = false;
/** What a page of the auth server's account list answers, given its page and page size. */
let accountPage: (page: number, perPage: number) => Response = () => json({ users: [], aud: "authenticated" });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const idsOf = (q: URLSearchParams) => (q.get("user_id") ?? "").replace(/^in\.\(|\)$/g, "").split(",").filter(Boolean).map((x) => x.replace(/^"|"$/g, ""));

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  requests.push({ method, path: url.pathname, query: url.searchParams });
  if (fetchThrows) throw new TypeError("fetch failed");
  if (url.pathname === "/auth/v1/admin/users") {
    return accountPage(Number(url.searchParams.get("page") ?? 1), Number(url.searchParams.get("per_page") ?? 50));
  }
  const table = url.pathname.replace("/rest/v1/", "");
  return answer(table, idsOf(url.searchParams), Number(url.searchParams.get("offset") ?? 0));
};

const reads = (table: string) => requests.filter((r) => r.path === `/rest/v1/${table}`);
const keysOf = (r: Req) => [...new Set([...r.query.keys()])].sort();
const ids = (n: number) => Array.from({ length: n }, (_, i) => `u-${String(i).padStart(3, "0")}`);
const row = (user_id: string, organization_id: string, role = "user", status = "active"): Row => ({ user_id, organization_id, role, status });
const rowsOf = (list: Array<Omit<Row, "user_id">>) => list.map(({ organization_id, role, status }) => ({ organization_id, role, status }));

async function main() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = stub as typeof fetch;
  try {
    const g = await import("../../lib/users/attach-guard");
    const svc = createClient(SUPABASE, "stub-service-role-key", { auth: { persistSession: false } });
    const reset = (a: typeof answer) => { requests = []; fetchThrows = false; answer = a; };

    console.log("\nreadMemberships");
    {
      // Every account has one row, except the first, which also has a row elsewhere.
      reset((table, asked) => table === "organization_members"
        ? json(asked.flatMap((id) => (id === "u-000" ? [row(id, HERE), row(id, OTHER, "admin", "inactive")] : [row(id, HERE)])))
        : json([]));
      const all = ids(151);
      const got = await g.readMemberships(svc, all);
      const rd = reads("organization_members");
      eq("readMemberships: one read per 150 accounts, every row of every page",
        [rd.length, rd.map((r) => idsOf(r.query).length), got.ok],
        [2, [150, 1], true]);
      eq("…every account asked for is in the map, with its own rows",
        got.ok ? [got.byUser.size, got.byUser.get(all[0]), got.byUser.get(all[150])] : null,
        [151, rowsOf([row(all[0], HERE), row(all[0], OTHER, "admin", "inactive")]), rowsOf([row(all[150], HERE)])]);
      eq("…the read selects user_id, organization_id, role and status, filtered by user_id alone",
        [rd.map((r) => r.query.get("select")), rd.map(keysOf)],
        [["user_id,organization_id,role,status", "user_id,organization_id,role,status"], [["limit", "offset", "order", "select", "user_id"], ["limit", "offset", "order", "select", "user_id"]]]);
      eq("…ordered by user_id, then organization_id, from offset 0",
        rd.map((r) => [r.query.get("order"), r.query.get("offset"), r.query.get("limit")]),
        [["user_id.asc,organization_id.asc", "0", "1000"], ["user_id.asc,organization_id.asc", "0", "1000"]]);
    }
    {
      // The first chunk's first page is full (1000 rows), so a second page is read.
      const all = ids(151);
      reset((table, asked, offset) => {
        if (table !== "organization_members") return json([]);
        if (asked.length === 150 && offset === 0) return json(Array.from({ length: 1000 }, (_, i) => row(asked[0], `o-${String(i).padStart(4, "0")}`)));
        if (asked.length === 150 && offset === 1000) return json([row(asked[0], "o-last"), row(asked[1], HERE)]);
        return json(asked.map((id) => row(id, HERE)));
      });
      const got = await g.readMemberships(svc, all);
      const rd = reads("organization_members");
      eq("…a chunk whose first page holds 1000 rows gets a second page at offset 1000",
        [rd.length, rd.map((r) => [idsOf(r.query).length, r.query.get("offset")])],
        [3, [[150, "0"], [150, "1000"], [1, "0"]]]);
      eq("…every row of every page is kept",
        got.ok ? [got.byUser.get(all[0])?.length, got.byUser.get(all[1])?.length, got.byUser.get(all[2])?.length, got.byUser.get(all[150])?.length] : null,
        [1001, 1, 0, 1]);
    }
    {
      reset((table, asked) => (table === "organization_members" && asked.length === 1 ? json({ code: "XX000", message: "stub failure" }, 500) : json(asked.map((id) => row(id, HERE)))));
      const second = await g.readMemberships(svc, ids(151));
      reset(() => json({ code: "XX000", message: "stub failure" }, 500));
      const first = await g.readMemberships(svc, ids(3));
      reset((table, asked, offset) => (offset === 0 ? json(Array.from({ length: 1000 }, (_, i) => row(asked[0], `o-${i}`))) : json({ code: "XX000", message: "stub failure" }, 500)));
      const laterPage = await g.readMemberships(svc, ids(2));
      reset(() => json({ not: "a list" }));
      const notAList = await g.readMemberships(svc, ids(2));
      eq("…an error on any page answers { ok: false }", [second, first, laterPage, notAList], [{ ok: false }, { ok: false }, { ok: false }, { ok: false }]);
    }
    {
      reset(() => json([]));
      fetchThrows = true;
      const thrown = await g.readMemberships(svc, ids(2));
      fetchThrows = false;
      const broken = { from: () => { throw new Error("stub client failure"); } } as unknown as SupabaseClient;
      const thrownBuilder = await g.readMemberships(broken, ids(2));
      eq("…a thrown call answers { ok: false }", [thrown, thrownBuilder], [{ ok: false }, { ok: false }]);
    }
    {
      reset((table, asked) => json(asked.map((id) => row(id, HERE))));
      const got = await g.readMemberships(svc, []);
      eq("…an empty list reads nothing and answers ok with no rows", [requests.length, got.ok, got.ok ? got.byUser.size : null], [0, true, 0]);
      reset(() => json([]));
      const none = await g.readMemberships(svc, ["u-none"]);
      eq("…an account with no row anywhere is in the map with no rows", none.ok ? [...none.byUser.entries()] : null, [["u-none", []]]);
    }

    console.log("\nreadPlatformOwnerIds");
    {
      const all = ids(151);
      const owners = new Set([all[7], all[150]]);
      reset((table, asked) => (table === "platform_owners" ? json(asked.filter((id) => owners.has(id)).map((user_id) => ({ user_id }))) : json([])));
      const got = await g.readPlatformOwnerIds(svc, all);
      const rd = reads("platform_owners");
      eq("readPlatformOwnerIds: one read per 150 accounts, the ids it returns",
        [rd.length, rd.map((r) => idsOf(r.query).length), rd.map((r) => r.query.get("select")), got.ok ? [...got.ids].sort() : null],
        [2, [150, 1], ["user_id", "user_id"], [all[7], all[150]].sort()]);
    }
    {
      reset((table) => (table === "platform_owners" ? json([{ user_id: "u-someone-else" }]) : json([])));
      const got = await g.readPlatformOwnerIds(svc, ["u-asked"]);
      eq("…an id is an owner only when its own row comes back",
        got.ok ? [got.ids.has("u-asked"), [...got.ids]] : null, [false, ["u-someone-else"]]);
      reset(() => json([]));
      const none = await g.readPlatformOwnerIds(svc, ["u-asked"]);
      eq("…no row: no owner", none.ok ? none.ids.size : null, 0);
    }
    {
      reset(() => json({ code: "XX000", message: "stub failure" }, 500));
      const failed = await g.readPlatformOwnerIds(svc, ["u-asked"]);
      reset(() => json([]));
      fetchThrows = true;
      const thrown = await g.readPlatformOwnerIds(svc, ["u-asked"]);
      fetchThrows = false;
      eq("…an error answers { ok: false }", [failed, thrown], [{ ok: false }, { ok: false }]);
    }

    console.log("\nfindAccountByEmail and readAccounts");
    {
      const account = (id: string, email: string) => ({ id, aud: "authenticated", role: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" });
      /** A list of `total` accounts, a-0000@example.test onwards, with `extra` placed at index `at`. */
      const platform = (total: number, extra?: { at: number; email: string }) => {
        const list = Array.from({ length: total }, (_, i) => account(`a-${i}`, `a-${String(i).padStart(4, "0")}@example.test`));
        if (extra) list.splice(extra.at, 0, account("u-wanted", extra.email));
        return list;
      };
      const serve = (list: ReturnType<typeof platform>) => (page: number, perPage: number) =>
        json({ users: list.slice((page - 1) * perPage, page * perPage), aud: "authenticated" });
      const pageReads = () => requests.filter((r) => r.path === "/auth/v1/admin/users").map((r) => [r.query.get("page"), r.query.get("per_page")]);

      reset(() => json([]));
      accountPage = serve(platform(1500, { at: 1200, email: "Wanted@Example.test" }));
      const second = await g.findAccountByEmail(svc, "  wanted@example.TEST ");
      eq("findAccountByEmail: pages of 1,000 until the address is found; an address on page 2 is found, case and spaces aside",
        [second.ok ? second.account?.id : null, pageReads()], ["u-wanted", [["1", "1000"], ["2", "1000"]]]);

      reset(() => json([]));
      accountPage = serve(platform(2500, { at: 10, email: "wanted@example.test" }));
      const first = await g.findAccountByEmail(svc, "wanted@example.test");
      eq("…a full page that holds the address is the last page read", [first.ok ? first.account?.id : null, pageReads().length], ["u-wanted", 1]);

      reset(() => json([]));
      accountPage = serve(platform(1999));
      const none = await g.findAccountByEmail(svc, "nobody@example.test");
      eq("…an address on no page: null, after the short page", [none, pageReads().length], [{ ok: true, account: null }, 2]);

      reset(() => json([]));
      accountPage = serve(platform(12000, { at: 11000, email: "wanted@example.test" }));
      const tooMany = await g.findAccountByEmail(svc, "wanted@example.test");
      const tooManyAll = await g.readAccounts(svc);
      eq("…ten full pages and no address: { ok: false }, and no eleventh page is read",
        [tooMany, tooManyAll, pageReads().map(([p]) => p).slice(0, 10), pageReads().length], [{ ok: false }, { ok: false }, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"], 20]);

      const failures: Array<() => Response> = [
        () => json({ code: 500, error_code: "unexpected_failure", msg: "stub failure" }, 500),
        () => json({ users: "not a list", aud: "authenticated" }),
        () => json({ users: [account("", "blank@example.test")], aud: "authenticated" }),
      ];
      const failed: unknown[] = [];
      for (const f of failures) {
        reset(() => json([]));
        accountPage = f;
        failed.push(await g.findAccountByEmail(svc, "blank@example.test"));
      }
      reset(() => json([]));
      accountPage = (page) => (page === 2 ? json({ code: 500, msg: "stub failure" }, 500) : serve(platform(1000))(page, 1000));
      failed.push(await g.findAccountByEmail(svc, "nobody@example.test"));
      reset(() => json([]));
      fetchThrows = true;
      const realError = console.error;
      console.error = () => {}; // the auth client prints the thrown call
      try {
        failed.push(await g.findAccountByEmail(svc, "nobody@example.test"));
      } finally {
        console.error = realError;
      }
      fetchThrows = false;
      eq("…an error on any page, an answer that is not a list, an account with no id or a thrown call: { ok: false }",
        failed, [{ ok: false }, { ok: false }, { ok: false }, { ok: false }, { ok: false }]);

      reset(() => json([]));
      accountPage = serve(platform(1001));
      const all = await g.readAccounts(svc);
      eq("readAccounts: every account of every page, until a short page",
        [all.ok ? all.accounts.length : null, all.ok ? all.accounts[1000].id : null, pageReads().length], [1001, "a-1000", 2]);
      eq("…the constants", [g.ACCOUNT_PAGE_SIZE, g.ACCOUNT_PAGES_MAX], [1000, 10]);
    }
    eq("isAlreadyRegistered: the codes email_exists and user_already_exists only, never the message",
      [
        g.isAlreadyRegistered({ code: "email_exists", message: "anything" }),
        g.isAlreadyRegistered({ code: "user_already_exists" }),
        g.isAlreadyRegistered({ code: "email_address_invalid", message: "A user with this email address has already been registered" }),
        g.isAlreadyRegistered({ message: "already registered" }),
        g.isAlreadyRegistered(null),
        g.isAlreadyRegistered(undefined),
      ],
      [true, true, false, false, false, false]);

    console.log("\nthe pure rules");
    const R = (organization_id: string, role = "user", status = "active") => ({ organization_id, role, status });
    eq("attachRefused: no row anywhere: refused", g.attachRefused([], HERE), true);
    eq("attachRefused: a row in this organisation only: allowed", g.attachRefused([R(HERE)], HERE), false);
    eq("attachRefused: a row here and one elsewhere: allowed", g.attachRefused([R(HERE), R(OTHER)], HERE), false);
    eq("attachRefused: a row elsewhere only, active: refused", g.attachRefused([R(OTHER)], HERE), true);
    eq("attachRefused: a row elsewhere only, inactive: refused", g.attachRefused([R(OTHER, "user", "inactive")], HERE), true);
    eq("attachRefused: a row elsewhere only, in a deleted organisation: refused", g.attachRefused([R(GONE)], HERE), true);

    eq("employeeSyncDecision: an administrator row here, any status: admin_here",
      [["super_owner", "active"], ["owner", "suspended"], ["admin", "inactive"]].map(([role, status]) => g.employeeSyncDecision([R(HERE, role, status), R(OTHER)], HERE, true)),
      [{ kind: "admin_here" }, { kind: "admin_here" }, { kind: "admin_here" }]);
    eq("employeeSyncDecision: no row here: refused", [g.employeeSyncDecision([], HERE, false), g.employeeSyncDecision([R(OTHER)], HERE, false)], [{ kind: "refused" }, { kind: "refused" }]);
    eq("employeeSyncDecision: a learner row here and a row elsewhere: refused",
      [g.employeeSyncDecision([R(HERE), R(OTHER, "user", "inactive")], HERE, false), g.employeeSyncDecision([R(HERE), R(GONE)], HERE, false)],
      [{ kind: "refused" }, { kind: "refused" }]);
    eq("employeeSyncDecision: a platform owner with a learner row here: refused", g.employeeSyncDecision([R(HERE)], HERE, true), { kind: "refused" });
    eq("employeeSyncDecision: a learner row here only: allowed, keeping role user", g.employeeSyncDecision([R(HERE)], HERE, false), { kind: "allowed", keepRole: "user" });
    eq("employeeSyncDecision: a data analyst row here only: admin_here",
      [g.employeeSyncDecision([R(HERE, "data_analyst")], HERE, false), g.employeeSyncDecision([R(HERE, "data_analyst", "inactive")], HERE, false)],
      [{ kind: "admin_here" }, { kind: "admin_here" }]);
    eq("…a role added later, here only: admin_here", g.employeeSyncDecision([R(HERE, "something_new")], HERE, false), { kind: "admin_here" });
    eq("…a learner stored as member, here only: allowed, keeping role member", g.employeeSyncDecision([R(HERE, "member")], HERE, false), { kind: "allowed", keepRole: "member" });

    eq("isLearnerRole: user and member only",
      ["user", "member", "super_owner", "owner", "admin", "data_analyst", "something_new"].map((r) => g.isLearnerRole(r)),
      [true, true, false, false, false, false, false]);

    eq("crmSignInRefused: a row in the key's organisation only: allowed", g.crmSignInRefused([R(HERE)], HERE, false), false);
    eq("crmSignInRefused: a row elsewhere, active, inactive or suspended: refused",
      ["active", "inactive", "suspended"].map((status) => g.crmSignInRefused([R(HERE), R(OTHER, "user", status)], HERE, false)), [true, true, true]);
    eq("…a row in a deleted organisation: refused", g.crmSignInRefused([R(HERE), R(GONE)], HERE, false), true);
    eq("crmSignInRefused: a row elsewhere with an administrator role: refused", g.crmSignInRefused([R(HERE), R(OTHER, "admin")], HERE, false), true);
    eq("crmSignInRefused: a platform owner with a row in the key's organisation only: refused", g.crmSignInRefused([R(HERE)], HERE, true), true);

    eq("otherOrganisationCount: 0 with no row, 0 with this organisation only, 2 with two others",
      [g.otherOrganisationCount([], HERE), g.otherOrganisationCount([R(HERE)], HERE), g.otherOrganisationCount([R(HERE), R(OTHER), R(OTHER, "admin", "inactive"), R(GONE)], HERE)],
      [0, 0, 2]);

    console.log("\nthe sentences and codes");
    eq("the codes", [g.ATTACH_REFUSED_CODE, g.REASON_REQUIRED_CODE, g.MIN_REASON_LENGTH], ["platform_owner_must_add", "reason_required", 10]);
    eq("the sentences, word for word", [g.ATTACH_REFUSED_MESSAGE, g.INVITE_REFUSED_MESSAGE, g.CHECK_UNAVAILABLE_MESSAGE, g.EMPLOYEE_ID_TAKEN_MESSAGE, g.REASON_REQUIRED_MESSAGE, g.NEW_MEMBER_REFUSED_MESSAGE], [
      "This address cannot be added by this organisation. Ask the platform owner to add them.",
      "This invitation cannot be accepted for this address. Ask the person who invited you to contact the platform owner.",
      "Could not check this address. Nothing was changed; try again.",
      "This employee ID is already used by another person in this organisation.",
      "Give a reason of at least 10 characters to add this existing account.",
      "Add a new learner from the organisation's own Users page.",
    ]);
    const runbook = fs.readFileSync(path.resolve(__dirname, "../../ops/RUNBOOK.md"), "utf8").replace(/\s+/g, " ");
    eq("the after-add steps, word for word, as the runbook holds them",
      [g.AFTER_ADD_STEPS, runbook.includes(g.AFTER_ADD_STEPS)],
      ["After a console add of an existing account: (1) add the person as Member first, whatever role was agreed; (2) the person sets a new password with Forgot password on the sign-in page, signs in, and signs out; (3) one hour after that sign-out, raise the role if a higher one was agreed. Until step 2 is done, treat the person as not yet added.", true]);
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : "test crashed");
  process.exit(1);
});
