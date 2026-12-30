/**
 * Unit tests for decision A22 in the reminders cron (ADR 0024 step 49's
 * reminders row, P2-6 item 2): POST /api/cron/reminders skips the
 * course_assignments rows with source = 'self', a learner's own enrolment
 * from pressing Start on an "Everyone" course, so such a member gets no
 * asset_reminder email. The real handler under a stubbed fetch.
 *
 *   - with the column: a self row reminds nobody; an admin row reminds its
 *     learner; a learner who holds a self row AND a team row is still
 *     reminded (the row is skipped, not the learner); the self-only learner's
 *     email is not even resolved;
 *   - without it (no row carries source): every user row reminds, today's run;
 *   - the read stays select("*") (the missing-column fallback names no 0107
 *     column), and the completed-pairs read of course_attempts is unchanged
 *     (preview-isolation-sites.test.ts pins it; phase 7 moves it) but for
 *     its pages of 1000 rows (ADR 0029, the house rule of lib/db/chunked.ts).
 *
 * And ADR 0024 O5-f (2), the same job: an inactive course reminds nobody and
 * reads nothing more, its reminder state is not written (so a paused course
 * goes on from there), another course's reminders go on, no call is added, a
 * failed read of the settings stops the run, and no path is read: only a
 * course's own assignments remind.
 *
 * Who is reminded is read from the reminder_state upsert (one entry per
 * learner the run nudged) and the notification_log rows, not from `sent`:
 * the stub's org has email paused, so nothing leaves.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/reminders-self-enrolment.test.ts   (or npm run test:unit)
 */
export {}; // a module, so its names do not meet the other test scripts' in one program

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
type Req = { method: string; table: string; select: string; query: string; body: unknown };

const SUPABASE = "http://stub.supabase.test";
const SERVICE = "stub-service-role-key";
const SECRET = "stub-cron-secret";
const ORG = "org-1";
const COURSE = "c-course";
const PAUSED = "c-paused";

let assignmentRows: Row[] = [];
let requests: Req[] = [];
/** The courses with reminders on, each with its is_active. */
let settings: Array<[string, boolean]> = [[COURSE, true]];
let settingsFail = false;
/** The stored reminder state. */
let stateRows: Row[] = [];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  let body: unknown = null;
  if (typeof init?.body === "string") {
    try { body = JSON.parse(init.body); } catch { body = init.body; }
  }
  const table = url.pathname.replace("/rest/v1/", "");
  const query = decodeURIComponent(url.search);
  requests.push({ method, table, select: url.searchParams.get("select") ?? "", query, body });
  if (table === "course_reminder_settings") {
    if (settingsFail) return json({ code: "XX000", message: "stub read failure" }, 500);
    // is_active is answered only when the select asks for it, as PostgREST does.
    const asked = /\bis_active\b/.test(url.searchParams.get("select") ?? "");
    return json(settings.map(([id, active]) => ({
      course_id: id, enabled: true, cadence_days: 1, cap_days: 30,
      courses: { id, title: "Course K", organization_id: ORG, ...(asked ? { is_active: active } : {}), organizations: { name: "Org", slug: "org", deleted_at: null } },
    })));
  }
  if (table === "course_assignments") return json(assignmentRows.filter((r) => query.includes(String(r.course_id))));
  if (table === "team_members") return json([{ team_id: "t-1", user_id: "u-both" }]);
  // ADR 0030 rule 10: the run reminds only members that count, so every
  // learner here holds an active row in a live organisation.
  if (table === "organization_members") {
    return json(["u-adm", "u-both", "u-self"].map((user_id) => ({ user_id, role: "user", status: "active" })));
  }
  if (table === "course_attempts") return json([]);
  if (table === "reminder_state" && method === "GET") return json(stateRows.filter((r) => query.includes(String(r.course_id))));
  if (table === "reminder_state") return json([], 201);
  if (table === "profiles") {
    const inList = /id=in\.\(([^)]*)\)/.exec(query)?.[1] ?? "";
    return json(inList.split(",").filter(Boolean).map((id) => ({ id, email: `${id}@example.test` })));
  }
  // ADR 0029: the reminders are one run for the organisation, and a reminder
  // that is not attempted is not a nudge (step 10), so the organisation's
  // SMTP is complete here and the send goes.
  if (url.pathname === "/functions/v1/send-smtp") return json({ ok: true });
  if (table === "notification_settings") return json([{ smtp_host: "smtp.tenant.stub", smtp_port: 465, smtp_secure: true, from_email: "noreply@tenant.stub", email_paused: false, event_paused: {} }]);
  // ADR 0029: each send opens its run with tenant_mail_status (migration 0114): one row, no state yet.
  if (table === "rpc/tenant_mail_status") return json([{ organization_id: (body as Row | null)?.p_org ?? ORG, state: null, state_changed_at: null, last_success_at: null, last_failure_at: null, last_error_code: null, failed_recipients: [], last_alert_at: null, alert_due_at: null, daily_limit: null, sent_24h: 0 }]);
  if (table === "organizations") return json([{ id: ORG, name: "Org", deleted_at: null }]);
  if (table === "notification_log") return json([], 201);
  return json([]);
};

const user = (id: string, source?: string): Row => ({
  id: `a-${id}`, course_id: COURSE, organization_id: ORG, assignee_type: "user", user_id: id, team_id: null, group_id: null, release_at: null,
  ...(source === undefined ? {} : { source }),
});
const team = (source?: string): Row => ({
  id: "a-team", course_id: COURSE, organization_id: ORG, assignee_type: "team", user_id: null, team_id: "t-1", group_id: null, release_at: null,
  ...(source === undefined ? {} : { source }),
});

async function main() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE;
  process.env.CRON_SECRET = SECRET;
  const realFetch = globalThis.fetch;
  globalThis.fetch = stub as typeof fetch;
  try {
    const route = await import("../../app/api/cron/reminders/route");
    const run = async (rows: Row[]) => {
      assignmentRows = rows;
      requests = [];
      const res = await route.POST(new Request("http://lms.test/api/cron/reminders", { method: "POST", headers: { "x-cron-secret": SECRET } }));
      // The state is written with each group of sends (ADR 0029 rule FP7), and
      // a group's log rows are one insert: both are read across every write.
      const upserts = requests.filter((q) => q.table === "reminder_state" && q.method === "POST");
      return {
        status: res.status,
        reminded: upserts.flatMap((q) => (q.body ?? []) as Row[]).map((r) => r.user_id as string).sort(),
        logged: requests.filter((q) => q.table === "notification_log").flatMap((q) => (Array.isArray(q.body) ? (q.body as Row[]) : [q.body as Row])).map((r) => r.to_user_id as string).sort(),
        resolved: requests.filter((q) => q.table === "profiles").flatMap((q) => (/id=in\.\(([^)]*)\)/.exec(q.query)?.[1] ?? "").split(",")).sort(),
        courses: upserts.flatMap((q) => (q.body ?? []) as Row[]).map((r) => r.course_id as string),
        nudges: upserts.flatMap((q) => (q.body ?? []) as Row[]).map((r) => [r.first_assigned_at, r.nudge_count]),
        tables: requests.map((q) => q.table).filter((t) => t !== "ops_heartbeats"),
        calls: requests.length,
        reads: requests.filter((q) => q.method === "GET" && (q.table === "course_assignments" || q.table === "course_attempts")).map((q) => `${q.table} ${q.query}`),
      };
    };

    console.log("\nwith the column: a self row reminds nobody");
    {
      const r = await run([user("u-self", "self"), user("u-adm", "admin"), user("u-both", "self"), team("admin")]);
      eq("200", r.status, 200);
      eq("reminded: the assigned learner and the one a team row also reaches, never the self-only learner", r.reminded, ["u-adm", "u-both"]);
      eq("…one notification each, none for the self-only learner", r.logged, ["u-adm", "u-both"]);
      eq("…the self-only learner's email is not even resolved", r.resolved, ["u-adm", "u-both"]);
      const onlySelf = await run([user("u-self", "self")]);
      eq("a course whose only row is a self row: nobody reminded, no upsert", [onlySelf.status, onlySelf.reminded, onlySelf.logged], [200, [], []]);
    }

    console.log("\nwithout the column (no row carries source): today's run");
    {
      const r = await run([user("u-self"), user("u-adm"), user("u-both"), team()]);
      eq("every user row reminds, as before", [r.status, r.reminded], [200, ["u-adm", "u-both", "u-self"]]);
      eq("…one notification each", r.logged, ["u-adm", "u-both", "u-self"]);
    }

    console.log("\nan inactive course (O5-f (2))");
    {
      const DAY = 86_400_000;
      const assigned = new Date(Date.now() - 5 * DAY).toISOString();
      stateRows = [{ user_id: "u-adm", course_id: COURSE, first_assigned_at: assigned, last_nudge_at: new Date(Date.now() - 2 * DAY).toISOString(), nudge_count: 2, stopped: false }];
      const active = await run([user("u-adm", "admin")]);
      eq("active: reminded, the state going on from the stored one", [active.status, active.reminded, active.nudges], [200, ["u-adm"], [[assigned, 3]]]);
      settings = [[COURSE, false]];
      const paused = await run([user("u-adm", "admin")]);
      eq("inactive: a clean run, nobody reminded, no state written, nothing read after the settings", [paused.status, paused.reminded, paused.logged, paused.tables], [200, [], [], ["course_reminder_settings"]]);
      settings = [[COURSE, true]];
      eq("active again: the state goes on from where it was", (await run([user("u-adm", "admin")])).nudges, [[assigned, 3]]);
      settings = [[COURSE, true], [PAUSED, false]];
      const both = await run([user("u-adm", "admin"), { ...user("u-both", "admin"), course_id: PAUSED }]);
      eq("beside an active course: only the active one reminds, only its rows are asked for, and no call is added", [both.reminded, both.courses, both.reads.some((q) => q.includes(PAUSED)), both.calls], [["u-adm"], [COURSE], false, active.calls]);
      eq("no path is read", both.tables.filter((t) => t.startsWith("learning_path")), []);
      console.log(`  measured: ${active.calls} calls for one active course and one learner due, ${paused.calls} when it is inactive`);
      settingsFail = true;
      const failed = await run([user("u-adm", "admin")]);
      eq("the settings cannot be read: the run fails and stops there, neither all active nor all inactive", [failed.status, failed.reminded, failed.tables], [500, [], ["course_reminder_settings"]]);
      settingsFail = false;
      settings = [[COURSE, true]];
      stateRows = [];
    }

    console.log("\nthe reads");
    {
      const r = await run([user("u-adm", "admin")]);
      // ADR 0029: both are read in pages of 1000 rows in a stable order (the
      // house rule, lib/db/chunked.ts), so neither set is cut at the server's cap.
      eq("course_assignments is read with select=* (names no 0107 column), and course_attempts unchanged but for its pages and its finished-rows filter (ADR 0029, note of 2026-11-21, part 2 (b))", r.reads, [
        `course_assignments ?select=*&course_id=in.(${COURSE})&order=id.asc&offset=0&limit=1000`,
        `course_attempts ?select=user_id,course_versions!inner(course_id),completion_status,success_status&course_versions.course_id=in.(${COURSE})&or=(completion_status.eq.completed,success_status.eq.passed)&order=id.asc&offset=0&limit=1000`,
      ]);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
