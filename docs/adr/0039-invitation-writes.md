# 0039. Invitations are written in the inviter's own name, for a role up to Admin, and cancelled; accepting is the server's

Status: Accepted (owner, 2026-12-05; both answers are under "Owner answer"). Proposed 2026-12-02. The owner answered the rule on 2026-12-02. On 2026-12-05 the owner accepted the text of this record and the migration, and approved the staging sitting of section C and a read-only run of `ops/0121-before-checks.sql` on production. The production paste is not approved yet: it stays a sitting of its own, run by the owner after it has been explained (section C). Database, tests and documentation only: one migration, `0121_invitation_writes.sql`, which creates no table, column or function and writes no row. No app code changes. The numbers 0121 (migration) and 81 (lifecycle spec) were confirmed on 2026-12-05 against `main` and every branch.
Date: 2026-12-02
Deciders: owner
Architect: Fable 5.2

## Context

Read on 2026-12-02 from the migrations and the code on `main` (3df6be5). No database was read.

- **The table.** `public.invitations` (migration 0005) holds one row per invitation: `organization_id`, `email`, `role`, `token`, `invited_by`, `invited_at`, `accepted_at`, `accepted_by`, `expires_at`. The database fills `id`, `token`, `invited_at` and `expires_at` (14 days on) from column defaults. A partial unique index allows one open invitation per organisation and address. Row level security is on, with two policies from 0005, "admins read invitations" and "admins write invitations", both on `is_org_admin(organization_id)`. No later migration names the table.
- **Who writes a row** (every write to the table under `app/` and `lib/`):
  - `POST /api/invitations` and `POST /api/invitations/bulk`, on the caller's session. Each inserts exactly four columns: `organization_id`, `email`, `role`, `invited_by`. `invited_by` is the caller, and `role` is one of `user`, `data_analyst`, `admin`.
  - `DELETE /api/invitations/[id]`, on the caller's session: an administrator cancels an invitation.
  - `POST /api/super/tenants`, the platform console, with the service role: the invitation of a new organisation's first super owner, with `invited_by` the platform owner.
  - `POST /api/invitations/accept`, with the service role: it stamps `accepted_at` and `accepted_by`.
  - No route updates an invitation on a session.
- **Who reads a row.** The Users page, on the caller's session, by named columns. The invitation page and the accept route, with the service role, by token. `lib/auth/credential-mail.ts`, with the service role: it reads `role` and `invited_by` of an open invitation to choose which mail system serves the invited address.
- **Why the table carries the rule.** The accept route gives the new member the invitation's `role`, and the mail choice reads who made the invitation. Both take the row as the record of who invited whom, and for which role. The routes already write rows of exactly this shape; this record puts the same rule in the table's own policies and privileges, so that it holds for every session.
- **Environments.** Production holds one organisation today. Staging holds test data.

## Decision

### A. The rule

1. An administrator of an organisation (a super owner or an admin; `is_org_admin`) creates an invitation for that organisation in their own name: `invited_by` is the session's own user. The role is `user`, `data_analyst` or `admin`. The row starts open: `accepted_at` and `accepted_by` are empty.
2. A session names four columns on insert: `organization_id`, `email`, `role`, `invited_by`. The database fills `id`, `token`, `invited_at` and `expires_at`.
3. An administrator cancels an invitation of their organisation by deleting it.
4. An administrator reads their organisation's invitations, as before.
5. No session updates an invitation. Accepting one, and every other change to an existing row, is the server's, with the service role.
6. An invitation that names `super_owner` is made by the server only: the platform console's invitation of a new organisation's first super owner.
7. A signed-out caller holds nothing on the table.

### B. The migration (SQL intent)

One file, one transaction, `set local lock_timeout = '5s'`, ending with `notify pgrst, 'reload schema'`. Pasted by hand in the SQL editor, staging first; never the Supabase CLI.

```sql
-- 0. Refusals, each of which changes nothing: the table and the six columns
--    the rule reads; row level security on; is_org_admin(uuid); the roles
--    anon, authenticated and service_role; the labels user, data_analyst and
--    admin of org_role; no policy on the table outside the four names below;
--    no user trigger on the table.

drop policy if exists "admins write invitations" on public.invitations;

drop policy if exists "admins create own invitations" on public.invitations;
create policy "admins create own invitations"
  on public.invitations for insert to authenticated
  with check (
    public.is_org_admin(organization_id)
    and invited_by = auth.uid()
    and role in ('user', 'data_analyst', 'admin')
    and accepted_at is null
    and accepted_by is null
  );

drop policy if exists "admins delete invitations" on public.invitations;
create policy "admins delete invitations"
  on public.invitations for delete to authenticated
  using (public.is_org_admin(organization_id));

-- "admins read invitations" (0005, select) is kept and not restated.

revoke all on public.invitations from public, anon, authenticated;
grant select, delete on public.invitations to authenticated;
grant insert (organization_id, email, role, invited_by) on public.invitations to authenticated;
grant all on public.invitations to service_role;

-- After-checks inside the file (any failure rolls the file back): row level
-- security on; exactly three policies (select, insert, delete) with their
-- commands, roles and tests; the privileges exactly as granted above.
```

- The file creates no relation, so `scripts/check-migration-grants.mjs` has nothing to find in it; the grants above are written out all the same, and none relies on a project default.
- A read-only before-check (`ops/0121-before-checks.sql`) is run alone before each paste. It lists the table's policies, triggers and privileges, and the open invitations by id. The owner reads those rows; the paste changes no row.
- `ops/0121-after-checks.sql` holds the after-checks to run alone at any time. `ops/0121-reverse.sql` brings back the 0005 write policy and the privileges the routes use, for a paste that went wrong only.
- After 0121, migration 0005 is not pasted again on that database. If it is, 0121 is pasted again directly after it and its after-checks are read.

### C. Order

- Safe in both orders with the code. The routes on `main`, on production's release and on the branches read for this record write rows that meet the rule: four columns on insert, the caller's own name, a role up to Admin, cancel by delete, and the service role for the console and for accept.
- 0121 needs only 0005, the role labels of 0009 and `is_org_admin`. It may be pasted before or after any migration from 0105 on.
- Staging: after the pull request's independent review, in one sitting: the before-check, the paste, the after-checks, `ops/0115-after-checks.sql` once, then lifecycle spec 81 by hand on an in-runner build.
- Production: a small sitting of its own, run by the owner after it has been explained, once staging is green, and before the first administrator who is not a platform owner is added there.

### D. Proof

- `tests/unit/invitation-writes-migration.test.ts`: the migration's text holds the rule and nothing wider; every session insert under `app/` and `lib/` names exactly the granted columns; only the listed files write the table; only 0005 and 0121 hold a policy or a privilege statement on it.
- `scripts/migration-rehearsal`: scenarios `0121-defaults`, `0121-no-defaults`, `0121-repaste` and `0121-refused`, with `assert-0121.sql` (the catalogue, then sessions of an admin, a super owner, a data analyst, a learner, a signed-out caller and the service role) and the reverse compared with the fingerprint taken before the paste.
- `tests/bot/lifecycle/81-invitation-writes.spec.ts`, on staging after the paste: an administrator's own insert and delete work through the data API and through the three routes; an insert naming another person as `invited_by`, a role above Admin or a database-filled column is refused; an update is refused; the console's invitation and accept still work. Every refusal is read again with the service role.

## Consequences

- An invitation made on a session carries the session's own user and a role up to Admin, by the table's own rule. The paste writes no row; the before-check lists the open invitations for the owner.
- A new write shape from a session (another column on insert, or an update) needs a migration and a note under this record first. The unit test fails until both exist.
- Changing an open invitation's role means cancelling it and inviting again. The Users page offers no edit today, so nothing is taken away.
- Super owners invite up to Admin, as the routes already do. Appointing a super owner stays with the member routes and the platform console.
- The service role keeps every privilege on the table: the console, accept, the mail choice and the test seeds are unchanged.

## Alternatives considered

- **Moving both create routes to the service role and granting sessions no insert** (the shape of ADR 0009). The same rule, at the cost of two changed routes and their tests. The routes already meet the policy; this stays open for a later record if an insert ever needs a column a session may not name.
- **A table-level insert privilege with the policy alone.** The column list is chosen instead: `token`, `invited_at` and `expires_at` are the database's to fill.
- **A trigger that pins the columns.** More code to keep, for what a policy and four column privileges already say.
- **A column-level select that leaves out `invited_by` and `accepted_by`.** Not needed for this rule; left for its own record so that this change is about writes only.
- **A session update for a later "change role" feature.** No route needs one; such a feature would write on the server.

## Owner answer

Owner, 2026-12-02: yes, as recommended. An organisation's administrator inserts an invitation only in their own name with a role up to Admin, and deletes one; no session update. Staging paste first; production before the first administrator who is not a platform owner is added there.

Owner, 2026-12-05: yes, this record is accepted as written, with its migration. Yes to the staging sitting of section C, and to a read-only run of `ops/0121-before-checks.sql` on production. The production paste is not part of this answer. It stays a small sitting of its own, run by the owner after it has been explained, once staging is green and before the first administrator who is not a platform owner is added there.

**Note 2026-12-05 (the acceptance).** With the answer above this record is Accepted. The Context, Decision, Consequences and Alternatives sections are unchanged. 0121 is pasted on no database yet. Still open: the staging sitting, the read-only before-check on production, and the owner's approval of the production paste.

**Note 2026-12-06 (staging).** The owner ran the staging sitting of section C on 2026-12-06: the before-check found nothing that stops the paste, 0121 was pasted, and `ops/0121-after-checks.sql` and `ops/0115-after-checks.sql` both returned no rows. Lifecycle spec 81 passed by hand on staging the same day, on an in-runner build. The read-only before-check also ran on production that day and found nothing that stops the paste. Still open: the owner's approval of the production paste.

Owner, 2026-12-15: yes to the production paste of 0121, with no release tag, on two conditions: production's code (v1.4.3) works with it unchanged, and the same read-only before-check and reverse checks come first. Owner, 2026-12-16: no proof invitation in the app on the day; the after-checks are the proof.

**Note 2026-12-20 (production).** The architect read every path of v1.4.3 that touches the table, on 2026-12-15: each sends a statement that 0121 permits, and no code change is needed. That is a reading; nothing was run on a build of v1.4.3. The reverse check was a reading, made with it: the reverse gives back what those routes use; it is rehearsed on a database without 0115, not on one that holds it. The owner ran the production sitting of section C on 2026-12-17, as a small sitting of its own straight after 0115's (ADR 0030), with its own before-check, paste and after-checks, on files checked against `main`. The before-check: 32 rows, 24 `ok` and 8 `info`, the same as on 2026-12-06 except that `is_org_admin` now holds the membership status test, which 0115 gave it; two invitation rows, none open; nothing that stops the paste. 0121 was pasted: success. `ops/0121-after-checks.sql` and `ops/0115-after-checks.sql` each ran alone: success. The reverse was not used. Section C and the earlier owner answers place this paste before the first administrator who is not a platform owner is added on production. That was not met to the letter: the before-checks of the day show that an organisation there already had one. No harm was found: no invitation was open. Production's code is unchanged, with no tag and no deploy. The words "The production paste is not approved yet" in the status line are read with this note; the status stays Accepted. The proof in the app, one invitation made and cancelled on production's Users page, was not done, by the owner's decision.

## Decisions requested from the owner

1. Accept this record as written. Recommended: yes. Answered 2026-12-05: yes (the owner; under "Owner answer").

## References

- `supabase/migrations/0005_invitations_assignments.sql`, `0009_rbac_expansion_part1.sql`, `0115_membership_status_enforced.sql`
- `app/api/invitations/route.ts`, `app/api/invitations/bulk/route.ts`, `app/api/invitations/[id]/route.ts`, `app/api/invitations/accept/route.ts`, `app/api/super/tenants/route.ts`, `app/[org]/(admin)/users/page.tsx`, `app/invitations/[token]/page.tsx`, `lib/auth/credential-mail.ts`
- ADR 0009 (attempt rows are written only by the server), ADR 0037 (in-runner builds for staging checks)
- `docs/MIGRATIONS.md`, `scripts/check-migration-grants.mjs`, `scripts/migration-rehearsal/README.md`, `tests/rls-audit/audit.sql`
