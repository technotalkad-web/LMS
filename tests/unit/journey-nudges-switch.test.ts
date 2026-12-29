/**
 * The hourly reminder job with the Journeys switch off and on (ADR 0033,
 * the note of 2026-12-02).
 *
 * The real route, app/api/cron/journey-nudges/route.ts, over the stubbed
 * network of tests/unit/mail-world.ts. The switch is the PRODUCT_JOURNEYS
 * environment name, set or unset here before each call.
 *
 *   - Off, an alert due: the platform sender mails it to five of the
 *     organisation's administrators; no journey table is read and no
 *     reminder is sent; the answer carries skipped "journeys_off", alert 1
 *     and every reminder count 0; the heartbeat reads ok; the call's
 *     requests, the heartbeat's included, stay within its limit.
 *   - Off, a second call straight after: the alert is not mailed again (one
 *     read and the heartbeat).
 *   - Off, nothing due: one read and the heartbeat, no mail.
 *   - Off, the alert step's read fails: 500, the heartbeat reads error and
 *     carries the last success, and still nothing of a journey is read.
 *   - The values that read off and the values that read on.
 *   - On: the job is as before. With nothing due, the reminders go; with an
 *     alert due, the alert first and then the programs.
 *   - The source: the off branch comes after the alert step and before the
 *     programs' read, and the route reads the switch once.
 *
 * No database, no network. Run it through the runner:
 *   node scripts/run-unit-tests.mjs journey-nudges-switch   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import { ORG, PLATFORM_ENV, captureLogs, eq, finish, freshWorld, installStub, removeStub, requests, sends, world, type Row } from "./mail-world";
import { ALERT_CALL_COST, CALL_SUM_LIMIT, CRON_END_CALLS } from "../../lib/notifications/smtp-state";

const ROOT = path.resolve(__dirname, "..", "..");
const ROUTE_FILE = path.join(ROOT, "app", "api", "cron", "journey-nudges", "route.ts");
const SWITCH = "PRODUCT_JOURNEYS";
const CRON_SECRET = "stub-cron-secret";
const TENANT_DOMAIN = "tenant.stub";
const addr = (u: string) => u + "@" + TENANT_DOMAIN;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** The mail of the platform sender (the alert) and of the organisation's own SMTP (the reminders). */
const platformSends = () => sends().filter((s) => s.host === "smtp.platform.stub");
const tenantSends = () => sends().filter((s) => s.host === "smtp.tenant.stub");
const toOf = (s: Row) => String(s.to);

/** The tables and the function only the journey part of the job reads. */
const JOURNEY_TABLES = ["journey_programs", "journey_enrollments", "gamification_settings", "rpc/journey_reminder_counts", "courses"];
const journeyRequests = () => requests.filter((q) => JOURNEY_TABLES.includes(q.table));
const requestsTo = (table: string) => requests.filter((q) => q.table === table).length;

type Person = [userId: string, role: string];
const LEARNERS: Person[] = [["l-000", "user"], ["l-001", "user"]];
/** Two super owners and four admins: the alert goes to five of them, super owners first. */
const SIX: Person[] = [
  ["s-owner-1", "super_owner"],
  ["s-owner-2", "super_owner"],
  ["a-admin-1", "admin"],
  ["a-admin-2", "admin"],
  ["a-admin-3", "admin"],
  ["a-admin-4", "admin"],
];

/**
 * One organisation with one journey program and two learners behind on it
 * (started eight days ago, nothing credited), and the administrators given.
 * With `alertDue`, its mailbox reads failing and its alert has been due for
 * half an hour.
 */
function journeyWorld(o: { alertDue: boolean; admins: Person[]; stateTable?: "ok" | "missing" | "fail" }) {
  const now = Date.now();
  const startDate = new Date(now - 8 * DAY_MS).toISOString().slice(0, 10);
  const people = [...LEARNERS, ...o.admins];
  freshWorld({
    state: o.alertDue
      ? {
          organization_id: ORG,
          state: "failing",
          state_changed_at: new Date(now - 60 * MINUTE_MS).toISOString(),
          failed_recipients: [],
          last_error_code: "auth",
          alert_due_at: new Date(now - 30 * MINUTE_MS).toISOString(),
          last_alert_at: null,
        }
      : null,
    stateTable: o.stateTable ?? "ok",
    members: people.map(([userId, role]) => ({ organization_id: ORG, user_id: userId, role, status: "active", line_manager_id: null })),
    profiles: Object.fromEntries(people.map(([userId]) => [userId, addr(userId)])),
    tables: {
      journey_programs: [
        {
          id: "p-1", organization_id: ORG, name: "Journey one", is_active: true, nudge_enabled: true, current_version_id: "jv-1",
          nudge_cooldown_days: 3, reminder_hour: 0, deadline_days: null, escalation_enabled: false, escalation_after_days: 3,
          organizations: { name: "Tenant A", slug: "tenant-a", deleted_at: null },
        },
      ],
      gamification_settings: [],
      journey_enrollments: LEARNERS.map(([userId], i) => ({
        id: `e-${i}`, user_id: userId, program_id: "p-1", status: "active", start_date: startDate,
        last_nudged_at: null, last_daily_reminder_on: null,
        journey_versions: {
          days: Array.from({ length: 10 }, (_, d) => ({ day: d + 1, course_id: "c-1", mission_title: `Mission ${d + 1}` })),
          days_total: 10, count_sundays: true, unlock_mode: "calendar",
        },
      })),
      courses: [],
    },
    rpc: {
      // Nothing credited yet: both learners are behind.
      journey_reminder_counts: (body) => ((body?.p_ids as string[] | undefined) ?? []).map((id) => ({ enrollment_id: id, done: 0, done_today: false, credited: [] })),
    },
  });
}

type Route = { POST: (r: never) => Promise<Response> };

/** One scheduled call, with the switch unset (`mode` undefined) or set to `mode`. */
async function call(route: Route, mode: string | undefined) {
  if (mode === undefined) delete process.env[SWITCH];
  else process.env[SWITCH] = mode;
  const from = requests.length;
  const { value } = await captureLogs(async () => {
    const res = await route.POST(new Request("http://lms.stub/api/cron/journey-nudges", { method: "POST", headers: { "x-cron-secret": CRON_SECRET } }) as never);
    return { status: res.status, body: (await res.json()) as Row };
  });
  const made = requests.slice(from);
  const beats = made.filter((q) => q.table === "ops_heartbeats");
  const beat = (beats.filter((q) => q.method === "POST").map((q) => q.body as Row)[0] ?? {}) as Row;
  const detail = (beat.last_detail ?? {}) as Row;
  return { ...value, made, beats, beat, detail };
}

async function main() {
  installStub();
  process.env.CRON_SECRET = CRON_SECRET;
  process.env.NEXT_PUBLIC_SITE_URL = "https://lms.stub";
  Object.assign(process.env, PLATFORM_ENV);
  const saved = process.env[SWITCH];
  try {
    const route = (await import("../../app/api/cron/journey-nudges/route")) as unknown as Route;

    console.log("\nJourneys off, an alert due: the alert step only");
    {
      journeyWorld({ alertDue: true, admins: SIX });
      const r = await call(route, undefined);
      eq("200, ok, skipped journeys_off, alert 1, no failed step, not stopped before a send",
        [r.status, r.body.ok, r.body.skipped, r.body.alert, r.body.failed_steps, r.body.stopped_before_send], [200, true, "journeys_off", 1, 0, false]);
      eq("the platform sender mailed five administrators, the two super owners first and then three admins",
        platformSends().map(toOf).sort(), ["a-admin-1", "a-admin-2", "a-admin-3", "s-owner-1", "s-owner-2"].map(addr));
      eq("the alert was claimed: no longer due, and its time written",
        [world.state?.alert_due_at, typeof world.state?.last_alert_at], [null, "string"]);
      eq("no journey table read, no reminder sent, no tenant mail log or template read",
        [journeyRequests().length, tenantSends().length, requestsTo("notification_log"), requestsTo("notification_templates")], [0, 0, 0, 0]);
      eq("every reminder count 0, and the count of what is left complete",
        [r.body.due, r.body.sent, r.body.failed, r.body.left, r.body.left_complete, r.body.left_orgs], [0, 0, 0, 0, true, 0]);
      eq("the heartbeat: written once, ok, its detail the counts only (the word is in the answer, not the heartbeat)",
        [r.beats.map((q) => q.method), r.beat.name, r.beat.last_status, r.detail.v, r.detail.left, r.detail.left_complete, "skipped" in r.detail],
        [["POST"], "journey-nudges", "ok", 1, 0, true, false]);
      eq(`the call's requests, the heartbeat's included (${r.made.length}): within the alert's cost and the two end calls, and within ${CALL_SUM_LIMIT}`,
        [r.made.length <= ALERT_CALL_COST + CRON_END_CALLS, r.made.length <= CALL_SUM_LIMIT], [true, true]);

      const again = await call(route, undefined);
      eq("a second call straight after: 200, journeys_off, alert 0, one read and the heartbeat, still five mails in all",
        [again.status, again.body.skipped, again.body.alert, again.made.map((q) => q.table), platformSends().length],
        [200, "journeys_off", 0, ["tenant_smtp_state", "ops_heartbeats"], 5]);
    }

    console.log("\nJourneys off, nothing due");
    {
      journeyWorld({ alertDue: false, admins: SIX });
      const r = await call(route, undefined);
      eq("200, ok, journeys_off, alert 0, one read and the heartbeat, no mail",
        [r.status, r.body.ok, r.body.skipped, r.body.alert, r.made.map((q) => q.table), sends().length],
        [200, true, "journeys_off", 0, ["tenant_smtp_state", "ops_heartbeats"], 0]);
    }

    console.log("\nJourneys off, the alert step's read fails");
    {
      journeyWorld({ alertDue: true, admins: SIX, stateTable: "fail" });
      world.heartbeat = { last_status: "ok", last_run_at: "2026-12-01T09:00:00.000Z", last_detail: { v: 1 } };
      const r = await call(route, undefined);
      eq("500, not ok, one failed step, journeys_off, alert 0",
        [r.status, r.body.ok, r.body.failed_steps, r.body.skipped, r.body.alert], [500, false, 1, "journeys_off", 0]);
      eq("the heartbeat reads error with the alert step and carries the last success; no journey read, no mail, three requests in all",
        [r.beats.map((q) => q.method), r.beat.last_status, (r.detail.errors as Row | undefined)?.alert, r.detail.last_ok_at, journeyRequests().length, sends().length, r.made.length],
        [["GET", "POST"], "error", 1, "2026-12-01T09:00:00.000Z", 0, 0, 3]);
    }

    console.log("\nthe values of the switch");
    for (const value of ["", "off", "0", "false", "no", "yes"]) {
      journeyWorld({ alertDue: false, admins: SIX });
      const r = await call(route, value);
      eq(`${JSON.stringify(value)} reads off: journeys_off, no journey table read`, [r.body.skipped, journeyRequests().length], ["journeys_off", 0]);
    }
    for (const value of ["on", "1", "true", " ON "]) {
      journeyWorld({ alertDue: false, admins: SIX });
      const r = await call(route, value);
      eq(`${JSON.stringify(value)} reads on: no skip, the programs read once`, ["skipped" in r.body, requestsTo("journey_programs")], [false, 1]);
    }

    console.log("\nJourneys on: the job as before");
    {
      journeyWorld({ alertDue: false, admins: SIX });
      const r = await call(route, "on");
      eq("nothing due: 200, ok, no skip and no alert count in the answer, both learners reminded by the organisation's SMTP",
        [r.status, r.body.ok, "skipped" in r.body, "alert" in r.body, r.body.reminded, tenantSends().map(toOf).sort()],
        [200, true, false, false, 2, ["l-000", "l-001"].map(addr)]);
      eq("…the programs read once, the call within its limit", [requestsTo("journey_programs"), r.made.length <= CALL_SUM_LIMIT], [1, true]);
    }
    {
      journeyWorld({ alertDue: true, admins: [["s-owner-1", "super_owner"], ["a-admin-1", "admin"]] });
      const r = await call(route, "on");
      const getsOfEnrolments = requests.filter((q) => q.table === "journey_enrollments" && q.method === "GET").length;
      eq("an alert due: 200, no skip, the alert to both administrators, the programs read once, the enrolments read",
        [r.status, "skipped" in r.body, platformSends().length, requestsTo("journey_programs"), getsOfEnrolments >= 1], [200, false, 2, 1, true]);
      const firstSend = requests.findIndex((q) => q.path === "/functions/v1/send-smtp");
      const programsAt = requests.findIndex((q) => q.table === "journey_programs");
      eq("…the alert's mail before the programs' read, the call within its limit",
        [firstSend >= 0 && firstSend < programsAt, r.made.length <= CALL_SUM_LIMIT], [true, true]);
    }

    console.log("\nthe source: the off branch after the alert step, before the programs' read");
    {
      const src = fs.readFileSync(ROUTE_FILE, "utf8");
      const at = (s: string) => src.indexOf(s);
      eq("the alert step, then the switch, then the programs",
        [at("await sendDueAlert(") > 0, at("await sendDueAlert(") < at("if (!journeysEnabled())"), at("if (!journeysEnabled())") < at('.from("journey_programs")')],
        [true, true, true]);
      eq("the switch is imported from lib/journey/flag and read once",
        [src.includes('from "@/lib/journey/flag"'), src.split("journeysEnabled()").length - 1], [true, 1]);
    }
  } finally {
    if (saved === undefined) delete process.env[SWITCH];
    else process.env[SWITCH] = saved;
    removeStub();
  }
  finish();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : "test crashed");
  process.exit(1);
});
