/**
 * Unit test for the Attention Center's overdue line (lib/attention/collect.ts
 * overdueItems) and the page around it.
 *   1. the words: attention_overdue_count counts learner and course pairs on
 *      a database without 0109 and people, on courses, paths and journeys,
 *      with it, and its answer does not say which, so the line and the
 *      setting's description name neither people nor courses;
 *   2. a count that cannot be read: no line, the other lines stay, and one
 *      log line with the organisation's id and the code only;
 *   3. the page's request count, every provider on: one call for this line.
 *
 * The real page under a stubbed fetch. No database, no network.
 *
 * Run:  npx tsx tests/unit/attention-overdue.test.ts   (or npm run test:unit)
 */
import Module from "node:module";
import React, { type ReactElement } from "react";
import { ATTENTION_PROVIDERS, type AttentionItem } from "../../lib/attention/types";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const ADMIN = { id: "u-admin", aud: "authenticated", role: "authenticated", email: "admin@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: ADMIN });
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

const OVERDUE = "/rest/v1/rpc/attention_overdue_count";
let answer: () => Response = () => json([]);
let requests: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const stub = async (input: RequestInfo | URL): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  requests.push(url.pathname);
  switch (url.pathname) {
    case OVERDUE:
      return answer();
    case "/rest/v1/rpc/tenant_mail_status":
      return json({ code: "PGRST202", message: "Could not find the function" }, 404);
    case "/auth/v1/user":
      return json(ADMIN);
    case "/rest/v1/profiles":
      return json([{ must_change_password: false }]);
    case "/rest/v1/organizations":
      return json([{ id: "o1", name: "Acme", slug: "acme", logo_url: null, brand_color: null, brand_font: null, custom_domain: null, deleted_at: null }]);
    case "/rest/v1/organization_members":
      return json([{ role: "admin", status: "active" }]);
    case "/rest/v1/attention_settings":
      return json([{ enabled: true, config: Object.fromEntries(ATTENTION_PROVIDERS.map((p) => [p.type, { enabled: true }])) }]);
    case "/rest/v1/attempt_requests":
      return json([{ id: "q1", organization_id: "o1", user_id: "u1", course_id: "c1", status: "pending", attempts_used: 1, created_at: "2026-12-01T09:00:00Z", context_kind: "individual", learning_path_id: null }]);
  }
  return json([]);
};

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.supabase.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key";
  const realFetch = globalThis.fetch;
  const realWarn = console.warn;
  globalThis.fetch = stub as typeof fetch;
  let logs: string[] = [];
  // The mail status line's own log (0117 is not in this stub) is another test's.
  console.warn = (...a: unknown[]) => { const l = a.map(String).join(" "); if (!l.includes("tenant_mail_status_missing")) logs.push(l); };
  try {
    const page = (await import("../../app/[org]/(admin)/attention/page")).default;
    const open = async (a: () => Response) => {
      answer = a; requests = []; logs = [];
      const el = (await page({ params: Promise.resolve({ org: "acme" }) })) as ReactElement<{ items: AttentionItem[] }>;
      return { items: el.props.items, overdue: el.props.items.filter((i) => i.type === "overdue"), calls: requests.length, asked: requests.filter((p) => p === OVERDUE).length, logs };
    };
    const count = (n: number) => () => json([{ overdue_count: n, latest_due: "2026-12-20T00:00:00Z" }]);

    console.log("\n1. the words");
    const three = await open(count(3));
    eq("the line is true of people and of learner and course pairs", three.overdue.map((i) => [i.title, i.context, i.actionLabel]), [["Overdue learning: 3", "Past the due date, not finished", "Open reports"]]);
    eq("one: the same words", (await open(count(1))).overdue.map((i) => i.title), ["Overdue learning: 1"]);
    eq("its key and its link are what they were", three.overdue.map((i) => [i.key, i.href, i.dismissible]), [["overdue:all:3", "/acme/reports#at-risk", true]]);
    eq("none overdue: no line, nothing logged", [(await open(count(0))).overdue, logs], [[], []]);
    eq("the setting's description", ATTENTION_PROVIDERS.find((p) => p.type === "overdue")?.description, "A learner is past a due date and has not finished.");

    console.log("\n2. a count that cannot be read");
    const failed = await open(() => json({ code: "57014", message: "canceling statement: learner@example.test" }, 500));
    eq("no line, and the other lines stay", [failed.overdue, failed.items.map((i) => i.type)], [[], three.items.map((i) => i.type).filter((t) => t !== "overdue")]);
    eq("one log line, the organisation's id and the code only", failed.logs.map((l) => JSON.parse(l)), [{ event: "attention_overdue_unreadable", org_id: "o1", code: "57014" }]);

    const threw = await open(() => { throw new TypeError("fetch failed for learner@example.test"); });
    eq("a call that throws: the same", [threw.overdue, threw.logs.length, threw.logs.join("").includes("example.test")], [[], 1, false]);

    console.log("\n3. the requests of the page, every provider on");
    eq("one call for this line, read or not", [three.asked, failed.asked], [1, 1]);
    eq("the page's requests, sign-in included", [three.calls, failed.calls], [21, 21]);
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
