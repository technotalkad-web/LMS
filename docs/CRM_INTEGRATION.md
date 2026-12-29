# CRM / In-House Application Integration Guide

The LMS is designed to run as the **invisible learning engine behind your own
application** — a CRM, HR portal, or any internal tool. Employees never see a
second login screen or learn a second URL: your app is the front door, the LMS
does the learning. This document is the complete contract for the team
building the other half.

All endpoints live under `/api/integrations/*` on the LMS host
(production: `https://my-lms-prod.mentora.workers.dev`), authenticate with an
**org-scoped API key**, and are verified end-to-end by an automated
31-check harness on every change.

---

## 1. Architecture: front door, not iframe

**Pattern:** your app renders the learning UI natively (cards in your own
style, fed by the summary API) and hands the browser to the LMS only for the
actual learning moment, via a one-time signed link. The LMS renders
chrome-less ("embedded mode") with a single **Back to CRM** button, then
returns. Results flow back through a signed webhook.

**Why not an iframe:** modern browsers partition third-party cookies, so an
LMS session inside your app's iframe breaks randomly (Safari first), and a
SCORM player nested two iframes deep is fragile. The redirect-with-auto-login
pattern is what enterprise suites use: it *feels* like one app and works on
every browser and mobile WebView, because the LMS is always a top-level
navigation.

```
CRM backend ──PUT /employees──────────▶ LMS   (joiners / transfers / leavers)
CRM backend ──GET /learner-summary───▶ LMS   (data for your Learning cards)
CRM backend ──POST /sso-link─────────▶ LMS   (returns one-time login_url)
Browser     ──redirect to login_url──▶ LMS   (signed in, embedded, Back-to-CRM)
LMS         ──POST webhook (HMAC)────▶ CRM   (course completed → employee record)
```

## 2. Features & benefits

| Feature | What it does | Benefit |
| --- | --- | --- |
| **API keys** | Org-scoped machine credentials (`ambk_…`), sha256-stored, shown once, revocable, usage-stamped | No shared passwords, no service-role exposure; one click kills a leaked key |
| **SSO handoff** (`sso-link`) | One-time signed URL that lands an employee inside any module already signed in | Zero passwords, zero second app; works from CRM buttons *and* email deep links |
| **Embedded mode** | LMS hides all its own navigation behind a slim "Back to CRM" bar | The LMS reads as a screen of *your* app |
| **Learner summary** | One GET returns courses (status/score/due/overdue), path progress, journey day + behind-schedule, XP/streak | Your Learning cards render natively, always in agreement with the LMS |
| **Employee sync** | Upsert/deactivate by `employee_id`; governance-enforced; managers linked by their employee_id | CRM stays master of people — no manual CSV uploads, joiners learn on day one |
| **Completion webhook** | HMAC-signed POST the moment a course completes | Employee's CRM record updates in near-real-time, no polling |
| **Security guarantees** | Admin accounts refused for SSO *and* sync; roles can never be escalated; targets confined to the org | A compromised CRM key can never yield admin access |

## 3. Step-by-step integration

### Step 1 — Get an API key
LMS admin → **Configure → CRM & API** (Super Owner only) → *Create key*.
Copy the plaintext **once** and store it server-side in your app (secret
manager / env var). It never appears again; revoke + recreate to rotate.

Use it on every call:

```
Authorization: Bearer ambk_<hex>
```

Never ship the key to browser code. All calls below are backend-to-backend.

### Step 2 — Sync your employees

`PUT /api/integrations/employees` — upsert keyed by `employee_id`.

```json
{
  "employee_id": "AMB-1042",
  "email": "riya.sharma@ambak.com",
  "first_name": "Riya",
  "last_name": "Sharma",
  "designation": "Sales Advisor",
  "city": "Mumbai",
  "business_vertical": "Retail",
  "department": "Home Loan Sales",
  "branch": "Andheri",
  "date_of_joining": "2026-09-01",
  "line_manager_employee_id": "AMB-0007"
}
```

Rules your sync can rely on:

- **Upsert = employed.** Same call for hire, transfer, promotion, and rehire
  (it re-activates a deactivated account). Partial updates touch only the
  fields you send.
- **`DELETE /api/integrations/employees`** with `{ "employee_id": "…" }` =
  leaver. Deactivates (learning history preserved); they instantly disappear
  from summary and SSO. From their next request the person loses access to
  the organisation in the LMS, also in a browser where they are still
  signed in. A module they have open stops recording at once (its launch is
  closed), and the organisation's mail to them (reminders, assignments,
  broadcasts) stops. The answer is
  `{ "ok": true, "action": "deactivated", "employee_id": "…" }`; if the open
  launch could not be closed it also carries `"tokens_expired": false`: the
  deactivation still stands, and that launch can record until it expires on
  its own, at most 24 hours after it was opened. An upsert of the same
  `employee_id` restores access at the next request; the learner opens the
  module again and it resumes where they left off.
- **Master-data governance applies**: fields the Super Owner governs
  (designation, city, …) must use master values → `400` with the exact
  message admins see. Sync the master lists first or map values in the CRM.
  `department` (optional) must be one defined under the employee's
  `business_vertical` in Master data; `GET` echoes it back.
- **Managers by employee_id** — the explicit reporting line
  Employee → L1 → L2 → L3: `line_manager_employee_id` (L1),
  `indirect_manager_employee_id` (L2), `l3_manager_employee_id` (L3).
  Nothing is inferred: a blank L2/L3 means that manager cannot see the
  person at that level. Unresolvable references, and ones that would break
  the reporting-line rules (self-reference, cycle), come back in a
  `warnings` array and that field is skipped — the sync never fails on
  ordering. Sync managers before their reports, or run a second
  reconciliation pass. When the org requires managers (Master data toggle),
  all three are mandatory at create. `GET` echoes all three back as
  employee_ids.
- **Email is identity**: required at create, immutable via sync (change it in
  the LMS admin if ever truly needed).
- Created accounts are always **learners** with **no password** — they will
  only ever enter through your SSO handoff.
- **The sync manages learner accounts only.** An upsert answers `403`
  ("Admin accounts are not managed via the integration") for any account
  whose role in your organisation is not a learner role (a Super Owner, an
  administrator or a data analyst), whether the `employee_id` is one of
  theirs or a new `employee_id` carries their address, and whatever the
  status of their row. Nothing is changed. A `DELETE` deactivates a data
  analyst's row as it does a learner's.
- **An email that already has an LMS account** (at create, a new
  `employee_id`): the account is linked only when it is already a learner
  member of your organisation, and of no other organisation on the
  platform, and is not a platform owner's account. An
  existing member keeps their role. Any other existing account answers `409`
  with `"code": "platform_owner_must_add"`, and the platform owner adds such
  a person. If these checks cannot be read, the answer is `503` with
  "Could not check this address. Nothing was changed; try again.": nothing
  changed; retry.
- `GET /api/integrations/employees?employee_id=…` reads a record back for
  reconciliation.

### Step 3 — Render the Learning section

`GET /api/integrations/learner-summary?employee_id=AMB-1042`

```json
{
  "employee_id": "AMB-1042",
  "name": "Riya Sharma",
  "courses": [
    {
      "course_id": "…", "title": "Objection Handling",
      "status": "in_progress", "score": 82, "attempts": 2,
      "official_score": 82, "first_score": 82, "best_score": 82,
      "scored_attempts": 1, "practice_attempts": 0, "progress_pct": 45,
      "due_at": "2026-09-30T00:00:00+00:00", "overdue": false,
      "completed_at": "2026-09-12T08:20:00.000Z",
      "revision_visits": 3, "last_revision_at": "2026-09-14T09:05:00.000Z",
      "official_retake": "in_progress", "previous_official_score": null, "previous_official_status": null,
      "target": "/ambak/courses/…/launch"
    }
  ],
  "paths": [{ "name": "NHT HR", "steps_total": 3, "steps_completed": 2, "target": "/ambak/paths/…" }],
  "journeys": [{ "name": "30 Days Yoddha Journey", "day": 12, "days_total": 30, "behind_days": 1, "target": "/ambak/journey" }],
  "engagement": { "xp": 550, "streak_days": 4, "last_active": "2026-09-16" },
  "summary": { "assigned": 6, "completed": 4, "overdue": 0 }
}
```

Render these as native cards in your app. Statuses:
`not_started | in_progress | completed | passed | failed`. Every item
carries a ready-made `target` for Step 4.

**Official vs revision (ADR 0014).** Status and score follow the learner's
OFFICIAL attempt only: one official attempt per learner and module, the
first completed attempt, pass or fail. `failed` means the official attempt
was completed but not passed. Learners may revisit a completed module as
often as they like afterwards. A revision visit is review only (nothing can
be answered, retaken or restarted): it never changes `status`, `score` or
the completion webhook, and it is counted per course in `revision_visits`,
with the time of the latest visit in `last_revision_at`. `attempts` and
`last_access` (and `engagement.last_active` in learner-summary) exclude
revision visits, so a revisit never makes a learner look active.
`revision_visits` and `last_revision_at` read `null` when the visit count
could not be read in full for that poll: retry on a later poll; a number is
never guessed. `practice_attempts` is kept for compatibility: counts
completed revision rows recorded before ADR 0014; 0 for all activity after
it. A learning-path step counts as done on any official completion, or only
on a pass when the module is configured "Pass required".

An official course attempt left with assessment attempts remaining reads
`status: in_progress`, `score: null`, `progress_pct` ≤ 99, and `overdue:
true` after the due date, for as long as it lasts, and the feed cannot tell
it from an attempt closed before Results except through the statement log.

**Reset attempts (ADR 0004 step 11).** An attempt the LMS closed (the
learner confirmed a language switch, an admin replaced the module with
"force restart" or deactivated that language) is `abandoned`: it is never
official and never in progress. A learner whose only attempts on a module
were reset reads as `not_started` with no `progress_pct` from them; the
next launch starts a new attempt. `status` is authoritative: `attempts`
(here and in `/api/integrations/progress`) and the progress feed's
`first_access` and `last_access` include attempts that were reset
(abandoned) after a module update or a language switch, so a learner whose
only attempts were reset can show `attempts > 0` and a non-null
`first_access` while `status` is `not_started`. Decide "started" from
`status`, never from `attempts` or `first_access`.

**Scores follow the LMS's attempt rules.** Every module has one official
attempt; there is no per-module window of scored attempts (ADR 0014 retired
it). An extra official attempt opens only when an admin grants one, and the
newest completed granted retake then becomes the official attempt (its score
and pass/fail), whether its result is higher or lower. `score` and
`official_score` are that official value; `first_score` keeps the first
official attempt's score for learning-gain analysis; `best_score` is the
best of the scored attempts (the first official attempt and any granted
retakes). Show `official_score` on the employee's card.

**Granted retakes (ADR 0014).** While a granted retake runs, the course
reads `status: in_progress`, `progress_pct` is the retake's progress,
`score` stays the standing official result, and `official_retake` reads
`in_progress`. `summary.completed` counts the course as not completed
meanwhile, while `learning_paths[].steps_completed` and the path `status`
keep the standing result until the retake completes. `completed_at` is the
official attempt's: during a running retake the standing attempt's (and
`overdue` stays false), after a completed retake the retake's.
`official_retake` is `none`, `in_progress` or `completed`;
`previous_official_score` and `previous_official_status` carry the result a
completed retake replaced, and are null unless a granted retake completed.
In learner-summary each course also carries `completed_at`, new with ADR
0014, by the same rule.

A `course_completed` with a higher `attempt_number` for the same learner and course is a granted extra official attempt, whose result replaces the earlier one whether it is higher or lower, so a `passed: false` can follow a `passed: true` (`attempt_number` and `official: true` on both).

At most two `course_completed` messages are sent per official attempt: the first when it completes (cmi5/xAPI: with its result, or, when the course sent its completion without a result, after that session ends or 15 minutes later; SCORM 1.2: at the completing commit, with whatever is known then), and a second, always `passed: true` with the same `attempt_number`, only if the attempt becomes passed afterwards (a fail then a pass in the same sitting, or a pass that arrives after a message sent without a result), which replaces the first.

**When the LMS cannot read its records.** If the LMS cannot read the grant
records it needs to decide a learner's official result, `learner-summary`
and `progress` answer `503` with `{ "error": "grants_unreadable" }`: retry;
the feed never answers a guess.

`progress_pct` is how far through the module the employee's open attempt is
(0–99, from the package's own screen/state signals; 100 once complete; null
when the package reports no progress, e.g. plain SCORM 1.2). It is separate
from `status`: a module is `completed` only on the package's course-level
completion signal, never merely because it was opened or closed.

Entitlements (direct, org-wide, team, and dynamic-group assignments) are
expanded with the same resolvers the LMS itself uses, so your card and the
LMS always agree.

### Step 3b — Catalogue and bulk progress (dashboards, nightly syncs)

Two list endpoints complement the per-employee summary for CRMs that keep
their own copy of the learning data (an OJT / new-joiner dashboard, a
nightly reconciliation). They replace the UpsideLMS "Catalogue API" and
"Progress API" one-for-one and accept the same parameters three ways:
GET query string, JSON body, or form-urlencoded body.

**Reference codes.** Besides the uuid, every course, learning path and
journey carries a short human-readable code assigned by the LMS and never
changed: `MOD0015`, `PTH0005`, `JUR0002` (unique per organisation; versions
derive `MOD0015-V03`, or `MOD0015-HI-V02` when a course has several language
packages, journeys `JUR0002-V03`). The catalogue, progress and
learner-summary responses return it as `code` (`version_code` for
versions), the completion webhook as `course_code`, and the `course_id` /
`journey_id` filters accept a code in place of the uuid. Admins see the
same codes with a copy button on the course, learning-path and journey
pages. Codes are `null` on a database that has not run migration 0079 yet.

**`GET|POST /api/integrations/catalog`** — everything the organisation can
assign and launch, with the ids used everywhere else in the integration.

| Parameter | Meaning |
| --- | --- |
| `page`, `per_page` | 1-based page, up to 100 items (default 100) |
| `content_type` | `course`, `learning_path`, `journey` (list; default all three) |
| `include_inactive` | `true` also lists drafts, archived and switched-off items (`status: "unavailable"`) |
| `updated_since` | ISO 8601 or `YYYY-MM-DD`: only items changed since then |

```json
{
  "success": true, "current_page": 1, "per_page": 100, "total_records": 14, "total_pages": 1,
  "courses": [
    { "type": "course", "id": "…", "title": "Objection Handling", "description": null,
      "format": "scorm12", "version_id": "…", "duration_minutes": 20, "status": "available",
      "is_active": true, "has_content": true, "thumbnail_url": null, "created_at": "…", "updated_at": "…",
      "scopes": [ { "vertical": "Retail", "department": "Home Loan Sales" } ], "common_to_all": false,
      "target": "/ambak/courses/…/launch" }
  ],
  "learning_paths": [
    { "type": "learning_path", "id": "…", "title": "NHT HR", "status": "available", "steps_total": 3,
      "course_ids": ["…", "…", "…"], "target": "/ambak/paths/…" }
  ],
  "journeys": [
    { "type": "journey", "id": "…", "title": "30 Days Yoddha Journey", "version_id": "…", "status": "available",
      "days_total": 30, "days": [ { "day": 1, "course_id": "…", "title": "Welcome to Ambak", "mission_title": null } ],
      "target": "/ambak/journey" }
  ]
}
```

A course's `version_id` is the current version of its default language
(chosen by an admin with "Set as default"); uploading to or switching
versions in any other language never changes it, and while the default
language is hidden from learners the course is `"unavailable"`.
`analytics_tier` (optional; present once the ALDS P4 build is enabled on
the environment): the Package Guardian tier of that version —
`unverified | pending | uncertified | certified | revoked`; informational,
it never affects `status` or progress.

**`GET|POST /api/integrations/progress`** — a page of learners, each with
every course, learning path and journey they hold. Same status, score,
entitlement and journey rules as `learner-summary`, so the two never
disagree.

| Parameter | Meaning |
| --- | --- |
| `page`, `per_page` | learners per page, up to 100 (default 100); ordered by employee number, then email |
| `employee_id` (alias `unique_id`) | list: only these employees |
| `email` (alias `email_id`) | list: only these emails (case-insensitive) |
| `course_id` (alias `curriculum_id`) | list: only learners with an attempt on these courses, and only those course rows |
| `journey_id` (alias `program_id`) | list: only learners enrolled in these journeys, and only those journey rows — the OJT dashboard pull |
| `completed_from` / `completed_to` | completion window: ISO 8601 with offset, or `YYYY-MM-DD HH:MM` / a bare date read in the organisation's time zone (a bare date = that whole local day) |
| `last_access_from` / `last_access_to` | last-activity window, same formats |
| `include_inactive` | `true` also returns deactivated members |

When any course or date filter is set, only learners with at least one
attempt matching *all* of them are returned (Upside semantics). Reset
(abandoned) attempts count for these filters, as they do for `attempts`,
`first_access` and `last_access` (see "Reset attempts" above). Revision
visits never do (ADR 0014), and `completed_from` / `completed_to` compare
the course's `completed_at`, the official attempt's.

```json
{
  "success": true, "current_page": 1, "per_page": 100, "total_records": 312, "total_pages": 4,
  "progress": [
    {
      "employee_id": "AMB-1042", "email": "riya.sharma@ambak.com", "name": "Riya Sharma",
      "status": "active", "is_admin": false,
      "courses": [
        { "course_id": "…", "title": "Objection Handling", "status": "passed", "score": 92,
          "official_score": 92, "first_score": 74, "best_score": 92, "scored_attempts": 2, "practice_attempts": 0,
          "progress_pct": 100, "attempts": 2, "assigned_at": "…", "due_at": "…", "overdue": false,
          "first_access": "…", "last_access": "…", "completed_at": "2026-09-17T10:41:00.000Z",
          "revision_visits": 1, "last_revision_at": "2026-09-20T07:15:00.000Z",
          "official_retake": "completed", "previous_official_score": 74, "previous_official_status": "failed",
          "target": "/ambak/courses/…/launch" }
      ],
      "learning_paths": [
        { "path_id": "…", "title": "NHT HR", "status": "in_progress", "steps_total": 3, "steps_completed": 2,
          "progress_pct": 67, "assigned_at": "…", "due_at": null, "overdue": false, "completed_at": null,
          "target": "/ambak/paths/…" }
      ],
      "journeys": [
        { "journey_id": "…", "enrollment_id": "…", "version_id": "…", "title": "6-Day OJT Journey", "status": "active",
          "start_date": "2026-09-29", "day": 3, "days_total": 6, "days_completed": 2,
          "pending_days": 1, "behind_days": 0, "on_track": false, "completed_at": null,
          "timezone": "Asia/Kolkata",
          "today": { "date": "2026-10-01", "day": 3, "course_id": "…", "title": "Handling Objections",
                     "rest_day": false, "completed": false, "completed_at": null },
          "days": [
            { "day": 1, "course_id": "…", "title": "Welcome", "rest_day": false, "released": true, "completed": true, "completed_at": "2026-09-29T06:12:40+00:00" },
            { "day": 2, "course_id": "…", "title": "Products", "rest_day": false, "released": true, "completed": true, "completed_at": "2026-09-30T05:48:03+00:00" },
            { "day": 3, "course_id": "…", "title": "Handling Objections", "rest_day": false, "released": true, "completed": false, "completed_at": null },
            { "day": 4, "course_id": "…", "title": "Pricing", "rest_day": false, "released": false, "completed": false, "completed_at": null }
          ],
          "target": "/ambak/journey" }
      ],
      "summary": { "assigned": 6, "completed": 4, "overdue": 0 }
    }
  ]
}
```

`journeys[]` is built for new-joiner (OJT) dashboards. `today` is the
mission the calendar puts on the employee's current day, whether it is done,
or `rest_day: true` when that day carries no module; `days[]` is the whole
programme with `released` (the calendar has reached it) and `completed` per
day. Day maths run in the organisation's time zone (`timezone`, Asia/Kolkata
by default); `today.date` is that local date. `on_track` is true when nothing
released so far is pending; `pending_days` counts released-but-open missions
(`behind_days` = pending beyond today's own). Filter with `journey_id` to
pull only the joiners enrolled in the OJT journey.

### Step 4 — One-click launch (SSO handoff)

When the employee clicks a card, your **backend** calls:

`POST /api/integrations/sso-link`

```json
{
  "employee_id": "AMB-1042",
  "target": "/ambak/courses/<course_id>/launch",
  "return_url": "https://crm.ambak.com/learning"
}
```

→ `{ "login_url": "https://…/auth/callback?token_hash=…", "expires_in": 3600 }`

Redirect the browser to `login_url`. The employee lands **inside the module,
already signed in**. Because `return_url` was provided, the LMS renders in
embedded mode: no LMS navigation, just a **← Back to CRM** button that
returns to your URL and ends embedded mode.

- Links are one-time; mint fresh per click, redirect immediately.
- `target` must be a path inside your org (`/ambak/…`); omit it to land on
  the dashboard. `return_url` must be https.
- Only learner accounts get a link (role `user`, or `member` in older organisations); any other role answers `403`.
- A link is issued only for the employee you named, at their LMS login
  address. If you name them by `email` rather than `employee_id`, it must be
  that address (case does not matter); any other address answers `404`.
- An employee whose LMS account signs in through your organisation's
  identity provider (SAML single sign-on) gets no link: the answer is the
  same `404`, and they sign in at the LMS through that provider.
- A person who also belongs to another organisation on the platform, with any status, or a platform owner's account, gets the same `404` as no member, and signs in with their password or their organisation's identity provider.
- On a `404` from the sign-in link for an employee your records show as active, do not re-send the employee and retry; that person signs in at the LMS.
- Works identically in a mobile app's browser view (top-level navigation, no
  cookie issues), and the same links can power email deep links.

### Step 5 — Receive completions (webhook)

LMS admin → **CRM & API** → set your webhook URL + signing secret. On every
course completion the LMS POSTs:

```json
{
  "event": "course_completed",
  "organization": "ambak",
  "employee_id": "AMB-1042",
  "email": "riya.sharma@ambak.com",
  "user_id": "…",
  "course_id": "…",
  "course_title": "Objection Handling",
  "score": 92,
  "passed": true,
  "completed_at": "2026-09-17T10:41:00.000Z"
}
```

Headers: `x-ambak-event: course_completed` and
`x-ambak-signature: sha256=<hex>` — the HMAC-SHA256 of the **raw body**
keyed by your secret. The payload also carries `attempt_number` and
`official: true`; the webhook fires for OFFICIAL attempts only (SCORM,
cmi5 and xAPI alike), never for revision runs. Verify before trusting:

```js
const expected = "sha256=" +
  crypto.createHmac("sha256", SECRET).update(rawBody).digest("hex");
if (expected !== req.headers["x-ambak-signature"]) return res.status(401).end();
```

**When it fires (ADR 0015).** A scored cmi5 or xAPI module fires within
seconds of the pass/fail. An unscored cmi5 module fires when the learner
exits it, after the course sent `completed` without a pass/fail. An unscored
plain-xAPI module fires from a 15-minute sweep, so up to about 30 minutes
after completion, longer when the scheduler is delayed or when more
completions are waiting than one sweep sends.

For an unscored module the payload carries `score: null, passed: false`,
where `passed: false` means "no pass mark", not "failed".

At most two `course_completed` messages are sent per official attempt: the first when it completes (cmi5/xAPI: with its result, or, when the course sent its completion without a result, after that session ends or 15 minutes later; SCORM 1.2: at the completing commit, with whatever is known then), and a second, always `passed: true` with the same `attempt_number`, only if the attempt becomes passed afterwards (a fail then a pass in the same sitting, or a pass that arrives after a message sent without a result), which replaces the first.

SCORM 1.2 modules have always followed this rule. Their second message's
`completed_at` is the time it was sent, while a cmi5/xAPI message carries
the attempt's completion time, and a SCORM message can very rarely arrive
twice with identical values.

`score` is the attempt's stored score at the time of sending: on cmi5/xAPI
the highest module-level score received, on SCORM 1.2 the last committed
one, and for a KIVO course the Results slide's score. A change of score
without a change of pass/fail, a `failed` that arrives after a message sent
without a result, a granted retake starting (shown by `learner-summary` as
in progress), and the official result changing because the attempt rules
were recomputed (ADR 0014 step 9) are never sent, so `learner-summary` and
`progress` are authoritative for them.

A message with `attempt_number: null` is reconciled through
`learner-summary`: it is sent when the attempt could not be classified and
was treated as official.

A `course_completed` with a higher `attempt_number` for the same learner and course is a granted extra official attempt, whose result replaces the earlier one whether it is higher or lower, so a `passed: false` can follow a `passed: true` (`attempt_number` and `official: true` on both).

Delivery is best-effort (5s timeout, one attempt) and never blocks the
learner. Reconcile any gaps with `learner-summary` — treat the webhook as a
cache-refresh signal, the summary as truth.

### Step 6 — Go-live checklist

- [ ] API key created on **production** and stored in the CRM's secret store
- [ ] Master-data values aligned between CRM and LMS (or mapped)
- [ ] Employee sync backfilled (loop over the roster; then event-driven)
- [ ] Learning section renders from `learner-summary`
- [ ] Click-through: card → sso-link → module → Back to CRM verified on
      desktop *and* one real phone
- [ ] Webhook receiver deployed, HMAC verified, tested with one real completion
- [ ] Leaver flow wired to `DELETE`
- [ ] Key rotation drill: revoke → create → swap secret (proves the runbook)

## 4. API reference

| Endpoint | Method | Auth | Purpose |
| --- | --- | --- | --- |
| `/api/integrations/sso-link` | POST | API key | Mint one-time signed login URL |
| `/api/integrations/learner-summary` | GET | API key | Full learning state for one employee |
| `/api/integrations/employees` | PUT | API key | Upsert (hire/update/rehire) by employee_id |
| `/api/integrations/employees` | GET | API key | Read one employee record |
| `/api/integrations/employees` | DELETE | API key | Deactivate (leaver) |
| `/api/integrations/catalog` | GET / POST | API key | Courses, learning paths, journeys (ids, titles, days) — the Catalogue API replacement |
| `/api/integrations/progress` | GET / POST | API key | Bulk learner progress, paged and filterable — the Progress API replacement |
| `/api/integrations/enter` / `exit` | GET | browser | Embedded-mode cookies (used automatically; not called by the CRM) |

**Status codes:** `401` bad or revoked key, or the key of an organisation
that has been deleted (the same answer) · `403` an account that is not a
learner (sign-in link and employees upsert), or an administrator account
(employees DELETE) ·
`409` `platform_owner_must_add` on employees create (the email belongs to an
existing account that is not a learner member of this organisation only;
the platform owner adds such a person) ·
`404` no active LMS account for that employee_id or email (on `sso-link`, an
email must be the person's LMS login address, and an account that signs in
through an identity provider gets no link) · `400` validation
(governance messages are admin-identical) · `402` user quota reached ·
`503` `grants_unreadable` on `learner-summary` and `progress` (the records
behind an official result could not be read; retry) · `503`
`account_lookup_unavailable` on `sso-link` (the account could not be read
and no link was minted; retry) · `503` "Could not check this address.
Nothing was changed; try again." on employees create (nothing changed;
retry).
`warnings: []` on success responses = applied with noted skips.

## 5. Security model

- The API key is the **only** credential your app holds — the database
  service key is never shared, and everything a key can do is bounded by
  these endpoints and scoped to one org.
- SSO and sync **structurally cannot touch admin accounts** or escalate
  roles; a leaked key cannot yield admin access. Revocation is immediate.
- A key works only while its organisation exists: once the organisation is
  deleted (at the end of its deletion grace period), every call with its
  key is refused with the answer a revoked key gets (`401`).
- Keys are managed by the Super Owner only, with last-used timestamps for
  audit.

## 6. Known limits

- Completion webhooks fire for official attempts on every runtime (SCORM,
  cmi5 and xAPI) from release v1.3.0. A cmi5 or xAPI module counts as
  completed only when it reports completion for the module itself, not for
  one of its screens. Before v1.3.0, production fired them from the SCORM
  path only; reconcile any earlier cmi5 completion via `learner-summary`.
- Email changes are LMS-admin-only by design.
- Webhook delivery is at-most-once; the summary endpoint is the source of
  truth.
- Unscored modules: the webhook comes later than the completion. An unscored
  cmi5 module's webhook fires when the learner exits it; an unscored
  plain-xAPI module's webhook fires from a 15-minute sweep, so up to about
  30 minutes after completion, longer when the scheduler is delayed or when
  more completions are waiting than one sweep sends (Step 5).
- At most two messages per official attempt (Step 5): the second only when
  the attempt becomes passed afterwards. Never pushed, so read them from
  `learner-summary` or `progress`: a new score with the same pass/fail, a
  `failed` after a message that carried no result, the start of a granted
  retake, and an official result recomputed under the attempt rules.
- New-engine courses: for statements whose `content/engine-version` is at or
  above `2026.10.28`, the first AU-level `failed` of a registration is final
  and a later `passed` in the same registration was not applied (ADR 0017), so
  the analytics feed's last outcome is not the recorded one; read the result
  from `learner-summary`. On packages from that engine, the second message
  described in Step 5 therefore does not arise after a final `failed`, on plain
  xAPI or on SCORM.
- Delivery stays best-effort (one try, 5 s) for each message, so
  "at-most-once" above describes each message's delivery, not a limit of
  one message per attempt.
- Assigned, not openable today: the course lists of `learner-summary` and
  `progress` show every step of an assigned learning path whether or not the
  step's scheduled release date has passed, and a course that another path
  still holds back (an unreleased step of a path the learner is assigned to,
  or of an organisation-wide public path) is listed. The LMS's own course
  reports count, from migration 0105 (ADR 0020), only what the learner can
  open: a path step from its release date, and not while a path holds the
  course back. The two can therefore differ for a course on a path with an
  unreleased step. This is intended (ADR 0020, decision 2): the feed's
  contract is unchanged, and a change to it would be its own note here.
