# LMS Operations Runbook

The operating manual for the **AI LMS Ops Engineer** — the senior-engineer knowledge
this system runs on. Any Claude session (interactive, `/ops-review`, or a scheduled
routine) and any human on-call should follow this document.

---

## 1. Operating model — three layers

| Layer | What | Cadence | Cost of failure |
|---|---|---|---|
| **L1 Deterministic watchdog** | `.github/workflows/ops-watch.yml` probes `GET /api/ops/health` on prod; files/updates its own GitHub issue (`ops-incident`, titled "🔴 Ops incident: prod health <status>") on degraded/down; auto-closes that issue on recovery, and never touches any other `ops-incident` issue; posts a daily digest comment (`ops-digest` issue). | every 10 min, 24/7 | none — it's dumb and reliable |
| **L2 AI review** | `.github/workflows/ops-review.yml` — headless Claude Code in Actions (daily 02:15 UTC, issues-only, subscription token — no metered billing possible) — plus `/ops-review` (skill) for on-demand interactive sessions: reads health + heartbeats + digests + recent workflow runs, triages against this runbook, opens issues; fixes are drafted only in interactive sessions. | daily + on-demand | bounded by §7 safe-actions |
| **L3 Human (you)** | Approves anything in §7's "requires approval" list; receives pages via GitHub notifications on `ops-incident` issues. | on page / daily digest | — |

### Switching the AI engine (L2)

The daily review is engine-pluggable; all engines share one prompt file
(`ops/ops-review-prompt.md` — edit once, applies to all). To switch:

- **Permanently:** GitHub → Settings → Secrets and variables → Actions →
  **Variables** tab → set `OPS_REVIEW_ENGINE`. No code change, no PR.
- **For one run:** Actions → "Ops AI review (daily)" → Run workflow → type the
  engine name.

| Engine | Variable value | Required secret | Cost reality |
|---|---|---|---|
| Claude (default) | `claude` (or unset) | `CLAUDE_CODE_OAUTH_TOKEN` (`claude setup-token`) | Draws on the Pro/Max plan allowance; no payment method attached → metered charges impossible; exhausted allowance = run fails, never bills |
| Gemini | `gemini` | `GEMINI_API_KEY` (AI Studio) | Free tier = 20 req/day — live-tested **insufficient** for one agentic review; usable only with billing enabled on the key's GCP project |
| OpenAI | `openai` | `OPENAI_API_KEY` | Commented template in ops-review.yml — verify the codex CLI invocation, uncomment, and extend the unknown-engine guard before first use |

Safety does not depend on the engine: the job token is `contents: read`
(cannot push) and each engine gets a read-only + gh/curl/jq tool allowlist.

**Design stance:** this stack is **serverless** (Cloudflare Workers + Supabase).
There are no servers to restart, no disks to fill, no OS to patch — CPU/memory/
autoscaling are Cloudflare's and Supabase's job. Our ops surface is: **app
correctness, scheduled jobs, database health/quota, email delivery, learning-
pipeline integrity (SCORM/cmi5/xAPI/LRS), security posture, deploys, cost/capacity.**
That is what we monitor and what this runbook covers.

---

## 2. System map

```
Learner ⇄ Cloudflare Worker (Next.js 15 App Router via @opennextjs/cloudflare)
              │  fetch-only worker: NO scheduled handler → GH Actions drives crons
              ├── Supabase Postgres (+ RLS, tenant isolation)   ──┐
              ├── Supabase Auth (magic link / password / SAML SSO)│ per-env project
              ├── Supabase Storage (packages, public-assets)    ──┘
              ├── Edge Function `send-smtp` (Workers have no TCP → SMTP via Deno fn)
              │     tenant SMTP (learner mail) and the platform's own mailbox (platform mail, ADR 0029)
              │     no fallback: mail that its own sender cannot carry is recorded as not sent
              └── Tenant external LRS (xAPI forwarding: outbox → waitUntil + cron drain)
GitHub Actions: cron.yml (job scheduler) · ops-watch.yml (watchdog) ·
                deploy-staging.yml (push→main) · deploy-prod.yml (tag v*.*.*, manual gate) ·
                rls-audit.yml (PR gate on migrations)
```

### Environments

| | Staging | Production |
|---|---|---|
| Worker | `my-lms.mentora.workers.dev` | `PROD_BASE_URL` repo secret |
| Supabase ref | `zeaclbapadosqqttexxh` | `alkfrcglmseksweqhwzq` |
| Deploy trigger | push to `main` (auto) | tag `v*.*.*` (manual gate) |
| Crons fired by cron.yml | ❌ (prod only) | ✅ |
| `OPS_EXPECT_CRONS` var | unset (0) | **must be `1`** |

**Standing rules:** never write test/seed data to PROD. Migrations are applied
**by hand** (SQL editor) → prod/staging **drift is a known hazard**; write DDL
drift-safe (`if exists`, `to_regclass()` guards) and probe before releases (§6.7).

---

## 3. Signals

| Signal | Where | Semantics |
|---|---|---|
| **Deep health** | `GET /api/ops/health` (`x-cron-secret` header for detail) | `ok` / `warn` (advisory: LRS backlog, email failures, or a job scheduled more than once a day — `lrs-forward`, `gamification-refresh`, `journey-nudges` — stale with its last run less than 26 h ago, which GitHub's cron starvation causes; or the last run of `lrs-forward` (its preview check or its park write failed, §6.5), `reminders` or `journey-nudges` (one of the job's own steps failed, §6.2) or `refresh-report-views` (a report view was not refreshed, §6.6) ended in an error while its heartbeat is fresh; or the last good run of `refresh-report-views` was slow, §6.6) / `degraded` (storage; a stale daily, weekly or monthly job; a job never seen; a frequent job whose last run is more than 26 h ago) / `down` (DB unreachable, HTTP 503). Heartbeats count on prod only (`OPS_EXPECT_CRONS=1`); ADR 0007, note of 2026-11-14 on decision 4; ADR 0024, note of 2026-11-15 |
| **Platform sender** | `GET /api/ops/health` with the secret: `email_checks.platform_email` (never under `checks`, so the watchdog's summary never prints it); `/super/email` and the console banner | `fail` (not configured; the log unreadable; the newest send an `auth` or `quota` failure; two failed sends in a row; the daily ceiling) makes the authenticated status `degraded`; one `timeout`, `unreachable` or `unknown` send, or half the ceiling, `warn`. The unauthenticated status never includes it. **`degraded` with every printed check `ok` is the platform sender**: read `email_checks` with the secret, then §6.3. ADR 0029 section H |
| **Tenant mail** | `GET /api/ops/health` with the secret: `email_checks.tenant_smtp`, `mail_jobs`, `mail_recipients` and `mail_crons` (never under `checks`); `/super/email` | `tenant_smtp`: the organisations by reading (§6.3b); `warn` while an organisation with members is `failing`, is `not_configured`, or is past the point where its daily limit holds back routine mail. `mail_jobs`: reset-code and sign-in-link jobs the platform ended after their start mark, counted for today and yesterday (UTC); `warn` from 3 lost, or from a lost share over 2% once 50 jobs have started. `mail_recipients`: `warn` for 24 h after a request skipped its mail because its recipients could not be read (§6.2). `mail_crons`: the two reminder jobs' state, last run, last successful run, failure details and pending reminders (§6.2); its status repeats what `crons` reads for them and is no input of the overall status. None of them reads `fail`, and `unknown` moves nothing. Without migration 0114 `tenant_smtp` and `mail_jobs` read `unknown`; `mail_recipients` and `mail_crons` need no migration. The unauthenticated status is computed without them. ADR 0029 section H and its notes of 2026-11-19 and 2026-11-20 |
| **Cron heartbeats** | `ops_heartbeats` table (migration 0050); each cron upserts on every run | staleness vs cadence map in the health route; `last_status` (only `ok` or `error`; the table takes no other word) `error` reads `warn` for `lrs-forward`, `reminders`, `journey-nudges` and `refresh-report-views` (`ERRORED_WARN`) until that job's next clean run, on prod only, and is shown, not counted, for every other job. Without the secret the health route does not read `last_detail` at all. One row is not a job: `mail-recipients-unreadable` (the `mail_recipients` check reads its age; no cadence list names it, so it never shows under `crons`) |
| **Watchdog + digest** | GitHub issues labelled `ops-incident` / `ops-digest` | incident lifecycle + daily history |
| **RLS cross-tenant audit** | `rls-audit.yml` on migration PRs + weekly cron | FAILs policy-less org-scoped tables & runtime leaks |
| **Supabase Security Advisor** | Dashboard → Advisors (both projects) | accepted floor: 6 WARNs on `is_org_member`/`is_org_admin`/`is_platform_owner` (RLS helpers — **never** revoke their EXECUTE) |
| **Lifecycle E2E suite** | `tests/bot/lifecycle/*` (00-engine … 41-tenant-onboarding) | run against staging before every release |
| **Deploy runs** | Actions: deploy-staging / deploy-prod | red staging deploy = main is broken |

---

## 4. Severity matrix

| Sev | Definition | Examples | Response |
|---|---|---|---|
| **P1** | Learners/admins blocked platform-wide | health `down`; login broken; deploy took prod out | Act immediately; page via `ops-incident`; rollback first, diagnose second (§6.8) |
| **P2** | Major function broken, platform up | email delivery dead; crons stale; a tenant's SSO/custom domain down; LRS backlog exploding | Same day; playbook below |
| **P3** | Degraded/at-risk | dead letters > 0; advisor ERROR; report matviews stale; capacity trending to limit | Within days; open issue with plan |
| **P4** | Hygiene | WARN advisories, flaky test, cost drift | Batch into weekly review |

Escalate P1/P2 to the human with: what broke → evidence (health JSON/log) →
blast radius (which tenants/flows) → recommended action → what approval is needed.

---

## 5. Daily / weekly AI review procedure

**Daily (also what the scheduled routine runs):**
1. `GET /api/ops/health` on prod (full) and staging — compare with yesterday's digest comment.
2. Scan open `ops-incident` issues; for each: still real? root-caused? follow §6.
3. Check latest Actions runs: cron.yml (all 6 jobs green?), ops-watch, deploys.
4. LRS: dead letters > 0 → §6.5. Email: `failed_24h` > 0 → §6.3; with the secret, any `warn` under `email_checks` → §3's table, then §6.2 (`mail_recipients`, `mail_crons`) or §6.3 (`platform_email`, `tenant_smtp`, `mail_jobs`).
5. Post/append findings to the `ops-digest` issue; open issues for anything actionable; **stop and ask** before any §7-gated action.

**Weekly, add:**
6. Supabase advisor re-scan both projects (anything beyond the accepted floor?).
7. Schema drift probe (§6.7) if any migration shipped that week.
8. Capacity: Supabase dashboard (DB size, conn peaks), Cloudflare analytics
   (requests, CPU-time p99, errors), storage growth. Trend, don't just snapshot.
   For the first two weeks of the pilot this is read **every day**, as the
   block below says.
9. Cost: the owner decided on 2026-11-18 to **hold the Workers paid plan**.
   Production and staging stay on the free plan (50 outbound calls and 10 ms
   of CPU for one request); no step may count on an upgrade.
   Supabase plan headroom, including Edge Function calls (each mail is one
   call of `send-smtp`). Any one of these signs reopens the paid-plan
   question (ADR 0029, rule FP9):
   - `mail_jobs`: over 2% of code and link jobs lost in a week, or 5 lost in a day;
   - error 1102 (CPU) or a refused outbound call: over 1% of a day's requests,
     or over 20 a week on the SCORM commit and xAPI statements routes;
   - fewer than 4 mails fit in one request;
   - tenant mail above 750 a day (half the production tenant's limit) on 5 of
     any 14 days, or, once the mail queue is live, one action queuing over 400;
   - a day above half the plan's daily request allowance;
   - a 100-row bulk file needing over 10 minutes;
   - before the mail queue (ADR 0032): "not emailed" counts in an
     administrator's answer on 3 of any 7 days; after it: mail waiting over
     2 hours on 3 of any 7 days, or 10 or more mails a week expiring untried
     while the SMTP and the limit both had room;
   - the repository turns private, or GitHub starts charging a public
     repository for scheduled runs.
10. Post a weekly summary comment (status, incidents, trends, top 3 recommendations).

**The free plan's daily read** (the first two weeks of the pilot; ADR 0029,
rule FP8). Write the numbers into that day's digest comment:
- Cloudflare dashboard → Workers & Pages → the production Worker → Metrics:
  requests for the day, errors and their share of requests, CPU time (p50 and
  p99). Errors 1102 ("exceeded resources") and failed outbound calls are
  requests the platform ended; they record nothing themselves.
- The same Worker → Logs (observability is on in `wrangler.toml`): count the
  fixed lines `platform_call_limit` (a run or a Settings test met the call
  limit), `cron_no_room` (a reminder job stopped itself for want of room) and
  `mail_recipients_unreadable` (mail skipped because its recipients could not
  be read). Note any 1102 on a launch, SCORM commit or xAPI statements route.
- `/super/email`: platform mail sent in 24 hours against the ceiling, lost code
  and link jobs (`n lost of m started`), each organisation's "Sent in 24 hours"
  against its daily limit, and the "Reminder jobs" block.
- Read each number against the signs of item 9.

---

## 6. Incident playbooks (battle-tested on this system)

### 6.1 Health `down` / site unreachable (P1)
1. Confirm blast radius: `curl -s https://<prod>/api/ops/health` (no secret → status only) + open the app in a browser.
2. `down` = DB probe failing → Supabase status page + dashboard (paused project? connection storm? maintenance?). Free-tier projects **pause after inactivity** — a paused prod DB is a 1-click restore.
3. Worker 500s with DB fine → check the last deploy; if a deploy correlates → **rollback first** (§6.8).
4. Cloudflare incident → status.cloudflare.com; nothing to do but communicate.

### 6.2 Cron job stale / cron.yml red (P2)
- **`Cron /api/cron/X returned 404`** → the schedule shipped to `main` before the prod deploy carried the route (GH schedules run from default branch immediately; prod deploys only on tag). Fix: tag the release, or accept red until the next tag. *(Lived: lrs-forward 404s until v1.0.5.)*
- 401/403 → `PROD_CRON_SECRET` repo secret ≠ worker's `CRON_SECRET` (rotated one side only).
- Heartbeat stale but cron.yml green → route ran but errored inside; check the run's response body, then the job's `last_detail` in `ops_heartbeats`.
- **`Cron /api/cron/reminders returned 500`** with `ok: false` → one of the job's own steps failed: a database read or write, an organisation whose members could not be read (`unreadable_orgs` above zero in the run log), or the call limit (`stopped_before_send` true when it stopped before any mail). Nobody in an unreadable organisation was reminded and no reminder state was written for them; the other organisations finished unless the run stopped before sending. The heartbeat reads `error`, and the organisation's id is only in the `mail_recipients_unreadable` log line. With ADR 0029 pull request B's code, `reminders` is in `ERRORED_WARN`, so on prod the overall status reads `warn` until the job's next clean run: read it as "A yellow page from a reminder job" below. (Code from before that pull request leaves the overall status where it was and shows the job as `last-run-errored` in the crons detail, read with the secret.) The next daily run is the retry; a repeat is a database fault or the call limit. A run the platform itself ended writes no heartbeat: it shows as this red run, then as a stale heartbeat. (ADR 0030, note "Pull request B build decisions", change 2; ADR 0029, notes of 2026-11-20 and 2026-11-21.)
- **`Cron /api/cron/journey-nudges returned 500`** with `ok: false` → the same for the journey reminders: an unreadable organisation's programs were skipped (also counted in `skipped_org_programs`) and none of their learners was claimed or mailed. Read it as the line above; the next hourly run is the retry.
- **A yellow page from a reminder job** (`reminders` or `journey-nudges`; ADR 0029, note of 2026-11-20, part 2):
  - *What it means.* On prod (`OPS_EXPECT_CRONS=1`) the job ran recently and its last run failed: a database read or write of the job itself went wrong, an organisation could not be read, or it met the call limit. A run still reads clean when the trouble was not the job's own: mail a tenant's server refused, or a tenant not ready (both show under `tenant_smtp`); a daily limit reached; organisations or programs held over to the next run for lack of room; an organisation that is paused or deleted; a database that lacks 0114. The word `warn` on `crons` is public (the watchdog's summary prints it); the details never are.
  - *Where its three items are read.* `/super/email` → "Reminder jobs": for each job its state, last run, **last successful run**, **pending reminders** and **failure details**, in fixed sentences. With the secret, the same under `email_checks.mail_crons.jobs.<job>` of `GET /api/ops/health`. Without the secret only the status word is answered. The heartbeat's `last_detail` holds counts and fixed words only (`errors` counted by step word, `failed_steps`, `unreadable_orgs`, `stopped_before_send`, `due`, `sent`, `failed`, `left`, `left_complete`, `left_daily_limit`, `left_orgs`, `no_0114`, and `last_ok_at` on a failed run); ids and the database's message are only in the Worker's log line. "Last successful run: not known" means the row predates this code or the run could not read its previous row; the next clean run sets it. Pending reminders read as a number, "at least n" (the run could not count everyone), or "not known: the run failed before it counted"; a number left out is never shown as 0.
  - *How it clears.* By the job's next clean run, and only that: the next day's run for `reminders` (or by hand: Actions → "Scheduled crons (prod)" → Run workflow → `/api/cron/reminders`), the next hour for `journey-nudges`. Nobody clears it in the database. A job with no run at all reads by the staleness rules instead (`reminders` past 26 h reads `degraded`). Staging has no schedule, so there the status never turns yellow and the block says "Not scheduled here: shown, not counted."; a run by hand on staging is `node scripts/staging-cron-post.mjs <reminders | journey-nudges>`.
  - *By sentence.* "The job could not read who is due within one call, so nothing was sent. Waiting does not clear this." (`call_limit` with a stop before sending): an organisation too large for one call; it fails every day until the code changes, so send it to the architect with the run's counts. "The job met the platform's limit on calls part-way through …": the next run continues; a repeat is a capacity question (§5 item 9). "A record of mail that went could not be written, so that mail can go again." (`state_write`): check the database; one reminder or escalation may go twice. "n organisations could not be read …": a database fault or the call limit; the ids are in the `mail_recipients_unreadable` log lines. "n organisations or programs waited for the next run." on a clean run: room ran out; not yellow, and pending reads "at least n". "This database has no migration 0114 yet …": normal on a database without 0114 (prod had its sitting for 0114 on 2026-12-21); the run is clean, with no daily limit and no email state recorded.
- **`email_checks.mail_recipients` reads `warn`** → in the last 24 hours a request (an assignment, a ticket, an extra-attempt request and the like) kept its own change but mailed nobody, because the read of its recipients failed. The row `mail-recipients-unreadable` in `ops_heartbeats` names the site in its `last_detail` (one fixed word); the Worker's `mail_recipients_unreadable` log line names the organisation. An administrator at the screen was told at once; a learner's request still shows in the app and the Attention Center. It clears by itself 24 hours after the last skip; a repeat is a database fault. The row is not a job and never shows under `crons`. It needs no migration, so it reads the same before and after the 0114 and 0117 sitting. The two reminder jobs never write it: their skips fail their own run (above).
- GH Actions outage/jitter → verify at githubstatus.com; cadence thresholds already absorb minutes of jitter. GitHub starts only a share of the frequent schedules (gaps of up to about 10.5 h per job measured in Nov 2026), so a stale frequent job reads `warn`, not `degraded`, while its last run is less than 26 h ago; past that, treat it as a real fault.

### 6.3 Email delivery broken (P2)
1. Triage source: `notification_log` — group recent `failed` rows by `error`.
2. **SMTP 535 BadCredentials** → tenant's Gmail app password revoked/rotated (Google silently kills them on password change). Fix: regenerate 16-char app password, update tenant SMTP settings, send test (Settings → SMTP → "Send test"; a delivered test clears the organisation's reading, §6.3b). *(Lived: ALL Ambak mail dead for weeks.)*
3. **No fallback** (ADR 0029 section B). A tenant's mail goes only through that tenant's own SMTP, and platform mail only through the platform mailbox (§6.3a). When that sender cannot deliver, the row reads `failed` and its message points at the organisation's SMTP settings; nothing else is tried, and nothing else is configured.
4. Junk-foldering (delivered but unseen) → SPF/DKIM/DMARC missing on the From domain; align display name; long-term: a verified sending domain on the tenant's own mailbox.
5. Reset codes and sign-in links follow the account (ADR 0029 section A, rule 2). Platform owners and organisation administrators (`super_owner`, `admin`) get theirs from the platform sender on every page. Everyone else gets theirs through the SMTP of the organisation whose sign-in page they used, as its member. So a tenant SMTP failure stops its learners' codes and links, not its administrators'.
6. The `email` health check counts only events that a signed-in person or the system starts, so it leaves out `password_reset` and `magic_link` rows (ADR 0029 section H), and rows with the error `daily_limit`. Read those in `notification_log` directly; the organisation's reading (§6.3b) covers them.

#### 6.3a The platform sender (ADR 0029; `lib/email/platform-sender.ts`)

The platform's own mailbox: a mailbox of the LMS owner's, opened only by the
owner, with two-step verification. If it also carries other mail, that mail
uses the same daily sending cap (step 3). It sends platform mail only
(platform owners' and organisation administrators' codes and links,
administrator welcomes, SMTP alerts); never a learner's mail, and it is never
a fallback for a tenant's SMTP, nor a tenant's SMTP for it. It posts to the
`send-smtp` function like a tenant send; every send is one row of
`public.platform_email_log` (migration 0113: user ids, statuses and error
classes; never an address or message content). A code or a link claims its
limits before the send: its first row is the claim (`suppressed` with the
error code `pending`), its second what came of it. A `pending` row is never a
send: the health check and "Last send" on `/super/email` do not read it.

**Setup** (staging first; production in the sitting before the tag that
carries the sender, ADR 0029 section M):
1. Migration `0113_platform_email_log.sql` pasted on the database **before**
   the code (decision 7). Code that arrives first sends nothing and reads
   `fail` until the paste.
2. The settings, every one a deployment secret (never in the database, the
   repository, a page or a chat): `PLATFORM_SMTP_HOST`, `PLATFORM_SMTP_PORT`
   and `PLATFORM_SMTP_SECURE` (465 and `true` for Gmail), `PLATFORM_SMTP_USER`,
   `PLATFORM_SMTP_PASSWORD` (the mailbox's app password), `PLATFORM_SMTP_FROM`
   (`Name <address>`) and `PLATFORM_EMAIL_ALLOW_DOMAINS` (`*` on production;
   on staging a list of exact addresses, see "The allow-list" below); optional
   `PLATFORM_EMAIL_REPLY_TO`, `PLATFORM_EMAIL_DAILY_CEILING` and
   `PLATFORM_EMAIL_ORG_DAILY_LIMIT`.
   Workers: `wrangler secret put <NAME>` (`--env production` for production;
   comments in `wrangler.toml`). Cloud Run staging is retired (ADR 0037).
   Staging and production never share a credential.
3. **The ceiling.** `PLATFORM_EMAIL_DAILY_CEILING` is three quarters of the
   mailbox's daily sending cap. The platform mailbox is a personal Google
   mailbox (about 500 a day), so production's ceiling is **375**, the owner's
   figure; unset, the sender uses 375 too. Each environment has its own app
   password, but where staging's and production's both belong to the same
   mailbox the provider adds both environments' mail up: staging's ceiling is
   then **25**, keeping the mailbox's total to 400 a day. A staging mailbox of its own
   takes three quarters of its own cap. Mail the mailbox sends outside the LMS
   counts against the same cap.
4. `/super/email` → "Send test to my address": the message arrives and the
   page reads configured, `ok`. Then `/api/ops/health` with the secret:
   `email_checks.platform_email` `ok`.
5. Staging only, once, after step 4: the timing measurement of ADR 0029
   section G, `node scripts/measure-platform-send.mjs` (its header has the
   steps). It reports the 95th-percentile send time; a figure above 4 s is
   reported before ADR 0029 pull request B.

**The allow-list** (`PLATFORM_EMAIL_ALLOW_DOMAINS`; ADR 0029, notes of
2026-11-20 and 2026-11-21). A list cut at commas and white space. Each entry is
one of three things:
- `*`: every address. Production's value, and it is not changed.
- An exact address, `<local>@<domain>`: only that address, matched in full
  and without regard to letter case. No other folding happens, so a "+tag"
  form or a dotted spelling counts as a different address and needs its own
  entry.
- A domain, `<domain>` or `@<domain>`: every address at it. Staging lists none.

Any other entry is ignored and allows nobody. If no entry is usable the list
counts as unset: nothing is sent, `/super/email` names the variable
under "Missing or invalid", and `platform_email` reads `fail`. `*` beside other entries allows
everything. Reserved test domains are never mailed, whatever the list holds,
and tenant mail is never read against the list.

Staging's value, set on the staging Worker only (ADR 0037). The
real addresses are typed only into its secret, never into a file, a page,
a commit or a chat:
```
<send-test-local>@<send-test-domain>,<test-mailbox-local>@<test-mailbox-domain>,<test-mailbox-local>+p0029h-welcome@<test-mailbox-domain>,<test-mailbox-local>+g1-alert@<test-mailbox-domain>
```
| Entry | Whom it serves |
|---|---|
| `<send-test-local>@<send-test-domain>` | "Send test" on `/super/email`: the test goes to the address of the platform-owner account that presses the button on staging. Not needed when that account uses the test mailbox's address |
| `<test-mailbox-local>@<test-mailbox-domain>` | the test mailbox's own address; nothing automated mails it, it is there for manual checks |
| `<test-mailbox-local>+p0029h-welcome@<test-mailbox-domain>` | the platform leg of the setup-link proof (point 6): an administrator added on the console at this alias, whose welcome and link are then checked in the mailbox. It carries the prefix of `scripts/check-auth-setup-link-proofs.mjs`, whose first step removes any account left at that prefix; that script does not run this leg yet |
| `<test-mailbox-local>+g1-alert@<test-mailbox-domain>` | gate G1 (b): the single administrator, in the gate's test organisation, who receives a real SMTP alert. The person running the gate removes that account afterwards, since no automatic cleanup touches the mailbox's domain |

Nobody else on staging receives platform mail: their codes, links and alerts
are logged as `suppressed` with `not_allowed`, and they use their password to
sign in. Only the owner adds a name to the list, one address per entry.
Setting it: on the staging Worker, `wrangler secret put
PLATFORM_EMAIL_ALLOW_DOMAINS` takes effect immediately. Cloud Run staging
is retired (ADR 0037): no secret is added there, and the staging
Worker is the only staging deployment that reads this list.
Then "Send test". Code from before ADR 0029 pull request B
reads an address entry as a domain that matches nobody: with only address
entries it sends no platform mail at all, and "Send test" reads not sent there
until that pull request's code is deployed.

**Rotation:** set `PLATFORM_SMTP_PASSWORD` again (Workers: `wrangler secret
put`), then "Send test".

**Dead app password** (`platform_email` `fail` with the newest row `auth`;
console banner): Google withdraws an app password when the account's password
changes or two-step verification is reset. Sign in to the mailbox, create a new
app password, rotate as above, send the test; the delivered test clears the
check. `quota`: the provider's daily cap is reached; it clears by itself
within 24 hours; lower the traffic or raise the cap, and keep the ceiling at
three quarters of the cap. `timeout` once is `warn`: the mail may still have
arrived (the app waits 15 s for one send, in both systems; `send-smtp` keeps
trying for up to 25 s).

**Limits** (ADR 0029 section G; checked before every send, and a limit that
cannot be read sends nothing): 5 an hour and 10 a day for every account and
kind, a platform owner's own included (the test counts only the sends that
reached the mail server); 50 codes and links a day for one
organisation's administrators (`PLATFORM_EMAIL_ORG_DAILY_LIMIT`; alerts and
welcomes are outside it); the daily ceiling for all platform mail. A platform
owner's own code, link and test are exempt from the organisation's share and
the ceiling. Each platform owner account can send up to 30 messages a day past
the ceiling (ten codes, ten links, ten tests). The ten tests are counted one
at a time: send one test and wait for its answer before the next. Keep the
ceilings of the environments that share the mailbox, plus 30 for each
platform owner account,
under the mailbox's daily cap. Nothing is ever sent to a reserved test domain
(`.test`, `.example`, `.invalid`, `.localhost`, `example.com/.net/.org`), and
nothing at all while the allow-list is unset.

**Retention:** rows are kept 90 days. Monthly, in the SQL editor with the role
selector on postgres:
```sql
delete from public.platform_email_log where sent_at < now() - interval '90 days';
```

**Retention of setup links** (`public.account_setup_links`, migration 0117; the
LMS's own "set your password" links). Monthly too, in the same place, with this
statement and no other:
```sql
delete from public.account_setup_links l
 where l.created_at < now() - interval '90 days'
   and exists (
     select 1 from public.account_setup_links n
      where n.user_id = l.user_id
        and n.organization_id = l.organization_id
        and (n.created_at, n.id) > (l.created_at, l.id));
```
It removes a row older than 90 days only when the same account holds a newer
row for the same organisation. So the **newest row of each account in each
organisation is kept**, at any age and in any state, until the account or the
organisation is deleted: "Send setup link" is offered only where such a row
exists, and what held a link back (a paused organisation, a mailbox not yet
ready, a person added as inactive) can last longer than 90 days. Of two rows
with the same time, the one with the higher id counts as the newer. **Never use
the short form** that deletes every row older than 90 days with no other
condition: it would take that action away from a person who has not set a
password yet (they would then need "Forgot password?"). A kept row holds ids,
times and the hash of a link that expired long ago; no link outlives 7 days, so
it opens nothing. The statement is word for word the one in the header of
`supabase/migrations/0117_account_setup_links.sql`, and a unit case holds the
two equal (`tests/unit/setup-link.test.ts`). On a database without 0117 there is
nothing to clear.

**Last resort** for a locked-out platform owner or administrator (the sender
or its log down, or the account's hourly limit reached): the
owner sets a temporary password for the account in the hosted auth dashboard.
It stays the last resort after ADR 0029 pull request B; a learner asks their
administrator, who asks the platform owner.

#### 6.3b A tenant's SMTP state and daily limit (ADR 0029 sections C, E and G; rule FP4; migration 0114)

**The reading.** Each organisation has one: `not_configured` (host, port or
From missing, or the organisation deleted), `configured` (complete, nothing
sent yet), `healthy` (the newest test or send was delivered) or `failing`. Its
administrators see it on Settings → SMTP (with the last error class, "Send
test" and "Sent in the last 24 hours: n of the limit of m"), in the banner of
the admin pages and as the critical `tenant-smtp` item of the Attention
Center. The platform owner sees every organisation on `/super/email` →
"Organisations' email"; ops see the counts in `email_checks.tenant_smtp`.
- **To `failing`:** a failed Settings test, at once; a real send that fails
  with the class `auth` or `quota`, at once; `timeout`, `unreachable` or
  `unknown` only after three different people in a row with no delivery
  between. A `rejected` send (one recipient's server refused it) changes
  nothing. A delivered test or send clears it. A Settings save that changes an
  SMTP field sends the test to the saving administrator in the same request.
- **While an organisation is not ready** (`failing`, `not_configured`, or at
  its daily limit): its learners' reset codes and sign-in links are not
  attempted, and its sign-in page answers "Email could not be sent. Please
  contact your LMS Administrator." For each account and kind, only the first
  such request in a 24-hour window leaves a `failed` row (error `smtp_not_ready`,
  or `daily_limit`). A code or link that is attempted first writes its claim, a
  `queued` row with the error `claim`: it queues nothing, holds no credential
  and never counts as sent. What happens to its other mail depends on why it is not
  ready:
  - `failing`: the other mail is still tried, and the first send acts as the
    probe. In one request or cron run the organisation gets one probe; once a
    run's sends flip it, the rest are not attempted and are recorded as not
    sent.
  - `not_configured`: nothing can be tried, because the settings are not
    complete.
  - at its daily limit: nothing at all is attempted through its SMTP and there
    is no probe, whatever its reading; routine mail had already stopped short
    of the limit (see "The daily limit" below).
- **The alert.** `tenant_smtp_alert` goes by the platform sender to at most
  five of the organisation's active administrators. Three things raise it: the
  reading turning `failing` (no more than once per 6 hours); a learner's mail
  held back while the organisation was not ready (no more than once per 24
  hours); and routine mail halting at the daily limit. Requests only flag the alert as due; it is
  the hourly `journey-nudges` call that mails it, one alert per call at most. Staging has no
  schedule: there it goes only with `node scripts/staging-cron-post.mjs
  journey-nudges --once` (ADR 0037: only with `--once` on the Worker). A deleted organisation is never alerted.
- **The alert with Journeys off** (ADR 0033, note of 2026-12-02). Where
  `PRODUCT_JOURNEYS` is not set (production in the pilot), the hourly
  `journey-nudges` call does this alert step and nothing else. Its answer then
  carries `alert` (1 when it claimed an alert and started its mails) and every
  reminder count 0. A 500 from it means the alert step itself failed; the next
  hourly call is the retry.

**The daily limit.** Counted over the last 24 hours (no midnight) from the
organisation's `sent` rows in `notification_log`, test sends included.
- **Where it is set:** by a platform owner on `/super/email`, column "Daily
  limit": type the number and press Save, or press "Use the default" to go
  back to the default; an empty or unreadable box is refused, never saved as
  the default. Each change writes a `platform_audit_log` row. Tenant administrators
  see it and cannot change it. Where none is set: `TENANT_EMAIL_DEFAULT_DAILY_LIMIT`
  if the environment sets it, else **375**. The production tenant's is
  **1,500**: the owner enters it on `/super/email` after the release that
  carries this code is live, then checks the organisation's SMTP tab shows it.
- **The reserve:** one tenth of the limit (rounded up, never under 25) stays
  free for mail someone is actively expecting: reset codes, sign-in links,
  welcome mail, setup links and the Settings test. Everything routine (reminders,
  nudges, broadcasts, and the assignment, update, completion, ticket and
  attempt-request messages) halts once the limit minus that reserve is reached: 1,350 of 1,500, 337 of 375. From eight
  tenths the Attention Center item warns; when routine mail stops it is
  critical and one alert is due. A limit of 25 or less is all reserve:
  routine mail never goes at it. The route accepts it (1 to 100,000), the
  form says so when it is saved, and the console, the banner, the Attention
  Center item and the SMTP tab read "routine mail off at this limit", a
  warning, not a stop for today. At the limit nothing more is attempted
  through that SMTP until earlier mail is 24 hours old, and the organisation
  reads not ready. The platform mailbox is never used instead.
- An administrator's own send reports `not_sent` with the class `daily_limit`;
  it is not an SMTP failure and does not move the reading. A reminder job that
  stops for it says how many it left (`left_daily_limit`) and sends them later.
- A `quota` refusal from the tenant's own provider before the limit is reached
  means the mailbox allows less than assumed: lower the limit to 75% of what it
  really allows.
- **One mailbox, one environment.** No staging organisation is ever given a
  production mailbox.

**Before and after the 0114 and 0117 sitting.** Staging has both files;
production has them since its own sitting of 2026-12-21, ahead of the tag that carries pull
request B's code (`docs/MIGRATIONS.md`). The code also runs on a database
without them (a deploy ahead of the sitting, or after a reverse):
- *Without 0114:* no reading is stored and no alert is marked; every
  organisation with complete settings is treated as ready; no daily limit is
  applied (the send is attempted and an error class logged); no code or link
  job is counted. `tenant_smtp` and `mail_jobs` read `unknown` and the overall
  status does not move. `/super/email` shows one line naming migration 0114 in
  place of the organisations and their numbers, and a limit cannot be set (the
  route answers with the same line). A reminder job's run is clean and its
  details say "This database has no migration 0114 yet …".
- *Without 0117:* the console refuses to add a new account with no password,
  before any account is made, with a message that names the migration; an
  account that already exists is added as before; "Send setup link again" is
  refused the same way; and every setup link reads as not usable. A reset or a
  password change still succeeds.
- *With both:* everything in §6.3a and §6.3b as written. On staging, where both
  are pasted, a fallback taken is a fault: a reminder job's details showing
  `no_0114`, or `tenant_smtp` and `mail_jobs` reading `unknown`, mean a call
  reached the database by a wrong name; send it to the architect.

#### 6.3c The tenant mail waiting list (migration 0118; `lib/notifications/outbox.ts`)

**What it is.** Mail to many people is put on a list, `mail_outbox` (deny-all,
service role only), and sent a few at a time, only through the organisation's
own SMTP, by the same run as any tenant mail: the reading, the pauses, the
daily limit and the alert of §6.3b all hold as written there.
- **On the list:** the mail of assigning or unassigning a course or a learning
  path, the course update notice, an administrator's broadcast, completion
  mail (a course's and a finished path's), and the mail to administrators
  from a learner's ticket or attempt request.
- **Not on the list, and read as before:** reminders, journey reminders (the
  journey nudges and their escalations), a manager's nudge to their team, and
  decision mail (the answer to a learner's attempt request, alone or in bulk,
  and the notices of a forced restart). They are sent exactly as before this
  list: what one request cannot send is reported, a reminder or nudge not
  sent shows in `mail_crons` and in the reminders job's `left`, and an
  action's answer counts who was not emailed. Reset codes, sign-in links,
  welcome mail and setup links are never on the list.
- **How it is sent.** An action that emails many people queues its mail and
  sends one claim of up to four itself; the mail to administrators and
  completion mail are only queued. The administrator's page then sends the
  rest a few at a time while it is open (`POST /api/notifications/outbox/drain`,
  the caller's own organisation only; Settings → SMTP has "Send waiting email
  now"), and the scheduled call `/api/cron/mail-drain` serves every
  organisation, oldest mail first, once its schedule is added (below). The
  scheduled call holds an organisation that is not ready for 30 minutes, so
  the next one is served; the page never holds.
- **Each mail at most once.** A claim holds its rows for 5 minutes. A claim
  never finished in that time ends `unconfirmed` (error `queue_unconfirmed`)
  and is never sent again, because it may have left. A mail still waiting 24
  hours after it was queued ends `expired` (error `queue_expired`), unsent.
  Each writes one `failed` row in `notification_log`. When a row ends its
  address and its text are emptied; its `notification_log` row holds the
  address, as for any mail.
- **Mail the list did not take.** When the insert that queues mail does not
  succeed, the action's answer counts those mails as not emailed. Where no
  administrator reads the answer (completion mail, and the mail to
  administrators from a learner's request), each such mail also gets one
  `failed` row in `notification_log` with the error `queue_unwritable`, so
  it shows with the organisation's other unsent mail. After the platform's
  limit on calls no row can be written; the log line below is then its only
  record.
- **A row this build cannot read.** A waiting row whose event this build
  does not know ends `cancelled` with the code `unreadable`, unsent, with one
  `failed` row whose error is `queue_unreadable`. It means a newer build
  queued it: send the row's id to the architect.

**Reading it.**
- `email_checks.mail_queue` (with the secret only, never under `checks`, so
  the unauthenticated status never moves for it): across organisations
  `organisations_waiting`, `waiting`, `sending`, `on_hold`,
  `oldest_waiting_min`, and
  over 24 hours `failed_24h`, `unconfirmed_24h`, `expired_24h` and
  `cancelled_24h`. It reads `warn` when the oldest waiting mail, on hold or
  not, is older than 60 minutes, or when any mail expired or ended
  `unconfirmed` in 24 hours; `unknown` when the read failed, or with
  `no_0118: true` when the database has no 0118; never `fail`. The `email`
  check leaves out `queue_expired` rows (never tried) and counts
  `queue_unconfirmed` ones.
- `/super/email` → "Waiting list": each organisation with mail waiting or not
  sent: waiting, on hold until, oldest waiting, not sent in 24 hours. No
  address.
- An organisation's Settings → SMTP → "Waiting email": waiting to be sent, on
  hold until, and not sent in the last 24 hours (with those not confirmed,
  which may still arrive). After an action the page shows "Waiting n: they go
  out a few at a time." and "Emailed n of m" while it sends.
- **What to do with a `warn`.** Old mail: find the organisation on
  `/super/email` → "Waiting list"; a `failing` or not configured SMTP is
  §6.3b's; at its daily limit the mail waits until earlier mail is 24 hours
  old. Expired mail was never sent: its `notification_log` rows (error
  `queue_expired`) name who was not emailed, for the organisation's
  administrator. Unconfirmed mail may have been delivered and is never sent
  again.
- **`sending`.** Rows a call has claimed and not yet ended; above 0 only for
  the seconds a call takes. `oldest_waiting_min` counts waiting rows, so a
  claim that was cut off does not age there: its rows read `sending` until
  the next claim on the database, by any organisation's drain, ends them
  `unconfirmed`, and the check then reads `warn`. With the schedule running
  that is within minutes. Where no schedule runs, a `sending` still above 0
  ten minutes later is a cut-off claim: one drain call ends it (Settings →
  SMTP → "Send waiting email now" in any organisation, or one scheduled call
  started by hand).
- **The scheduled call's `left` and `on_hold`.** They are what its last
  claim read, plus the rows it handed back after that claim without a hold.
  When a call's last act put an organisation on hold (`held` 1 or more) and
  it had no room for another claim, that organisation's waiting rows are
  still counted in `left` and not yet in `on_hold`. So a `left` above 0
  beside `held` 1 or more can be 0 in truth; the next call's numbers are
  exact. A `left` of 0 is always exact when `left_complete` is true.
- **The codes on an ended row** (`mail_outbox.error_code`): `rejected` on
  `failed`; `timeout` or `unknown` on `unconfirmed` when a send was tried;
  `queue_unconfirmed` on `unconfirmed` and `queue_expired` on `expired` when
  a claim ended a row it found past its lock or its life; `paused`,
  `not_configured`, `not_member` or `unreadable` on `cancelled`; none on
  `sent`. Words only, never a mail server's message or an address.

**The manual dispatch on production.** Until the schedule line for
`/api/cron/mail-drain` is in `.github/workflows/cron.yml`, waiting mail on
production goes only from the administrators' pages and from a manual run:
Actions → "Scheduled crons (prod)" → Run workflow, endpoint
`/api/cron/mail-drain`. The run's log prints the answer's top-level numbers
and booleans only (among them `ok`, `failed_steps`, `due`, `sent`, `failed`,
`left`, `on_hold`, `held`, `alert`, `progress` and `no_0118`); one call also
sends at most one due tenant alert. `"no_0118":true` means production has no 0118
yet: nothing waits and the code sends as before. The schedule line is added
in its own pull request, once the route is live on production and one such
call has answered 200 with `"no_0118":false` and `"left_complete":true` in
the same line. `no_0118` is learnt from a claim: a call in which no claim
answered (an alert took its room, or its own step failed) prints
`"left_complete":false`, and its `"no_0118":false` then says nothing about
the database; run the call again. On staging the call is
`node scripts/staging-cron-post.mjs mail-drain --once` (only with `--once`).

**The 30-day delete.** Rows finished more than 30 days ago are deleted by the
owner, by hand, in the SQL editor with the role on postgres; the statement is
0118's header's, word for word:

```sql
delete from public.mail_outbox where status in ('sent', 'failed', 'unconfirmed', 'expired', 'cancelled') and finished_at < now() - interval '30 days';
```

It never touches mail that waits or is being sent. A finished row holds no
address and no text by then.

**The reverse.** `ops/0118-reverse.sql` drops the three functions and the
table with every row. First run, on its own, the read-only count in its
header and save it: mail still waiting is never sent. Run it once the code
that uses the list has been rolled back, or with the owner told in plain
words that mail still waiting will not be sent. With that code still
deployed it does no harm: the code finds no list and sends as before. The
`notification_log` rows stay.

**Without 0118** (a deploy ahead of the paste, or after the reverse): no mail
waits and every action sends as it did before the list, except that an
action that would queue spends one call finding no list (so at the very
edge of a request's room one mail fewer goes in that request, reported as
not emailed); `mail_queue` reads
`unknown` with `no_0118: true`; `/super/email` shows one line naming
migration 0118; the scheduled drain answers 200 with `no_0118: true` (an
alert that is due still goes); the page's drain answers done. Once 0118 is on
an environment, any of these there means a call reached the database by a
wrong name; send it to the architect.

**Fixed log lines** (the Worker's logs; ids, codes and numbers only, never an
address or a text):
- `mail_queue_capped`: one request queued less than it was given, for size.
  It carries the organisation's id, the batch id, `queued`, `past_limit` and
  `bytes`. The mails past the limit read "not emailed" in the administrator's
  answer, with "Left: the request had no room to queue this mail.", and
  nothing of them is written. Seen again and again, an action reaches more
  people than one request can queue: send the lines to the architect.
- `mail_outbox_retry_unwritten`: mail handed back before any send could not
  be put back to waiting, after two tries of the finishing call. It carries
  the organisation's id and the count. Those rows stay `sending` until a
  later claim ends them `unconfirmed` (`queue_unconfirmed`), which
  `mail_queue` shows; they were never sent. Repeated lines mean the
  finishing call fails: check the database and send the lines to the
  architect.
- `mail_queue_unwritable`: the list did not take mail an action gave it (an
  insert did not succeed, or did not answer a row it was sent). It carries
  the organisation's id, the batch id, a code (`call_limit` for the
  platform's limit on calls, `not_returned`, or the database's error code),
  `queued` and `unwritable`. Seen once, the action's answer has already said
  how many were not emailed. Seen again and again, check the database and
  send the lines to the architect.
- `completion_mail_not_queued`: a completion mail the list did not take. It
  carries the attempt's id, a code and a count (and the organisation's id,
  `org_id`, when no attempt is behind the mail). The learner's result is
  stored all the same, and the mail is not tried again. The codes:
  `queue_unwritable` as above; `left` for mail past one request's room;
  `thrown` for an error of our own (send the line to the architect); and
  `address_unreadable`: the learner's address could not be read, so nobody
  of that read was mailed. The skip is then also on record under the site
  `completion-notices`, as for every sender that could not read its
  recipients (`mail_recipients_unreadable`). Seen again and again, check the
  database.
- `learning_activity_failed`: the completion writer (the database function
  `record_learning_activity`, migration 0107) gave no usable answer for a
  stored result. It carries the attempt's id and a code. The learner's
  result is stored. The request that stored it calls the writer once more,
  so one line alone means that the second call answered: points, credit,
  completion and webhook followed. Only the completion mail can be missing
  then: it is not sent when the first call did its work and only its answer
  was lost. Two lines of one attempt together mean that both calls failed,
  and in that request nothing followed. The attempt's next save calls the
  writer again; when no save follows, the completion sweep repairs the
  points, the credit and the completion. The completion mail goes with that
  next save only if nobody has claimed it yet. A call that did its work and
  lost only its answer has claimed it, and so has the sweep: that mail is
  then never sent. To tell the two apart, look in `completion_notices` for
  the learner's row of the course, path or journey enrolment
  (`product_kind`, `instance_id`):
  - no row: nothing is claimed, and the next save that completes it sends
    the mail;
  - a row with `origin` `learner` and an empty `sent_at`, claimed at about
    the time of the lines: the mail is lost, unless it is still waiting
    (`mail_outbox` has a `pending` or `sending` row whose `dedupe_key` is
    `notice:` and the notice's id) or was tried and failed
    (`notification_log` has the row). Do not delete the notice to force a
    mail; tell the learner by hand if it matters.
  The webhook is another matter:
  - the first message goes later, from the webhook's own sweep, but not for
    a SCORM course completed before `SCORM_LATCH_FROM`
    (`lib/integrations/webhook-hold.ts`), which that sweep leaves out;
  - the second message, of a pass stored after a message that said
    not passed, is never sent, and the result note (`LMS.OfficialResult`) of
    that change is not written. The external system then keeps "not passed"
    for a passed attempt; the LMS itself, and the learner-summary answer it
    can ask for, are right. If the organisation has a webhook address, send
    the two lines to the architect.
  The webhook's sweep (the cron route) calls the writer too, once for a row:
  its one line means that the row waits for the next run. The codes:
  `PGRST202` means the database has no 0107 (paste the migration; every
  completion is affected until then);
  `unreadable` means the answer is not in the shape this build knows, so the
  build and the migration do not match: send it to the architect;
  `unknown` and `thrown` mean the call got no answer; any other is the
  database's error code. Repeated lines: check the database.
- `completion_notice_unstamped`: a completion mail was sent, and its notice
  could not be marked as sent. It carries the notice's id and a code. The
  learner has the mail and gets no second one; only `sent_at` stays empty in
  `completion_notices`. It can come only where mail is sent without the list
  (a database without 0118). Nothing to do unless it repeats.
- `completion_step_failed`: the mail or the webhook step after a SCORM save
  stopped on an error of our own. It carries the attempt's id, the step and
  the error's name. The result is stored and the other step still ran. Send
  the line to the architect.
- `after_batch_step_failed`: the same after an xAPI batch, for the `mail`, the
  `webhook` or the `mirror` step (the copy for the tenant's external LRS). It
  carries the attempt's id and the step, and no error name. The statements and
  the result are stored and the other steps still ran. Send the line to the
  architect.
- `mail_outbox_claim_failed`: a claim did not answer. It carries the
  organisation's id when the call named one, and the database's error code.
  The call stops and nothing was claimed.
- `mail_outbox_finish_failed`: a finishing call did not answer. It carries
  the organisation's id and the database's error code. The call stops; its
  rows stay `sending` and end `unconfirmed` at the next claim.

#### 6.3d The mail function's key check (`supabase/functions/send-smtp/index.ts`)

**What it accepts.** The bearer must be a current secret key of the same
Supabase project: any key in the `SUPABASE_SECRET_KEYS` dictionary the platform
gives the function, or the value of `SUPABASE_SERVICE_ROLE_KEY`. The LMS sends
the key it holds as its own `SUPABASE_SERVICE_ROLE_KEY`. No such key set on the
function: HTTP 500. Any other bearer: HTTP 401.

**Deploy** from the Supabase dashboard (Edge Functions, `send-smtp`), with the
repository's file, never from the command line. JWT verification is OFF: look
before and after each deploy, because the function checks the key itself.

**After a new secret key is created**, redeploy the function, send a test mail
and read the log line (Edge Functions, `send-smtp`, Logs). The new key's name
must be in `names=[...]` before anything is switched to that key.

```
[send-smtp] auth ok slot=<slot> dict=<state> names=[...] service_var=<type> in_dict=<true|false>
[send-smtp] auth refused presented=<type>,len=<n> dict=<state> names=[...] service_var=<type> in_dict=<true|false> held=<n>
```

- `slot`: what matched. `key:<name>` is a key of the dictionary;
  `service-var` is the service variable, when its value is not in the
  dictionary.
- `dict`: `ok` (at least one usable key), `empty`, `unreadable` or
  `absent`. `names`: the usable keys. A name that is not a short
  lower-case label (at most 24 of `a-z 0-9 _ -`, a letter first) is printed as
  `name#<position>`, because it could be key text; key names are plain labels.
- `service_var`: the type of the variable's value (`jwt`, `secret`, `other`)
  or `absent`. `in_dict`: whether that value is in the dictionary too.
- `held`: refused requests whose line was held back. One running copy of the
  function writes at most one refused line per 10 seconds.
- The lines hold names, types and lengths, never a key.

### 6.4 RLS audit FAILED (P2, security)
- Usually a **new org-scoped table with RLS on and zero policies** — the audit can't certify isolation (not necessarily a leak: policy-less = deny-all). Fix: migration adding `for select using (is_org_admin(organization_id))`-style policies; apply to staging (audit runs against staging live) then prod. *(Lived: 0044 → fixed by 0045.)*
- A **runtime leak** (cross-tenant rows visible) is a real P1: pull the offending policy immediately, then root-cause.
- Never "fix" advisor WARNs by revoking EXECUTE on `is_org_member`/`is_org_admin`/`is_platform_owner` — every RLS policy calls them; the app dies instantly.

### 6.5 LRS forwarding backlog / dead letters (P2/P3)
1. Health `lrs_outbox.detail` → which org? `select organization_id, status, count(*) from lrs_forward_outbox group by 1,2`.
2. `last_error` tells the class: 5xx/network = tenant LRS down (retries handle it; backlog drains itself); 401/403 = tenant rotated LRS creds → ask tenant admin to update Settings → External LRS (connection test button); dead letters = exhausted retries → after fixing the cause, reset with `update ... set status='failed', attempts=0, next_attempt_at=now() where status='dead' and organization_id=...` (service role; get approval).
3. Force a drain anytime: `POST /api/cron/lrs-forward` with `x-cron-secret`.
4. Health `warn` with `lrs-forward`'s heartbeat `last_status` `error` (job state `last-run-errored`; a stale heartbeat shows `stale` instead) → the drainer's preview check or its park write failed. `last_detail.reason` names which and counts rows (`preview check failed: held N`, `park write failed: N of M not parked`); the error text is in `previewCheckError` or `parkError`. The held or unparked rows stay due and are checked again on the next run; none is posted. The next clean run clears the warn. If it persists, the `course_attempts` read or the outbox update is failing: check the DB. ADR 0024, note of 2026-11-15.
5. Ingestion is fail-isolated from forwarding by design — internal LRS keeps recording even when forwarding is broken; learner data is never at risk from a tenant's LRS outage.

### 6.6 Reports stale / matview refresh failing (P3)
- `refresh-report-views` heartbeat errored → usually a matview missing on that env (schema drift) or a concurrent-refresh lock. Probe `to_regclass('public.mv_course_performance')` etc.; replay canonical migrations (0031, 0035) if missing. 0031 is on 0115's never-paste list (6.7): on a database that holds 0115, paste 0115 again directly after it and run `ops/0115-after-checks.sql`. *(Lived: prod had 0035 but not 0031; refresh errored nightly.)*
- **`Cron /api/cron/refresh-report-views returned 500`** → at least one step of the nightly refresh failed, and on prod the overall status reads `warn` until the next clean run. The top-level `error` in the heartbeat's `last_detail` names it. `<view>: <error>` → that view keeps the rows of the night before, and every view without an error is refreshed. `not run: …` → the step waits for another one that failed: fix that one. `report_refresh_log: …` → the views are refreshed and only the run log was not written. `refresh: answered an unexpected shape` → the refresh function answered no entries: check that the database has the function of migration 0035 or later. Repair the cause, then POST the route once by hand (Actions → "Scheduled crons (prod)" → Run workflow → `/api/cron/refresh-report-views`). Code of before this rule answered 200 with the error only in its entry, so an old fault can show as red for the first time on the first night after the deploy.
- **`slow` in the heartbeat's `last_detail`** (`[{step, ms}]`, on a clean run only) → a part took 1,875 ms or more, or the single call 1,500 ms or more: half of what it is held to. Nothing failed: the heartbeat stays `ok`, the job shows `slow: true` in the crons detail, and on prod the overall status reads `warn` until the next night that is not slow (read with the secret, as the watchdog and the digest do; without it the status word does not show slowness). If it is there night after night, tell the architect before the step reaches its limit.
- **By hand, in the SQL editor:** never refresh `mv_product_dashboard` or `mv_journey_enrollment_status` alone. Both read `mv_journey_progress`, so alone they put a new time on old journey rows. Run their whole part: `select public.refresh_report_views_part(4);`. A part called by hand runs no completion sweep; the sweep has its own call (§6.10). Part 4 also stores the Overview's daily counts for the current UTC day, once: called before the 03:30 UTC run, that night's run keeps the earlier counts for the day and cannot replace them. If it can wait, run it after 03:30 UTC.
- **Staging's own night does not use this route:** its database refreshes from its own scheduler, so no heartbeat and no health status there shows a view's error. Read it in the run log, `select refreshed_at, view_name, duration_ms, error from public.report_refresh_log where error is not null order by refreshed_at desc limit 20;` (from 0109), or call the route once by hand.
- From migration 0109 the route refreshes in four calls and its body has `parts`: `{part, ms, error}` for each. **Red with `refresh part N: …`** → that part changed nothing, its views keep the rows of the night before, and the other parts ran; `57014` is the Data API's statement limit (8 s). The next good night repairs the views; a day missed by part 4 stays missing from the Overview's daily counts. **Red with `refresh parts not visible`** → 0109 is applied but the Data API cannot see the part function: run `notify pgrst, 'reload schema';`, check its grant (`service_role` execute), then POST the route once by hand.

### 6.7 Schema drift staging↔prod (P3, release-blocking)
- Before every prod release: run `to_regclass()`/`to_regprocedure()` probes for objects the release's code reads. Any NULL on prod = apply the missing canonical migrations first (they're idempotent), **then** tag.
- Write new hand-applied DDL drift-safe so partial states no-op instead of aborting.
- **Membership rule (ADR 0030, migration 0115).** Idempotent is not the same as safe to paste again: After 0115, none of 0001, 0002, 0006, 0010, 0019, 0026, 0027, 0030, 0031, 0055 and 0056 is pasted again on that database. If one is pasted, 0115 is pasted again directly after it, in the same sitting, and its after-checks are read. Where 0110 is applied and the file was 0027, 0110 follows 0115. A paste of 0105, 0106, 0107, 0108 or 0112 needs nothing from 0115. The after-checks of 0115 are also kept as a read-only block that can be run alone (`ops/0115-after-checks.sql`); it is run after every sitting that pastes a migration, whatever its number. A failed after-check names the helper or policy that lost the rule; paste 0115 again, then run the after-checks again.
- **Hand-made databases (ADR 0030, note of 2026-11-18).** A database set up by hand before the repository's migrations can carry other policy names. 0115's before-check marks two closed lists: `RENAMES` (the aliases "members_view_their_orgs" on `organizations` and "View own membership" on `organization_members`; the paste gives them the repository's names, and nobody's access changes by that) and `DROPS` (only "admins_view_org_enrollments" on `public.enrollments`, a table outside the repository; the paste removes that one policy and its `B11` row keeps its whole text). Both rows go to the owner before every paste. Anything off the lists still reads `REFUSES` or `UNEXPECTED`: no paste, back to the architect; a list is widened only by a dated note under ADR 0030 with its rehearsal, never at the SQL editor. Row security off on `public.enrollments` is a finding of its own for the owner (the before-check's `B12` row reads `LIST` and prints the table's select, insert, update and delete grants for `anon` and `authenticated` and its other permissive policies by name); it does not hold the paste. The reverse renames nothing back and never restores the removed policy; after it, only the `B11` row of "members_view_their_orgs" is run; that of "View own membership" is printed in parts, not as a statement, and is never written back.

### 6.8 Bad deploy / rollback (P1 path)
- Prod deploys are tag-driven: **rollback = run the production deploy on the previous good tag** (Actions → **Deploy to production** → **Run workflow**, with the tag `vX.Y.(Z-1)` as the ref; not "Re-run" of an old run).
- **Never a Cloudflare version rollback** (the dashboard's Rollback or `wrangler rollback`): after any change of a Worker secret, treat an older Worker version as holding the older secret values.
- DB migrations don't auto-rollback — that's why DDL ships **before** the tag (expand-contract): new code must tolerate old schema for one release.
- After rollback: watchdog should flip the incident to recovered within 10 min; then diagnose on staging.

### 6.9 Suspicious activity / security event (P1/P2)
- Evidence: Supabase auth logs (mass failed logins), `platform_audit_log`, unexpected `platform_owners`/`organization_members` role grants, advisor regressions.
- Contain: suspend the tenant (billing_status) or disable the credential; rotate exposed keys (service role key = full bypass — treat leak as P1); then investigate.
- Never delete evidence; snapshot first (backup, §8).

### 6.10 Completion sweep red or backlogged (P2/P3; from 0107 and 0112)
The completion sweep is the only retry of the fail-closed completion writer (points, path and journey credits, completion claims). From migration 0112 (ADR 0024, note of 2026-11-16) both refresh routes drain it first, in calls of their own (`lib/ops/completion-sweep.ts`), and each refresh function also sweeps for at most 1.5 s.
- **Read `completion_sweep_drain`** in the body and the heartbeat `last_detail` of `gamification-refresh` (up to 4 calls a run) and `refresh-report-views` (up to 8): `{calls, candidates, handled, failed, stalled, stopped, ms}`, counts only (no ids). `stopped`: `done` the queue ended; `busy` another sweeper held the key (the other route, staging's nightly refresh or staging job) — normal; `time` or `limit` the run used all its calls with rows left — the next run continues; `stalled` two calls in a row handled 0 rows and failed some; `error` a call failed (the message is in the top-level `error`); `absent` the database has no 0112 (PGRST202) — normal on production until the 0112 paste. The refresh entry `completion_sweep` (last in the answer) has its own `sweep` with the same `stopped` word.
- **Red with `completion_sweep: stalled (N failed, 0 handled, 2 calls)`** → failing rows fill the head of the queue (it is oldest first) and nothing behind them is reached. See which rows and why in the SQL editor (role postgres): `select public.sweep_completion_side_effects_timed(5, 5000);` — its `errors` hold up to five `{attempt_id, sqlstate}`. `55P03` = a lock wait past the sweep's 1 s `lock_timeout` (something holds those rows; find it in `pg_stat_activity`); any other code = a writer fault on those rows (escalate; never edit attempt rows by hand). One stalled call alone never reads red.
- **Red with `completion_sweep: drain function not visible`** → 0112 is applied but the Data API cannot see `sweep_completion_side_effects_timed`: run `notify pgrst, 'reload schema';` and check its grant (`service_role` execute). Then POST the route once by hand.
- **Red with `completion_sweep: <57014 or another error>`** → a drain call or the refresh's own sweep failed. With the box a 57014 means a single row ran past the statement timeout; read the role's timeout (`select rolname, rolconfig from pg_roles where rolname in ('authenticator', 'service_role', 'postgres');`) and the queue's head as above.
- **Drain by hand** (SQL editor, role postgres; service role through PostgREST works the same): read `select public.completion_sweep_backlog();` (`{candidates, oldest_at}`), then run `select public.sweep_completion_side_effects_timed(200, 5000);` once per execution — each run is its own statement and commit — until it answers `stopped` `done`; read the backlog again. `busy` → another sweeper is running: wait a few seconds and run it again. Rows in `failed` stay in the queue and are retried by every later call. Keep one call per execution: a statement-timeout cancel rolls back everything its execution did, so a batch of calls in one execution could lose them all.
- **Staging only**: if the owner scheduled the staging job of the ADR 0024 note of 2026-11-16 (D-S3), `select jobname, schedule, command from cron.job;` shows `completion-sweep` every 15 minutes; `select cron.unschedule('completion-sweep');` removes it (do so before `ops/0112-reverse.sql` or `ops/0107-reverse.sql`, in the same sitting: both drop the function the job calls, and every later run would fail with 42883).

### Adding an existing account to an organisation
- An organisation's administrators, its invitations and its CRM key add new accounts and existing members of that organisation. Any other existing account is added by the platform owner, from the organisation page in the console, with a reason.
- Before the add, confirm with the person that they should belong to this organisation; for an account in another organisation, also with an administrator of each organisation; for an account in none, also with the organisation that asks.
- After a console add of an existing account: (1) add the person as Member first, whatever role was agreed; (2) the person sets a new password with Forgot password on the sign-in page, signs in, and signs out; (3) one hour after that sign-out, raise the role if a higher one was agreed. Until step 2 is done, treat the person as not yet added.
- No existing account is given a second organisation on production; a request for one goes to the architect.
- A new organisation's first administrator who already has an account: create the organisation without admin_email, then add the person from the console with a reason.

---

## 7. Safe-actions policy (AI autonomy boundaries)

**Autonomous (no approval):** read-only queries via service role; hitting health/cron
endpoints with the secret; re-running failed workflows; opening/commenting/closing
`ops-*` issues; drafting PRs (code, migrations, docs); running the lifecycle suite
against **staging**; creating qa-prefixed test data on **staging** (clean up after).

**Requires human approval:** any DML/DDL on **prod**; resetting dead letters;
deleting/suspending tenants or users; rotating secrets; tagging releases;
changing billing/plans; anything irreversible or tenant-visible.

**Forbidden:** test/seed data on prod; force-push; disabling security gates
(rls-audit, advisor fixes); revoking EXECUTE on the RLS helper functions;
committing secrets.

---

## 8. Backups & DR

- Supabase dashboard backups per project (free tier: none automated on nano —
  see §9). Manual: Dashboard → Database → Backups before risky changes.
- Prod dumps contain PII → **never** commit (gitignored); local copies temporary.
- DR truth: code = git tags; schema = `supabase/migrations/*` (canonical, idempotent);
  data = Supabase backups. Restore order: project → migrations replay → tag deploy.
- Weekly review verifies: latest backup exists and is recent (dashboard check).
- Course files: nightly copy to an Object-Locked B2 bucket. It compares sizes only, so a change that keeps the size shows only in a drill naming that folder. To prove a download from it byte for byte, run **Nightly content backup** by hand with `restore_drill` (`docs/CONTENT_STORAGE.md`, "Backup and rollback").

## 9. Scale readiness — 25,000 users (pre-launch gate)

Current reality: prod Supabase is **FREE tier on t4g.nano (60 direct connections)**
and the worker runs on **workers.dev**. That does not survive 25k users. Before
go-live:

| Item | Why | Target |
|---|---|---|
| Supabase → Pro + compute upgrade | nano's conns/CPU die under classroom-start spikes; free tier pauses + no PITR | Pro, ≥ small/medium compute, PITR on, **pooled connections (Supavisor port 6543)** |
| Workers paid plan + custom domain | workers.dev is rate-limited/unbranded; move to owned domain + CF proxy. The free plan gives one request 50 outbound calls and 10 ms of CPU, on staging and production alike | Paid plan **on hold** (owner, 2026-11-18): the pilot is run on the free plan, with no dependency on an upgrade; it is looked at again on any sign of §5 item 9. The custom domain: ADR 0031 |
| Email: every tenant on its own SMTP, under a daily limit | a mailbox's provider caps its daily sends (a Google Workspace mailbox about 2,000, a personal one about 500); one large tenant's reminders could pass that | each tenant sends through its own SMTP only, under its daily limit (production tenant 1,500; §6.3b); platform mail through the platform mailbox, 375 a day (§6.3a); no fallback. Watch `email.sent_24h` and, with the secret, `email_checks.tenant_smtp` |
| Load test the hot paths | login burst, SCORM commit storms (every learner every few seconds), report pages | k6/artillery vs staging at 2× expected peak before launch |
| Observability upgrades | 10-min probe is MTTR-bounded; JS errors invisible | Cloudflare Workers analytics review, Supabase log drain, Sentry (optional but recommended) |
| Storage growth | packages × versions accumulate (size_bytes tracked per version) | monitor via tenant_usage; prune superseded versions policy |

## 10. Communication contract

- **Real-time:** `ops-incident` issues (watch the repo → email/mobile push).
- **Daily:** digest comment (01:30 UTC / 07:00 IST) + AI daily review findings.
- **Weekly:** AI weekly summary (trends, capacity, top recommendations).
- **Release:** drift probe + lifecycle suite green + advisor clean = go.
- Alert style: what broke → evidence → blast radius → action taken/proposed →
  approval needed. No alert without a next step.
