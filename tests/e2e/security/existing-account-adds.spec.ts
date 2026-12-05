import { test, expect, newAuthedContext } from "../helpers/fixtures";
import {
  addMember,
  createAuthUser,
  createIntegrationKey,
  createOrg,
  deleteAuthUser,
  markPlatformOwner,
  rand,
  svc,
  testEmail,
} from "../helpers/supabase";

/**
 * Adding an existing account to an organisation (ADR 0038), on the real app
 * built in the runner, against the staging database:
 *
 *   - an organisation's administrator (POST /api/users and the import)
 *     adds an existing account only when it already has a row in that
 *     organisation, and an employee ID another member holds is refused
 *     before any account is made;
 *   - an invitation for an existing account with no row in the
 *     organisation is not accepted, and stays open;
 *   - the platform owner adds an existing account from the console, with a
 *     reason when it has no row in the organisation;
 *   - the employee sync links an account found by email only when it is a
 *     learner member of the key's organisation and of no other, and not a
 *     platform owner; a row whose role is not a learner role is refused;
 *   - the sign-in link serves learner accounts of the key's organisation
 *     only; any other tie answers as no member does.
 *
 * Every account is an @example.test address and every organisation a qa-*
 * one, made here and removed by the suite's purge.
 */

const REFUSED_CODE = "platform_owner_must_add";
const ATTACH_REFUSED = "This address cannot be added by this organisation. Ask the platform owner to add them.";
const EMPLOYEE_ID_TAKEN = "This employee ID is already used by another person in this organisation.";

async function memberRow(organizationId: string, userId: string) {
  const { data, error } = await svc()
    .from("organization_members")
    .select("role, status, employee_id")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`member read failed: ${error.message}`);
  return data as { role: string; status: string; employee_id: string | null } | null;
}

async function profileOf(userId: string) {
  const { data, error } = await svc()
    .from("profiles")
    .select("first_name, last_name, username")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(`profile read failed: ${error.message}`);
  return data;
}

async function profileIdsByEmail(email: string) {
  const { data, error } = await svc().from("profiles").select("id").eq("email", email);
  if (error) throw new Error(`profile read failed: ${error.message}`);
  return (data ?? []).map((r) => (r as { id: string }).id);
}

const parsed = (text: string): Record<string, unknown> => {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
};

test.describe("existing accounts and organisations", () => {
  // Each test seeds several accounts and makes several requests through the
  // runner's build; the reads are slow from a hosted runner.
  test.describe.configure({ timeout: 180_000 });

  test("an organisation's administrator adds an existing account only when it is already a member", async ({ browser, baseURL }) => {
    const orgA = await createOrg({ name: "QA Org A adds" });
    const orgB = await createOrg({ name: "QA Org B adds" });
    const adminA = await createAuthUser({ profile: { first_name: "AdminA" } });
    await addMember({ organizationId: orgA.id, userId: adminA.id, role: "admin" });
    const mB = await createAuthUser({ profile: { first_name: "InsideB" } });
    await addMember({ organizationId: orgB.id, userId: mB.id, role: "user" });
    const none = await createAuthUser({ profile: { first_name: "Nowhere" } });
    const both = await createAuthUser({ profile: { first_name: "Both" } });
    const bothId = `EMP-both-${rand()}`;
    await addMember({ organizationId: orgA.id, userId: both.id, role: "user", employee_id: bothId });
    await addMember({ organizationId: orgB.id, userId: both.id, role: "user" });
    const holder = await createAuthUser({ profile: { first_name: "Holder" } });
    const takenId = `EMP-taken-${rand()}`;
    await addMember({ organizationId: orgA.id, userId: holder.id, role: "user", employee_id: takenId });

    const ctx = await newAuthedContext(browser, baseURL!, adminA.email, adminA.password);
    try {
      const add = (email: string, employee_id: string) =>
        ctx.request.post("/api/users", {
          data: { orgSlug: orgA.slug, first_name: "Changed", email, employee_id, lms_role: "user", node_id: "root" },
        });

      // POST /api/users, an account in another organisation and an account in none.
      for (const who of [mB, none]) {
        const before = await profileOf(who.id);
        const res = await add(who.email, `EMP-${rand()}`);
        const text = await res.text();
        expect(res.status(), text).toBe(409);
        expect(parsed(text).code).toBe(REFUSED_CODE);
        expect(await memberRow(orgA.id, who.id)).toBeNull();
        expect(await profileOf(who.id)).toEqual(before);
      }

      // A member here who also belongs to another organisation is updated.
      {
        const res = await add(both.email, bothId);
        expect(res.status(), await res.text()).toBe(200);
      }

      // A new address with an employee ID another member here holds: nothing is made.
      {
        const fresh = testEmail("fresh");
        const res = await add(fresh, takenId);
        const text = await res.text();
        expect(res.status(), text).toBe(409);
        expect(parsed(text).error).toBe(EMPLOYEE_ID_TAKEN);
        expect(await profileIdsByEmail(fresh)).toEqual([]);
      }

      // The import: the two existing accounts are skipped, the new address is added.
      {
        const fresh = testEmail("freshbulk");
        const csv = [
          "first_name,unique_id,email,lms_role,node_id,status,password",
          `Changed,EMP-${rand()},${mB.email},user,root,active,Bulk-Pass-1234`,
          `Changed,EMP-${rand()},${none.email},user,root,active,Bulk-Pass-1234`,
          `Fresh,EMP-${rand()},${fresh},user,root,active,Bulk-Pass-1234`,
        ].join("\n");
        const res = await ctx.request.post("/api/users/bulk", { data: { orgSlug: orgA.slug, csv } });
        const text = await res.text();
        expect(res.status(), text).toBe(200);
        const results = (parsed(text).results ?? []) as Array<{ row: number; status: string; message?: string }>;
        expect(results.map((r) => r.row)).toEqual([1, 2, 3]);
        expect(results[0]).toMatchObject({ status: "skipped", message: ATTACH_REFUSED });
        expect(results[1]).toMatchObject({ status: "skipped", message: ATTACH_REFUSED });
        expect(["created", "invited"]).toContain(results[2].status);
        expect(await memberRow(orgA.id, mB.id)).toBeNull();
        expect(await memberRow(orgA.id, none.id)).toBeNull();
      }
    } finally {
      await ctx.close();
    }
  });

  test("an invitation for an existing account outside the organisation is not accepted", async ({ request }) => {
    const orgA = await createOrg({ name: "QA Org A invite" });
    const orgB = await createOrg({ name: "QA Org B invite" });
    const adminA = await createAuthUser({ profile: { first_name: "AdminA" } });
    await addMember({ organizationId: orgA.id, userId: adminA.id, role: "admin" });
    const mB = await createAuthUser({ profile: { first_name: "InsideB" } });
    await addMember({ organizationId: orgB.id, userId: mB.id, role: "user" });
    const none = await createAuthUser({ profile: { first_name: "Nowhere" } });

    for (const who of [mB, none]) {
      const { data: inv, error } = await svc()
        .from("invitations")
        .insert({ organization_id: orgA.id, email: who.email, role: "user", invited_by: adminA.id })
        .select("id, token")
        .single();
      if (error || !inv) throw new Error(`invitation insert failed: ${error?.message ?? "no row"}`);
      const res = await request.post("/api/invitations/accept", { data: { token: inv.token, password: "Accept-Pass-12" } });
      // A 400 "already registered" here would mean the account fell outside
      // the route's one page of accounts: report it, never accept it.
      const text = await res.text();
      expect(res.status(), text).toBe(409);
      expect(parsed(text).code).toBe(REFUSED_CODE);
      const { data: after } = await svc().from("invitations").select("accepted_at").eq("id", inv.id).single();
      expect((after as { accepted_at: string | null } | null)?.accepted_at ?? null).toBeNull();
      expect(await memberRow(orgA.id, who.id)).toBeNull();
    }
  });

  test("the platform owner adds an existing account with a reason", async ({ platformOwnerPage }) => {
    const orgA = await createOrg({ name: "QA Org A console" });
    const orgB = await createOrg({ name: "QA Org B console" });
    const mB = await createAuthUser({ profile: { first_name: "InsideB" } });
    await addMember({ organizationId: orgB.id, userId: mB.id, role: "user" });
    const none = await createAuthUser({ profile: { first_name: "Nowhere" } });
    const reason = "QA: confirmed with both organisations";
    const add = async (data: Record<string, unknown>) => {
      const res = await platformOwnerPage.request.post(`/api/super/tenants/${orgA.id}/admins`, { data, maxRedirects: 0 });
      const text = await res.text();
      return { status: res.status(), text, body: parsed(text) };
    };

    {
      const r = await add({ email: mB.email, role: "user" });
      expect(r.status, r.text).toBe(409);
      expect(r.body).toMatchObject({ code: "reason_required", other_organisations: 1 });
      expect(await memberRow(orgA.id, mB.id)).toBeNull();
    }
    {
      const r = await add({ email: mB.email, role: "user", reason });
      expect(r.status, r.text).toBe(200);
      expect(r.body.other_organisations).toBe(1);
      expect(await memberRow(orgA.id, mB.id)).toMatchObject({ role: "user", status: "active" });
      expect((await profileOf(mB.id))?.first_name).toBe("InsideB");
      const { data: audit, error } = await svc()
        .from("platform_audit_log")
        .select("action, target_id, metadata")
        .eq("target_id", orgA.id)
        .eq("action", "tenant.add_member");
      if (error) throw new Error(`audit read failed: ${error.message}`);
      expect((audit ?? []).some((a) => (a as { metadata?: { reason?: unknown } }).metadata?.reason === reason)).toBe(true);
    }
    {
      const r = await add({ email: none.email, role: "user" });
      expect(r.status, r.text).toBe(409);
      expect(r.body).toMatchObject({ code: "reason_required", other_organisations: 0 });
      const ok = await add({ email: none.email, role: "user", reason });
      expect(ok.status, ok.text).toBe(200);
    }
    {
      const fresh = testEmail("freshconsole");
      const r = await add({ email: fresh, role: "user", reason });
      expect(r.status, r.text).toBe(400);
      expect(await profileIdsByEmail(fresh)).toEqual([]);
    }
  });

  test("the employee sync links learner accounts of the key's organisation only", async ({ request }) => {
    const orgA = await createOrg({ name: "QA Org A sync" });
    const orgB = await createOrg({ name: "QA Org B sync" });
    const key = await createIntegrationKey(orgA.id);
    const mB = await createAuthUser({ profile: { first_name: "InsideB" } });
    await addMember({ organizationId: orgB.id, userId: mB.id, role: "user" });
    const lb = await createAuthUser({ profile: { first_name: "TwoOrgs" } });
    const lbId = `EMP-lb-${rand()}`;
    await addMember({ organizationId: orgA.id, userId: lb.id, role: "user", employee_id: lbId });
    await addMember({ organizationId: orgB.id, userId: lb.id, role: "user" });
    const po = await createAuthUser({ profile: { first_name: "Owner" } });
    const poId = `EMP-po-${rand()}`;
    await addMember({ organizationId: orgA.id, userId: po.id, role: "user", employee_id: poId });
    await markPlatformOwner(po.id);
    const ad = await createAuthUser({ profile: { first_name: "Admin" } });
    const adId = `EMP-ad-${rand()}`;
    await addMember({ organizationId: orgA.id, userId: ad.id, role: "admin", employee_id: adId });
    const an = await createAuthUser({ profile: { first_name: "Analyst" } });
    const anId = `EMP-an-${rand()}`;
    await addMember({ organizationId: orgA.id, userId: an.id, role: "data_analyst", employee_id: anId });

    try {
      const sync = async (email: string) => {
        const employee_id = `EMP-new-${rand()}`;
        const res = await request.put("/api/integrations/employees", {
          headers: { authorization: `Bearer ${key}` },
          data: { employee_id, email, first_name: "Sync" },
        });
        const text = await res.text();
        return { status: res.status(), text, body: parsed(text), employee_id };
      };

      for (const who of [mB, lb, po]) {
        const r = await sync(who.email);
        expect(r.status, r.text).toBe(409);
        expect(r.body.code).toBe(REFUSED_CODE);
      }
      for (const who of [ad, an]) {
        const r = await sync(who.email);
        expect(r.status, r.text).toBe(403);
      }
      {
        // The update branch: a data analyst's own employee_id.
        const res = await request.put("/api/integrations/employees", {
          headers: { authorization: `Bearer ${key}` },
          data: { employee_id: anId, first_name: "Sync" },
        });
        expect(res.status(), await res.text()).toBe(403);
      }

      expect(await memberRow(orgA.id, mB.id)).toBeNull();
      expect(await memberRow(orgA.id, lb.id)).toMatchObject({ role: "user", employee_id: lbId });
      expect(await memberRow(orgA.id, po.id)).toMatchObject({ role: "user", employee_id: poId });
      expect(await memberRow(orgA.id, ad.id)).toMatchObject({ role: "admin", employee_id: adId });
      expect(await memberRow(orgA.id, an.id)).toMatchObject({ role: "data_analyst", status: "active", employee_id: anId });
    } finally {
      await deleteAuthUser(po.id);
    }
  });

  test("the sign-in link serves learner accounts of the key's organisation only", async ({ request }) => {
    const orgA = await createOrg({ name: "QA Org A link" });
    const orgB = await createOrg({ name: "QA Org B link" });
    const key = await createIntegrationKey(orgA.id);
    const l1 = await createAuthUser({ profile: { first_name: "Learner" } });
    const l1Id = `EMP-l1-${rand()}`;
    await addMember({ organizationId: orgA.id, userId: l1.id, role: "user", employee_id: l1Id });
    const lb = await createAuthUser({ profile: { first_name: "TwoOrgs" } });
    const lbId = `EMP-lb2-${rand()}`;
    await addMember({ organizationId: orgA.id, userId: lb.id, role: "user", employee_id: lbId });
    await addMember({ organizationId: orgB.id, userId: lb.id, role: "admin" });
    const po = await createAuthUser({ profile: { first_name: "Owner" } });
    const poId = `EMP-po2-${rand()}`;
    await addMember({ organizationId: orgA.id, userId: po.id, role: "user", employee_id: poId });
    await markPlatformOwner(po.id);
    const an = await createAuthUser({ profile: { first_name: "Analyst" } });
    const anId = `EMP-an2-${rand()}`;
    await addMember({ organizationId: orgA.id, userId: an.id, role: "data_analyst", employee_id: anId });

    try {
      const link = async (employee_id: string) => {
        const res = await request.post("/api/integrations/sso-link", {
          headers: { authorization: `Bearer ${key}` },
          data: { employee_id },
        });
        return { status: res.status(), text: await res.text() };
      };

      const nobody = await link(`EMP-nobody-${rand()}`);
      expect(nobody.status, nobody.text).toBe(404);

      const learner = await link(l1Id);
      expect(learner.status, learner.text).toBe(200);
      expect(typeof parsed(learner.text).login_url).toBe("string");

      for (const id of [lbId, poId]) {
        const r = await link(id);
        expect([r.status, r.text]).toEqual([nobody.status, nobody.text]);
      }
      const analyst = await link(anId);
      expect(analyst.status, analyst.text).toBe(403);
    } finally {
      await deleteAuthUser(po.id);
    }
  });
});
