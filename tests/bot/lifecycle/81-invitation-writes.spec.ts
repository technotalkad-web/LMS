/**
 * ADR 0039 (invitation writes, migration 0121), lifecycle spec 81. The write
 * rule of public.invitations, through the data API and through the routes:
 * an administrator's session creates an invitation in its own name, for a
 * role up to Admin, naming four columns (organization_id, email, role,
 * invited_by), and cancels one by delete; no session updates one; accepting,
 * and the platform console's invitation, are the server's.
 *
 * It first probes for 0121 by behaviour, harmlessly: M's session sets its
 * own open invitation's role to the value it already holds. With 0121 the
 * data API answers 403 with code 42501; any 2xx fails the file with a clear
 * message. It never skips.
 *
 * Seeds its own lifecycle-* organisations and @lifecycle.test accounts
 * (./data.ts) and touches no existing organisation:
 *   A: a super owner S, administrators M and N, a data analyst D, a learner L;
 *   B: an administrator;
 *   P: a platform owner with no membership (the mark is removed in afterAll);
 *   two invitations in A written with the service role: M's open user
 *   invitation, and the console's open super_owner invitation made by P.
 *
 * Cases (every assertion on a refusal reads the rows again with the service
 * role, never the status alone):
 *   (a) M's session insert through the data API, each 403 with 42501 and no
 *       row: invited_by naming S, invited_by naming P, role super_owner in
 *       its own name, role owner, a payload naming token, expires_at or
 *       accepted_at, and organisation B;
 *   (b) M's session update of its own invitation and of the console's: 403
 *       with 42501, both rows unchanged;
 *   (c) M's session insert in its own name, role user: created, invited_by M,
 *       the token and expires_at set by the database; M's session delete of
 *       it: gone;
 *   (d) the routes on M's session: POST /api/invitations (role admin) 200
 *       with an accept link and a row made by M; POST /api/invitations/bulk
 *       with three rows (user, data_analyst, admin): three invited; DELETE
 *       /api/invitations/{id}: ok and the row gone; the Users page lists a
 *       pending invitation;
 *   (e) the console: P's session posts /api/super/tenants with an
 *       admin_email: 200 with an invite link; the row reads super_owner,
 *       made by P; the new organisation joins the clean-up;
 *   (f) accept through POST /api/invitations/accept: a new address accepts
 *       an invitation M made (a user's), and another accepts the console's
 *       (a super owner's); each answers 200, the member row carries the
 *       invitation's role and the invitation is stamped accepted;
 *   (g) L's and D's sessions: insert 403 with 42501; delete removes nothing;
 *       select reads no row.
 *
 * The data API answers 403 with code 42501 for a refused insert or update
 * (row security or the column privilege); a delete by someone who is not an
 * administrator answers 2xx and removes nothing. Message texts are not
 * asserted. Assertions compare booleans, counts and ids, so nothing printed
 * holds an address, a link or a token.
 *
 * Clean-up in afterAll, also after a failure, in this order: the
 * invitations of the file's organisations, the organisations, the accounts
 * (the seeded ones and the ones accepting created), then the platform-owner
 * mark (invited_by and accepted_by point at accounts with no delete rule).
 *
 * Gates: by hand on staging after the 0121 paste (docs/MIGRATIONS.md, the
 * 0121 sitting), on an in-runner build; never while another harness runs
 * there; never against production. It joins PRODUCT_SPECS in
 * scripts/lifecycle-nightly.sh after one green run, as a later commit.
 */
import { randomUUID } from "node:crypto";
import { test, expect, type BrowserContext } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  addMember,
  createAuthUser,
  createOrg,
  deleteAuthUser,
  markPlatformOwner,
  rand,
  svc,
  testEmail,
  testSlug,
  type SeededOrg,
  type SeededUser,
} from "./data";
import { authedContext } from "./helpers";

type Role = "super_owner" | "admin" | "data_analyst" | "user";
type Row = Record<string, unknown>;

const PROBE_FAIL =
  "Migration 0121 is not on this database. Paste supabase/migrations/0121_invitation_writes.sql on staging first (docs/MIGRATIONS.md, the 0121 sitting). This spec never skips.";
const COLUMNS = "id, organization_id, email, role, token, invited_by, invited_at, accepted_at, accepted_by, expires_at";

const s: {
  a?: SeededOrg;
  b?: SeededOrg;
  users: Record<string, SeededUser>;
  db: Record<string, SupabaseClient>;
  ctx: Record<string, BrowserContext>;
  orgIds: string[];
  accountIds: string[];
  platformOwners: string[];
  mRow?: string;
  consoleRow?: string;
  consoleOrg?: string;
} = { users: {}, db: {}, ctx: {}, orgIds: [], accountIds: [], platformOwners: [] };

const u = (k: string) => {
  const v = s.users[k];
  if (!v) throw new Error(`no seeded person ${k}`);
  return v;
};

/** A data API client signed in with the person's own password (anon key and the person's own token). */
async function sessionDb(user: SeededUser): Promise<SupabaseClient> {
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await db.auth.signInWithPassword({ email: user.email, password: user.password });
  expect(error, `data API sign-in: ${error?.message}`).toBeNull();
  return db;
}

/** One invitation as the service role reads it (null when absent). */
async function invitation(id: string): Promise<Row | null> {
  const { data, error } = await svc().from("invitations").select(COLUMNS).eq("id", id).maybeSingle();
  expect(error, error?.message).toBeNull();
  return (data as Row | null) ?? null;
}

/** How many invitations name the address, as the service role reads them. */
async function rowsFor(email: string): Promise<number> {
  const { count, error } = await svc().from("invitations").select("id", { count: "exact", head: true }).eq("email", email);
  expect(error, error?.message).toBeNull();
  return count ?? 0;
}

/** An invitation written with the service role, as the console and the seeds write one. */
async function seedInvitation(orgId: string, email: string, role: Role, invitedBy: string): Promise<string> {
  const { data, error } = await svc()
    .from("invitations")
    .insert({ organization_id: orgId, email, role, invited_by: invitedBy })
    .select("id")
    .single();
  expect(error, `seed invitation: ${error?.message}`).toBeNull();
  return (data as { id: string }).id;
}

/** A data API write's answer, reduced to what the spec compares. */
const answer = (r: { status: number; error: { code?: string } | null }) => ({ status: r.status, code: r.error?.code ?? null });
const REFUSED = { status: 403, code: "42501" };

test.describe.serial("ADR 0039 spec 81: invitation writes (0121)", () => {
  test("seed: two organisations, their people, a platform owner, two invitations", async ({ browser, baseURL }) => {
    test.setTimeout(10 * 60_000);
    expect(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", "NEXT_PUBLIC_SUPABASE_URL is set").not.toBe("");
    expect(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "", "NEXT_PUBLIC_SUPABASE_ANON_KEY is set").not.toBe("");

    s.a = await createOrg({ name: "Lifecycle invitations A" });
    s.b = await createOrg({ name: "Lifecycle invitations B" });
    s.orgIds.push(s.a.id, s.b.id);

    const people: Array<[string, SeededOrg | null, Role]> = [
      ["S", s.a, "super_owner"],
      ["M", s.a, "admin"],
      ["N", s.a, "admin"],
      ["D", s.a, "data_analyst"],
      ["L", s.a, "user"],
      ["BA", s.b, "admin"],
      ["P", null, "user"],
    ];
    for (const [key, org, role] of people) {
      const user = await createAuthUser({ profile: { first_name: "Invitations", last_name: key, must_change_password: false } });
      s.users[key] = user;
      s.accountIds.push(user.id);
      if (org) await addMember({ organizationId: org.id, userId: user.id, role });
    }
    await markPlatformOwner(u("P").id);
    s.platformOwners.push(u("P").id);

    s.mRow = await seedInvitation(s.a.id, testEmail("invite-m"), "user", u("M").id);
    s.consoleRow = await seedInvitation(s.a.id, testEmail("invite-console"), "super_owner", u("P").id);

    for (const key of ["M", "D", "L"]) s.db[key] = await sessionDb(u(key));
    for (const key of ["M", "P"]) s.ctx[key] = await authedContext(browser, baseURL!, u(key).email, u(key).password);
  });

  test("0121 is on this database (probe by behaviour: M's session sets its own invitation's role to the value it holds)", async () => {
    const before = await invitation(s.mRow!);
    const res = await s.db.M.from("invitations").update({ role: "user" }).eq("id", s.mRow!);
    expect(res.status >= 200 && res.status < 300, PROBE_FAIL).toBe(false);
    expect(answer(res), "the probe is refused by the privilege").toEqual(REFUSED);
    expect(await invitation(s.mRow!), "the probed row is unchanged").toEqual(before);
  });

  test("(a) M's session insert: another inviter, a role above Admin, a column the database fills, or another organisation is refused", async () => {
    const a = s.a!.id;
    const M = u("M").id;
    const cases: Array<[string, Row]> = [
      ["invited_by naming S", { organization_id: a, role: "user", invited_by: u("S").id }],
      ["invited_by naming P", { organization_id: a, role: "user", invited_by: u("P").id }],
      ["role super_owner in its own name", { organization_id: a, role: "super_owner", invited_by: M }],
      ["role owner in its own name", { organization_id: a, role: "owner", invited_by: M }],
      ["a payload naming token", { organization_id: a, role: "user", invited_by: M, token: randomUUID() }],
      ["a payload naming expires_at", { organization_id: a, role: "user", invited_by: M, expires_at: new Date(Date.now() + 365 * 86_400_000).toISOString() }],
      ["a payload naming accepted_at", { organization_id: a, role: "user", invited_by: M, accepted_at: null }],
      ["organisation B", { organization_id: s.b!.id, role: "user", invited_by: M }],
    ];
    for (const [label, payload] of cases) {
      const email = testEmail("refused");
      const res = await s.db.M.from("invitations").insert({ ...payload, email });
      expect(answer(res), `${label}: refused`).toEqual(REFUSED);
      expect(await rowsFor(email), `${label}: no row`).toBe(0);
    }
  });

  test("(b) M's session updates neither its own invitation nor the console's", async () => {
    for (const [label, id, change] of [
      ["its own invitation, role", s.mRow!, { role: "admin" }],
      ["its own invitation, expires_at", s.mRow!, { expires_at: new Date(Date.now() + 365 * 86_400_000).toISOString() }],
      ["the console's invitation, invited_by", s.consoleRow!, { invited_by: u("M").id }],
      ["the console's invitation, role", s.consoleRow!, { role: "admin" }],
    ] as Array<[string, string, Row]>) {
      const before = await invitation(id);
      const res = await s.db.M.from("invitations").update(change).eq("id", id);
      expect(answer(res), `${label}: refused`).toEqual(REFUSED);
      expect(await invitation(id), `${label}: unchanged`).toEqual(before);
    }
  });

  test("(c) M's session creates an invitation in its own name and cancels it", async () => {
    const email = testEmail("own");
    const { data, error } = await s.db.M.from("invitations")
      .insert({ organization_id: s.a!.id, email, role: "user", invited_by: u("M").id })
      .select("id")
      .single();
    expect(error?.code ?? null, "created").toBeNull();
    const id = (data as { id: string }).id;
    const row = await invitation(id);
    expect(row?.invited_by, "made by M").toBe(u("M").id);
    expect(typeof row?.token === "string" && (row.token as string).length > 0, "the database set the token").toBe(true);
    const days = (Date.parse(String(row?.expires_at)) - Date.now()) / 86_400_000;
    expect(days > 13 && days <= 14.01, "the database set expires_at 14 days on").toBe(true);
    expect([row?.accepted_at ?? null, row?.accepted_by ?? null], "open").toEqual([null, null]);

    const del = await s.db.M.from("invitations").delete().eq("id", id);
    expect(del.error?.code ?? null, "cancelled").toBeNull();
    expect(await invitation(id), "gone").toBeNull();
  });

  test("(d) the routes on M's session: invite, bulk invite, cancel, and the Users page", async () => {
    const a = s.a!;
    const M = u("M").id;

    const single = testEmail("route-admin");
    const res = await s.ctx.M.request.post("/api/invitations", { data: { orgSlug: a.slug, email: single, role: "admin" }, maxRedirects: 0 });
    expect(res.status(), "POST /api/invitations").toBe(200);
    const body = (await res.json()) as { id?: string; accept_url?: string; role?: string };
    expect(typeof body.accept_url === "string" && body.accept_url.length > 0, "an accept link is returned").toBe(true);
    const made = await invitation(body.id ?? "");
    expect([made?.invited_by, made?.role], "the row is M's, role admin").toEqual([M, "admin"]);

    const bulk = [testEmail("bulk-user"), testEmail("bulk-analyst"), testEmail("bulk-admin")];
    const csv = ["email,role", `${bulk[0]},user`, `${bulk[1]},data_analyst`, `${bulk[2]},admin`].join("\n");
    const bres = await s.ctx.M.request.post("/api/invitations/bulk", { data: { orgSlug: a.slug, csv }, maxRedirects: 0 });
    expect(bres.status(), "POST /api/invitations/bulk").toBe(200);
    const bbody = (await bres.json()) as { summary?: { invited?: number; errored?: number } };
    expect([bbody.summary?.invited, bbody.summary?.errored], "three invited, none errored").toEqual([3, 0]);
    for (const [email, role] of [[bulk[0], "user"], [bulk[1], "data_analyst"], [bulk[2], "admin"]]) {
      const { data, error } = await svc().from("invitations").select("role, invited_by").eq("email", email).eq("organization_id", a.id);
      expect(error, error?.message).toBeNull();
      expect(data, `the bulk row for ${role} is M's`).toEqual([{ role, invited_by: M }]);
    }

    const page = await s.ctx.M.request.get(`/${a.slug}/users`, { maxRedirects: 0, timeout: 120_000 });
    expect(page.status(), "the Users page").toBe(200);
    expect((await page.text()).includes(bulk[0]), "the Users page lists a pending invitation").toBe(true);

    const cancel = await s.ctx.M.request.delete(`/api/invitations/${body.id}`, { maxRedirects: 0 });
    expect(cancel.status(), "DELETE /api/invitations/{id}").toBe(200);
    expect(((await cancel.json()) as { ok?: boolean }).ok, "ok").toBe(true);
    expect(await invitation(body.id ?? ""), "the cancelled row is gone").toBeNull();
  });

  test("(e) the console: a new organisation's super owner invitation, made by P", async () => {
    const res = await s.ctx.P.request.post("/api/super/tenants", {
      data: { name: "Lifecycle invitations console", slug: testSlug("console"), admin_email: testEmail("console-owner") },
      maxRedirects: 0,
    });
    expect(res.status(), "POST /api/super/tenants").toBe(200);
    const body = (await res.json()) as { organization_id?: string; invite_url?: string | null };
    expect(typeof body.organization_id === "string", "a new organisation").toBe(true);
    s.consoleOrg = body.organization_id!;
    s.orgIds.push(s.consoleOrg);
    expect(typeof body.invite_url === "string" && body.invite_url.length > 0, "an invite link is returned").toBe(true);
    const { data, error } = await svc().from("invitations").select("role, invited_by").eq("organization_id", s.consoleOrg);
    expect(error, error?.message).toBeNull();
    expect(data, "one invitation: super_owner, made by P").toEqual([{ role: "super_owner", invited_by: u("P").id }]);
  });

  test("(f) accept: an invitation M made, and the console's", async ({ browser, baseURL }) => {
    const { data: made, error } = await s.db.M.from("invitations")
      .insert({ organization_id: s.a!.id, email: testEmail("accept-user"), role: "user", invited_by: u("M").id })
      .select("id")
      .single();
    expect(error?.code ?? null, "M's invitation to accept").toBeNull();
    const { data: consoleInv, error: cErr } = await svc().from("invitations").select("id").eq("organization_id", s.consoleOrg!).single();
    expect(cErr, cErr?.message).toBeNull();

    for (const [label, id, orgId, role] of [
      ["an invitation M made", (made as { id: string }).id, s.a!.id, "user"],
      ["the console's invitation", (consoleInv as { id: string }).id, s.consoleOrg!, "super_owner"],
    ] as Array<[string, string, string, Role]>) {
      const token = String((await invitation(id))?.token ?? "");
      const ctx = await browser.newContext({ baseURL });
      try {
        const res = await ctx.request.post("/api/invitations/accept", { data: { token, password: `Test!${rand(10)}Aa1` }, maxRedirects: 0 });
        expect(res.status(), `${label}: accepted`).toBe(200);
      } finally {
        await ctx.close();
      }
      const row = await invitation(id);
      const by = typeof row?.accepted_by === "string" ? row.accepted_by : null;
      if (by) s.accountIds.push(by);
      expect([row?.accepted_at != null, by != null], `${label}: stamped accepted`).toEqual([true, true]);
      const { data: member, error: mErr } = await svc()
        .from("organization_members")
        .select("role")
        .eq("organization_id", orgId)
        .eq("user_id", by ?? "")
        .maybeSingle();
      expect(mErr, mErr?.message).toBeNull();
      expect((member as { role?: string } | null)?.role, `${label}: the member row carries the invitation's role`).toBe(role);
    }
  });

  test("(g) a learner and a data analyst: no insert, no delete, no read", async () => {
    for (const key of ["L", "D"]) {
      const email = testEmail(`member-${key.toLowerCase()}`);
      const res = await s.db[key].from("invitations").insert({ organization_id: s.a!.id, email, role: "user", invited_by: u(key).id });
      expect(answer(res), `${key}: insert refused`).toEqual(REFUSED);
      expect(await rowsFor(email), `${key}: no row`).toBe(0);

      const before = await invitation(s.mRow!);
      const del = await s.db[key].from("invitations").delete().eq("id", s.mRow!);
      expect(del.status >= 200 && del.status < 300, `${key}: the delete answers 2xx`).toBe(true);
      expect(await invitation(s.mRow!), `${key}: the delete removed nothing`).toEqual(before);

      const { data, error } = await s.db[key].from("invitations").select("id").eq("organization_id", s.a!.id);
      expect(error, error?.message).toBeNull();
      expect((data ?? []).length, `${key}: reads no row`).toBe(0);
    }
  });

  test.afterAll(async () => {
    for (const ctx of Object.values(s.ctx)) await ctx.close().catch(() => undefined);
    // In this order: invitations, organisations, accounts, then the platform-owner mark.
    if (s.orgIds.length) await svc().from("invitations").delete().in("organization_id", s.orgIds).then(() => undefined, () => undefined);
    if (s.orgIds.length) await svc().from("organizations").delete().in("id", s.orgIds).then(() => undefined, () => undefined);
    for (const id of new Set(s.accountIds)) await deleteAuthUser(id);
    for (const id of s.platformOwners) await svc().from("platform_owners").delete().eq("user_id", id).then(() => undefined, () => undefined);
  });
});
