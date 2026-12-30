/**
 * An organisation's timezone is a zone name, or it is refused.
 *
 *   (a) isTimezoneName: what it takes and what it refuses; every name it
 *       takes is one todayStr can use.
 *   (b) POST /api/gamification/settings, the real route over a stubbed
 *       network: a name that is refused answers 400 "Invalid timezone" and
 *       writes nothing; a name that is taken is stored; the database's own
 *       refusal (22023) answers the same text, any other error its own.
 *   (c) POST /api/cron/journey-nudges, the real route over the stubbed
 *       network of tests/unit/mail-world.ts: a program whose organisation's
 *       stored timezone is unknown is left as after a failed settings read
 *       (config_read, 500), with no claim and no mail; the program after it
 *       is reminded as before. No timezone stored still reads the default.
 *
 * No database, no network. Run it through the runner:
 *   node scripts/run-unit-tests.mjs timezone-name   (or npm run test:unit)
 */
import Module from "node:module";
import { ORG, OTHER_ORG, PLATFORM_ENV, captureLogs, eq, finish, freshWorld, installStub, removeStub, requests, sends, type Row } from "./mail-world";
import { isTimezoneName, todayStr } from "../../lib/journey/journey";

const ME = { id: "u-me", aud: "authenticated", role: "authenticated", email: "caller@example.test" };
const SESSION = JSON.stringify({ access_token: "stub-token", refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user: ME });
const CRON_SECRET = "stub-cron-secret";
const DAY_MS = 86_400_000;

// The settings route's only cookie-bound import. Everything below it is the real code.
const load = (Module as unknown as { _load: (...a: unknown[]) => unknown })._load;
(Module as unknown as { _load: (...a: unknown[]) => unknown })._load = function (this: unknown, request: unknown, ...rest: unknown[]) {
  if (request === "next/headers") {
    return { cookies: async () => ({ getAll: () => [{ name: "sb-stub-auth-token", value: SESSION }], set() {} }), headers: async () => new Headers({ host: "lms.test" }) };
  }
  return load.call(this, request, ...rest);
};

const TAKEN = ["Asia/Kolkata", "asia/kolkata", "Asia/Calcutta", "UTC", "GMT", "EST", "America/Argentina/Buenos_Aires", "Etc/GMT+5"];
const REFUSED: unknown[] = ["India", "+05:30", "-08:00", "UTC+5", "GMT+5:30", "Asia", "Asia/Kolkatta", "", "   ", 5, null, true, ["Asia/Kolkata"], {}];

/* ---------------- (b) the settings route's network ---------------- */
let writes: Row[] = [];
let refusal: { code: string; message: string } | null = null;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const settingsStub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.pathname === "/auth/v1/user") return json(ME);
  if (url.pathname === "/rest/v1/organizations") return json([{ id: ORG }]);
  if (url.pathname === "/rest/v1/gamification_settings" && init?.method === "POST") {
    if (refusal) return json(refusal, 400);
    writes.push(JSON.parse(String(init.body)) as Row);
    return new Response(null, { status: 201 });
  }
  throw new Error(`unexpected request: ${init?.method ?? "GET"} ${url.pathname}`);
};

/* ---------------- (c) the reminder job's world ---------------- */
/** Two organisations with one program and one learner behind each; the first program is OTHER_ORG's. */
function reminderWorld(settings: Row[]) {
  const people = [{ org: OTHER_ORG, slug: "tenant-b", program: "p-1", user: "b-learner" }, { org: ORG, slug: "tenant-a", program: "p-2", user: "a-learner" }];
  freshWorld({
    otherOrgs: [{ id: OTHER_ORG, name: "Tenant B", slug: "tenant-b", deleted_at: null }],
    members: people.map((p) => ({ organization_id: p.org, user_id: p.user, role: "user", status: "active", line_manager_id: null })),
    profiles: Object.fromEntries(people.map((p) => [p.user, `${p.user}@tenant.stub`])),
    tables: {
      journey_programs: people.map((p) => ({
        id: p.program, organization_id: p.org, name: "Journey", is_active: true, nudge_enabled: true, current_version_id: "jv-1",
        nudge_cooldown_days: 3, reminder_hour: 0, deadline_days: null, escalation_enabled: false, escalation_after_days: 3,
        organizations: { name: p.slug, slug: p.slug, deleted_at: null },
      })),
      gamification_settings: settings,
      journey_enrollments: people.map((p) => ({
        id: `e-${p.user}`, user_id: p.user, program_id: p.program, status: "active", start_date: new Date(Date.now() - 8 * DAY_MS).toISOString().slice(0, 10),
        last_nudged_at: null, last_daily_reminder_on: null,
        journey_versions: { days: Array.from({ length: 10 }, (_, d) => ({ day: d + 1, course_id: "c-1", mission_title: `Mission ${d + 1}` })), days_total: 10, count_sundays: true, unlock_mode: "calendar" },
      })),
      courses: [],
    },
    rpc: { journey_reminder_counts: (body) => ((body?.p_ids as string[] | undefined) ?? []).map((id) => ({ enrollment_id: id, done: 0, done_today: false, credited: [] })) },
  });
}

async function main() {
  console.log("\n(a) isTimezoneName");
  for (const tz of TAKEN) eq(`${JSON.stringify(tz)}: taken, and todayStr reads it`, [isTimezoneName(tz), /^\d{4}-\d{2}-\d{2}$/.test(todayStr(tz))], [true, true]);
  for (const tz of REFUSED) eq(`${JSON.stringify(tz)}: refused`, isTimezoneName(tz), false);

  installStub();
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "stub-anon-key";
  process.env.CRON_SECRET = CRON_SECRET;
  process.env.NEXT_PUBLIC_SITE_URL = "https://lms.stub";
  process.env.PRODUCT_JOURNEYS = "on";
  Object.assign(process.env, PLATFORM_ENV);
  try {
    console.log("\n(b) POST /api/gamification/settings");
    {
      const worldFetch = globalThis.fetch;
      globalThis.fetch = settingsStub as typeof fetch;
      const settings = await import("../../app/api/gamification/settings/route");
      const save = async (body: Row) => {
        writes = [];
        const res = await settings.POST(new Request("http://lms.test/api/gamification/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orgSlug: "tenant-a", section: "leaderboard", ...body }) }));
        return [res.status, ((await res.json()) as Row).error ?? null, writes.map((w) => w.timezone ?? null)];
      };
      for (const tz of REFUSED) eq(`${JSON.stringify(tz)}: 400 "Invalid timezone", nothing written`, await save({ timezone: tz }), [400, "Invalid timezone", []]);
      for (const tz of ["Asia/Kolkata", "asia/kolkata", "UTC"]) eq(`${JSON.stringify(tz)}: stored as sent`, await save({ timezone: tz }), [200, null, [tz]]);
      eq("spaces around a name are dropped, as before", await save({ timezone: "  Asia/Kolkata " }), [200, null, ["Asia/Kolkata"]]);
      eq("a save that names no timezone writes none", await save({ enabled: true }), [200, null, [null]]);
      for (const tz of ["IST", "ist", "EST", "BST", "CST"]) eq(`${JSON.stringify(tz)}: a short name Intl knows: 400, nothing written`, await save({ timezone: tz }), [400, "Invalid timezone", []]);
      refusal = { code: "22023", message: "a database text the caller is not shown" };
      eq("the database refuses the name (22023): 400 with the same text", await save({ timezone: "SystemV/EST5" }), [400, "Invalid timezone", []]);
      refusal = { code: "42501", message: "new row violates row-level security policy" };
      eq("any other database error keeps its own text", await save({ timezone: "UTC" }), [400, "new row violates row-level security policy", []]);
      globalThis.fetch = worldFetch;
    }

    console.log("\n(c) POST /api/cron/journey-nudges: one organisation's unknown timezone");
    {
      const nudges = (await import("../../app/api/cron/journey-nudges/route")) as unknown as { POST: (r: never) => Promise<Response> };
      const run = async (settings: Row[]) => {
        reminderWorld(settings);
        const { value, lines } = await captureLogs(async () => {
          try {
            const res = await nudges.POST(new Request("http://lms.stub/api/cron/journey-nudges", { method: "POST", headers: { "x-cron-secret": CRON_SECRET } }) as never);
            return { status: res.status, body: (await res.json()) as Row };
          } catch (e) {
            return { status: 0, body: { threw: (e as Error).name } as Row };
          }
        });
        const beat = (requests.filter((q) => q.table === "ops_heartbeats" && q.method === "POST").map((q) => q.body as Row)[0] ?? {}) as Row;
        return {
          ...value,
          lines,
          errors: ((beat.last_detail ?? {}) as Row).errors ?? null,
          beat: beat.last_status ?? null,
          mailed: sends().map((s) => String(s.to)),
          claimed: requests.filter((q) => q.table === "journey_enrollments" && q.method === "PATCH").map((q) => q.query.get("id") ?? "").join(" "),
        };
      };
      for (const tz of ["India", "+05:30"]) {
        const r = await run([{ organization_id: OTHER_ORG, timezone: tz }, { organization_id: ORG, timezone: "Asia/Kolkata" }]);
        eq(`${tz} on the first program: the run ends 500 with one config_read, its heartbeat written, the count marked incomplete`,
          [r.status, r.beat, r.errors, r.body.left_complete, r.body.stopped_before_send], [500, "error", { config_read: 1 }, false, false]);
        eq("…the other organisation's learner is reminded; the first one's is neither claimed nor mailed",
          [r.mailed, r.claimed.includes("e-a-learner"), r.claimed.includes("e-b-learner")], [["a-learner@tenant.stub"], true, false]);
        const line = r.lines.filter((l) => l.includes("journey_unknown_timezone"));
        eq("…one line names the organisation and the program, not the value", [line.length, line[0]?.includes(OTHER_ORG), line.some((l) => l.includes(tz))], [1, true, false]);
      }
      const none = await run([]);
      eq("no timezone stored: the default zone, both learners reminded, 200", [none.status, none.mailed.sort()], [200, ["a-learner@tenant.stub", "b-learner@tenant.stub"]]);
    }
  } finally {
    removeStub();
  }
  finish();
}

main().catch((e) => { console.error(e); process.exit(1); });
