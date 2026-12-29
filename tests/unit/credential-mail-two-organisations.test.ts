/**
 * Reset codes and sign-in links for a person who belongs to two
 * organisations (ADR 0038, the note of 2026-12-02 on sign-in mail): POST
 * /api/auth/forgot-password/request and POST /api/auth/magic-link, with
 * their job in lib/auth/credential-mail.ts, over
 * tests/unit/public-mail-world.ts.
 *
 * For each route:
 *   - a person the organisation's page serves who also holds a membership
 *     row in another organisation (any role, any status, a deleted
 *     organisation included) gets the code or link from the platform
 *     sender, counted for the page's organisation, with the platform's
 *     marks; no tenant send and no notification_log row; also on a page
 *     whose organisation has no SMTP settings, with no record row and no
 *     alert mark; a sign-in link lands on that organisation's dashboard, or
 *     on the page the person asked for;
 *   - a person of one organisation gets that organisation's own mail, after
 *     one read of the person's rows in every organisation, filtered on the
 *     account alone; a data analyst of one organisation too;
 *   - the page does not serve a member of another organisation only, nor a
 *     person of two organisations on the page with no organisation; an
 *     administrator gets the platform's mail as on every page; none of them
 *     makes the second memberships read;
 *   - a memberships read that fails, or that holds no row of the page's
 *     organisation for one of its members, sends nothing: no code or link
 *     made, no mail, no mark, and one log line that names the step;
 *   - the same answer, headers and calls before the answer for a person of
 *     two organisations, a person of one and an unknown address;
 *   - the calls of one request, before the answer and in the job, stay
 *     within CALL_SUM_LIMIT;
 *   - no log line holds an address or a user id.
 *
 * No database, no network.
 *
 * Run:  npx tsx tests/unit/credential-mail-two-organisations.test.ts   (or npm run test:unit -- credential-mail-two)
 */
import {
  ORG, OTHER_ORG, PLATFORM_ENV, SLUG, ask, captureLogs, eq, finish, freshWorld, install, linksMinted, logInserts, marks,
  platformRows, requests, runJobs, tenantSends, uninstall, world, writes, type Asked, type Req, type Row,
} from "./public-mail-world";
import { CALL_SUM_LIMIT } from "../../lib/notifications/smtp-state";

const P = {
  both: { id: "0a200000-0000-4000-8000-000000000001", email: "both@tenant.stub" },
  analystElsewhere: { id: "0a200000-0000-4000-8000-000000000002", email: "analyst-elsewhere@tenant.stub" },
  analystHere: { id: "0a200000-0000-4000-8000-000000000003", email: "analyst-here@tenant.stub" },
  single: { id: "0a200000-0000-4000-8000-000000000004", email: "single@tenant.stub" },
  inactiveElsewhere: { id: "0a200000-0000-4000-8000-000000000005", email: "inactive-elsewhere@tenant.stub" },
  admin: { id: "0a200000-0000-4000-8000-000000000006", email: "admin@tenant.stub" },
  elsewhereOnly: { id: "0a200000-0000-4000-8000-000000000007", email: "elsewhere-only@tenant.stub" },
};
const UNKNOWN = "nobody@tenant.stub";

type Kind = {
  name: string;
  path: string;
  route: { POST: (r: Request) => Promise<Response> };
  platformEvent: "platform_reset_code" | "platform_sign_in_link";
};

/** The read of every row the account holds, in any organisation (the counting read filters with eq). */
const isAllRowsRead = (r: Req) => r.table === "organization_members" && r.method === "GET" && (r.query.get("user_id") ?? "").startsWith("in.");
const allRowsReads = () => requests.filter(isAllRowsRead);

/** The world every case starts from; `over` changes it. */
function base(over: Parameters<typeof freshWorld>[0] = {}) {
  freshWorld({
    users: Object.values(P),
    members: [
      { organization_id: ORG, user_id: P.both.id, role: "user", status: "active" },
      { organization_id: OTHER_ORG, user_id: P.both.id, role: "user", status: "active" },
      { organization_id: ORG, user_id: P.analystElsewhere.id, role: "user", status: "active" },
      { organization_id: OTHER_ORG, user_id: P.analystElsewhere.id, role: "data_analyst", status: "active" },
      { organization_id: ORG, user_id: P.analystHere.id, role: "data_analyst", status: "active" },
      { organization_id: ORG, user_id: P.single.id, role: "user", status: "active" },
      { organization_id: ORG, user_id: P.inactiveElsewhere.id, role: "user", status: "active" },
      { organization_id: OTHER_ORG, user_id: P.inactiveElsewhere.id, role: "user", status: "inactive" },
      { organization_id: ORG, user_id: P.admin.id, role: "admin", status: "active" },
      { organization_id: OTHER_ORG, user_id: P.elsewhereOnly.id, role: "user", status: "active" },
    ],
    ...over,
  });
}

/** A state row whose last delivery is old, so the tenant's send writes it (as the call sums of the mail budget seed it). */
const HEALTHY_STATE = () => ({
  state: "healthy",
  state_changed_at: new Date(Date.now() - 72 * 3_600_000).toISOString(),
  last_success_at: new Date(Date.now() - 48 * 3_600_000).toISOString(),
  last_failure_at: null,
  failed_recipients: [],
});

const SAME = (a: Asked, b: Asked) => [a.status, a.body, a.headers, JSON.stringify(a.calls)].join("|") === [b.status, b.body, b.headers, JSON.stringify(b.calls)].join("|");

async function main() {
  install(PLATFORM_ENV);
  try {
    const request = await import("../../app/api/auth/forgot-password/request/route");
    const magic = await import("../../app/api/auth/magic-link/route");
    const KINDS: Kind[] = [
      { name: "reset code", path: "/api/auth/forgot-password/request", route: request, platformEvent: "platform_reset_code" },
      { name: "sign-in link", path: "/api/auth/magic-link", route: magic, platformEvent: "platform_sign_in_link" },
    ];
    const allLines: string[] = [];

    for (const kind of KINDS) {
      const pe = kind.platformEvent;
      const asks = (payload: Row) => ask(kind.route, kind.path, payload);
      const job = async (email: string, payload: Row, over: Parameters<typeof freshWorld>[0] = {}, keep = false) => {
        if (!keep) base(over);
        const { value, lines } = await captureLogs(async () => {
          const a = await asks({ email, ...payload });
          await runJobs();
          return a;
        });
        allLines.push(...lines);
        return { asked: value, lines };
      };
      const tenantSent = () => tenantSends().filter((r) => (r.body as Row).host === "smtp.tenant.stub").length;
      const platformSent = () => tenantSends().filter((r) => (r.body as Row).host === "smtp.platform.stub");
      const platformShape = () => platformRows().map((r) => [r.event_type, r.status, r.error_code, r.organization_id, r.to_user_id]);
      const threeRows = (id: string) => [[pe, "suppressed", "pending", ORG, id], [pe, "suppressed", "in_flight", ORG, id], [pe, "sent", null, ORG, id]];
      const codeRows = (email: string) => world.otps.filter((r) => r.email === email).length;

      console.log(`\n${kind.name}: a person who belongs to two organisations`);
      await job(P.both.email, { orgSlug: SLUG });
      eq("learner here, learner elsewhere: the platform sender for this organisation (its claim, its in-flight row, then its row), no tenant send",
        [platformShape(), tenantSent(), logInserts().length], [threeRows(P.both.id), 0, 0]);
      eq("…one mail leaves, through the platform's mail server", platformSent().length, 1);
      eq("…the job's marks are the platform's", marks().map((m) => [m.p_kind, m.p_mark]), [["platform", "started"], ["platform", "finished"]]);

      await job(P.analystElsewhere.email, { orgSlug: SLUG });
      eq("learner here, data analyst elsewhere: the platform sender for this organisation, no tenant send",
        [platformShape(), tenantSent(), logInserts().length], [threeRows(P.analystElsewhere.id), 0, 0]);

      await job(P.inactiveElsewhere.email, { orgSlug: SLUG });
      eq("learner here, an inactive row elsewhere: the platform sender, no tenant send",
        [platformShape(), tenantSent(), logInserts().length], [threeRows(P.inactiveElsewhere.id), 0, 0]);

      base();
      world.orgs.find((o) => o.id === OTHER_ORG)!.deleted_at = "2026-11-01T00:00:00Z";
      await job(P.both.email, { orgSlug: SLUG }, {}, true);
      eq("learner here, a row in a deleted organisation: the platform sender, no tenant send",
        [platformShape(), tenantSent(), logInserts().length], [threeRows(P.both.id), 0, 0]);

      await job(P.both.email, { orgSlug: SLUG }, { settings: null });
      eq("on a page whose organisation has no SMTP settings: still the platform sender, and no record row of the organisation",
        [platformRows().map((r) => r.status), logInserts().length, world.state?.alert_due_at ?? null], [["suppressed", "suppressed", "sent"], 0, null]);

      if (pe === "platform_sign_in_link") {
        await job(P.both.email, { orgSlug: SLUG });
        const html = String((platformSent()[0]?.body as Row | undefined)?.html ?? "");
        eq("the link lands on this organisation's dashboard", html.includes(`next=${encodeURIComponent(`/${SLUG}/dashboard`)}`), true);
        const asked = "/tenant-a/courses/c1/launch?mode=preview";
        await job(P.both.email, { orgSlug: SLUG, next: asked });
        const html2 = String((platformSent()[0]?.body as Row | undefined)?.html ?? "");
        eq("…or on the page the person asked for", html2.includes(encodeURIComponent(asked)), true);
      }

      console.log(`\n${kind.name}: one organisation only`);
      await job(P.analystHere.email, { orgSlug: SLUG });
      eq("data analyst here only: the organisation's own mail, no platform row", [tenantSent(), platformRows().length, platformSent().length], [1, 0, 0]);

      await job(P.single.email, { orgSlug: SLUG });
      eq("learner here only: the organisation's own mail, after one read of the person's rows in every organisation",
        [tenantSent(), platformRows().length, allRowsReads().length], [1, 0, 1]);
      const read = allRowsReads()[0];
      eq("…that read names the account alone: no organisation, status or role filter",
        read ? [read.query.get("user_id"), ["organization_id", "status", "role"].filter((k) => read.query.has(k))] : null,
        [`in.(${P.single.id})`, []]);

      console.log(`\n${kind.name}: who the page does not serve`);
      await job(P.elsewhereOnly.email, { orgSlug: SLUG });
      eq("a member of another organisation only: nothing minted, sent or marked on this page, and no second memberships read",
        [linksMinted().length, tenantSends().length, writes().length, marks().length, allRowsReads().length], [0, 0, 0, 0, 0]);

      await job(P.both.email, {});
      eq("a person of two organisations on the page with no organisation: nothing minted, sent or marked",
        [linksMinted().length, tenantSends().length, platformRows().length, marks().length], [0, 0, 0, 0]);

      await job(P.admin.email, { orgSlug: SLUG });
      eq("an administrator: the platform sender as on every page, with no second memberships read", [platformRows().length, allRowsReads().length], [3, 0]);

      console.log(`\n${kind.name}: a read that gives no answer`);
      {
        const { lines } = await job(P.single.email, { orgSlug: SLUG }, { failRead: isAllRowsRead });
        eq("a failed memberships read sends nothing: no code or link made, no mail, no mark",
          [linksMinted().length, tenantSends().length, platformRows().length, marks().length, codeRows(P.single.email)], [0, 0, 0, 0, 0]);
        eq("…one line names the step, with no address and no user id",
          lines.some((l) => l.includes('"outcome":"rule_read_failed"') && l.includes('"code":"other_memberships"') && !l.includes("@") && !l.includes(P.single.id)), true);
      }
      await job(P.both.email, { orgSlug: SLUG }, { failRead: isAllRowsRead });
      eq("…the same for a person of two organisations",
        [linksMinted().length, tenantSends().length, platformRows().length, marks().length, codeRows(P.both.email)], [0, 0, 0, 0, 0]);

      base();
      world.onRequest = (r) => {
        if (isAllRowsRead(r)) world.members = world.members.filter((m) => !(m.user_id === P.single.id && m.organization_id === ORG));
      };
      await job(P.single.email, { orgSlug: SLUG }, {}, true);
      eq("a memberships read that holds no row of this organisation for its member sends nothing",
        [linksMinted().length, tenantSends().length, platformRows().length, marks().length, codeRows(P.single.email)], [0, 0, 0, 0, 0]);

      console.log(`\n${kind.name}: the same answer for every address`);
      {
        const answers: Asked[] = [];
        for (const email of [P.both.email, P.single.email, UNKNOWN]) {
          base();
          const { value, lines } = await captureLogs(() => asks({ email, orgSlug: SLUG }));
          allLines.push(...lines);
          answers.push(value);
        }
        eq("a person of two organisations, a person of one and an unknown address: the same status, body, headers and calls before the answer",
          answers.every((a) => SAME(a, answers[0])), true);
      }

      console.log(`\n${kind.name}: the calls of one request`);
      for (const [label, who, two] of [
        [`a ${kind.name} of a person of two organisations`, P.both, true],
        [`a ${kind.name} of a person of one organisation`, P.single, false],
      ] as const) {
        base({ state: HEALTHY_STATE() });
        const { value, lines } = await captureLogs(async () => {
          const asked = await asks({ email: who.email, orgSlug: SLUG });
          await runJobs();
          return { before: asked.calls.length, total: requests.length };
        });
        allLines.push(...lines);
        const jobCalls = value.total - value.before;
        const sends = tenantSends().length;
        eq(`${label}: ${value.before} calls before the answer and ${jobCalls} in the job, at most ${CALL_SUM_LIMIT} together, and the mail went`,
          two ? [value.total <= CALL_SUM_LIMIT, sends, platformSent().length] : [value.total <= CALL_SUM_LIMIT, sends],
          two ? [true, 1, 1] : [true, 1]);
      }
    }

    console.log("\nno log line holds an address or a user id");
    {
      const ids = Object.values(P).map((u) => u.id);
      eq(`non-vacuous: lines were written (${allLines.length})`, allLines.length > 10, true);
      eq("no line holds an address", allLines.filter((l) => /[^\s"']+@[^\s"']+\.stub/.test(l)), []);
      eq("no line holds a user id", allLines.filter((l) => ids.some((id) => l.includes(id))), []);
    }
  } finally {
    uninstall();
  }
  finish();
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : "test crashed");
  process.exit(1);
});
