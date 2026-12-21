# 0038. An organisation's administrator cannot add a person who already belongs to another organisation; the platform owner does

Status:
- **Accepted by the owner on 2026-12-01** for the rule as the owner worded it: an organisation's administrator, or its CRM key, cannot add a person who already belongs to another organisation (decision 1, "As the owner accepted it").
- **Proposed, waiting for the owner.** Three questions are under "Decisions for the owner", in plain words. Each is built on its recommended answer, which is the stricter one, until the owner answers:
  - request 1, accounts that belong to no organisation;
  - request 5, who the CRM sign-in link serves (P6);
  - request 6, data analysts and the CRM (the sign-in link and the employee sync).
- **The architect's plan** for everything else. Requests 2 and 3 are minor choices with a recommended answer. Under the owner's standing rule for minor decisions, the lead may settle them and report them, and the owner may overrule.
- Code and documentation only: no migration, table, view, function, policy, grant or role change.

Date: 2026-12-01
Deciders: owner
Architect: Opus 5.5, standing in for Fable 5.2, which is at its usage limit until 2026-12-01 19:30 IST

This record was question 7 of the first draft of ADR 0035. The owner asked for it as a record of its own. ADR 0035 depends on it (ADR 0035, decision 4).

**History.**
- Proposed 2026-12-01. The owner accepted the rule the same day.
- Revised 2026-12-01 after one independent review of this record and ADR 0035 against `main` at 50eb7d2:
  - an account with no membership anywhere is refused until the owner answers request 1;
  - the CRM sign-in link is a sixth site (P6), with one answer for each kind of refusal;
  - the employee sync's rules for an account found by email (decision 1, the P3 table);
  - data analysts and the CRM sign-in link (request 6);
  - P5 asks for a reason for any existing account that is not in the organisation;
  - P1 and P2 check the employee ID before they make an account;
  - the read-only count (step 17) is required;
  - one pull request for all six sites (Note 2026-12-01);
  - wording for publication. No decision changed in that last pass.
- Revised 2026-12-02 after the architect's re-check of the build:
  - the steps after a console add of an existing account (decision 4, point 5; step 14), which the console also shows;
  - the employee sync manages learner rows only, on both of its branches, as the recommended answer of request 6, which covers the sync as well as the sign-in link;
  - one paged account lookup for P1 to P5 (decision 2), and a second look-only count in step 17;
  - the update branch of P3, stated under the P3 table;
  - a runbook line on second organisations on production (step 14);
  - wording for publication.

## Context

- **The owner's decision (2026-12-01).** "Stop an org admin from adding a user from another org by email: Yes." Such cases go to the platform owner.
- **Accounts are global, memberships are per organisation.** One sign-in account has one `profiles` row, and one `organization_members` row for each organisation it belongs to.
  - Removing a person deletes their membership row in that organisation (`app/api/organization-members/[userId]/route.ts:169-175`). The account and its profile stay, with phone, date of birth and gender (ADR 0035).
  - Deactivating keeps the row, with the status `inactive`. Examples are the edit page and the CRM's DELETE (`app/api/integrations/employees/route.ts:403-407`).
  - So a person removed from every organisation, and a platform owner's account with no membership, belong to no organisation.
- **Roles.** `org_role` holds `owner`, `admin` and `member` (`0001_initial.sql:20`), and `super_owner`, `data_analyst` and `user` (`0009_rbac_expansion_part1.sql:8-10`). A learner is `user`, or `member` in older organisations. A `data_analyst` reads every learner's reports in the organisation (`canViewReports`, `lib/auth/permissions.ts`; `docs/ARCHITECTURE.md` §1), and, under ADR 0035, their phone, date of birth and gender on Learner 360.
- **Where a membership is written.** Five sites in app code insert or upsert an `organization_members` row. Line numbers are as read on `main` at 50eb7d2.

| # | Path | Who calls it | Account lookup | First write for a found account |
|---|---|---|---|---|
| P1 | `POST /api/users` (add a person) | the organisation's administrator | `app/api/users/route.ts:265-282` | the profile (`:342-355`); the membership (`:394-400`) |
| P2 | `POST /api/users/bulk` (import) | the organisation's administrator | `app/api/users/bulk/route.ts:149-164`; per row `:415`, `:455` | the profile (`:509-524`); the membership (`:583-589`) |
| P3 | `PUT /api/integrations/employees`, create branch | the organisation's CRM key | `app/api/integrations/employees/route.ts:311-313` | the profile (`:329-340`); the membership (`:345-368`) |
| P4 | `POST /api/invitations/accept` | whoever holds the invitation link | `app/api/invitations/accept/route.ts:90-98` | the email confirmation (`:104-108`); the membership (`:134-149`) |
| P5 | `POST /api/super/tenants/[id]/admins` | the platform owner only (`requirePlatformOwnerApi("full")`, `:156-157`) | `app/api/super/tenants/[id]/admins/route.ts:190-199` | the profile (`:242-253`); the membership (`:255-260`) |

- **The five are the whole list.**
  - A search of `app/`, `lib/` and `supabase/functions/` for an insert or upsert on `organization_members` finds these five files and no other.
  - No SQL function in `supabase/migrations` writes the table.
  - Signed-in sessions hold only the two select policies on it: check A4 of `ops/0115-after-checks.sql` (`:168-217`) admits no other.
- **P6, the CRM sign-in link.** `POST /api/integrations/sso-link` mints a one-time sign-in link for a member of the key's organisation.
  - `resolveMember` (`lib/integrations/auth.ts:108-145`) reads the person's row in the key's organisation.
  - The route tests that row's role at `app/api/integrations/sso-link/route.ts:84`, reads the account at `:98`, and mints the link at `:152`.
  - Keys are made by the organisation's `super_owner` (`app/api/org/api-keys/route.ts:32`).
  - The CRM is off for the pilot (ADR 0033, part 1). The route is in every build.
- **Other sites that issue sign-in links or set credentials.** A search of `app/` and `lib/` on 50eb7d2 for `generateLink`, `updateUserById` and `issueSetupLink` finds: credential mail, whose rule is its own record's; setup links (`app/api/super/tenants/[id]/admins/route.ts:271`, `:375`; `lib/auth/setup-link.ts`); the password reset, which needs the code sent to the person (`app/api/auth/forgot-password/reset/route.ts:120`). They are outside this record.
- **The allowed email domains.** P1 to P4 test the calling organisation's allowed email domains when that list is set: `users/route.ts:174-188`; `bulk/route.ts:126-129` with its per-row test; `employees/route.ts:293-307`; `invitations/route.ts:60-74`; `invitations/bulk/route.ts:91-102`. Editing a person is limited to members of the caller's organisation (`app/api/users/[userId]/route.ts:112-129`).
- **A half-way add.** P1 makes a new account (`users/route.ts:283-312`) before it writes the profile (`:353`) and the membership (`:394-402`).
  - A failed membership write leaves an account with no membership. One cause is the unique index on `(organization_id, employee_id)` (`supabase/migrations/0006_profiles.sql:15-17`).
  - P2 does the same per row (`bulk/route.ts:455-474`, `:583-589`).
  - P1 and P2 already read every member of the organisation, of every status, with `employee_id` (`fetchHierarchyMembers`, `lib/org/reporting-line.ts:52-78`; `users/route.ts:245`, `bulk/route.ts:174`).
- **P5.**
  - It accepts administrator roles only (`ADMIN_ROLES`, `admins/route.ts:49`, checked at `:167-172`).
  - For a found account, its profile upsert names the first part of the email as the first name and the email as the username (`:242-253`).
  - It reads the person's row in the organisation before it writes (`:221-236`).
  - The console calls it from the organisation page (`app/(super-owner)/super/organizations/[id]/tenant-detail-editor.tsx:143-170`).
- **Tests and seeds.**
  - `tests/unit/org-membership.test.ts` runs P1, P2, P4, P5 and the CRM's DELETE under a stubbed fetch. `tests/unit/impersonation-actor.test.ts` runs P4. `tests/unit/notification-log-credentials.test.ts` runs P1, P2 and P5. `tests/unit/crm-sign-in-link.test.ts` runs P6.
  - `tests/unit/org-role-resolution.test.ts` lists every read of `organization_members` in app code, by file and function.
  - The e2e and lifecycle specs add people through P1 and P2 with fresh addresses (`testEmail`), and make accounts with more than one membership through the service-role helpers (`tests/e2e/auth/multi-org-select.spec.ts:21-24`).
  - `org_api_keys` rows are removed with their organisation (`0071_crm_integration.sql:17`, `on delete cascade`), so the e2e purge of `qa-*` organisations removes a key the e2e seeds.
- **Production** has no learner yet, and the CRM is off for the pilot (ADR 0033, part 1). Everything ships in the one big update (ADR 0033, D3).

## Decision

**Goal.**
- An organisation's administrator, or its CRM key, cannot make an existing account a member of their organisation when that account belongs to another organisation. Until the owner answers request 1, the same holds when the account belongs to no organisation.
- The platform owner can, from the console, once the person and the organisations have agreed.
- The CRM key adds and updates only learner members of its own organisation.
- The CRM sign-in link serves learner accounts that belong to the key's organisation and to no other, and no platform owner.

**Out of scope.**
- Removing or changing any membership that exists.
- Who may read profile fields (ADR 0035), deactivated people's details included.
- Sign-in, roles and permissions inside an organisation, beyond the two P6 rules.
- The CRM contract beyond the refusals of decisions 1 and 3.
- Single sign-on domains (`app/api/org/sso/route.ts`).
- Any migration.

### 1. The rule

**As the owner accepted it (2026-12-01).** P1, P2, P3 and P4 refuse an account that meets all three of these:
- it existed before the request;
- it has no membership row in the caller's organisation;
- it has a membership row in any other organisation. Any status counts (active, inactive or suspended), and so does a deleted organisation (decision request 2).

**The interim rule, until the owner answers decision request 1.** The refusal covers every account that existed before the request and has no membership row in the caller's organisation, whether it belongs to another organisation or to none.
- An organisation that wants back someone it removed asks the platform owner, who adds the person through P5 with a reason (decision 4).

**If the owner answers yes to request 1**, the rule for P1, P2 and P4 narrows to the accepted wording, and two further checks are added in the same pull request; their text is added to this record with that answer.

P3 keeps its own table below whatever the answer, except that its "no row here" line then refuses only an account with a row in another organisation.

**What a refusal does.** A refused add writes nothing for that person: no profile field, no membership, no team or group row and no welcome email. An invitation stays open and unaccepted (`accepted_at` stays null).

| Path | Answer to a refused add |
|---|---|
| P1 | 409, `{ "error": "This address cannot be added by this organisation. Ask the platform owner to add them.", "code": "platform_owner_must_add" }` |
| P2 | That row is reported `skipped` with the same sentence. The other rows go on |
| P3 | See the P3 table |
| P4 | 409, `{ "error": "This invitation cannot be accepted for this address. Ask the person who invited you to contact the platform owner.", "code": "platform_owner_must_add" }` |

The sentences name neither another organisation nor none. Whoever types the address, or holds the link, learns only that the address has an account on the platform.

**P3, the employee sync, for an account found by email.** The CRM key is a machine credential of one organisation, so P3 adds an existing account only when it is already a learner member of that organisation and of no other. The checks run in this order, after the lookup (`employees/route.ts:311-313`) and before the profile write (`:329`). The first line that matches gives the answer.

| # | The found account | Answer |
|---|---|---|
| 1 | The account list cannot be read whole (`findAccountByEmail`), or its memberships or the `platform_owners` table cannot be read | 503, `{ "error": "Could not check this address. Nothing was changed; try again." }` |
| 2 | It holds a row in this organisation whose role is not a learner role (`isLearnerRole`): `super_owner`, `owner`, `admin`, `data_analyst` or any role added later; any status | 403, `{ "error": "Admin accounts are not managed via the integration" }`, the body of `:153` |
| 3 | It has no row in this organisation; or it has a row in any other organisation, any role and any status, deleted organisations included; or it has a `platform_owners` row | 409, `{ "error": "This address cannot be added by this organisation. Ask the platform owner to add them.", "code": "platform_owner_must_add" }` |
| 4 | Otherwise: a row here with a learner role, and no other tie | The upsert keeps that row's role. Only a new row gets `user` |

- Line 2 answers from the organisation's own record, which the key already reads (`is_admin` on `GET /api/integrations/employees`). Line 3 gives one answer for every reason that rests on a fact outside the organisation, so the answer does not differ by which fact it was.
- When `createUser` answers that the address already has an account, the answer is line 3's 409.
- **The update branch**, an `employee_id` already in this organisation (`:146-156`, `:235-277`), answers line 2's 403 for a row whose role is not a learner role, and writes no role. It makes none of the reads of lines 1 and 3. For a person found by `employee_id` who also has a row in another organisation, it sets the row here active and writes the first name, last name and phone on the person's profile (`:252-258`). No sign-in link follows, because P6 line 5 refuses one.
- **DELETE** deactivates any row but an administrator's (`super_owner`, `owner` or `admin`), a data analyst's included.

**Unchanged.**
- **A new account, made in the request.** In an import this includes an account that an earlier row of the same file made: its address is absent from the account list read at `bulk/route.ts:149-164`.
- **For P1, P2 and P4, an account that already has a membership row in the caller's organisation**, of any status, whatever other memberships it has. The add updates that member, as it does now.

**It fails closed.** The reads are the rule's only input. If one fails, nothing is written.
- P1 and P4 answer 503 with "Could not check this address. Nothing was changed; try again."
- P2 reads once for the whole file, before its first row. If that read fails, the file answers 503 and no row is written, as the account read does (`bulk/route.ts:158-160`).
- P3 answers as line 1 of its table.
- The account list is read whole, page by page (`findAccountByEmail`, decision 2). A list that cannot be read whole answers each path's 503: P1 and P2 "Could not read the existing accounts. Nothing was changed; try again.", P3 and P4 the sentence above, P5 its try-again sentence.
- When `createUser` or `generateLink` answers that the address already has an account, P1 and P4 answer their 409 of the table above, P2 skips the row with its sentence, and P3 answers line 3 of its table. The auth server's own text is never answered.

**A half-way add, and the employee ID check.** The retry of an add that made an account but not its membership is refused under the interim rule. The commonest cause is an employee ID that another person already uses in the organisation. P1 and P2 test that before they make an account, from the member list they already hold, with no extra read:
- **P1.** After the account lookup has set `found` (`users/route.ts:277-279`) and before any account is made (`:283`), the route searches the member list it read at `:245`. It looks for a member of this organisation with the same trimmed `employee_id` and a `user_id` other than `found?.id`. A match gives 409: "This employee ID is already used by another person in this organisation." Nothing is made. Re-saving an existing member under their own ID still passes.
- **P2.** Per row, after `existingId` is known (`bulk/route.ts:415`) and before an account is made (`:455`), the same test runs with `existingId` in place of `found?.id`. A match is reported `skipped` with the same sentence. The test covers the member list read at `:174` and the IDs taken by earlier rows of the file.

Any other half-way failure is finished by the platform owner through P5. It is rare, and the route's own error answer shows it.

### 2. One helper

`lib/users/attach-guard.ts` is a new file in an existing folder. It holds:
- **`readMemberships(svc, userIds)`.** One service-role read of `organization_members` (`user_id, organization_id, role, status`) for the given accounts.
  - Its only filter is `user_id` in the list: no organisation, status or role filter.
  - It reads through `readByIdsStrict` (`lib/db/chunked.ts:120-132`): chunks of 150 ids, pages of 1000 rows, ordered by `user_id`, then `organization_id`.
  - It answers `{ ok: true, byUser }`, a map from each account to its rows, or `{ ok: false }` on any error, thrown call or answer that is not a list. An error is never read as "no rows".
  - It reads no organisation row, so a row in a deleted organisation counts like any other.
- **`readPlatformOwnerIds(svc, userIds)`.** One service-role read of `platform_owners` (`user_id`) with `.in("user_id", …)`, in chunks of 150, as `lib/auth/credential-mail.ts:373-378` does. It answers `{ ok: true, ids }`, built from the `user_id` of each row that comes back, or `{ ok: false }` on any error.
- **`attachRefused(rows, callerOrgId)`.** Pure.
  - Under the interim rule: true when no row has `callerOrgId`. An account with no rows is refused.
  - If the owner answers yes to request 1: true when no row has `callerOrgId` and some row has another organisation.
- **`employeeSyncDecision(rows, orgId, isPlatformOwner)`.** Pure. Lines 2 to 4 of the P3 table: `{ kind: "admin_here" }` for a row here whose role is not a learner role, `{ kind: "refused" }` or `{ kind: "allowed", keepRole }`, where `keepRole` is the role of the row here.
- **`isLearnerRole(role)`.** Pure. True for `user` and `member` only. P3 and P6 use it.
- **`findAccountByEmail(svc, email)`.** The account behind an address, from the auth server's account list: pages of 1,000 from page 1, read until the address is found or a short page ends the list, at most 10 pages. It answers `{ ok: true, account }`, with the account or null, or `{ ok: false }` on any error, thrown call, answer that is not a list, or a tenth page that is still full. A list that was not read whole is never "no account".
- **`readAccounts(svc)`.** The same pages, read until a short page, for P2, which looks up every address of its file at once.
- **`isAlreadyRegistered(error)`.** Pure. True when an error of `createUser` or `generateLink` has the code `email_exists` or `user_already_exists`. The message is never read.
- **`crmSignInRefused(rows, keyOrgId, isPlatformOwner)`.** Pure. True when any row has an organisation other than `keyOrgId`, whatever its role or status, or when `isPlatformOwner` is true.
- **`otherOrganisationCount(rows, callerOrgId)`.** Pure, for P5's answer: the number of distinct organisations other than the caller's. It is 0 for an account with no membership.
- **The constants.** The sentences of decisions 1 and 4, the 503 sentence, the employee ID sentence, `ATTACH_REFUSED_CODE = "platform_owner_must_add"`, `REASON_REQUIRED_CODE = "reason_required"` and `AFTER_ADD_STEPS`, the line of decision 4, point 5.

**Where each path calls it.** Always before its first write for that account.

| Path | Where |
|---|---|
| P1 | When `found`, right after the lookup (`users/route.ts:277-279`), before the `if (found)` branch (`:281`): `readMemberships`, then `attachRefused`. Then the employee ID check, for every request |
| P2 | Once, after `userIdByEmail` is built (`:161-164`): it keeps the set of accounts that existed before the file, and reads the memberships of those whose address is in the file. Then per row, right after `existingId` (`:415-416`): `attachRefused` for an `existingId` in that set. Then the employee ID check, before `:455` |
| P3 | After the lookup (`employees/route.ts:311-313`), when an account was found, before account creation (`:314`) and the profile write (`:329`): `readMemberships` and `readPlatformOwnerIds`, then `employeeSyncDecision`. The upsert at `:345-368` takes `keepRole ?? "user"` |
| P4 | After the lookup (`accept/route.ts:90-98`), when an account was found, before the email confirmation (`:104-108`) and the membership write (`:134`) |
| P5 | After the read of the person's row (`admins/route.ts:221-236`) and before the profile write (`:242`), for a found account. See decision 4 |
| P6 | `app/api/integrations/sso-link/route.ts`, after `resolveMember` (`:81-82`), before the account read (`:98`) and `generateLink` (`:152`). See decision 3 |

P1, P3, P4 and P5 look the account up with `findAccountByEmail`; P2 reads the list once with `readAccounts`. No route of P1 to P5 calls `listUsers` itself.

### 3. P6, the CRM sign-in link

The link is not a membership write, but it starts a session, so it carries the same reads. The route answers in this order. The first line that matches gives the answer.

| # | Condition | Answer | Log line, with no id and no address |
|---|---|---|---|
| 1 | No valid key; neither `employee_id` nor `email` | 401; 400 | as now |
| 2 | No active member of the key's organisation | 404, `noMember()` | as now |
| 3 | The member's role here is not a learner role (`isLearnerRole`): `super_owner`, `owner`, `admin`, `data_analyst`, or any role added later | 403, `{ "error": "Admin accounts cannot be signed in via the integration" }`, the body of `:86`. No read follows | as now |
| 4 | `readMemberships` or `readPlatformOwnerIds` fails, or the memberships read holds no row of the key's organisation for this person | 503, `{ "error": "account_lookup_unavailable" }`, the answer of `:109` | `{ "event": "sso_link_ties_unreadable" }` |
| 5 | `crmSignInRefused` is true: a row in any other organisation, any role and any status, deleted organisations included; or a `platform_owners` row | 404, `noMember()`, the same status and body as line 2 | `{ "event": "sso_link_other_ties" }` |
| 6 | The account read, the identity-provider test, the email test, the target test and the mint | as now (`:94-181`) | as now |

- **Line 3** answers from the person's role in the key's organisation, the organisation's own record, and keeps the 403 that `docs/CRM_INTEGRATION.md` documents. It is an allow-list of the two learner roles, so a role added to `org_role` later is refused until a record says otherwise.
- **Line 4's own-row test.** `resolveMember` has just found an active row of the key's organisation. A memberships read without that row is not a reliable read, and is treated as a failed one.
- **Line 5** gives the answer of "no member" for every reason that rests on a fact outside the key's organisation, as the route already does for an identity-provider account (`:113-116`). The answer does not differ by which fact it was.
- **A person refused at line 5** signs in with their password, or through their organisation's identity provider.
- **Commits 1 to 3** of the pull request hold the helper, P6 and their unit tests. The unit suite is green after commit 3.

### 4. The platform owner's path

1. **The request.** The administrator, or for P4 the invited person, sees the sentence and asks the platform owner through the organisation's usual channel. The app queues nothing.
2. **The check.** An operating rule in `ops/RUNBOOK.md` (step 14). The platform owner confirms with the person that they should belong to this organisation:
   - for an account in another organisation, also with an administrator of each organisation;
   - for an account in none, also with the organisation that asks.
3. **The add, through P5.** `app/api/super/tenants/[id]/admins/route.ts` changes as follows:
   - **Role `user`.** The POST's role list also accepts `user` ("Member"), for an account that already exists. For an address with no account, `user` answers 400, "Add a new learner from the organisation's own Users page.", before any account is made (`:202-215`). The console's welcome mail is written for administrators (`platform_admin_welcome`, `:96-107`).
   - **The found account's profile.** The profile upsert creates the row only where none exists (`upsert` with `ignoreDuplicates: true`). A new account is written as it is now.
   - **The memberships read.** For a found account, after the read of its row here (`:221-236`) and before the profile write, the route calls `readMemberships`. If the read fails, it answers 503 with the route's `TRY_AGAIN` sentence and writes nothing.
   - **The reason.** For a found account with no row in this organisation, whether it belongs to other organisations or to none, a body without a `reason` of at least 10 characters (trimmed) gets 409 `{ "error": "Give a reason of at least 10 characters to add this existing account.", "code": "reason_required", "other_organisations": n }`, and nothing is written (decision request 3). Here `n` may be 0. With a reason, the person is added. A found account that already has a row here (a role change or a reactivation) needs no reason.
   - **The answer and the audit row.** Both carry `other_organisations` and the reason. The audit action is `tenant.add_member` when the role is `user`, and `tenant.add_admin` otherwise (`:286-299`).
   - **The list.** GET still lists administrator roles only (`:131-133`). A member added this way appears on the organisation's Users page.
4. **The console** (`tenant-detail-editor.tsx`).
   - The role select gains "Member (existing account only)".
   - On `reason_required` it shows one of two lines, then a reason field, then sends the add again with the reason:
     - "This person also belongs to N other organisation(s).";
     - when N is 0, "This person has an account but belongs to no organisation now."
   - After an add of an existing account with a reason, it shows the line of point 5, which the answer carries (`after_add_steps`), until it is dismissed. The text is one constant, `AFTER_ADD_STEPS`.
5. **After the add.**
   - The organisation's administrator completes the person's work details on the person's edit page: employee ID, unit, managers and the governed fields. That route edits members of the caller's organisation only (`app/api/users/[userId]/route.ts:112-129`), and the person is now one.
   - The runbook line of step 14, word for word: "After a console add of an existing account: (1) add the person as Member first, whatever role was agreed; (2) the person sets a new password with Forgot password on the sign-in page, signs in, and signs out; (3) one hour after that sign-out, raise the role if a higher one was agreed. Until step 2 is done, treat the person as not yet added." The sign-out uses the default scope (`app/auth/sign-out/route.ts:12`).

### 5. Relation to ADR 0035

ADR 0035's add paths write phone, date of birth and gender only for accounts that pass this rule. Under the interim rule, those are new accounts and existing members of the caller's organisation.

This record's pull request merges before ADR 0035's code pull request. ADR 0035's source scan checks that P1, P2 and the create branch of P3 call this guard before their private write; the profile write of P3's update branch, the phone among it, is ADR 0035's to decide. P6 serves learner accounts of one organisation only, so the CRM sign-in link is never made for a person who also belongs to another organisation.

## Database changes

None. Step 17 is one read-only select, required before the first learner.

## Steps for the executor

**One pull request** holds every step below (Note 2026-12-01). The owner accepted the rule on 2026-12-01.
- Requests 1, 5 and 6 are built as their recommended answers. The pull request may merge before the owner answers, because those answers are the stricter side. If the owner answers differently, one small pull request makes the changes named in decisions 1 to 3 before the big update's tag.
- Requests 2 and 3 follow their recommended answers unless an owner line says otherwise.
- The big update's tag waits for this pull request, merged with its `unit` and `e2e (playwright)` jobs green.

**The pull request.** Branch `feat/existing-account-adds`. Title "Existing accounts join an organisation through the platform owner". Commits, in this order:
1. "test(users): cases for the existing-account helper and the sign-in link"
2. "feat(users): one helper for the existing-account checks"
3. "feat(integrations): sign-in links serve learner accounts only"
4. "test(users): cases for adding an existing account to an organisation"
5. "feat(users): an organisation adds an existing account only when it is already a member"
6. "feat(integrations): the employee sync links learner accounts of this organisation only"
7. "feat(console): the platform owner adds an existing account with a reason"
8. "docs: existing-account adds in the CRM guide, the runbook and ADR 0038"

**Tests come first.** Commit 1 holds (a) and (d), which fail until commits 2 and 3 are in. Commit 4 holds (b), (c) and (e), which fail until commits 5 to 7 are in. The unit suite is green after commit 3 and again after commit 7.

1. **(a) `tests/unit/attach-guard.test.ts`** (commit 1). The helper under a stubbed fetch, and the pure functions. Case titles:
   - "readMemberships: one read per 150 accounts, every row of every page"
   - "…the read selects user_id, organization_id, role and status, filtered by user_id alone"
   - "…an error on any page answers { ok: false }"
   - "…a thrown call answers { ok: false }"
   - "…an empty list reads nothing and answers ok with no rows"
   - "readPlatformOwnerIds: one read per 150 accounts, the ids it returns"
   - "…an id is an owner only when its own row comes back"
   - "…an error answers { ok: false }"
   - "attachRefused: no row anywhere: refused"
   - "attachRefused: a row in this organisation only: allowed"
   - "attachRefused: a row here and one elsewhere: allowed"
   - "attachRefused: a row elsewhere only, active: refused"
   - "attachRefused: a row elsewhere only, inactive: refused"
   - "attachRefused: a row elsewhere only, in a deleted organisation: refused"
   - "employeeSyncDecision: an administrator row here, any status: admin_here"
   - "employeeSyncDecision: no row here: refused"
   - "employeeSyncDecision: a learner row here and a row elsewhere: refused"
   - "employeeSyncDecision: a platform owner with a learner row here: refused"
   - "employeeSyncDecision: a learner row here only: allowed, keeping role user"
   - "employeeSyncDecision: a data analyst row here only: admin_here"
   - "isLearnerRole: user and member only"
   - "findAccountByEmail: pages of 1,000 until the address is found; an address on page 2 is found, case and spaces aside"
   - "…ten full pages and no address: { ok: false }, and no eleventh page is read"
   - "…an error on any page, an answer that is not a list, an account with no id or a thrown call: { ok: false }"
   - "readAccounts: every account of every page, until a short page"
   - "isAlreadyRegistered: the codes email_exists and user_already_exists only, never the message"
   - "the after-add steps, word for word, as the runbook holds them"
   - "crmSignInRefused: a row in the key's organisation only: allowed"
   - "crmSignInRefused: a row elsewhere, active, inactive or suspended: refused"
   - "crmSignInRefused: a row elsewhere with an administrator role: refused"
   - "crmSignInRefused: a platform owner with a row in the key's organisation only: refused"
   - "otherOrganisationCount: 0 with no row, 0 with this organisation only, 2 with two others"
2. **(b) `tests/unit/attach-guard-sites.test.ts`** (commit 4). A source scan of the six route files. Case titles:
   - "each of the six route files imports from @/lib/users/attach-guard"
   - "P1: the account check comes before the first profiles write and the organization_members write"
   - "P1: the employee ID check comes before createUser( and generateLink("
   - "P2: the memberships read comes before the first row's account, profile and member writes"
   - "P2: the employee ID check comes before createUser( and generateLink("
   - "P3: the account checks come before the profiles upsert and the organization_members upsert"
   - "P3: the create branch's organization_members upsert takes its role from the check"
   - "P4: the account check comes before updateUserById( and the organization_members upsert"
   - "P5: the memberships read comes after the read of the person's row and before the profiles write"
   - "P5: a found account's profile is upserted with ignoreDuplicates: true"
   - "P6: the role test, both reads and crmSignInRefused( come before getUserById( and generateLink("
   - "P1 to P5 look the account up through findAccountByEmail( or readAccounts(, and no route file of theirs calls listUsers( itself"
   - "P1 to P4 read an already-registered answer of createUser( and generateLink( with isAlreadyRegistered("
   - "no other file under app/, lib/ or supabase/functions/ inserts or upserts organization_members"
   - "a planted route whose check follows its profile write fails the scan"
   - "a planted sixth membership writer fails the scan"

   The closed list of five membership writers means a sixth fails the scan until it is reviewed.
3. **(c) `tests/unit/attach-guard-routes.test.ts`** (commit 4). The real routes P1 to P5 under a stubbed fetch, in the world of `tests/unit/org-membership.test.ts`. Case titles:
   - "P1, an active member of another organisation: 409 platform_owner_must_add, nothing written, no account made"
   - "P1, an inactive member of another organisation: 409, nothing written"
   - "P1, an account with no membership anywhere: 409, nothing written"
   - "P1, a member here who also belongs to another organisation: 200, the row here is updated"
   - "P1, a new address with an employee ID another member here uses: 409 with the employee ID sentence, no account made"
   - "P1, an existing member saved again under their own employee ID: 200"
   - "P1, the memberships read fails: 503, nothing written, no account made"
   - "P2, a member of another organisation, an account with no membership and a new address: 200; the first two rows skipped with the sentence, the third created"
   - "P2, the same new address twice in one file: the second row updates the account the first row made"
   - "P2, a row whose employee ID an earlier row of the file took: skipped with the employee ID sentence"
   - "P2, the memberships read fails: 503 before any row, nothing written"
   - "P3, an account found by email with no row here: 409 platform_owner_must_add, nothing written"
   - "P3, an account found by email with a learner row here and a row elsewhere: 409, nothing written"
   - "P3, a platform owner found by email with a learner row here: 409, nothing written"
   - "P3, an account found by email that holds an administrator row here: 403, nothing written"
   - "P3, an account found by email with a data analyst row here only: 403, nothing written"
   - "P3, the update branch for a data analyst row: 403, nothing written"
   - "DELETE for a data analyst row: deactivated"
   - "P3, an account found by email with a learner row here only: 200, the row keeps role user"
   - "P3, the memberships read fails: 503, nothing written"
   - "P3, the platform owners read fails: 503, nothing written"
   - "P3, a new address: 200, a new row with role user"
   - "P3, the update branch by employee ID makes no account check"
   - "P4, an invitation for a member of another organisation: 409 with the invitation sentence, no write, the invitation still open"
   - "P4, an invitation for an account with no membership anywhere: 409, no write, the invitation still open"
   - "P4, an invitation for an existing member here: accepted"
   - "P4, the memberships read fails: 503, no write, the invitation still open"
   - "P5, role user for a member of another organisation without a reason: 409 reason_required, other_organisations 1, nothing written"
   - "P5, the same with a reason: 200, a row with role user, the profile left as it was, the audit row tenant.add_member with the reason"
   - "P5, an account with no membership, without a reason: 409 reason_required, other_organisations 0"
   - "P5, role user for a new address: 400, no account made"
   - "P5, an account with a row here: no reason needed"
   - "P5, the memberships read fails: 503, nothing written"
   - "P5, an add with a reason: the answer carries the after-add steps"
   - For each of P1 to P5: an account beyond the first page of the account list is found; the account list cannot be read: 503, nothing written. For each of P1 to P4: "the sign-in service answers that the address already has an account": the path's refusal, never its own text, nothing written.
4. **(d) `tests/unit/crm-sign-in-link.test.ts`, new cases** (commit 1). Its stub answers the memberships read with every row of the named accounts, in any organisation, and the `platform_owners` read with the accounts on its own list. Every existing case keeps its expected answer. Case titles:
   - "a learner whose only row is in the key's organisation: 200, one link"
   - "a learner here with an active row in another organisation: the same status and body as no member, no link"
   - "a learner here with an inactive row in another organisation: the same answer, no link"
   - "a learner here with a row in a deleted organisation: the same answer, no link"
   - "a learner here who is an administrator in another organisation: the same answer, no link"
   - "a learner here with a platform_owners row: the same answer, no link"
   - "a data analyst here: 403, no read of the auth server, no link"
   - "a learner stored as member: 200, one link"
   - "the memberships read fails: 503 account_lookup_unavailable, no link"
   - "the platform owners read fails: 503 account_lookup_unavailable, no link"
   - "the memberships read holds no row of the key's organisation: 503 account_lookup_unavailable, no link"
   - "the account checks come before the read of the account on the auth server"
   - "the memberships read carries no organisation, status or role filter"
5. **(e) `tests/e2e/security/existing-account-adds.spec.ts`** (commit 4). It runs in the pull-request e2e, which builds in the runner and makes no Worker request. Organisations and `@example.test` accounts are seeded through the service-role helpers (`createOrg`, `createAuthUser`, `addMember`, `markPlatformOwner`) and one new helper, `createIntegrationKey(orgId)` in `tests/e2e/helpers/supabase.ts`, which inserts an `org_api_keys` row with the sha256 of a fresh key, as `hashApiKey` does. `test.describe("existing accounts and organisations")`, five tests:
   - "an organisation's administrator adds an existing account only when it is already a member" (P1 and P2)
   - "an invitation for an existing account outside the organisation is not accepted" (P4)
   - "the platform owner adds an existing account with a reason" (P5)
   - "the employee sync links learner accounts of the key's organisation only" (P3)
   - "the sign-in link serves learner accounts of the key's organisation only" (P6)

**Then the code.**

6. **The helper** (commit 2), as decision 2 describes. Its `organization_members` read is added to `tests/unit/org-role-resolution.test.ts` as a `subject` read. Verified by (a).
7. **P6** (commit 3), as decision 3 describes. The route's header comment states the rules. Verified by (a), (d), and later (b) and (e).
8. **P1, P2 and P4** (commit 5), as decisions 1 and 2 describe, with the employee ID check. Verified by (b), (c) and (e).
9. **P3** (commit 6), as the P3 table and decision 2 describe. The route's header comment states the rules. Verified by (a), (b), (c) and (e).
10. **P5 and the console** (commit 7), as decision 4 describes. Verified by (b), (c) and (e).
11. **The surfaces.** Confirm that these show the answer's `error` text: the add-person form, the import's result list, the invitation accept page (`app/invitations/[token]/accept-form.tsx`) and the console's reason prompt. No new component.
12. **Existing tests and callers.** Search `tests/` and `scripts/` for calls of P1 to P4 with an existing account that has no row in the organisation (in another organisation or in none), and for calls of P5 with an existing account that has no row in the organisation and no reason. Known: the welcome cases, case (h) and case (i) of `tests/unit/org-membership.test.ts`; `tests/bot/lifecycle/79-email-separation.spec.ts:882`; `tests/bot/lifecycle/80-membership-status-access.spec.ts:968`; `scripts/check-auth-setup-link-proofs.mjs:1254`. Each changes to a fresh address, to a reason, or to the console path, in the commit of the route whose rule it follows, and is listed in the pull request.

**Documents** (commit 8).

13. **`docs/CRM_INTEGRATION.md`.**
    - Step 4, the sign-in link: only learner accounts get a link (`user`, or `member` in older organisations); any other role answers 403. A person who also belongs to another organisation on the platform, with any status, or a platform owner's account, gets the same 404 as no member, and signs in with their password or their organisation's identity provider.
    - On the sign-in link: "On a 404 from the sign-in link for an employee your records show as active, do not re-send the employee and retry; that person signs in at the LMS."
    - The employees upsert: 403 for an account whose role in this organisation is not a learner role, on create and on update; DELETE deactivates a data analyst's row as it does a learner's. On create: 409 `platform_owner_must_add` for an existing account that is not a learner member of this organisation only; 503 with "Could not check this address…" (nothing changed; retry). An existing member keeps their role.
    - The status code list of section 4 gains these.
    - Text A and Text B, which `tests/unit/crm-guide-texts.test.ts` pins, are not changed.
14. **`ops/RUNBOOK.md`.** Four lines:
    - The platform owner's procedure of decision 4, points 2 and 3.
    - Decision 4, point 5, word for word: "After a console add of an existing account: (1) add the person as Member first, whatever role was agreed; (2) the person sets a new password with Forgot password on the sign-in page, signs in, and signs out; (3) one hour after that sign-out, raise the role if a higher one was agreed. Until step 2 is done, treat the person as not yet added."
    - "No existing account is given a second organisation on production; a request for one goes to the architect."
    - A new organisation's first administrator. When that person already has an account, in another organisation or in none, create the organisation without `admin_email` and add the person through P5 with a reason. Otherwise the invitation that `app/api/super/tenants/route.ts:103-120` makes is refused when it is accepted.
15. **The release notes.** The big update's release notes under `docs/release/`.

**Gates.** These run locally and are green before the pull request is pushed:
- `npm run test:unit`, which includes the scans `tests/unit/attach-guard-sites.test.ts`, `tests/unit/org-role-resolution.test.ts` and `tests/unit/org-route-guards.test.ts`;
- `npm run typecheck` and `npm run typecheck:bot`;
- `npm run lint`;
- `node scripts/check-migration-grants.mjs`.

The e2e spec of (e) runs in the runner, in the `e2e (playwright)` job of `pr-checks` on the push, and is green before the merge.

16. **Review.** One independent review of the pull request, before it merges.

**After the merge.**

17. **Read-only count** (owner-run, required before the first learner, explained beforehand). On staging, then production, in the SQL editor:

    ```sql
    select count(*) as accounts_in_more_than_one_organisation
    from (select user_id from public.organization_members
          group by user_id having count(distinct organization_id) > 1) t;
    ```

    It changes nothing. It tells the owner how many accounts belong to more than one organisation. A number other than 0 on production is sent to the architect before the first learner.

    A second look-only line, in the same sitting:

    ```sql
    select count(*) as accounts from auth.users;
    ```

    Above 150 on production, tell the architect before more people are added.

**Size.** About two executor-days.

## Deploy order

- **Staging.**
  - Merge to `main`. `deploy-staging.yml` deploys the Workers staging; read that the deploy is green. The tests of steps 1 to 5 have already run in the runner.
  - On the Workers staging, by hand, about ten requests, within ADR 0037's budget rule:
    - one refused add of a test account that belongs to another staging organisation;
    - one refused add of a test account with no membership;
    - one console add of the first account with a reason.
  - P3 and P6 are proven by their unit tests and the in-runner e2e. No CRM key is made by hand on the Workers staging for them.
- **Production.** The code ships with the big update's tag (ADR 0033, D3). There is no migration and no paste. No write is made on production to test it. Step 17's count runs before the first learner.

## Risks and protections

| # | Risk | Protection |
|---|---|---|
| 1 | A person who works for two organisations, or a former employee whom an organisation removed, cannot be added by an administrator | The sentence names the platform owner. The console path of decision 4 and the runbook procedure. Rare in the pilot, which has one organisation. Deactivating instead of removing keeps the row, and reactivation needs no platform owner |
| 2 | Learners lose access | No existing membership changes. Only new adds of existing accounts from outside the organisation are refused |
| 3 | Grading | None. No attempt, score or completion code is touched |
| 4 | The details on an account (ADR 0035) reach an organisation the person has not joined | P1 to P4 add only new accounts and existing members until the owner answers request 1. P3 adds only learner members of its own organisation. A yes to request 1 adds the two further checks of decision 1. P5 writes a found account's profile only where none exists |
| 5 | A sign-in link for a person who also belongs to another organisation, or for a platform owner | P6 line 5, before any link is made. A failed read makes no link (line 4). Steps (a), (b), (d) and (e) prove it |
| 6 | Existing records | No row is changed, deleted or rewritten. Learner history is untouched |
| 7 | A failed read blocks an add or a sign-in link | 503 and a retry. Never a write or a link on an unknown state |
| 8 | A half-way add (account made, membership not) cannot be retried by the administrator | P1 and P2 test the employee ID before they make an account, which removes the commonest cause. The platform owner finishes any other case through P5 |
| 9 | The refusal tells an administrator, or a key, that an address has an account on the platform | The sentence names neither another organisation nor none. P3 and P6 give one answer for every reason outside the organisation |
| 10 | A new organisation's first administrator already has an account, so the invitation is refused | The runbook line of step 14: create the organisation without `admin_email` and add the person through P5 |
| 11 | The CRM receives a new 409 and 503 on create, a 403 for a data analyst on the sign-in link and on the employee sync's create and update, and a 404 for a person of two organisations on sign-in | Documented in `docs/CRM_INTEGRATION.md`. The CRM is off for the pilot |
| 12 | Workers free-plan subrequests | One more read per add on P1, P4 and P5, two on P3 for a found account, one per 150 found accounts in an import, and two on P6. The employee ID check reads nothing new. The account list is one read per 1,000 accounts on the platform, at most 10; step 17's second count watches its size |
| 13 | A sixth membership path added later skips the rule | The closed list in the scan of step (b) |
| 14 | A test or script relied on adding an existing account from outside the organisation, or on P5 without a reason | Step 12 |
| 15 | Accounts that already belong to two organisations | Step 17's count, required before the first learner. Production has no learner and the CRM is off |

## Consequences

- Organisation administrators and CRM keys add new accounts and their own members. Until the owner answers request 1, they cannot add any other existing account.
- A CRM key adds an existing account only when it is a learner member of that organisation and of no other, and never changes an existing row's role. It adds and updates learner rows only: a data analyst is added, changed and brought back in the LMS, and the CRM may deactivate one.
- The CRM sign-in link serves learner accounts that belong to the key's organisation only, and no platform owner. Data analysts sign in with their password.
- The platform owner adds such a person from the console, with a reason that the audit row keeps, and the console can add an existing account as a learner.
- The console writes a found account's profile only where none exists.
- P1 and P2 refuse an employee ID already used in the organisation before they make an account.
- P1 to P5 look an account up in the whole account list, up to 10 pages of 1,000.
- One new helper, one new answer code on four routes, and two new refusals on the sign-in link.

## Alternatives considered

1. **Keep the add and only stop the profile writes** (the first draft of ADR 0035). Rejected by the owner's answer.
2. **Allow the add when the person consents by signing in.** Not chosen. The owner sends these cases to the platform owner. It returns as one of the two further checks of decision 1 if the owner answers yes to request 1.
3. **An approval table, after which the administrator's normal add passes.** Rejected for now. It needs a migration and new state for a rare case.
4. **A database trigger on `organization_members`.** Rejected. The platform owner's add and an administrator's both use the service role, so the database cannot tell them apart. The five app paths are few and are held by the scan.
5. **Refuse at invitation creation as well.** Not chosen. It would add an account read to two more routes. The binding check sits where the membership is written.
6. **A new console route for members.** Not chosen. P5 already makes the add, with the platform owner's guard and audit. One more role is the smaller change.
7. **Exempt invitations made by a platform owner (a new organisation's first administrator).** Not chosen. It adds a `platform_owners` read to P4 for a rare case that the runbook line covers.
8. **Refuse in P6 only the person's active memberships elsewhere.** Not chosen. Any row counts, so the rule does not depend on a status that an administrator can change later.
9. **A distinct 403 on P6 and P3 for a platform owner's account.** Not chosen. One answer for every reason outside the organisation keeps those reasons apart from the key holder's view. The 403 stays for a role in the key's own organisation, which the organisation already holds.
10. **Keep P6's role test as a block list of administrator roles.** Not chosen. An allow-list of the two learner roles refuses `data_analyst` and any role added later until a record says otherwise.

## Decisions for the owner

**For the owner** (sign-in and privacy choices; not for the lead to settle):

| # | Question (plain words) | Recommended | Cost of the recommended answer |
|---|---|---|---|
| 1 | Someone removed from every organisation keeps their account. Who may add them to an organisation again: any organisation's administrator, by typing their email, or only the platform owner? | **Only the platform owner**, with a reason | Re-adding a person whom an organisation removed goes through the platform owner. So does an add that stopped half-way for a reason other than a repeated employee ID. Deactivating instead of removing avoids the first case |
| 5 | The CRM sign-in link will serve a person only when the key's organisation is their only organisation and they are not a platform owner. Anyone with a row in another organisation, even a deactivated one, signs in with their password instead. Agree? | **Yes** | Such people cannot use the CRM as their front door. The CRM is off for the pilot |
| 6 | May the CRM sign in, or bring back, a data analyst? | **No.** The sign-in link and the employee sync serve learner accounts only | A data analyst signs in with their password, and is added, changed and brought back in the LMS, not through the CRM. The CRM can deactivate one |

**Minor** (the lead may settle under the owner's standing rule; the owner may overrule):

| # | Question (plain words) | Recommended | Cost of the recommended answer |
|---|---|---|---|
| 2 | Does a membership in a deleted organisation count as "belongs to another organisation"? | Yes; any row counts | A person of a deleted organisation goes through the platform owner |
| 3 | Must the platform owner give a reason when adding an existing account that is not yet in the organisation? | Yes, kept in the audit row | One short text field in the console |

Request 4 of the first version, the read-only count, is not a question: step 17 is required.

**If the owner answers differently.**
- **Request 1, yes:** decision 1's "if yes" paragraph.
- **Request 5, no:** P6 line 5 refuses a platform owner's account and a person with an administrator or data analyst role in any other organisation, any status, and serves a person whose other rows are all learner rows.
- **Request 6, yes:** `isLearnerRole` also admits `data_analyst` for P6 and P3. The Goal and the Consequences then read "learner and data analyst members", and a risk row covers the sync bringing back a data analyst whom an administrator deactivated.

### Owner answers

- The rule (decision 1): yes. The owner, 2026-12-01: "Stop an org admin from adding a user from another org by email: Yes."
- 1, accounts with no membership: only the platform owner, from the console, with a reason (the recommended answer; as built). The owner, 2026-12-02, recorded in substance; see "Note 2026-12-02: owner answers, 2026-12-02 (requests 1 and 5)".
- 5, the CRM sign-in link: yes (the recommended answer; as built). The owner, 2026-12-02, recorded in substance; see "Note 2026-12-02: owner answers, 2026-12-02 (requests 1 and 5)".
- 6, data analysts and the CRM: no (the recommended answer; as built). The owner, 2026-12-02, recorded in substance; see "Note 2026-12-02 (later): owner answers, request 6 and the sign-in mail for people in two organisations".
- 2, a deleted organisation counts:
- 3, a reason in the console:

## Notes

### Note 2026-12-01: one pull request

- P1 to P6, the P3 table of decision 1 and the P6 table of decision 3 are built in this record's one pull request, with the commits named under "Steps for the executor".
- Commits 1 to 3 hold the helper, P6 and their unit tests. The unit suite is green after commit 3.
- The big update's tag waits for this pull request, merged with its `unit` and `e2e (playwright)` jobs green.

### Note 2026-12-02: built on the member role rule

- This record's pull request is built on the member role rule (`docs/ARCHITECTURE.md` §1 Roles, note 2026-12-02), which merges first. P4 holds both: the role rule's appoint check on the invitation's role, then this record's check after the account lookup and before the first write.
- Alternative 7 stays not chosen. Its stated reason changes: P4 now reads `platform_owners` for the role rule's appoint check, so the read is no longer the cost. The reason that stands is risk 10 and the runbook line of step 14: an existing account is added by the platform owner through the console, with a reason.
- The pull request holds four commits: this record; the unit and e2e cases; the helper and the P1 to P6 paths with the CRM guide, the runbook and the release notes; and, on its own, the employee sync's learner-only rule, so it can be taken back alone if the owner answers request 6 the other way. The commit list under "Steps for the executor" is the build order, not the final history.

### Note 2026-12-02: owner answers, 2026-12-02 (requests 1 and 5)

Architect: Fable 5.2. This note records two owner answers. It changes no decision, step or test of this record, and no code.

- **The answers.** The owner answered on 2026-12-02, in one message that numbered the questions differently. They are recorded here in substance, under this record's own request numbers.
  - **Request 1: only the platform owner.** A person who belongs to no organisation is added to an organisation again only by the platform owner, from the console, with a reason. This is the recommended answer.
  - **Request 5: yes.** The CRM sign-in link serves a person only when the key's organisation is their only organisation and they are not a platform owner. Anyone else signs in with their password, or through their organisation's identity provider. This is the recommended answer.
- **As built.** Both answers are what this record's pull request builds. No further pull request follows from them.
- **What is now settled.**
  - **Decision 1.** The rule under "The interim rule, until the owner answers decision request 1" is the rule. Where this record says "until the owner answers request 1" or "under the interim rule" (the Goal, decision 5, the steps, risk 4 and the Consequences), read "by the owner's answer of 2026-12-02".
  - **Decision 3.** Line 5 of the P6 table and `crmSignInRefused` stand as written.
  - **Decision 4.** The platform owner's path stands as written, the reason included.
- **Not built.**
  - The paragraph "If the owner answers yes to request 1", with its two further checks.
  - The second form of `attachRefused` (decision 2, "If the owner answers yes to request 1").
  - Under "If the owner answers differently", the lines "Request 1, yes" and "Request 5, no".
- **Still with the owner: request 6**, data analysts and the CRM (the sign-in link and the employee sync).
  - It stays built on its recommended answer, no.
  - Its commit stays on its own, as the note "built on the member role rule" says.
  - Under "If the owner answers differently", the line "Request 6, yes" still applies.
- **Requests 2 and 3** are the minor ones, and this note does not mark them. The owner's answer to request 1 names a reason, which is what request 3's recommended answer builds.
- **Read with ADR 0035.** Its note of 2026-12-02 on owner answers adds, in its own pull request, one test on P1 and P2 for an existing member whose row here is inactive. Decision 1's "Unchanged" bullet on an account that already has a row here is read with it. Nothing in this record's pull request changes.
- **The Status line** is not edited. Its second bullet is read with this note: of its three questions, requests 1 and 5 are answered, and request 6 is open.
- **The lines filled.** Under "Owner answers", the lines for requests 1 and 5 were filled on 2026-12-02. The lines for requests 6, 2 and 3 stay empty.

### Note 2026-12-02 (later): owner answers, request 6 and the sign-in mail for people in two organisations

Architect: Fable 5.2. This note records two owner answers of 2026-12-02 and one reading of a project setting. It changes no decision, step or test of this record, and no code of this record's pull request.

- **Request 6: no.** The owner answered on 2026-12-02. The answer is recorded here in substance, under this record's own request number. The CRM does not sign in a data analyst and does not bring one back. The sign-in link and the employee sync serve learner accounts only. This is the recommended answer.
- **As built.** The answer is what this record's pull request builds. The commit that holds the employee sync's learner-only rule stays in it. No further pull request follows from this answer.
- **What is now settled.**
  - **Decision 1.** Line 2 of the P3 table, the update branch and DELETE stand as written.
  - **Decision 2.** `isLearnerRole` is true for `user` and `member` only.
  - **Decision 3.** Line 3 of the P6 table stands as written.
  - **The steps.** Where they say that requests 1, 5 and 6 "are built as their recommended answers", read "are answered by the owner as recommended, and built so".
- **Not built.** Under "If the owner answers differently", the line "Request 6, yes".
- **Sign-in mail for a person who belongs to two organisations: yes.** The owner's answer of 2026-12-02: this mail (credential mail, in the Context's words) is sent by the platform's sender.
  - Its rule is its own record's, as the Context says of credential mail. This record states the answer only.
  - It is built as its own small pull request, on top of this record's branch. It is not part of this record's pull request.
- **Step 14's line stands.** "No existing account is given a second organisation on production; a request for one goes to the architect." It stays in step 14 and in `ops/RUNBOOK.md` until the sign-in mail pull request is live on production. A dated note here then says how the line reads from that day. Until that note, the line is not removed and not reworded.
- **The hour of the after-add steps.** The owner read the setting on 2026-12-02: the lifetime of a session's access token (the JWT expiry) is 3600 seconds on staging and on production. The "one hour" of step (3) stands as written in decision 4, point 5, in step 14, in `AFTER_ADD_STEPS` and in `ops/RUNBOOK.md`. Before that setting is changed on either site, the architect is told, and the line is read again.
- **The Status line** is not edited. Its second bullet is read with this note and with the note on requests 1 and 5: its three questions are answered, each as recommended and as built.
- **The lines filled.** Under "Owner answers", the line for request 6 was filled on 2026-12-02. The lines for requests 2 and 3 stay empty. They are the minor ones, and this note does not mark them.

### Note 2026-12-02 (sign-in mail): reset codes and sign-in links for a person who belongs to two organisations

Architect: Fable 5.2. This note states the owner's answer of 2026-12-02 on sign-in mail as it is built. It changes no decision, step or test of this record, and no code of this record's pull request. The rule of credential mail is its own record's, as the Context says; this note says what an organisation's people see.

- **The rule.** A person who belongs to more than one organisation gets a reset code or a sign-in link from the platform's sender, on the sign-in page of any organisation that serves them. A person who belongs to one organisation gets it from that organisation's own mailbox.
  - **"Belongs to more than one"** is read as decision 1 reads it: a membership row in any organisation other than the page's, of any status, a deleted organisation included (decision request 2).
  - **"Serves them"** keeps its meaning: the person is an active member of the page's organisation, or holds an open invitation there and no active membership in an organisation that is not deleted. A person the page does not serve gets no mail from it, whatever other organisation they belong to.
  - **Administrators and platform owners** get these two mails from the platform's sender on every page. This note does not touch that.
  - **The page with no organisation** serves the same accounts as it does now. This rule adds none.
- **What the person sees.** The same page and the same sentence. Every address gets the same answer after the same calls, whether it belongs to one organisation, to two or to none. The mail is the platform's own plain message. A sign-in link lands on the dashboard of the organisation whose page was used, or on the page the person asked for.
- **Limits.** For each account, 5 codes and 5 links an hour and 10 of each a day. These mails count in the daily share of platform mail of the organisation whose page was used, together with its administrators' codes and links, and in the platform sender's daily ceiling.
- **A read that gives no answer sends nothing.** The person's membership rows in every organisation are read once, in the work after the answer, with `readMemberships` (decision 2). When that read fails, or holds no row of the page's organisation for one of its members, no code and no link is made, and the person asks again.
- **One organisation only.** A data analyst who belongs to one organisation gets these two mails from that organisation's own mailbox, as its learners do. The owner confirmed this on 2026-12-03; the build is unchanged.
- **Where it is built.** Branch `feat/credential-mail-two-orgs`, its own small pull request on top of this record's branch.
  - Code: `lib/auth/credential-mail.ts` (`chooseSystem` and the platform's sign-in link).
  - Tests: `tests/unit/credential-mail-two-organisations.test.ts` (new), one case of `tests/unit/public-email-answers.test.ts`, and two cases of lifecycle spec `79-email-separation`.
  - Code only: no migration, table, view, function, policy, grant or role change.
  - Cost: one more read in the work after the answer, for a person the page serves. No call is added before the answer. A request stays within 40 of the 50 calls it may make.
- **Step 14's line stands**, as the note on request 6 and the sign-in mail says: "No existing account is given a second organisation on production; a request for one goes to the architect." It stays in step 14 and in `ops/RUNBOOK.md` until this pull request is live on production. A dated note here then says how the line reads from that day.
- **The privacy notice.** Its line on email names the platform's email account "for some messages to administrators" (ADR 0034, Appendix A.2; `app/privacy/notice.ts`). Before the first existing account is given a second organisation on production, that line also names sign-in messages: "your organisation's own email service or, for some sign-in messages and some messages to administrators, the platform's email account." The owner agreed on 2026-12-05. It is a wording change with its version line, as ADR 0034 section 5 allows, made together with the next privacy-page change; this pull request does not change the notice.
- **Step 17's first count** is also the number of accounts this rule serves today. It is read on production before the first learner, as step 17 says.

### Note 2026-12-21: production timing, an interim tag before the big update

- Not an edit to the text above. The owner decided on 2026-12-21 to cut an interim production tag, v1.4.4, from `main` before the big update (ADR 0024, note of 2026-12-21). On this date the tag does not exist.
- This record's code is on `main`, so it is planned to reach production with v1.4.4, not with the big update's tag. That changes the "Production" lines of Context and of Deploy order, the tag line of "Steps for the executor", step 15 (the release notes are v1.4.4's) and the last line of the note of 2026-12-01.
- Risks 11 and 15 say "the CRM is off". v1.4.4 builds no CRM switch (ADR 0033, note of 2026-12-21). On 2026-12-21 production was read with no active CRM key and no webhook address, and the lead advised the owner to create none before the big update.
- Unchanged: there is no migration and no paste, no write is made on production to test it, and step 17's count still runs before the first learner.

## References

- ADR 0033 (the pilot release; D3, the one big update; part 1, the CRM off). ADR 0035 (decision 4, the add paths). ADR 0037 (the Workers staging and its request budget).
- `docs/ARCHITECTURE.md` §1 (Roles), §3 and §4.
- `app/api/users/route.ts`; `app/api/users/bulk/route.ts`; `app/api/integrations/employees/route.ts`; `app/api/integrations/sso-link/route.ts`; `app/api/org/api-keys/route.ts`; `app/api/invitations/route.ts`; `app/api/invitations/bulk/route.ts`; `app/api/invitations/accept/route.ts`; `app/api/super/tenants/route.ts`; `app/api/super/tenants/[id]/admins/route.ts`; `app/(super-owner)/super/organizations/[id]/tenant-detail-editor.tsx`; `app/api/users/[userId]/route.ts`; `app/api/organization-members/[userId]/route.ts`; `app/auth/sign-out/route.ts`.
- `lib/integrations/auth.ts`; `lib/auth/credential-mail.ts`; `lib/auth/permissions.ts`; `lib/org/reporting-line.ts`; `lib/db/chunked.ts`; `supabase/migrations/0001_initial.sql`; `supabase/migrations/0006_profiles.sql`; `supabase/migrations/0009_rbac_expansion_part1.sql`; `supabase/migrations/0071_crm_integration.sql`; `ops/0115-after-checks.sql`.
- `tests/unit/org-membership.test.ts`; `tests/unit/impersonation-actor.test.ts`; `tests/unit/notification-log-credentials.test.ts`; `tests/unit/crm-sign-in-link.test.ts`; `tests/unit/crm-guide-texts.test.ts`; `tests/unit/org-role-resolution.test.ts`; `tests/unit/org-route-guards.test.ts`; `tests/e2e/security/tenant-isolation.spec.ts`; `tests/e2e/helpers/supabase.ts`; `tests/e2e/helpers/fixtures.ts`; `tests/e2e/auth/multi-org-select.spec.ts`; `docs/CRM_INTEGRATION.md`; `ops/RUNBOOK.md`.
