# Notification engine — architecture notes

## System hierarchy: Course vs Learning Path

**Course** = exactly one uploaded SCORM 1.2 or cmi5 package. Tracked via
`courses` + `course_versions` (one row per uploaded zip; the current
version is whichever `courses.current_version_id` points at). Courses are
the base unit of learning content. They can be assigned directly to a
learner, a team, or org-wide via `course_assignments`.

**Learning Path** = a *container* — an ordered playlist that points to
multiple courses via `learning_path_courses`. A path **never** owns its own
SCORM/cmi5 manifest. Assignment to a path is via
`learning_path_assignments`.

The relationship is strictly one-to-many: **one path → many courses.**

## Completion is computed, never cached

Every "is this learner done?" question for a path is derived live by
querying `course_attempts` against the courses in
`learning_path_courses`. We do **not** denormalize a `path_status` column
anywhere.

Consequences (all desirable):

1. **Smart updates** are free. If a path that a learner has completed
   later gains a new course, their original 5 (say) course completions
   in `course_attempts` are untouched; the live computation simply shows
   5/6 complete. They only need to take the new course.

2. **Reporting is always live.** The Reports page, learner dashboard,
   CSV exports, and learner transcripts all query the same source. There
   is no cache to invalidate.

3. **No drift between views.** Admin "X learners completed this path"
   and the learner's own "you're done" status will always agree.

## Event types

Triggers map to a single notification event each. Default templates are
in `templates.ts`; admins can override per-event in Settings.

| Event              | Source                                                | Fired to                |
|--------------------|-------------------------------------------------------|-------------------------|
| `account_creation` | `/api/users` (POST), `/api/users/bulk`                | The new learner         |
| `asset_assignment` | `/api/assignments` (POST)                             | Affected learners       |
| `asset_unassignment`| `/api/assignments/[id]` (DELETE)                     | Affected learners       |
| `asset_completion` | `/api/scorm/[id]/commit` and `/api/xapi/statements`, for the completion writer's notice (`completion-notices.ts`) | The completing learner  |
| `asset_reminder`   | `/api/cron/reminders` (POST)                          | Assigned, not-yet-done  |
| `asset_update`     | `/api/courses/upload` (with `notify_update`) and `/api/learning-paths/[id]/courses` (with `notify_update`) | Assigned learners       |
| `path_assignment`  | `/api/learning-path-assignments` (POST)               | Affected learners       |
| `path_unassignment`| `/api/learning-path-assignments/[id]` (DELETE)        | Affected learners       |
| `path_completion`  | as `asset_completion`; a path's step sends no mail of its own | The completing learner  |
| `journey_completion` | as `asset_completion`; a journey's day sends no mail of its own, and a journey that an admin's publish completes sends none | The completing learner  |
| `custom_broadcast` | `/api/notifications/broadcast` (admin-initiated)      | Selected audience       |

The two public credential events, `password_reset` and `magic_link`, are
tenant events too (`lib/auth/credential-mail.ts`), for accounts that are
not platform-served. `lib/notifications/routing.ts` holds the table of
tenant and platform events; `tests/unit/email-routing.test.ts` holds every
call site to it.

## Where tenant mail goes (ADR 0029)

- **Only through the organisation's own SMTP** (Settings → SMTP), posted to
  the `send-smtp` Edge Function. There is no fallback sender: a mail that
  cannot go is recorded as `failed` (or not attempted) with a message that
  names the organisation's SMTP, and no other sender is tried. Platform mail
  (administrators' codes and links, the console's welcome, SMTP alerts) is
  `lib/email/platform-sender.ts`, which never sends a tenant event.
- **In runs.** Every loop of sends opens one run for each organisation
  (`openRun` / `runMail` in `smtp-state.ts`): the settings and
  `tenant_mail_status` are read once, sends go 4 at a time, each waits at
  most 15 s, and the run carries the request's or the cron call's budget of
  outbound calls and time. What a run could not send is reported in the
  answer, never dropped in silence.
- **The organisation's state** (`tenant_smtp_state`, migration 0114):
  `not_configured`, `configured`, `healthy` or `failing`, written only when a
  send changes it, and only while the row still reads as the run read it: a
  write that misses reads the row again and applies the run's outcomes to it
  by time (at most twice), and a flip, the stop and the alert follow the
  write the database took. In a run, a `failing` organisation gets one probe;
  once the state flips to `failing` the rest are not attempted. The administrators get
  an Attention Center item, a banner and one platform alert (marked as due,
  mailed by the hourly `journey-nudges` call).
- **The daily limit** (rule FP4): each organisation's `sent` rows of the last
  24 hours against its limit (375 unless a platform owner sets another on
  `/super/email`). One tenth (at least 25) is held back for mail someone is
  expecting, such as reset codes; routine mail halts short of that reserve,
  and at the limit itself nothing more is attempted. A limit of 25 or less
  is all reserve, so routine mail never goes at it; the pages call that
  "routine mail off at this limit" (the notice `routine_off`).
- **A public reset code or sign-in link claims its limits before the send**
  (`claimCredentialMail` in `send.ts`; the platform's is `claimPlatformSend`):
  the job writes a `queued` row with the error word `claim` and no context,
  then counts with that row among the rows, so the account's limit and the
  organisation's daily limit hold under concurrent requests. The row queues
  nothing, holds no credential and is never counted as sent. A reset code's
  own row is written closed and opened only after every limit, and only then
  are the address's older codes closed.
- **Without migration 0114** (production until its sitting of 2026-12-21): no state is
  stored, every organisation with complete settings is treated as ready, and
  no daily limit applies; the send is attempted as before.
- Operations: `ops/RUNBOOK.md` §6.3 and §6.3b.

## The waiting list (migration 0118; `outbox.ts`)

Mail to many people waits in `mail_outbox` (deny-all, service role only) and
is sent a few at a time through the same run as any tenant mail, so the
organisation's own SMTP, its reading, the pauses, the daily limit and the
alert all apply as above. A row never holds a credential; its address and
its values are emptied when it ends, and its `notification_log` row is
written then, once.

- **What waits.**
  - `sendMany(run, …, { deliver: "first_group" })`: assigning or unassigning
    a course or a learning path (`/api/assignments`, `/api/assignments/[id]`,
    `lib/assignments/direct.ts`, `/api/learning-path-assignments`,
    `/api/learning-path-assignments/[id]`, `/api/learning-paths/[id]/courses`),
    the course update notice (`lib/courses/notify-update.ts`) and a broadcast
    (`/api/notifications/broadcast`). Every mail is queued under one batch id,
    and the request sends one claim of up to four itself.
  - `deliver: "queue_only"`: the mail to administrators from a ticket
    (`lib/tickets/notify.ts`) or an attempt request (`lib/attempts/requests.ts`).
    Queued; none is sent in the request.
  - `queueMail`: completion mail (`completion-notices.ts`, called by
    `/api/scorm/[id]/commit`), one mail for the notice the completion writer
    claimed, the course's or the path's; the route waits for no send. The
    list's finishing call stamps the notice's `sent_at`.
- **What never waits.** Reminders (`/api/cron/reminders`), journey nudges and
  escalations (`/api/cron/journey-nudges`), a manager's nudges
  (`lib/manager/actions.ts`), decision mail (an attempt request's answer, the
  bulk grant, a forced restart's notices), the reply to a ticket's requester,
  and every reset code, sign-in link, welcome and setup link. They call
  `sendNotification`, or `sendMany` without `deliver`, exactly as before the
  list. `QUEUE_EVENTS` (`routing.ts`) holds the events the list admits, and
  `tests/unit/email-routing.test.ts` fails a queue call whose event is outside
  it or whose file's routing row has no `queued` mark.
- **The queue-time gate.** A mail the run would refuse anyway (settings or
  organisation unreadable, the organisation deleted, a pause, settings
  incomplete) is not queued: it goes through the run as before, which writes
  its row. A mail to a `failing` organisation, or one past its daily line,
  waits.
- **Sending.** `drainWithRun` is the request's own claim. `drainOrg` serves the
  administrator's page (`POST /api/notifications/outbox/drain`: the caller's
  own organisation, oldest mail first, no hold, no alert; the pages mount
  `app/[org]/(admin)/_components/mail-progress.tsx` with the batch, which calls
  it again after each answer while the page is open) and the scheduled call (`/api/cron/mail-drain`: every
  organisation, oldest mail first; one that is not ready is held for
  `HOLD_MINUTES` so the next is served; at most one due alert a call). Each
  claim (`mail_outbox_claim`) takes up to four rows of one organisation,
  reads again which recipients still count as members (`countingAmong`),
  sends through the run's gate and shape, and ends every row in one
  `mail_outbox_finish` call with its log row. A named batch's numbers show
  mail not confirmed (`not_confirmed`) apart from mail not emailed.
- **At most once.** A claim not finished within `CLAIM_LOCK_MS` ends
  `unconfirmed` (error `queue_unconfirmed`) and is never sent again; a mail
  still waiting `MAIL_LIFE_MS` after it was queued ends `expired` (error
  `queue_expired`). Each writes one `failed` log row. A failure that did not
  leave (`auth`, `quota`, `unreachable`) and a mail stopped by the daily line
  wait again, with no row. A row this build cannot read as mail ends
  `cancelled` (`unreadable`) with one `failed` log row (`queue_unreadable`).
- **Keys.** `batch:<batch>:<user>` for an action's mail and
  `notice:<completion notice>` for completion mail. The unique
  index on the organisation and the key skips a mail already waiting.
- **Size.** A row at most `QUEUE_ROW_MAX_BYTES`, one request at most
  `QUEUE_REQUEST_MAX_BYTES`, in inserts of at most `QUEUE_INSERT_MAX_ROWS`
  rows and `QUEUE_INSERT_MAX_BYTES` bytes. What does not fit reads "not
  emailed" and the line `mail_queue_capped` is logged. A broadcast's text,
  subject and custom link are held to `BROADCAST_BODY_MAX_BYTES`,
  `BROADCAST_SUBJECT_MAX_BYTES` and `BROADCAST_LINK_MAX_BYTES` (`types.ts`).
- **Answers.** `mailCounts` adds `queued` and `batch_id` only when some mail
  waits, so an answer that queued nothing reads as before the list.
- **Mail the list did not take** (`queue_unwritable`) is never sent by the
  request. An action's answer counts it as not emailed. `completion-notices.ts`
  and the `queue_only` senders, whose answer no administrator reads, also write
  one `failed` log row for each (`logNotQueued`), while the run can still
  make a call.
- **Without migration 0118** the first insert finds no table and the mail is
  sent as before the list (that insert is one call of the request's count,
  so at the very edge of its room one mail fewer goes and is reported as not
  emailed); the scheduled drain answers `no_0118`, the page's drain answers
  done, and health's `mail_queue` reads `unknown`.
- Operations: `ops/RUNBOOK.md` §6.3c.

## Pause flow

Two flags on `notification_settings`:

- `email_paused boolean` — master kill switch. Stops every event,
  `custom_broadcast` included (broadcasts, ticket mail and attempt-request
  mail; the owner's decision of 2026-11-21). Exempt: `password_reset` and
  `magic_link`, which the person asked for (ADR 0029 section C); the
  exemption adds no sender, so those still use the tenant's SMTP and nothing
  else.
- `event_paused jsonb` — `{"asset_reminder": true, …}`. Pauses individual
  event types while letting others through; the same two are exempt.

Both are checked before each send (`gateSend` in `smtp-state.ts`) and give a
`paused` outcome that's logged for audit. A paused welcome is not sent, and
the administrator is told. A broadcast asks once, before its loop: under
either pause it sends nothing, logs no row for any recipient, and answers
200 with `paused: true`, the sentence "Email is paused for this
organisation. Nothing was sent." and the counts of nobody emailed; the
broadcast page shows the sentence. On Settings, the event pause
"Custom broadcast, ticket and attempt-request email" stops all three.
