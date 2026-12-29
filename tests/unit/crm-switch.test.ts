/**
 * The CRM integration switched off and on (ADR 0033 step 3, every row except
 * the completion webhook's), on the real code over a stubbed fetch.
 *
 *   - The feeds, the employee sync and the sign-in link: off, a live key is
 *     answered exactly as a missing one, and no request is made at all: no
 *     read, no usage stamp. On, the same key is read and stamped.
 *   - The embedded entry: off, 404 crm_off, no cookie, no redirect. The exit:
 *     off, the cookies are cleared and the browser goes to the LMS's own
 *     address, whatever `to` holds; on, as before.
 *   - The two settings routes: off, a caller they refuse gets the same answer
 *     over the same requests; the Super Owner gets 409 crm_off for a new key
 *     and for a webhook address, and nothing is written. List, revoke and
 *     clearing the address or the secret work as before; a new secret sent
 *     with a clearing call is not saved.
 *   - The admin page: off, one line says so, the forms are not drawn and the
 *     webhook address is not read; the key list and revoke stay.
 *
 * "Off" is an absent name, and each entry point is also called with a value
 * that is not one of the three (a slip of the hand reads off).
 * No database, no network.
 *
 * Run:  node scripts/run-unit-tests.mjs crm-switch   (or npm run test:unit)
 */
import Module from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hashApiKey } from "../../lib/integrations/auth";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Who = "anonymous" | "learner" | "admin" | "super_owner";
const SWITCH = "CRM_INTEGRATION";
/** No value, and a misspelt one. */
const OFF: Array<[string, string | undefined]> = [["absent", undefined], ["misspelt", "onn"]];
const SUPABASE = "http://stub.supabase.test";
const USER = { id: "11111111-1111-4111-8111-111111111111", aud: "authenticated", role: "authenticated", email: "person@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: USER });
const KEY = "ambk_" + "0".repeat(48);
const ADDRESS = "https://crm.example.test/hook";

(globalThis as { React?: unknown }).React = React;
let who: Who = "super_owner";
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return {
      cookies: async () => ({ getAll: () => (who === "anonymous" ? [] : [{ name: "sb-stub-auth-token", value: SESSION }]), get: () => undefined, set() {} }),
      headers: async () => new Headers({ host: "lms.test" }),
    };
  }
  // The page's client part is drawn here without a router.
  if (request === "next/navigation") return { ...(load.call(this, request, ...rest) as Row), useRouter: () => ({ refresh() {}, push() {} }) };
  if (request === "@/components/ui/toast") return { useToast: () => ({ error() {}, success() {} }) };
  if (request === "@/components/ui/confirm") return { useConfirm: () => async () => true };
  return load.call(this, request, ...rest);
};

const TABLES: Record<string, Row[]> = {
  organizations: [{ id: "o1", name: "Acme", slug: "acme", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null }],
  profiles: [{ id: USER.id, must_change_password: false, first_name: "Pat", last_name: "Person", email: USER.email }],
  org_integration_settings: [{ webhook_url: ADDRESS, updated_at: "2026-12-01T00:00:00Z" }],
};
const KEYS = [
  { id: "k1", name: "Live key", key_prefix: "ambk_0000000", is_active: true, created_at: "2026-12-01T00:00:00Z", last_used_at: null },
  { id: "k2", name: "Old key", key_prefix: "ambk_1111111", is_active: false, created_at: "2026-11-01T00:00:00Z", last_used_at: null },
];

let requests: string[] = [];
let bodies: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  requests.push(`${method} ${url.pathname.replace("/rest/v1/", "")}`);
  if (typeof init?.body === "string") bodies.push(init.body);
  if (url.pathname === "/auth/v1/user") return json(USER);
  const table = url.pathname.replace("/rest/v1/", "");
  if (table === "organization_members") return json([{ role: who === "learner" ? "user" : who, status: "active", user_id: USER.id }]);
  if (table === "org_api_keys") {
    const hash = url.searchParams.get("key_hash");
    if (hash) return json(hash === `eq.${hashApiKey(KEY)}` ? [{ id: "k1", organization_id: "o1", is_active: true, organizations: { slug: "acme", deleted_at: null } }] : []);
    return json(method === "GET" ? KEYS : [{ id: "k1" }]);
  }
  return json(TABLES[table] ?? []);
};
const isCrm = (r: string) => /org_api_keys|org_integration_settings/.test(r);

/** One call with the switch as given: its answer, the requests it made and the bodies it sent. */
async function call<T>(as: Who, value: string | undefined, run: () => Promise<T>): Promise<{ answer: T; made: string[]; sent: string[] }> {
  who = as;
  if (value === undefined) delete process.env[SWITCH]; else process.env[SWITCH] = value;
  requests = [];
  bodies = [];
  const answer = await run();
  // The usage stamp is not awaited by its caller: let it leave before counting.
  await new Promise((r) => setTimeout(r, 5));
  return { answer, made: requests, sent: bodies };
}
type Route = Record<string, (r: Request) => Promise<Response>>;
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const methods = (r: Route) => Object.keys(r).filter((k) => METHODS.includes(k)).sort();

async function feeds() {
  const ROUTES: Array<[string, Route]> = [
    ["catalog", (await import("../../app/api/integrations/catalog/route")) as unknown as Route],
    ["employees", (await import("../../app/api/integrations/employees/route")) as unknown as Route],
    ["learner-summary", (await import("../../app/api/integrations/learner-summary/route")) as unknown as Route],
    ["progress", (await import("../../app/api/integrations/progress/route")) as unknown as Route],
    ["sso-link", (await import("../../app/api/integrations/sso-link/route")) as unknown as Route],
  ];
  eq("the methods called below", ROUTES.map(([n, r]) => `${n} ${methods(r).join(" ")}`),
    ["catalog GET POST", "employees DELETE GET PUT", "learner-summary GET", "progress GET POST", "sso-link POST"]);
  const REFUSED = JSON.stringify([401, '{"error":"Invalid or revoked API key"}', null]);
  for (const [name, route] of ROUTES) {
    for (const method of methods(route)) {
      console.log(`\n${method} /api/integrations/${name}`);
      const run = (headers: Record<string, string>) => async () => {
        const body = method === "GET" ? undefined : JSON.stringify({ employee_id: "E1" });
        const res = await route[method](new Request(`http://lms.test/api/integrations/${name}?employee_id=E1`, { method, headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) }, body }));
        return JSON.stringify([res.status, await res.text(), res.headers.get("set-cookie")]);
      };
      const bearer = run({ authorization: `Bearer ${KEY}` });
      const on = await call("anonymous", "on", bearer);
      eq("on: the key is let in, read once and stamped once", [on.answer === REFUSED, on.made.filter((r) => /org_api_keys/.test(r))], [false, ["GET org_api_keys", "PATCH org_api_keys"]]);
      eq("on: no key is refused", (await call("anonymous", "on", run({}))).answer, REFUSED);
      for (const [word, value] of OFF) {
        const live = await call("anonymous", value, bearer), header = await call("anonymous", value, run({ "x-api-key": KEY }));
        eq(`${word}: the live key gets a missing key's answer, over no request`, [live.answer, live.made, header.answer, header.made], [REFUSED, [], REFUSED, []]);
      }
    }
  }
}

async function enter() {
  console.log("\nGET /api/integrations/enter and exit");
  const entry = (await import("../../app/api/integrations/enter/route")) as unknown as Route;
  const exit = (await import("../../app/api/integrations/exit/route")) as unknown as Route;
  const run = (route: Route, path: string) => async () => {
    const res = await route.GET(new Request(`http://lms.test${path}`));
    return [res.status, res.headers.get("location"), res.headers.getSetCookie().map((c) => c.split(";")[0]), (await res.text()) || null];
  };
  const IN = `/api/integrations/enter?to=%2Facme%2Fdashboard&return_url=${encodeURIComponent("https://crm.example.test/x")}`;
  const on = await call("anonymous", "on", run(entry, IN));
  eq("on: the cookies and the redirect, as before", on.answer, [307, "https://lms.test/acme/dashboard", ["crm_embed=1", `crm_return=${encodeURIComponent("https://crm.example.test/x")}`], null]);
  for (const [word, value] of OFF) {
    const off = await call("anonymous", value, run(entry, IN));
    eq(`${word}: 404 crm_off, no cookie, no redirect`, [off.answer, off.made], [[404, null, [], '{"error":"crm_off"}'], []]);
  }
  // The own address comes from the Host header (https://lms.test), not from the request's address.
  const OWN = "https://lms.test/";
  const TO: Array<[string, string | null, string]> = [
    ["an https address", "https://crm.example.test/x", "https://crm.example.test/x"],
    ["an http localhost address", "http://localhost:3000/x", "http://localhost:3000/x"],
    ["//host", "//crm.example.test/x", OWN],
    ["a control character", "\thttps://crm.example.test/x", OWN],
    ["an empty value", "", OWN],
    ["no value", null, OWN],
  ];
  const leave = (to: string | null) => async () => {
    const res = await exit.GET(new Request(`http://internal.test/api/integrations/exit${to === null ? "" : `?to=${encodeURIComponent(to)}`}`));
    return [res.status, new URL(res.headers.get("location") ?? "").href, res.headers.getSetCookie().map((c) => `${c.split(";")[0]} ${/Path=\/(;|$)/.test(c) && /Max-Age=0/.test(c)}`)];
  };
  const CLEARED = ["crm_embed= true", "crm_return= true"];
  for (const [name, to, wantOn] of TO) {
    eq(`exit, ${name}, on: as before`, (await call("anonymous", "on", leave(to))).answer, [307, wantOn, CLEARED]);
    for (const [word, value] of OFF) eq(`exit, ${name}, ${word}: the own address, both cookies cleared`, (await call("anonymous", value, leave(to))).answer, [307, OWN, CLEARED]);
  }
}

async function settings() {
  const keys = (await import("../../app/api/org/api-keys/route")) as unknown as Route;
  const hook = (await import("../../app/api/org/integration-settings/route")) as unknown as Route;
  /** Off: "closed" answers 409 crm_off; "same" answers, reads and writes as on. */
  const CASES: Array<[string, Route, string, Row, "closed" | "same"]> = [
    ["list the keys", keys, "GET", {}, "same"],
    ["create a key", keys, "POST", { name: "New key" }, "closed"],
    ["create a key with no name", keys, "POST", {}, "closed"],
    ["revoke a key", keys, "DELETE", { key_id: "k1" }, "same"],
    ["read the address", hook, "GET", {}, "same"],
    ["save an address", hook, "POST", { webhook_url: ADDRESS, webhook_secret: "s" }, "closed"],
    ["save a malformed address", hook, "POST", { webhook_url: "http://crm.example.test" }, "closed"],
    ["clear the address", hook, "POST", { webhook_url: "" }, "same"],
    ["clear the address (spaces only)", hook, "POST", { webhook_url: "  " }, "same"],
    ["clear the address (null)", hook, "POST", { webhook_url: null }, "same"],
  ];
  eq("every method of the two routes is called below", [methods(keys), methods(hook)].map((m, i) => m.filter((x) => !CASES.some((c) => c[1] === [keys, hook][i] && c[2] === x))), [[], []]);
  for (const [name, route, method, body, off] of CASES) {
    console.log(`\n${method} ${name}`);
    const run = async () => {
      const res = method === "GET"
        ? await route.GET(new Request("http://lms.test/api/x?orgSlug=acme"))
        : await route[method](new Request("http://lms.test/api/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ orgSlug: "acme", ...body }) }));
      return [res.status, await res.text()] as [number, string];
    };
    // The time of the call is the one part of a write that differs between two calls.
    const timeless = (sent: string[]) => sent.map((s) => s.replace(/"updated_at":"[^"]*"/, '"updated_at":"…"'));
    for (const [word, value] of OFF) {
      for (const [as, status] of [["anonymous", 401], ["learner", 403], ["admin", 403]] as const) {
        const a = await call(as, value, run), b = await call(as, "on", run);
        eq(`${word}, ${as}: ${status}, the same answer and the same requests as on`, [a.answer[0], a.answer, a.made], [status, b.answer, b.made]);
      }
      const a = await call("super_owner", value, run), b = await call("super_owner", "on", run);
      if (off === "same") eq(`${word}, the Super Owner: as on (200), the same requests`, [a.answer, a.made, timeless(a.sent)], [[200, b.answer[1]], b.made, timeless(b.sent)]);
      else {
        eq(`${word}, the Super Owner: 409 crm_off; only the access check's reads are made`, [a.answer, a.made.filter(isCrm), a.made], [[409, '{"error":"crm_off"}'], [], b.made.filter((r) => !isCrm(r))]);
      }
    }
  }
  console.log("\nPOST clear the address, with a secret");
  const clear = (webhook_secret: string | null) => async () => (await hook.POST(new Request("http://lms.test/api/x", { method: "POST", body: JSON.stringify({ orgSlug: "acme", webhook_url: "", webhook_secret }) }))).status;
  const stored = (r: { answer: number; sent: string[] }) => [r.answer, r.sent.map((s) => JSON.parse(s) as Row).filter((b) => "webhook_url" in b).map((b) => [b.webhook_url, "webhook_secret" in b ? b.webhook_secret : "not sent"])];
  eq("on: the address is cleared and the new secret saved", stored(await call("super_owner", "on", clear("s2"))), [200, [[null, "s2"]]]);
  eq("on: a blank secret is cleared too", stored(await call("super_owner", "on", clear(""))), [200, [[null, null]]]);
  for (const [word, value] of OFF) {
    eq(`${word}: the address is cleared; the new secret is not saved`, stored(await call("super_owner", value, clear("s2"))), [200, [[null, "not sent"]]]);
    for (const blank of ["", "  ", null]) eq(`${word}: a blank secret (${JSON.stringify(blank)}) is cleared too`, stored(await call("super_owner", value, clear(blank))), [200, [[null, null]]]);
  }
  const made = await call("super_owner", "on", async () => (await keys.POST(new Request("http://lms.test/api/x", { method: "POST", body: JSON.stringify({ orgSlug: "acme", name: "New key" }) }))).json() as Promise<Row>);
  eq("on: a key is made, and only its hash is stored", [String(made.answer.key).startsWith("ambk_"), made.sent.some((s) => s.includes(hashApiKey(String(made.answer.key)))), made.sent.some((s) => s.includes(String(made.answer.key)))], [true, true, false]);
  const saved = await call("super_owner", "on", async () => (await hook.POST(new Request("http://lms.test/api/x", { method: "POST", body: JSON.stringify({ orgSlug: "acme", webhook_url: ADDRESS }) }))).status);
  eq("on: an address is saved", [saved.answer, saved.made.filter(isCrm)], [200, ["POST org_integration_settings"]]);
}

async function page() {
  console.log("\nthe page /integrations");
  type Page = { default: (p: { params: Promise<Row> }) => Promise<React.ReactElement> };
  const mod = (await import("../../app/[org]/(admin)/integrations/page")) as unknown as Page;
  const open = async () => {
    try { return renderToStaticMarkup(await mod.default({ params: Promise.resolve({ org: "acme" }) })); }
    catch (e) {
      const digest = String((e as { digest?: unknown } | null)?.digest ?? "");
      if (digest.startsWith("NEXT_REDIRECT;")) return `redirect ${digest.split(";")[2]}`;
      throw e;
    }
  };
  const LINE = "The CRM integration is switched off in this release.";
  const has = (html: string) => ({
    line: html.includes(LINE),
    keys: ["Live key", "Old key"].every((k) => html.includes(k)),
    revoke: (html.match(/>Revoke<\/button>/g) ?? []).length,
    fields: (html.match(/<input/g) ?? []).length,
    create: html.includes("Create key"),
    save: html.includes("Save webhook"),
    address: html.includes(ADDRESS),
  });
  const on = await call("super_owner", "on", open);
  eq("on: both forms and the saved address, no such line", has(on.answer), { line: false, keys: true, revoke: 1, fields: 3, create: true, save: true, address: true });
  eq("on: one read of each table", on.made.filter(isCrm).sort(), ["GET org_api_keys", "GET org_integration_settings"]);
  for (const [word, value] of OFF) {
    const off = await call("super_owner", value, open);
    eq(`${word}: the line, the key list and revoke; no field, no form, no address`, has(off.answer), { line: true, keys: true, revoke: 1, fields: 0, create: false, save: false, address: false });
    eq(`${word}: the address is not read; the other requests are the same`, off.made.slice().sort(), on.made.filter((r) => r !== "GET org_integration_settings").sort());
    for (const [as, want] of [["anonymous", "redirect /login"], ["learner", "redirect /acme/dashboard?denied=1"], ["admin", "redirect /acme/dashboard?denied=1"]] as const) {
      const a = await call(as, value, open), b = await call(as, "on", open);
      eq(`${word}, ${as}: ${want}, over the same requests as on`, [a.answer, a.made], [want, b.made]);
    }
  }
}

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
  const saved = process.env[SWITCH], realFetch = globalThis.fetch;
  globalThis.fetch = stub as typeof fetch;
  try {
    await feeds();
    await enter();
    await settings();
    await page();
  } finally {
    globalThis.fetch = realFetch;
    if (saved === undefined) delete process.env[SWITCH]; else process.env[SWITCH] = saved;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
