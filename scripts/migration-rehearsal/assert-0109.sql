-- scripts/migration-rehearsal/assert-0109.sql
-- Scenario "0107-0112-0108-then-0109" (after 0109's two pastes, and again
-- after its reverse and a third paste) and "0109-refused-without-0108-or-0112"
-- (no default privileges): what 0109_product_reporting.sql (ADR 0024 phase 7, step 21; steps 49, 50 and
-- 52) must have done.
--   (0) the two objects, read again from outside the file: the table's
--       columns, defaults, index, comment, row level security and its one
--       deny-all policy; the view's ten columns, security_invoker and
--       comment; the privilege matrix of both. Then real refusals: as anon a
--       select on each raises 42501; as authenticated a select and an
--       insert on the table raise 42501; as service_role an insert, an
--       update and a delete on the table each raise 42501. Each has a
--       control that shows the check can fail (a read the role holds; the
--       same writes passing once the privilege is granted, and taken back
--       right after; a granted select of anon and authenticated reading no
--       row, the policy). Then the four course and path report matviews
--       (ADR 0024 step 21), mv_course_enrollment_status,
--       mv_course_performance, mv_path_enrollment_status and
--       mv_path_performance, from the catalog: the columns with their types,
--       populated, the one unique index, the privilege matrix of the three
--       API roles (maintain included) and PUBLIC's, the relations each
--       definition reads (pg_depend, an exact set each: the two path
--       matviews read the path steps view and v_context_attempt_summary, the two
--       course matviews what they read before 0109), and whether each is
--       the object before-0109.sql found (its oid, kept in
--       pg_temp.pre_0109_matviews): the course matviews are, the path
--       matviews are recreated. Neither path matview reads a column named
--       status, pass_required or completed (the control: the path views
--       have such columns), and each carries a comment that names step 21.
--       Then the two question matviews (ADR 0024 steps 21 and 49),
--       mv_course_interaction_breakdown and mv_course_interaction_top_wrong,
--       from the catalog in the same way: recreated, the earlier columns
--       unchanged (the column lists before-0109.sql kept) with context_kind
--       appended last, the one unique index keyed course_id, context_kind
--       and interaction_id (and rank), reading exactly course_attempts,
--       course_versions and xapi_statements; each reads is_revision,
--       context_kind and status of course_attempts and none of
--       completion_status, success_status, completed_at and score (the
--       control: course_attempts has those four columns), and carries a
--       comment that names step 21. Then the two leaderboard matviews (ADR
--       0024 steps 21 and 35), mv_leaderboard and mv_learner_metrics, last
--       defined in 0073, from the catalog in the same way: recreated with the
--       columns and types before-0109.sql kept, the unique index on
--       (organization_id, user_id), and the exact set of relations each
--       definition reads (v_context_attempt_summary in place of
--       v_course_attempt_summary, and mv_learner_metrics no longer reads
--       course_attempts or course_versions); and mv_product_leaderboard, new
--       (no row in pre_0109_matviews): filled, its seven columns and types,
--       its unique index on (organization_id, context_kind, instance_id,
--       user_id), reading exactly courses, organization_members and
--       v_context_attempt_summary. Each of the three reads official_attempt_id
--       of v_context_attempt_summary and none of status, completion_status,
--       success_status, latest_completion, latest_success,
--       latest_live_completion, latest_live_success, ever_completed,
--       ever_passed, official_status and pass_required (the control:
--       v_context_attempt_summary has ever_completed and official_status),
--       and carries a comment that names step 21. The privilege matrix and
--       PUBLIC's cover the nine matviews. Then the Attention Center's
--       overdue count, public.attention_overdue_count(uuid) (ADR 0024 step
--       21, last defined in 0087), from the catalog: one function of that
--       name, its argument, result, language, volatility, security definer,
--       set-returning and pinned search_path, each equal to the row
--       before-0109.sql kept in pg_temp.pre_0109_functions, with jit off
--       added, the same oid
--       (it is replaced in place), and a definition other than the one
--       before-0109.sql found: 0109's, whose comment names step 21 and whose
--       body (comments dropped) reads v_individual_enrollment_status,
--       v_path_progress and journey_enrollments, tests status = 'active' and
--       names none of course_attempts, course_assignments,
--       learning_path_assignments, completion_status and success_status;
--       execute for service_role only and nothing for PUBLIC. Then the
--       Learner feedback view, public.v_course_feedback_responses (ADR 0024
--       steps 21 and 50, last defined in 0106, ADR 0021), from the catalog:
--       one view of that name, security_invoker, its 25 earlier columns by
--       name and with their types, equal to the list before-0109.sql kept in
--       pg_temp.pre_0109_views, with context_kind, context_key,
--       learning_path_id and journey_program_id appended (text, text, uuid,
--       uuid); a definition other than the one before-0109.sql found
--       (replaced in place; its oid is not compared, as the reverse drops
--       and creates it), a comment that names ADR 0024 step 21 and ADR
--       0021, reading exactly course_attempts, course_packages,
--       course_versions, journey_enrollments, organization_members,
--       profiles and xapi_statements; of course_attempts it reads
--       context_key, context_kind, is_preview, is_revision,
--       learning_path_id and status, and none of completion_status,
--       success_status, completed_at and score (the control:
--       course_attempts has those four columns); the privilege matrix of
--       the three API roles (maintain included) true only for service_role
--       select, and nothing for PUBLIC. Then its summary: exactly two
--       functions named course_feedback_summary; the one taking uuid (0106)
--       with its argument, result, language, volatility, security invoker,
--       set-returning and pinned search_path equal to the row
--       before-0109.sql kept, no argument default, the same oid (replaced in
--       place), a definition other than the one kept, a comment that names
--       the Individual product and step 21, a body (comments dropped) that
--       calls the three-argument form with individual and does not read the
--       view; the one taking uuid, text and uuid new (no row kept), with the
--       same result and attributes, no argument default, a comment that
--       names step 21, and a body that reads the view's is_latest rows by
--       product and names none of course_attempts, xapi_statements,
--       row_number, completion_status and success_status; execute for
--       service_role only on both and nothing for PUBLIC. Then the journey
--       day funnel, public.journey_day_funnel(uuid) of 0059, which the
--       journey admin page reads and 0109 leaves untouched: one function of
--       that name, its argument, result, language plpgsql, volatile,
--       security definer, set-returning and search_path=public, and the
--       oid, definition and comment before-0109.sql kept; execute for
--       authenticated and service_role and not for anon, and its ACL among
--       the API roles and PUBLIC exactly 0059's two grants. Then real
--       refusals: as anon and as authenticated a select on each path, each
--       question and each leaderboard matview and on the feedback view, and
--       a call of the overdue count and of both forms of the feedback
--       summary, raise 42501; the controls: service_role reads all seven
--       and calls the function (one row), and so does anon once granted
--       (taken back right after); service_role, granted select on the tables
--       the view reads (the shim's service_role holds no table right),
--       selects the feedback view and calls both forms of its summary (no
--       row yet on C1); with the view's select, the one-argument form's
--       execute or the three-argument form's execute taken back (each given
--       back right after) the call raises 42501, and so does the
--       one-argument form alone with the three-argument form's execute
--       taken back. Then the journey SQL (ADR 0024 steps 21 and 45), new,
--       from the catalog: journey_enrollment_state(uuid) and
--       journey_day_funnel_svc(uuid, uuid), each with its argument, result,
--       language sql, stable, security invoker, set-returning, no argument
--       default and a pinned search_path (the state function's equal to
--       journey_credit_state's), the state body reading journey_credit_state,
--       v_context_attempt_summary and journey_attempt_satisfies, the funnel
--       body the credits, the current version, the legacy kind and 'reset',
--       neither naming auth.uid, is_org_admin or instance_pass_required;
--       v_journey_progress, security_invoker, its 31 columns with their
--       types, reading exactly journey_enrollments and depending on
--       journey_enrollment_state; mv_journey_progress, filled, the same
--       columns with their types, its unique index on enrollment_id, reading
--       exactly that view; mv_journey_enrollment_status, filled, its
--       14 columns with their types, its unique index on (program_id,
--       version_id), reading exactly journey_day_progress and
--       mv_journey_progress; none of the five in the pre_0109 tables, each
--       with a comment that names step 21, select or execute for
--       service_role only and nothing for PUBLIC. Real refusals: as anon and
--       as authenticated a select on the view and the matview and a call of
--       each function raise 42501; the controls: service_role, granted
--       select on every table of public (the shim's service_role holds
--       none), reads the view, the matview and the funnel (no row) and calls
--       the state function on the seed's EJ (one row); with execute on the
--       state function taken back (given back right after) its call and a
--       read of the view raise 42501. Then the Overview objects (ADR 0024
--       steps 21, 49 and 52), new, from the catalog: product_metrics_daily,
--       a table, its 15 columns with their types, not null and defaults,
--       its primary key, its two checks and its foreign key to organizations
--       with delete cascade and nothing more, no generated column, row level
--       security on and not forced, its one deny-all access rule and its one
--       append-only trigger (before update or delete, for each row);
--       v_product_enrollments, security_invoker, its 12 columns with their
--       types, reading exactly the three product views and
--       organization_members; mv_product_dashboard
--       and mv_product_dashboard_agg, filled, their 13 columns with their
--       types and their unique indexes, reading v_product_enrollments, and
--       mv_product_dashboard and organizations;
--       product_metrics_daily_append_only(), overview_unique_learners(uuid)
--       and snapshot_product_metrics() with their attributes (security
--       definer on the snapshot only) and a search_path pinned to
--       pg_catalog, public; none of the seven in the pre_0109 tables, the
--       relations and the two functions not the trigger's with a comment
--       that names ADR 0024, select or execute for service_role only and
--       nothing for PUBLIC. Real refusals: as anon and as authenticated a
--       select on the four relations and a call of the two functions raise
--       42501; the controls: service_role (still granted every table) reads
--       the four and calls both (one row each; the snapshot's rows are
--       undone with the savepoint), and an insert, an update and a delete
--       on the daily table raise 42501 for it; in a savepoint of its own,
--       with one row written as postgres, authenticated granted select reads
--       no row of it (the access rule). Then the three refresh functions (ADR
--       0024 steps 16, 21 and 71), from the catalog: one of each name, no
--       argument (the part function: one integer), jsonb, plpgsql, volatile, security definer, the pinned
--       search_path, a comment that names its steps, execute for
--       service_role only and nothing for PUBLIC; as anon and as
--       authenticated a call of each raises 42501, and service_role calls
--       all three (undone with the savepoint). 110 role cases (pinned)
--   (1) the view on the 0107 seed: learner I (Individual), learner B (the
--       Individual side only: a live granted retake after a pass, which
--       keeps its completed_at) and learner S read the status the six tests
--       give; learner P (path only)
--       has no row. The 0107 seed enrols S on no course, so this transaction
--       assigns K to S (a user row): S's official row on K is completed with
--       no verdict and K requires no pass; S's previews are no attempt
--   (2) one fixture learner per test, on two fixture courses (one that
--       requires a pass, one that does not): a live granted retake after a
--       pass, on each course (the control: the same rows with no grant read
--       completed); a failed official result on a course that needs no
--       pass, and on one that needs a pass, the latter also with a live
--       granted retake after it; a passed result; a completion with no
--       verdict on a course that needs a pass, and on one that does not; an
--       open first attempt; only reset rows (due in the past); no row.
--       status, passed, started_at, completed_at and overdue (a due date in
--       the past and in the future) are asserted;
--       completed_at and overdue read whether the standing official result
--       is done, not status, so a live granted retake changes neither (ADR
--       0014 steps 7 and 10), and a live retake's completed_at is the
--       standing official attempt's
--   (3) as authenticated: a learner reads their own row as postgres reads
--       it and no other; an admin of the organisation reads the
--       organisation's rows as postgres reads them; a member of another
--       organisation reads none of them (the control: their own row)
--   (4) every row of the view has exactly one of the four words; overdue
--       is never null, and no row that reads completed or has a
--       completed_at is overdue; the view has exactly one row per row of
--       v_course_enrollments_expanded
--   (5) the parity pair individual (ADR 0024 steps 52 and 62): the cases of
--       fixtures/parity-individual.cases.json, which the scenario's cases
--       step loads into pg_temp.parity_cases, run against the view. The
--       world is inserted once and each case in a subtransaction undone
--       after it. The fields compared are status, done, passed, the official
--       score, started_at, completed_at, due_at and overdue. The view has no
--       done column (step 21 fixes its ten columns), and every case is due
--       in the past, so done is read as not overdue and checked against
--       completed_at. A control case with done and status flipped must
--       report exactly those two fields. 27 cases (pinned), and nothing left
--       behind.
--   (6) the path report matviews count by the path's own rule (ADR 0024
--       step 21): fixture paths PX, PY (two steps each) and PW (no step),
--       learners whose rows separate a step done from the path's status,
--       from the stored completion and from the Individual rule (a pass in
--       the Individual product only, a granted retake that failed after a
--       pass, a step done by its stored fact, a live retake on a path with a
--       stored completion); after a plain refresh, the rows of PX, PY, PW
--       and the seed's P1 and P2, four controls that must differ from the
--       matviews, and over every path: the matviews agree with
--       v_path_progress and with each other, with no null count
--   (7) the question matviews count by product kind and by the official
--       rule (ADR 0024 steps 21 and 49): answered statements on the 0107
--       seed's attempts of every kind, after a plain refresh. An open first
--       attempt counts; a first attempt and a live granted retake both
--       count, and the learner once; a learner in two products counts once
--       in the roll-up; a revision row, a reset row, a preview with a path
--       tag and one with a journey tag count nowhere; a kind with no answer
--       has no row; both verb spellings count; feedback and a statement
--       with no object id do not; an answer with no success is a response,
--       neither correct nor incorrect; an empty response is no wrong-answer
--       row; the label is the en-US name only, the group's max. Five
--       controls must differ from the matviews: the earlier breakdown body,
--       a count over official attempts only, the kinds' learners summed, a
--       roll-up merged from the per-kind lists, and the earlier top-wrong
--       body. Over every row: the roll-up agrees with the kinds, a recount
--       from the base tables agrees by kind, and the ranks run from 1
--   (8) the leaderboard matviews read each product's own results (ADR 0024
--       steps 21 and 35): two assignments (S on C2, J on C1) and nine points
--       rows (F3 opted out), then a plain and a concurrent refresh of
--       mv_leaderboard, mv_learner_metrics and mv_product_leaderboard; their
--       rows on the seed and the fixtures of (1), (2) and (6): a path score
--       is averaged; two contexts of one course give two scores and one
--       course; a result in another product, a reset result, a journey
--       result and a staff preview complete nothing; a fail on a course that
--       requires a pass still counts; a completion with no score counts and
--       adds no score; a live granted retake keeps the standing result; a
--       granted retake that failed is the result; an opted-out learner has
--       no rank. The 0073 bodies, written inline, give the same
--       courses_assigned on every row and the same points, streak and rank
--       columns, and differ where the section says; mv_product_leaderboard
--       equals a recount of v_context_attempt_summary, and its roll-up rows
--       (the zero uuid) equal their instances
--   (9) the Attention Center's overdue count, per product (ADR 0024 steps
--       21 and 49): attention_overdue_count on Org A and on three fixture
--       organisations, one per product (OI, OP and OJ), each count compared
--       as a number and each latest_due as a timestamptz. A learner overdue
--       on two courses, or in two products, counts once; a Custom Group row
--       counts; the learner's own due date wins over a group's; an
--       unreleased row and a row with no due date never count; an inactive
--       member is left out of the count and of latest_due; an inactive
--       course, path or program still counts; a stored path completion is
--       done; a completed or reset journey enrolment, a start in the future
--       and a program with no deadline never count; Sundays are skipped or
--       counted as the pinned version says; the organisation's timezone is
--       read; the deadline day itself is not overdue, at any hour of the
--       run. Five controls must differ from the function: 0087's body
--       written inline, the overdue rows counted as (learner, course) pairs,
--       the arms summed, the view's rows with no membership test, and the
--       learners with a past due date and a status other than completed.
--       Over every organisation, a random uuid and null: one row, a count
--       between the largest arm and the sum of the arms, and latest_due
--       null exactly when the count is 0
--   (10) learner feedback, per product context (ADR 0024 steps 21 and 50):
--       responded statements on the 0107 seed's attempts of every kind and
--       on two more contexts (a second path PF of C1, a second journey day
--       of J's enrolment), each with its own stored time; every row of the
--       view, the rows and is_latest rows per context and per kind, and the
--       figures of each product, compared whole: feedback given in a path
--       or a journey no longer replaces the Individual answer; a granted
--       retake still replaces the first answer inside its own context; two
--       paths are two contexts; one learner with the course on two journey
--       days counts once per day; an open attempt counts; a revision row,
--       two previews and a reset row count nowhere; the same question id on
--       two courses stays apart; both verb spellings count; an unanswered
--       item is its own bucket; a comment is bucketed as __text__; the
--       wording is the newest of the product. An unknown kind, no kind, the
--       kind all or preview, or a path or journey with no instance or
--       another one answers no row; individual does not read the instance;
--       the one-argument form equals the Individual figures row for row.
--       Four controls must differ from the new objects: 0106's partition
--       written inline (7 counted rows where the view marks 12, and other
--       figures), the comment read of the course page before phase 7 (3
--       comments, the path's among them, under an Individual total of 2),
--       the products never merged (fb1's learners sum to 8 over the four
--       products, where 0106's rule gives 4), and the three statements on
--       open attempts, each counted. Over every row the product columns are
--       the attempt's and each group of course, learner, question and
--       context has one is_latest row; over every product the figures
--       recount from the view. As service_role (granted the tables the view
--       reads) the view and the one-argument form read the same rows
--   (11) the journey SQL on fixtures (ADR 0024 steps 13, 21, 45 and 52;
--       decision D17): organisation OS (timezone UTC), programs GA (two
--       versions, one in progress mode and counting Sundays), GB (no course
--       day, no deadline) and GC (four starts around today), and twelve
--       enrolments. First the database is as the section expects: no OS
--       yet, the view's overdue rows exactly the five enrolments of (9), and
--       the 0107 seed's enrolments EJ, ES, EB and EI on the columns that
--       do not depend on today. Then every column of v_journey_progress on the eleven rows
--       of OS: a failed open day that does not satisfy its rule blocks, an
--       unused grant or a live granted retake does not; a late day, the
--       mean score of the credited days' journey attempts, a legacy credit
--       with no score, a rest day, a credit on a day the pinned version does
--       not hold, progress mode, a future start, Sundays counted or skipped,
--       the deadline day itself not overdue; a reset enrolment has no row
--       and one row from the function. The two matviews after a plain and a
--       concurrent refresh, the first equal to the view, the second's counts summing to its totals and its totals
--       to the view's rows; the funnel by day id with the row for credits on
--       days no longer in the current version, no row for another
--       organisation or an unknown program, and the control, 0059's body
--       written inline, counting by day number and reading the reset
--       enrolment. The overdue count's journey arm, copied without a change
--       into pg_temp.arm_0109, agrees with the view's overdue rows enrolment
--       by enrolment over every organisation (ten in all), and
--       attention_overdue_count(OS) reads 5; the controls: the rows whose
--       status is not completed differ from the arm, and an active enrolment
--       of a paused program is counted by both. Over every row of the view:
--       one of the four words, the counts within their bounds, behind 0 or
--       pending minus 1, no next day once finished, overdue only when active
--       with a deadline, and the function's row for each enrolment equal to
--       the view's (no row for a random uuid)
--   (12) the parity pair journey against journey_enrollment_state (ADR 0024
--       steps 45, 62 and 63): the 17 cases of
--       fixtures/parity-journey.cases.json, which the scenario's cases step
--       loads, in the form of (5): each case's row compared with expect's
--       required_days, credited_days, next_day, next_day_id, finished and
--       resumable_day_ids and with every field of its state block (the
--       TypeScript twin's, which tests/unit/context-parity.test.ts compares
--       with computeJourneyState), the row agreeing with
--       journey_credit_state and journey_reminder_counts; the database's
--       clock at or after the file's now; a control case with state.pct and
--       state.behind_days changed reports exactly those two fields; 17 cases
--       (pinned), and nothing left behind
--   (13) the Overview objects on fixtures (ADR 0024 steps 21, 49 and 52):
--       organisation OV, whose learners hold Individual and path enrolments
--       in every status (a live granted retake after a fail and over a
--       stored path completion, a fail on a course that requires no pass, a
--       path with no step, an inactive member, a member removed since), OE
--       with no member, and in OS a second enrolment of one learner on one
--       program and one of a person who is a member of OV only. First the database
--       is as the section expects: no daily row, and OI, OP and OS of (9)
--       and (11) each in one product only. Then, after a plain refresh, the
--       16 dashboard rows of OV and every aggregate row of OV, OS, OI, OP and
--       OE, compared whole, and overview_unique_learners of the five (0 for
--       OE, a random uuid and null). The controls: OV with its learners
--       summed over the products differs, and so does OV with everyone
--       counted; the products' learners sum to 10 and 12 where the all rows
--       read 7 and 11; the Overview's overdue enrolments of OI (4) beside the
--       Attention Center's 3 learners. Over
--       every organisation: the dashboard, the view and a second projection
--       of the three views, with the membership read a second way, hold the
--       same rows; one row per enrolment; no
--       null and no fifth status; every aggregate row equals a recount from
--       the three views, adds up and follows from its parts; four roll-up
--       rows each; the counts and not_active together agree with the course, path and journey
--       enrolment matviews (a path with no step has no row there); a
--       concurrent refresh, the dashboard first, changes nothing. Then the
--       snapshot: the first call copies the aggregate whole, dated by its
--       refreshed_at; a second call, and one after a course assigned later
--       the same day, add and change nothing; an organisation created later
--       that day gets its four zero rows; one removed after the refresh gets
--       none and raises nothing; an update and a delete raise P0001 for the
--       owner too; the two checks, the key and the instance default hold;
--       removing an organisation takes its daily rows and no other. Its rows
--       are undone, so (14) starts with an empty daily table
--   (14) the three refresh functions (ADR 0024 steps 16, 21 and 71): the
--       15-minute run answers its two matviews and the sweep and stores no
--       day; the nightly run in one call answers its eleven matviews in the order of the parts, works
--       each journey out once (the engine's count of the calls), the
--       snapshot with the aggregate's row count and the sweep last, and a
--       course assigned just before it is in the aggregate (the dashboard is
--       refreshed first); a second run the same day stores nothing; each
--       run's log rows equal its entries, with none for the sweep. Then each
--       failure alone: the dashboard or the aggregate cannot refresh (the
--       snapshot is not run, no day is stored, the rest is refreshed);
--       another matview cannot (the day is stored); the snapshot raises
--       (only its entry carries the error, its message and not its detail);
--       the run log cannot be written (one more entry says so, for the part
--       it stops, and nothing else is undone); a stored time zone name the database does not know, put
--       there past the guard (only the journey rows fail, the two that read
--       them are not run, and neither that name nor a learner's value is in
--       the log or the answer); the journey rows cannot refresh (the two
--       that read them keep their rows and their time and say so; the
--       control: without the test they pass old rows off as new); a
--       result.success that is no JSON boolean stops no question matview;
--       an enrolment whose organisation is not its program's is in no
--       journey count, no overdue count and no Overview row. Then the four
--       parts, each called alone: from the same state they leave the same
--       rows in the eleven matviews and the same day as one nightly call,
--       compared both ways, each with its own log rows and no sweep; a
--       second part 4 the same day stores nothing; with the journey rows
--       unable to refresh parts 1 to 3 are as before and part 4 does not run
--       the two that read them and stores no day; any other number is 22023;
--       and, from the catalog, no matview of parts 1 to 3 reads another one,
--       itself or through views (the controls: the three such pairs of part
--       4, and two planted matviews placed in part 1)
--   (15) a path whose last open step was removed (ADR 0024 step 14; the
--       owner's answer to P2-Q3): organisations OF and OG, paths X, Y, W and
--       V, eleven learners. Before the step goes, and after the delete alone,
--       nobody completes; the call then completes the six learners whose
--       steps all read done (one by its stored fact, one with a live granted
--       retake, one inactive and one removed, who get no notice, one whose
--       claim exists already, who gets none either), dated now, with the steps and score of a sixth whom the
--       completion writer completes; a learner with an open or failed step,
--       one already completed, one not enrolled, another path, another
--       organisation and a path with no step left are untouched; a second
--       call, and the writer's calls afterwards, add nothing; attempts, step
--       facts, grants, points and journey rows are the same by count and md5
--   (16) the time zone guard of gamification_settings (ADR 0024 step 21): on
--       a new organisation's default row and on Org A's, five known names
--       and ten others (Factory among them, which the database lists), each as an update and as an insert with on conflict
--       do update, as postgres, service_role and an admin's session; the
--       refusal is 22023 with a message that holds no value; every stored
--       row passes; an update of another column does not run the guard
--   (17) v_individual_enrollment_status reads its enrolments from
--       v_course_enrollment_terms alone, so on every row of the database
--       that view and v_course_enrollments_expanded hold the same (course,
--       learner) pairs, each once, the status view one row for each, and no
--       learner is null (the check of 0107's asserts, on the last schema).
--       Three controls, each undone: the terms view without its Custom Group
--       arm, the enrolment view without it, and a learner turned null in
--       both
-- The fixture rows have ids whose last group starts 000109; (5)'s and (12)'s
-- rows are the parity files', ids 00000000-0000-0000-0107-... Every new
-- attempt names its context_kind. The whole file is one transaction that
-- ends in ROLLBACK. Every check raises 'assert-0109: (n) ...' on failure;
-- the runner then reports the file as failed and stops the scenario.
-- PGlite runs as postgres. Due dates compared with now() are 2000-01-01 or
-- 2999-01-01, and in (9) other days of 2000; one journey start of (9) is
-- today's date in Etc/GMT+12; the journey starts of (11) are days of 2000,
-- 2999-01-01 and today in UTC with its three neighbours.
begin;

create function pg_temp.as_owner_state(p_stmt text) returns text
language plpgsql as $$
declare
  got text := 'no error';
  n   bigint;
begin
  begin
    execute p_stmt;
    get diagnostics n = row_count;
    got := 'no error, ' || n || ' row(s)';
  exception when others then
    got := sqlstate;
  end;
  return got;
end
$$;

create function pg_temp.id_0109(p_tail text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-' || p_tail)::uuid
$$;

-- One enrolment of the view, rendered: status, passed, score, whether
-- started_at and completed_at are set, due_at and overdue; 'none' when the
-- reader sees no row.
create function pg_temp.row_0109(p_course uuid, p_user uuid) returns text language sql stable as $$
  select coalesce((
    select format('%s passed=%s score=%s started=%s completed=%s due=%s overdue=%s', v.status, v.passed::text,
                  coalesce(v.official_score::text, '-'), (v.started_at is not null)::text,
                  (v.completed_at is not null)::text,
                  coalesce(to_char(v.due_at at time zone 'UTC', 'YYYY-MM-DD'), '-'), v.overdue::text)
      from public.v_individual_enrollment_status v
     where v.course_id = p_course and v.user_id = p_user), 'none')
$$;

-- Every row of one organisation, rendered in one text (what an admin reads).
create function pg_temp.org_0109(p_org uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s/%s %s %s %s %s', right(v.course_id::text, 6), right(v.user_id::text, 6),
                                    v.status, v.passed, coalesce(v.official_score::text, '-'), v.overdue),
                             '; ' order by v.course_id, v.user_id), 'none')
    from public.v_individual_enrollment_status v
   where v.organization_id = p_org
$$;

-- ---------------------------------------------------------------------------
-- (0) the two objects, from outside the file
-- ---------------------------------------------------------------------------
do $$
declare
  bad text[] := '{}';
  v   text;
  m   record;
begin
  select string_agg(format('%s %s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
                           case when a.attnotnull then ' not null' else '' end,
                           coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '')), ', ' order by a.attnum)
    into v
    from pg_attribute a
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attrelid = to_regclass('public.report_refresh_log') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'id uuid not null default gen_random_uuid(), view_name text not null, '
                        || 'refreshed_at timestamp with time zone not null default now(), duration_ms numeric not null, '
                        || 'rows bigint, error text' then
    bad := bad || format('report_refresh_log columns: %s', coalesce(v, 'none'));
  end if;

  select string_agg(pg_get_indexdef(i.indexrelid), ' | ' order by pg_get_indexdef(i.indexrelid)) into v
    from pg_index i where i.indrelid = to_regclass('public.report_refresh_log');
  if v is distinct from 'CREATE INDEX report_refresh_log_view_time_idx ON public.report_refresh_log USING btree (view_name, refreshed_at DESC) | '
                        || 'CREATE UNIQUE INDEX report_refresh_log_pkey ON public.report_refresh_log USING btree (id)' then
    bad := bad || format('report_refresh_log indexes: %s', coalesce(v, 'none'));
  end if;

  if coalesce(obj_description(to_regclass('public.report_refresh_log'), 'pg_class'), '') !~ 'No learner data'
     or coalesce(obj_description(to_regclass('public.v_individual_enrollment_status'), 'pg_class'), '') !~ 'step 52' then
    bad := bad || 'a comment is missing on the table or the view'::text;
  end if;

  if not coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.report_refresh_log')), false) then
    bad := bad || 'report_refresh_log: row level security is off'::text;
  end if;
  select string_agg(format('%s|%s|%s|%s|%s|%s', p.polname, p.polcmd, p.polpermissive::text,
                           coalesce((select string_agg(case when x = 0 then 'public' else pg_get_userbyid(x) end, ',')
                                       from unnest(p.polroles) x), ''),
                           coalesce(pg_get_expr(p.polqual, p.polrelid), ''),
                           coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')), '; ')
    into v
    from pg_policy p where p.polrelid = to_regclass('public.report_refresh_log');
  if v is distinct from 'no direct access to report_refresh_log|*|true|public|false|false' then
    bad := bad || format('report_refresh_log policy rows: %s', coalesce(v, 'none'));
  end if;

  select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
    from pg_attribute a
   where a.attrelid = to_regclass('public.v_individual_enrollment_status') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'course_id uuid, user_id uuid, organization_id uuid, status text, passed boolean, '
                        || 'official_score numeric, started_at timestamp with time zone, '
                        || 'completed_at timestamp with time zone, due_at timestamp with time zone, overdue boolean' then
    bad := bad || format('v_individual_enrollment_status columns: %s', coalesce(v, 'none'));
  end if;
  if not exists (select 1 from pg_class c, unnest(c.reloptions) o
                  where c.oid = to_regclass('public.v_individual_enrollment_status')
                    and o in ('security_invoker=on', 'security_invoker=true')) then
    bad := bad || 'v_individual_enrollment_status is not security_invoker'::text;
  end if;

  -- the privilege matrix, every privilege of the three API roles and PUBLIC
  for m in
    select o.obj, r.rol, p.priv
    from (values ('public.report_refresh_log'), ('public.v_individual_enrollment_status')) as o(obj)
    cross join (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(priv)
    where has_table_privilege(r.rol, o.obj, p.priv)
          is distinct from (p.priv = 'select'
                            and (r.rol = 'service_role'
                                 or (r.rol = 'authenticated' and o.obj = 'public.v_individual_enrollment_status')))
  loop
    bad := bad || format('%s: %s %s differs from the expectation', m.obj, m.rol, m.priv);
  end loop;
  if exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
              where c.oid in (to_regclass('public.report_refresh_log'), to_regclass('public.v_individual_enrollment_status'))
                and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege on the table or the view'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) the four course and path report matviews, the two question matviews
-- and the three leaderboard matviews (ADR 0024 steps 21, 35 and 49), from
-- the catalog: kept is whether the matview must be the object
-- before-0109.sql found (same oid) or a recreated one; the columns of each
-- are the ones before-0109.sql kept, and a question matview's gain
-- context_kind, last; mv_product_leaderboard is new
do $$
declare
  bad text[] := '{}';
  v   text;
  pc  text;
  m   record;
  r   record;
  k   oid;
begin
  if to_regclass('pg_temp.pre_0109_matviews') is null then
    raise exception 'assert-0109: (0) the matview oids were not kept (before-0109.sql comes before this file)';
  end if;
  for r in
    select * from (values
      ('mv_course_enrollment_status', 'course_id',
       'course_id uuid, total_enrolled bigint, completed bigint, in_progress bigint, not_started bigint, '
       || 'refreshed_at timestamp with time zone',
       '{v_course_attempt_summary,v_course_enrollments_expanded}', true),
      ('mv_course_performance', 'course_id',
       'course_id uuid, total_enrolled bigint, total_completed bigint, total_passed bigint, total_failed bigint, '
       || 'completion_rate numeric, average_score numeric(5,4), average_time_minutes numeric(10,2), '
       || 'overall_rating numeric, rating_count bigint, refreshed_at timestamp with time zone',
       '{course_ratings,v_course_attempt_summary,v_course_enrollments_expanded}', true),
      ('mv_path_enrollment_status', 'path_id',
       'path_id uuid, total_enrolled bigint, completed bigint, in_progress bigint, not_started bigint, '
       || 'refreshed_at timestamp with time zone',
       '{v_context_attempt_summary,v_path_step_status}', false),
      ('mv_path_performance', 'path_id',
       'path_id uuid, total_enrolled bigint, total_completed bigint, total_passed bigint, total_failed bigint, '
       || 'completion_rate numeric, average_score numeric(5,4), average_time_minutes numeric(10,2), '
       || 'overall_rating numeric, rating_count bigint, refreshed_at timestamp with time zone',
       '{course_ratings,v_context_attempt_summary,v_path_step_status}', false),
      ('mv_course_interaction_breakdown', 'course_id, context_kind, interaction_id',
       'course_id uuid, interaction_id text, interaction_label text, total_responses bigint, '
       || 'distinct_learners bigint, correct_count bigint, incorrect_count bigint, correct_rate numeric, '
       || 'refreshed_at timestamp with time zone, context_kind text',
       '{course_attempts,course_versions,xapi_statements}', false),
      ('mv_course_interaction_top_wrong', 'course_id, context_kind, interaction_id, rank',
       'course_id uuid, interaction_id text, rank bigint, response text, freq bigint, '
       || 'refreshed_at timestamp with time zone, context_kind text',
       '{course_attempts,course_versions,xapi_statements}', false),
      ('mv_leaderboard', 'organization_id, user_id',
       'organization_id uuid, user_id uuid, first_name text, last_name text, email text, avatar_url text, '
       || 'total_xp integer, current_level integer, current_streak_days integer, longest_streak_days integer, '
       || 'courses_completed integer, badges_count bigint, xp_30d bigint, xp_prev_30d bigint, active_days_30d bigint, '
       || 'avg_score numeric, last_event_at timestamp with time zone, hidden boolean, rank_overall bigint, '
       || 'rank_most_active bigint, rank_highest_scorer bigint, rank_most_improved bigint, rank_longest_streak bigint, '
       || 'refreshed_at timestamp with time zone',
       '{courses,gamification_settings,profiles,user_badges,user_gamification,v_context_attempt_summary,xp_events}', false),
      ('mv_learner_metrics', 'organization_id, user_id',
       'organization_id uuid, user_id uuid, courses_assigned integer, courses_completed integer, avg_score numeric(6,4), '
       || 'refreshed_at timestamp with time zone',
       '{courses,learning_path_courses,organization_members,v_context_attempt_summary,v_course_enrollments_expanded,'
       || 'v_path_enrollments_expanded}', false)
    ) as t(name, key, cols, reads, kept)
  loop
    if not exists (select 1 from pg_class c
                    where c.oid = to_regclass('public.' || r.name) and c.relkind = 'm' and c.relispopulated) then
      bad := bad || format('%s is not a populated materialized view', r.name);
      continue;
    end if;

    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.' || r.name) and a.attnum > 0 and not a.attisdropped;
    if v is distinct from r.cols then
      bad := bad || format('%s columns: %s', r.name, coalesce(v, 'none'));
    end if;

    -- the columns kept, proven against the object before 0109: the course and
    -- path matviews' are the same; a question matview's are the same with
    -- context_kind appended
    select p.cols into pc from pg_temp.pre_0109_matviews p where p.name = r.name;
    if pc is null then
      bad := bad || format('%s: before-0109.sql kept no column list', r.name);
    elsif v is distinct from (case when r.name like 'mv\_course\_interaction\_%' then pc || ', context_kind text' else pc end) then
      bad := bad || format('%s columns: %s (before 0109: %s)', r.name, coalesce(v, 'none'), pc);
    end if;

    select string_agg(pg_get_indexdef(i.indexrelid), ' | ' order by pg_get_indexdef(i.indexrelid)) into v
      from pg_index i where i.indrelid = to_regclass('public.' || r.name);
    if v is distinct from format('CREATE UNIQUE INDEX %s_idx ON public.%s USING btree (%s)', r.name, r.name, r.key) then
      bad := bad || format('%s indexes: %s', r.name, coalesce(v, 'none'));
    end if;

    -- the relations the definition reads, through the matview's rewrite rule
    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}')::text into v
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.' || r.name);
    if v is distinct from r.reads then
      bad := bad || format('%s reads %s (expected %s)', r.name, v, r.reads);
    end if;

    -- the object before-0109.sql found, or a recreated one
    select p.rel_oid into k from pg_temp.pre_0109_matviews p where p.name = r.name;
    if k is null then
      bad := bad || format('%s: before-0109.sql kept no oid', r.name);
    elsif r.kept and k <> to_regclass('public.' || r.name)::oid then
      bad := bad || format('%s was recreated (expected the object before-0109.sql found)', r.name);
    elsif not r.kept and k = to_regclass('public.' || r.name)::oid then
      bad := bad || format('%s is the object before-0109.sql found (expected a recreated one)', r.name);
    end if;
  end loop;

  -- the privilege matrix of the three API roles (maintain included), and
  -- PUBLIC's: select for service_role only
  for m in
    select o.name, ro.rol, p.priv
    from unnest(array['mv_course_enrollment_status', 'mv_course_performance',
                      'mv_path_enrollment_status', 'mv_path_performance',
                      'mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong',
                      'mv_leaderboard', 'mv_learner_metrics', 'mv_product_leaderboard']) as o(name)
    cross join (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger'),
                       ('maintain')) as p(priv)
    where to_regclass('public.' || o.name) is not null
      and has_table_privilege(ro.rol, 'public.' || o.name, p.priv)
          is distinct from (p.priv = 'select' and ro.rol = 'service_role')
  loop
    bad := bad || format('%s: %s %s differs from the expectation', m.name, m.rol, m.priv);
  end loop;
  if exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
              where c.oid in (to_regclass('public.mv_course_enrollment_status'), to_regclass('public.mv_course_performance'),
                              to_regclass('public.mv_path_enrollment_status'), to_regclass('public.mv_path_performance'),
                              to_regclass('public.mv_course_interaction_breakdown'),
                              to_regclass('public.mv_course_interaction_top_wrong'),
                              to_regclass('public.mv_leaderboard'), to_regclass('public.mv_learner_metrics'),
                              to_regclass('public.mv_product_leaderboard'))
                and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege on a report or leaderboard matview'::text;
  end if;

  -- each question matview reads is_revision, context_kind and status of
  -- course_attempts (the attempt rule) and none of completion_status,
  -- success_status, completed_at and score (no result; the control: those
  -- four are columns of course_attempts), and carries a comment that names
  -- step 21
  for r in
    select n.name,
           (select count(distinct a.attname)
              from pg_rewrite w
              join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                              and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
              join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
             where w.ev_class = to_regclass('public.' || n.name)
               and d.refobjid = to_regclass('public.course_attempts')
               and a.attname in ('is_revision', 'context_kind', 'status')) as rule_cols,
           (select coalesce(string_agg(distinct a.attname::text, ',' order by a.attname::text), '')
              from pg_rewrite w
              join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                              and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
              join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
             where w.ev_class = to_regclass('public.' || n.name)
               and d.refobjid = to_regclass('public.course_attempts')
               and a.attname in ('completion_status', 'success_status', 'completed_at', 'score')) as result_cols,
           coalesce(obj_description(to_regclass('public.' || n.name), 'pg_class'), '') as note
      from unnest(array['mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong']) as n(name)
  loop
    if r.rule_cols <> 3 then
      bad := bad || format('%s reads %s of is_revision, context_kind and status of course_attempts (expected 3)', r.name, r.rule_cols);
    end if;
    if r.result_cols <> '' then
      bad := bad || format('%s reads course_attempts.%s, a column that says a result is done', r.name, r.result_cols);
    end if;
    -- the comment reads "ADR 0024 steps 21 and 49"
    if r.note !~ 'ADR 0024 steps? 21\M' then
      bad := bad || format('%s carries no comment that names step 21', r.name);
    end if;
  end loop;
  if (select count(*) from pg_attribute a
       where a.attrelid = to_regclass('public.course_attempts') and not a.attisdropped
         and a.attname in ('completion_status', 'success_status', 'completed_at', 'score')) <> 4 then
    bad := bad || 'the control: course_attempts lacks completion_status, success_status, completed_at or score'::text;
  end if;

  -- neither path matview reads a column named status, pass_required or
  -- completed (the control: the path views they read have such columns),
  -- and each carries a comment that names step 21
  for r in
    select n.name, rc.relname::text as rel, a.attname::text as col
      from unnest(array['mv_path_enrollment_status', 'mv_path_performance']) as n(name)
      join pg_rewrite w on w.ev_class = to_regclass('public.' || n.name)
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
      join pg_class rc on rc.oid = d.refobjid
      join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
     where a.attname in ('status', 'pass_required', 'completed')
  loop
    bad := bad || format('%s reads %s.%s', r.name, r.rel, r.col);
  end loop;
  if (select count(*) from pg_attribute a
       where (a.attrelid = to_regclass('public.v_path_progress') and a.attname in ('status', 'completed'))
          or (a.attrelid = to_regclass('public.v_path_step_status') and a.attname = 'pass_required')) <> 3 then
    bad := bad || 'the control: v_path_progress has no status or completed, or v_path_step_status no pass_required'::text;
  end if;
  if coalesce(obj_description(to_regclass('public.mv_path_enrollment_status'), 'pg_class'), '') !~ 'step 21'
     or coalesce(obj_description(to_regclass('public.mv_path_performance'), 'pg_class'), '') !~ 'step 21' then
    bad := bad || 'a path matview carries no comment that names step 21'::text;
  end if;

  -- mv_product_leaderboard (new, so not in pre_0109_matviews): a filled
  -- materialized view, its columns and types, its one unique index and the
  -- exact set of relations it reads
  if not exists (select 1 from pg_class c
                  where c.oid = to_regclass('public.mv_product_leaderboard') and c.relkind = 'm' and c.relispopulated) then
    bad := bad || 'mv_product_leaderboard is not a populated materialized view'::text;
  end if;
  if exists (select 1 from pg_temp.pre_0109_matviews p where p.name = 'mv_product_leaderboard') then
    bad := bad || 'mv_product_leaderboard existed before 0109'::text;
  end if;
  select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
    from pg_attribute a
   where a.attrelid = to_regclass('public.mv_product_leaderboard') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'organization_id uuid, context_kind text, instance_id uuid, user_id uuid, completions integer, '
                        || 'avg_score numeric(6,4), refreshed_at timestamp with time zone' then
    bad := bad || format('mv_product_leaderboard columns: %s', coalesce(v, 'none'));
  end if;
  select string_agg(pg_get_indexdef(i.indexrelid), ' | ' order by pg_get_indexdef(i.indexrelid)) into v
    from pg_index i where i.indrelid = to_regclass('public.mv_product_leaderboard');
  if v is distinct from 'CREATE UNIQUE INDEX mv_product_leaderboard_idx ON public.mv_product_leaderboard USING btree '
                        || '(organization_id, context_kind, instance_id, user_id)' then
    bad := bad || format('mv_product_leaderboard indexes: %s', coalesce(v, 'none'));
  end if;
  select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}')::text into v
    from pg_rewrite w
    join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                    and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
    join pg_class rc on rc.oid = d.refobjid
   where w.ev_class = to_regclass('public.mv_product_leaderboard');
  if v is distinct from '{courses,organization_members,v_context_attempt_summary}' then
    bad := bad || format('mv_product_leaderboard reads %s (expected {courses,organization_members,v_context_attempt_summary})', v);
  end if;

  -- each of the three leaderboard matviews reads official_attempt_id of
  -- v_context_attempt_summary, and no column named for a status, a
  -- completion or a pass rule (the control: v_context_attempt_summary has
  -- ever_completed and official_status), and carries a comment that names
  -- step 21
  for r in
    select n.name,
           exists (select 1
                     from pg_rewrite w
                     join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                     and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
                     join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
                    where w.ev_class = to_regclass('public.' || n.name)
                      and d.refobjid = to_regclass('public.v_context_attempt_summary')
                      and a.attname = 'official_attempt_id') as reads_official,
           (select coalesce(string_agg(distinct rc.relname || '.' || a.attname, ',' order by rc.relname || '.' || a.attname), '')
              from pg_rewrite w
              join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                              and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
              join pg_class rc on rc.oid = d.refobjid
              join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
             where w.ev_class = to_regclass('public.' || n.name)
               and a.attname in ('status', 'completion_status', 'success_status', 'latest_completion', 'latest_success',
                                 'latest_live_completion', 'latest_live_success', 'ever_completed', 'ever_passed',
                                 'official_status', 'pass_required')) as done_cols,
           coalesce(obj_description(to_regclass('public.' || n.name), 'pg_class'), '') as note
      from unnest(array['mv_leaderboard', 'mv_learner_metrics', 'mv_product_leaderboard']) as n(name)
  loop
    if not r.reads_official then
      bad := bad || format('%s does not read official_attempt_id of v_context_attempt_summary', r.name);
    end if;
    if r.done_cols <> '' then
      bad := bad || format('%s reads %s, a status, a completion or a pass rule', r.name, r.done_cols);
    end if;
    if r.note !~ 'ADR 0024 steps? 21\M' then
      bad := bad || format('%s carries no comment that names step 21', r.name);
    end if;
  end loop;
  if (select count(*) from pg_attribute a
       where a.attrelid = to_regclass('public.v_context_attempt_summary') and not a.attisdropped
         and a.attname in ('ever_completed', 'official_status')) <> 2 then
    bad := bad || 'the control: v_context_attempt_summary lacks ever_completed or official_status'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) the Attention Center's overdue count, public.attention_overdue_count(uuid)
-- (ADR 0024 step 21), last defined in 0087, from the catalog: exactly one
-- function of that name; its argument, result, language, volatility,
-- security definer, set-returning and pinned search_path, each read here
-- and equal to the row before-0109.sql kept (pg_temp.pre_0109_functions)
-- with jit off added, and the same oid; kept is whether its definition must be the one
-- before-0109.sql found (0087's, with no comment) or 0109's, replaced in
-- place: a definition other than the one kept, a comment that names step
-- 21, a body (comments dropped) that reads v_individual_enrollment_status,
-- v_path_progress and journey_enrollments and tests status = 'active', and
-- names none of course_attempts, course_assignments,
-- learning_path_assignments, completion_status and success_status. Then its
-- execute privilege: anon and authenticated may not call it, service_role
-- may, and PUBLIC holds nothing.
do $$
declare
  bad  text[] := '{}';
  kept constant boolean := false;
  n    bigint;
  src  text;
  f    record;
  p    record;
  m    record;
begin
  if to_regclass('pg_temp.pre_0109_functions') is null then
    raise exception 'assert-0109: (0) the function was not kept (before-0109.sql comes before this file)';
  end if;
  select count(*) into n from pg_proc pr
   where pr.pronamespace = 'public'::regnamespace and pr.proname = 'attention_overdue_count';
  if n <> 1 then
    bad := bad || format('%s function(s) named public.attention_overdue_count, not 1', n);
  end if;
  select pr.oid as fn_oid, pg_get_function_identity_arguments(pr.oid) as args,
         pg_get_function_result(pr.oid) as result, l.lanname::text as lang, pr.provolatile::text as volatile,
         pr.prosecdef as secdef, pr.proretset as retset, array_to_string(pr.proconfig, ',') as config,
         replace(pg_get_functiondef(pr.oid), chr(13), '') as def, obj_description(pr.oid, 'pg_proc') as note
    into f
    from pg_proc pr
    join pg_language l on l.oid = pr.prolang
   where pr.oid = to_regprocedure('public.attention_overdue_count(uuid)');
  if f.fn_oid is null then
    raise exception 'assert-0109: (0) public.attention_overdue_count(uuid) is missing';
  end if;
  select * into p from pg_temp.pre_0109_functions where name = 'attention_overdue_count';
  if p.fn_oid is null then
    raise exception 'assert-0109: (0) before-0109.sql kept no row for attention_overdue_count';
  end if;

  if concat_ws('|', f.args, f.result, f.lang, f.volatile, f.secdef::text, f.retset::text, f.config)
     is distinct from 'p_org uuid|TABLE(overdue_count integer, latest_due timestamp with time zone)|sql|s|true|true|search_path=public,jit=off' then
    bad := bad || format('attention_overdue_count reads %s',
                         concat_ws('|', f.args, f.result, f.lang, f.volatile, f.secdef::text, f.retset::text, f.config));
  end if;
  if (f.fn_oid, f.args, f.result, f.lang, f.volatile, f.secdef, f.retset, f.config)
     is distinct from (p.fn_oid, p.args, p.result, p.lang, p.volatile, p.secdef, p.retset, p.config || ',jit=off') then
    bad := bad || format('attention_overdue_count: its oid or an attribute differs from the row before-0109.sql kept (%s)',
                         concat_ws('|', p.fn_oid, p.args, p.result, p.lang, p.volatile, p.secdef::text, p.retset::text, p.config));
  end if;
  if kept then
    if f.def is distinct from p.def then
      bad := bad || 'attention_overdue_count: its definition is not the one before-0109.sql found'::text;
    end if;
    if f.note is not null then
      bad := bad || format('attention_overdue_count carries a comment (none expected): %s', f.note);
    end if;
  else
    if f.def is not distinct from p.def then
      bad := bad || 'attention_overdue_count: its definition is still the one before-0109.sql found'::text;
    end if;
    if coalesce(f.note, '') !~ 'ADR 0024 steps? 21\M' then
      bad := bad || 'attention_overdue_count carries no comment that names step 21'::text;
    end if;
    select regexp_replace(regexp_replace(pr.prosrc, '/\*.*?\*/', ' ', 'g'), '-{2}.*$', ' ', 'gn') into src
      from pg_proc pr where pr.oid = f.fn_oid;
    if not (src ~ '\mv_individual_enrollment_status\M' and src ~ '\mv_path_progress\M'
            and src ~ '\mjourney_enrollments\M' and src ~* 'status\s*=\s*''active''') then
      bad := bad || 'attention_overdue_count does not read v_individual_enrollment_status, v_path_progress and journey_enrollments with an active status test'::text;
    end if;
    if src ~ '\m(course_attempts|course_assignments|learning_path_assignments|completion_status|success_status)\M' then
      bad := bad || 'attention_overdue_count reads an attempt or an assignment itself, not the product views'::text;
    end if;
  end if;

  for m in
    select r.rol from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
     where has_function_privilege(r.rol, 'public.attention_overdue_count(uuid)', 'execute')
           is distinct from (r.rol = 'service_role')
  loop
    bad := bad || format('attention_overdue_count: execute for %s differs from the expectation', m.rol);
  end loop;
  if exists (select 1 from pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
              where pr.oid = to_regprocedure('public.attention_overdue_count(uuid)') and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege on attention_overdue_count'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) the Learner feedback view, public.v_course_feedback_responses (ADR
-- 0024 step 21), last defined in 0106 (ADR 0021), from the catalog: one
-- relation of that name, a view, security_invoker; its 25 earlier columns
-- by name and with their types, equal to the list before-0109.sql kept
-- (pg_temp.pre_0109_views); kept is whether it must be the object and the
-- definition before-0109.sql found, with 0106's comment, reading exactly
-- the six relations of 0106, or 0109's, replaced in place: the 25 columns
-- kept with context_kind, context_key, learning_path_id and
-- journey_program_id appended, a definition other than the one kept, a
-- comment that names ADR 0024 step 21 and ADR 0021, reading exactly those
-- six relations and journey_enrollments; of course_attempts it reads
-- context_key, context_kind, learning_path_id, is_revision, is_preview and
-- status, and none of completion_status, success_status, completed_at and
-- score (the control: course_attempts has those four columns). Its oid is
-- not compared then: 0109 replaces the view in place, and the reverse drops
-- and creates it before this file runs again. Then its privileges: the
-- matrix of the three API roles (maintain included) is true only for
-- service_role select, and PUBLIC holds nothing.
do $$
declare
  bad  text[] := '{}';
  kept constant boolean := false;
  more constant text := case when kept then '' else ', context_kind, context_key, learning_path_id, journey_program_id' end;
  more_typed constant text := case when kept then ''
                                   else ', context_kind text, context_key text, learning_path_id uuid, journey_program_id uuid' end;
  n    bigint;
  v    text;
  p    record;
  m    record;
begin
  if to_regclass('pg_temp.pre_0109_views') is null then
    raise exception 'assert-0109: (0) the feedback view was not kept (before-0109.sql comes before this file)';
  end if;
  select * into p from pg_temp.pre_0109_views where name = 'v_course_feedback_responses';
  if p.rel_oid is null then
    raise exception 'assert-0109: (0) before-0109.sql kept no row for v_course_feedback_responses';
  end if;
  select count(*) into n from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname = 'v_course_feedback_responses';
  if n <> 1 or not exists (select 1 from pg_class c
                            where c.oid = to_regclass('public.v_course_feedback_responses') and c.relkind = 'v') then
    raise exception 'assert-0109: (0) % relation(s) named public.v_course_feedback_responses, not one view', n;
  end if;
  if not exists (select 1 from pg_class c, unnest(c.reloptions) o
                  where c.oid = to_regclass('public.v_course_feedback_responses')
                    and o in ('security_invoker=on', 'security_invoker=true')) then
    bad := bad || 'v_course_feedback_responses is not security_invoker'::text;
  end if;

  select string_agg(a.attname, ', ' order by a.attnum) into v
    from pg_attribute a
   where a.attrelid = to_regclass('public.v_course_feedback_responses') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'statement_row_id, statement_id, attempt_id, user_id, organization_id, course_id, '
                        || 'course_version_id, package_id, slot_language, slot_display_name, email, first_name, '
                        || 'last_name, employee_id, stored, responded_at, interaction_id, interaction_type, question, '
                        || 'question_name, scale, choices, response, unanswered, is_latest' || more then
    bad := bad || format('v_course_feedback_responses column names: %s', coalesce(v, 'none'));
  end if;
  select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
    from pg_attribute a
   where a.attrelid = to_regclass('public.v_course_feedback_responses') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from p.cols || more_typed then
    bad := bad || format('v_course_feedback_responses columns: %s (before 0109: %s)', coalesce(v, 'none'), coalesce(p.cols, 'none'));
  end if;
  if v is distinct from 'statement_row_id uuid, statement_id uuid, attempt_id uuid, user_id uuid, organization_id uuid, '
                        || 'course_id uuid, course_version_id uuid, package_id uuid, slot_language text, '
                        || 'slot_display_name text, email text, first_name text, last_name text, employee_id text, '
                        || 'stored timestamp with time zone, responded_at text, interaction_id text, '
                        || 'interaction_type text, question jsonb, question_name jsonb, scale jsonb, choices jsonb, '
                        || 'response text, unanswered boolean, is_latest boolean' || more_typed then
    bad := bad || format('v_course_feedback_responses columns and types: %s', coalesce(v, 'none'));
  end if;

  if kept then
    if replace(pg_get_viewdef(to_regclass('public.v_course_feedback_responses'), true), chr(13), '') is distinct from p.def then
      bad := bad || 'v_course_feedback_responses: its definition is not the one before-0109.sql found'::text;
    end if;
    if to_regclass('public.v_course_feedback_responses')::oid <> p.rel_oid then
      bad := bad || 'v_course_feedback_responses is not the object before-0109.sql found'::text;
    end if;
    if coalesce(obj_description(to_regclass('public.v_course_feedback_responses'), 'pg_class'), '')
       not like 'Eligible learner feedback statements%(ADR 0021)%' then
      bad := bad || 'v_course_feedback_responses does not carry the comment of 0106'::text;
    end if;
    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}')::text into v
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.v_course_feedback_responses');
    if v is distinct from '{course_attempts,course_packages,course_versions,organization_members,profiles,xapi_statements}' then
      bad := bad || format('v_course_feedback_responses reads %s (expected the six relations of 0106)', v);
    end if;
  else
    if replace(pg_get_viewdef(to_regclass('public.v_course_feedback_responses'), true), chr(13), '') is not distinct from p.def then
      bad := bad || 'v_course_feedback_responses: its definition is still the one before-0109.sql found'::text;
    end if;
    if coalesce(obj_description(to_regclass('public.v_course_feedback_responses'), 'pg_class'), '') !~ 'ADR 0024 step 21\M'
       or coalesce(obj_description(to_regclass('public.v_course_feedback_responses'), 'pg_class'), '') !~ 'ADR 0021\M' then
      bad := bad || 'v_course_feedback_responses carries no comment that names ADR 0024 step 21 and ADR 0021'::text;
    end if;
    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}')::text into v
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.v_course_feedback_responses');
    if v is distinct from '{course_attempts,course_packages,course_versions,journey_enrollments,organization_members,profiles,xapi_statements}' then
      bad := bad || format('v_course_feedback_responses reads %s (expected the six relations of 0106 and journey_enrollments)', v);
    end if;
    select coalesce(string_agg(distinct a.attname::text, ',' order by a.attname::text), '') into v
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
      join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
     where w.ev_class = to_regclass('public.v_course_feedback_responses')
       and d.refobjid = to_regclass('public.course_attempts')
       and a.attname in ('context_key', 'context_kind', 'learning_path_id', 'is_revision', 'is_preview', 'status',
                         'completion_status', 'success_status', 'completed_at', 'score');
    if v is distinct from 'context_key,context_kind,is_preview,is_revision,learning_path_id,status' then
      bad := bad || format('v_course_feedback_responses reads course_attempts.{%s} (expected context_key, context_kind, '
                           || 'is_preview, is_revision, learning_path_id and status, and no column that says a result is done)', v);
    end if;
    if (select count(*) from pg_attribute a
         where a.attrelid = to_regclass('public.course_attempts') and not a.attisdropped
           and a.attname in ('completion_status', 'success_status', 'completed_at', 'score')) <> 4 then
      bad := bad || 'the control: course_attempts lacks completion_status, success_status, completed_at or score'::text;
    end if;
  end if;

  for m in
    select ro.rol, pr.priv
    from (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger'),
                       ('maintain')) as pr(priv)
    where has_table_privilege(ro.rol, 'public.v_course_feedback_responses', pr.priv)
          is distinct from (pr.priv = 'select' and ro.rol = 'service_role')
  loop
    bad := bad || format('v_course_feedback_responses: %s %s differs from the expectation', m.rol, m.priv);
  end loop;
  if exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
              where c.oid = to_regclass('public.v_course_feedback_responses') and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege on v_course_feedback_responses'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) the Learner feedback summary, public.course_feedback_summary (ADR 0024
-- step 21), last defined in 0106 (ADR 0021), from the catalog: the form
-- taking uuid, its argument, result, language, volatility, security
-- invoker, set-returning and pinned search_path, each read here and equal
-- to the row before-0109.sql kept (pg_temp.pre_0109_functions), no argument
-- default, and the same oid; kept is whether it must be the only function
-- of that name, with the definition and comment before-0109.sql found, or
-- 0109's: two functions of that name; the one-argument form replaced in
-- place, its definition other than the one kept, its comment naming the
-- Individual product and step 21, its body (comments dropped) calling the
-- three-argument form with individual and not reading the view; the
-- three-argument form new (no row kept), with the same result and
-- attributes, no argument default, a comment that names step 21, and a
-- body that reads the view's is_latest rows by product and holds no rule
-- of its own. Then the execute privilege of each form: anon and
-- authenticated may not call it, service_role may, and PUBLIC holds
-- nothing.
do $$
declare
  bad  text[] := '{}';
  kept constant boolean := false;
  forms constant int := case when kept then 1 else 2 end;
  n    bigint;
  src  text;
  f    record;
  p    record;
  m    record;
begin
  if to_regclass('pg_temp.pre_0109_functions') is null then
    raise exception 'assert-0109: (0) the function was not kept (before-0109.sql comes before this file)';
  end if;
  select count(*) into n from pg_proc pr
   where pr.pronamespace = 'public'::regnamespace and pr.proname = 'course_feedback_summary';
  if n <> forms then
    bad := bad || format('%s function(s) named public.course_feedback_summary, not %s', n, forms);
  end if;
  select pr.oid as fn_oid, pg_get_function_identity_arguments(pr.oid) as args,
         pg_get_function_result(pr.oid) as result, l.lanname::text as lang, pr.provolatile::text as volatile,
         pr.prosecdef as secdef, pr.proretset as retset, array_to_string(pr.proconfig, ',') as config,
         replace(pg_get_functiondef(pr.oid), chr(13), '') as def, obj_description(pr.oid, 'pg_proc') as note,
         pr.pronargdefaults as ndefaults
    into f
    from pg_proc pr
    join pg_language l on l.oid = pr.prolang
   where pr.oid = to_regprocedure('public.course_feedback_summary(uuid)');
  if f.fn_oid is null then
    raise exception 'assert-0109: (0) public.course_feedback_summary(uuid) is missing';
  end if;
  select * into p from pg_temp.pre_0109_functions where name = 'course_feedback_summary';
  if p.fn_oid is null then
    raise exception 'assert-0109: (0) before-0109.sql kept no row for course_feedback_summary';
  end if;

  if concat_ws('|', f.args, f.result, f.lang, f.volatile, f.secdef::text, f.retset::text, f.config)
     is distinct from 'p_course_id uuid|TABLE(interaction_id text, interaction_type text, response text, learners bigint, '
                      || 'responses bigint, first_at timestamp with time zone, last_at timestamp with time zone, '
                      || 'question jsonb, question_name jsonb, scale jsonb, choices jsonb, slot_languages text[])'
                      || '|sql|s|false|true|search_path=public' then
    bad := bad || format('course_feedback_summary(uuid) reads %s',
                         concat_ws('|', f.args, f.result, f.lang, f.volatile, f.secdef::text, f.retset::text, f.config));
  end if;
  if (f.fn_oid, f.args, f.result, f.lang, f.volatile, f.secdef, f.retset, f.config, f.ndefaults)
     is distinct from (p.fn_oid, p.args, p.result, p.lang, p.volatile, p.secdef, p.retset, p.config, p.ndefaults) then
    bad := bad || format('course_feedback_summary(uuid): its oid or an attribute differs from the row before-0109.sql kept (%s)',
                         concat_ws('|', p.fn_oid, p.args, p.result, p.lang, p.volatile, p.secdef::text, p.retset::text,
                                   p.config, p.ndefaults));
  end if;
  if f.ndefaults <> 0 then
    bad := bad || format('course_feedback_summary(uuid) has %s argument default(s), not 0', f.ndefaults);
  end if;
  if kept then
    if f.def is distinct from p.def then
      bad := bad || 'course_feedback_summary(uuid): its definition is not the one before-0109.sql found'::text;
    end if;
    if coalesce(f.note, '') not like 'Learner feedback figures per question and bucket for one course (ADR 0021)%' then
      bad := bad || format('course_feedback_summary(uuid) does not carry the comment of 0106: %s', coalesce(f.note, 'none'));
    end if;
  else
    if f.def is not distinct from p.def then
      bad := bad || 'course_feedback_summary(uuid): its definition is still the one before-0109.sql found'::text;
    end if;
    if coalesce(f.note, '') !~ '\mIndividual\M' or coalesce(f.note, '') !~ 'ADR 0024 steps? 21\M' then
      bad := bad || format('course_feedback_summary(uuid) carries no comment that names the Individual product and step 21: %s',
                           coalesce(f.note, 'none'));
    end if;
    select regexp_replace(regexp_replace(pr.prosrc, '/\*.*?\*/', ' ', 'g'), '-{2}.*$', ' ', 'gn') into src
      from pg_proc pr where pr.oid = f.fn_oid;
    if src !~ 'course_feedback_summary\s*\(\s*p_course_id\s*,\s*''individual''' or src ~ '\mv_course_feedback_responses\M' then
      bad := bad || 'course_feedback_summary(uuid) does not call the three-argument form with individual, or reads the view itself'::text;
    end if;

    -- the three-argument form, new
    select pr.oid as fn_oid, pg_get_function_identity_arguments(pr.oid) as args,
           pg_get_function_result(pr.oid) as result, l.lanname::text as lang, pr.provolatile::text as volatile,
           pr.prosecdef as secdef, pr.proretset as retset, array_to_string(pr.proconfig, ',') as config,
           obj_description(pr.oid, 'pg_proc') as note, pr.pronargdefaults as ndefaults
      into f
      from pg_proc pr
      join pg_language l on l.oid = pr.prolang
     where pr.oid = to_regprocedure('public.course_feedback_summary(uuid,text,uuid)');
    if f.fn_oid is null then
      raise exception 'assert-0109: (0) public.course_feedback_summary(uuid, text, uuid) is missing';
    end if;
    if exists (select 1 from pg_temp.pre_0109_functions where name = 'course_feedback_summary' and args <> 'p_course_id uuid') then
      bad := bad || 'before-0109.sql kept a second row for course_feedback_summary (the three-argument form existed before 0109)'::text;
    end if;
    if concat_ws('|', f.args, f.result, f.lang, f.volatile, f.secdef::text, f.retset::text, f.config)
       is distinct from 'p_course_id uuid, p_context_kind text, p_instance_id uuid|TABLE(interaction_id text, '
                        || 'interaction_type text, response text, learners bigint, responses bigint, '
                        || 'first_at timestamp with time zone, last_at timestamp with time zone, question jsonb, '
                        || 'question_name jsonb, scale jsonb, choices jsonb, slot_languages text[])'
                        || '|sql|s|false|true|search_path=public' then
      bad := bad || format('course_feedback_summary(uuid, text, uuid) reads %s',
                           concat_ws('|', f.args, f.result, f.lang, f.volatile, f.secdef::text, f.retset::text, f.config));
    end if;
    if f.ndefaults <> 0 then
      bad := bad || format('course_feedback_summary(uuid, text, uuid) has %s argument default(s), not 0', f.ndefaults);
    end if;
    if coalesce(f.note, '') !~ 'ADR 0024 steps? 21\M' then
      bad := bad || 'course_feedback_summary(uuid, text, uuid) carries no comment that names step 21'::text;
    end if;
    select regexp_replace(regexp_replace(pr.prosrc, '/\*.*?\*/', ' ', 'g'), '-{2}.*$', ' ', 'gn') into src
      from pg_proc pr where pr.oid = f.fn_oid;
    if not (src ~ '\mv_course_feedback_responses\M' and src ~ '\mis_latest\M' and src ~ '\mcontext_kind\M'
            and src ~ '\mlearning_path_id\M' and src ~ '\mjourney_program_id\M') then
      bad := bad || 'course_feedback_summary(uuid, text, uuid) does not read the view''s is_latest rows by product'::text;
    end if;
    if src ~ '\m(course_attempts|xapi_statements|row_number|completion_status|success_status)\M' then
      bad := bad || 'course_feedback_summary(uuid, text, uuid) holds a rule of its own, not the view''s'::text;
    end if;
  end if;

  for m in
    select s.sig, r.rol
      from (values ('public.course_feedback_summary(uuid)'), ('public.course_feedback_summary(uuid,text,uuid)')) as s(sig)
      cross join (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
     where to_regprocedure(s.sig) is not null
       and has_function_privilege(r.rol, s.sig, 'execute') is distinct from (r.rol = 'service_role')
  loop
    bad := bad || format('%s: execute for %s differs from the expectation', m.sig, m.rol);
  end loop;
  if exists (select 1 from pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
              where pr.pronamespace = 'public'::regnamespace and pr.proname = 'course_feedback_summary'
                and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege on a function named course_feedback_summary'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) the journey day funnel, public.journey_day_funnel(uuid), last defined
-- in 0059 (the journey admin page reads it), from the catalog: exactly one
-- function of that name; its argument, result, language, volatility,
-- security definer, set-returning and pinned search_path, each read here;
-- kept is whether it must be the object before-0109.sql found
-- (pg_temp.pre_0109_functions): the same oid, definition and comment. 0109
-- leaves it untouched (ADR 0024 step 21), so kept is true. Then its execute
-- privilege: authenticated and service_role may call it, anon may not, and
-- among the API roles and PUBLIC its ACL is exactly what before-0109.sql
-- found (0059's two grants).
do $$
declare
  bad  text[] := '{}';
  kept constant boolean := true;
  n    bigint;
  acl  text;
  f    record;
  p    record;
  m    record;
begin
  if to_regclass('pg_temp.pre_0109_functions') is null then
    raise exception 'assert-0109: (0) the function was not kept (before-0109.sql comes before this file)';
  end if;
  select count(*) into n from pg_proc pr
   where pr.pronamespace = 'public'::regnamespace and pr.proname = 'journey_day_funnel';
  if n <> 1 then
    bad := bad || format('%s function(s) named public.journey_day_funnel, not 1', n);
  end if;
  select pr.oid as fn_oid, pg_get_function_identity_arguments(pr.oid) as args,
         pg_get_function_result(pr.oid) as result, l.lanname::text as lang, pr.provolatile::text as volatile,
         pr.prosecdef as secdef, pr.proretset as retset, array_to_string(pr.proconfig, ',') as config,
         replace(pg_get_functiondef(pr.oid), chr(13), '') as def, obj_description(pr.oid, 'pg_proc') as note,
         pr.pronargdefaults as ndefaults
    into f
    from pg_proc pr
    join pg_language l on l.oid = pr.prolang
   where pr.oid = to_regprocedure('public.journey_day_funnel(uuid)');
  if f.fn_oid is null then
    raise exception 'assert-0109: (0) public.journey_day_funnel(uuid) is missing';
  end if;
  select * into p from pg_temp.pre_0109_functions where name = 'journey_day_funnel';
  if p.fn_oid is null then
    raise exception 'assert-0109: (0) before-0109.sql kept no row for journey_day_funnel';
  end if;

  if concat_ws('|', f.args, f.result, f.lang, f.volatile, f.secdef::text, f.retset::text, f.config)
     is distinct from 'p_program_id uuid|TABLE(day_number integer, learners integer)|plpgsql|v|true|true|search_path=public' then
    bad := bad || format('journey_day_funnel reads %s',
                         concat_ws('|', f.args, f.result, f.lang, f.volatile, f.secdef::text, f.retset::text, f.config));
  end if;
  if (f.args, f.result, f.lang, f.volatile, f.secdef, f.retset, f.config, f.ndefaults)
     is distinct from (p.args, p.result, p.lang, p.volatile, p.secdef, p.retset, p.config, p.ndefaults) then
    bad := bad || format('journey_day_funnel: an attribute differs from the row before-0109.sql kept (%s)',
                         concat_ws('|', p.args, p.result, p.lang, p.volatile, p.secdef::text, p.retset::text, p.config,
                                   p.ndefaults));
  end if;
  if kept then
    if f.fn_oid <> p.fn_oid then
      bad := bad || 'journey_day_funnel is not the object before-0109.sql found'::text;
    end if;
    if f.def is distinct from p.def then
      bad := bad || 'journey_day_funnel: its definition is not the one before-0109.sql found'::text;
    end if;
    if f.note is distinct from p.comment then
      bad := bad || format('journey_day_funnel: its comment %s is not the one before-0109.sql found (%s)',
                           coalesce(f.note, 'none'), coalesce(p.comment, 'none'));
    end if;
  end if;

  for m in
    select r.rol from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
     where has_function_privilege(r.rol, 'public.journey_day_funnel(uuid)', 'execute')
           is distinct from (r.rol <> 'anon')
  loop
    bad := bad || format('journey_day_funnel: execute for %s differs from the expectation', m.rol);
  end loop;
  select coalesce(string_agg(case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end
                             || '=' || x.privilege_type, ',' order by 1), '')
    into acl
    from pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
   where pr.oid = f.fn_oid
     and (x.grantee = 0 or x.grantee in (select ro.oid from pg_roles ro
                                          where ro.rolname in ('anon', 'authenticated', 'service_role')));
  if acl is distinct from 'authenticated=EXECUTE,service_role=EXECUTE' then
    bad := bad || format('journey_day_funnel: the ACL gives %s (expected authenticated=EXECUTE,service_role=EXECUTE)',
                         coalesce(nullif(acl, ''), 'nothing'));
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) the journey SQL (ADR 0024 steps 21 and 45), new, from the catalog:
-- journey_enrollment_state(uuid) and journey_day_funnel_svc(uuid, uuid), one
-- function of each name, each with its result, language sql, stable,
-- security invoker, set-returning and no argument default, the state
-- function's settings equal to journey_credit_state(uuid[])'s and the
-- funnel's holding a search_path entry; the state body (comments dropped)
-- reads journey_credit_state, v_context_attempt_summary and
-- journey_attempt_satisfies, the funnel body journey_day_progress,
-- current_version_id, legacy_cross_context and 'reset', and neither names
-- auth.uid, is_org_admin or instance_pass_required; v_journey_progress, one
-- view, security_invoker, its 31 columns with their types, reading exactly
-- journey_enrollments and depending on journey_enrollment_state;
-- mv_journey_progress, one filled matview with the view's columns and types,
-- its one unique index on enrollment_id, reading exactly the view;
-- mv_journey_enrollment_status, one filled matview, its 14 columns with
-- their types, its one unique index on (program_id, version_id), reading
-- exactly journey_day_progress and mv_journey_progress. None of the five has
-- a row in the pre_0109 tables (each is new), and each carries a comment
-- that names step 21. The privilege matrix of the three API roles (maintain
-- included on the three relations): select on the view and the matviews and
-- execute on the two functions for service_role only, and nothing for
-- PUBLIC.
do $$
declare
  bad text[] := '{}';
  n   bigint;
  v   text;
  m   record;
begin
  for m in
    select * from (values
      ('journey_enrollment_state', 'public.journey_enrollment_state(uuid)', 'p_enrollment_id uuid',
       'TABLE(enrollment_id uuid, status text, started_at timestamp with time zone, days_total integer, '
       || 'required_days integer, credited_days integer, allowed_day integer, current_day integer, next_day integer, '
       || 'next_day_id uuid, today_unlocked boolean, openable_day integer, pending_days integer, behind_days integer, '
       || 'days_remaining integer, pct integer, finished boolean, resumable_day_ids uuid[], blocked_failed boolean, '
       || 'late_days integer, journey_score numeric, deadline_date date, deadline_at timestamp with time zone, '
       || 'overdue boolean)'),
      ('journey_day_funnel_svc', 'public.journey_day_funnel_svc(uuid,uuid)', 'p_program_id uuid, p_org uuid',
       'TABLE(day_id uuid, day_number integer, learners integer, legacy_learners integer)')
    ) as t(name, sig, args, result)
  loop
    select count(*) into n from pg_proc pr
     where pr.pronamespace = 'public'::regnamespace and pr.proname = m.name;
    if n <> 1 or to_regprocedure(m.sig) is null then
      bad := bad || format('%s function(s) named public.%s, not the one %s', n, m.name, m.sig);
      continue;
    end if;
    select concat_ws('|', pg_get_function_identity_arguments(pr.oid), pg_get_function_result(pr.oid), l.lanname,
                     pr.provolatile, pr.prosecdef::text, pr.proretset::text, pr.pronargdefaults)
      into v
      from pg_proc pr
      join pg_language l on l.oid = pr.prolang
     where pr.oid = to_regprocedure(m.sig);
    if v is distinct from m.args || '|' || m.result || '|sql|s|false|true|0' then
      bad := bad || format('%s reads %s', m.sig, coalesce(v, 'none'));
    end if;
    if not exists (select 1 from pg_proc pr, unnest(pr.proconfig) c
                    where pr.oid = to_regprocedure(m.sig) and c like 'search_path=%') then
      bad := bad || format('%s pins no search_path', m.sig);
    end if;
    if exists (select 1 from pg_temp.pre_0109_functions where name = m.name) then
      bad := bad || format('%s existed before 0109', m.sig);
    end if;
    if coalesce(obj_description(to_regprocedure(m.sig), 'pg_proc'), '') !~ 'ADR 0024 steps? 21\M' then
      bad := bad || format('%s carries no comment that names step 21', m.sig);
    end if;
    select regexp_replace(regexp_replace(pr.prosrc, '/\*.*?\*/', ' ', 'g'), '-{2}.*$', ' ', 'gn') into v
      from pg_proc pr where pr.oid = to_regprocedure(m.sig);
    if v ~ '\m(auth\.uid|is_org_admin|instance_pass_required)\M' then
      bad := bad || format('%s names auth.uid, is_org_admin or instance_pass_required', m.sig);
    end if;
    if m.name = 'journey_enrollment_state'
       and not (v ~ '\mjourney_credit_state\M' and v ~ '\mv_context_attempt_summary\M'
                and v ~ '\mjourney_attempt_satisfies\M') then
      bad := bad || 'journey_enrollment_state does not read journey_credit_state, v_context_attempt_summary and journey_attempt_satisfies'::text;
    end if;
    if m.name = 'journey_day_funnel_svc'
       and not (v ~ '\mjourney_day_progress\M' and v ~ '\mcurrent_version_id\M'
                and v ~ '\mlegacy_cross_context\M' and v ~ '''reset''') then
      bad := bad || 'journey_day_funnel_svc does not read journey_day_progress, current_version_id, legacy_cross_context and ''reset'''::text;
    end if;
  end loop;
  -- the state function's settings are journey_credit_state's (0107's form)
  -- and jit off
  if (select array_to_string(pr.proconfig, ',') from pg_proc pr
       where pr.oid = to_regprocedure('public.journey_enrollment_state(uuid)'))
     is distinct from
     (select array_to_string(pr.proconfig, ',') || ',jit=off' from pg_proc pr
       where pr.oid = to_regprocedure('public.journey_credit_state(uuid[])')) then
    bad := bad || 'journey_enrollment_state: its settings are not journey_credit_state''s and jit off'::text;
  end if;

  -- the view
  if not exists (select 1 from pg_class c
                  where c.oid = to_regclass('public.v_journey_progress') and c.relkind = 'v') then
    bad := bad || 'v_journey_progress is not a view'::text;
  end if;
  if not exists (select 1 from pg_class c, unnest(c.reloptions) o
                  where c.oid = to_regclass('public.v_journey_progress')
                    and o in ('security_invoker=on', 'security_invoker=true')) then
    bad := bad || 'v_journey_progress is not security_invoker'::text;
  end if;
  select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
    from pg_attribute a
   where a.attrelid = to_regclass('public.v_journey_progress') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'enrollment_id uuid, organization_id uuid, program_id uuid, version_id uuid, user_id uuid, '
                        || 'enrollment_status text, start_date date, completed_at timestamp with time zone, status text, '
                        || 'started_at timestamp with time zone, days_total integer, required_days integer, '
                        || 'credited_days integer, allowed_day integer, current_day integer, next_day integer, '
                        || 'next_day_id uuid, today_unlocked boolean, openable_day integer, pending_days integer, '
                        || 'behind_days integer, days_remaining integer, pct integer, finished boolean, '
                        || 'resumable_day_ids uuid[], blocked_failed boolean, late_days integer, journey_score numeric, '
                        || 'deadline_date date, deadline_at timestamp with time zone, overdue boolean' then
    bad := bad || format('v_journey_progress columns: %s', coalesce(v, 'none'));
  end if;
  select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}')::text into v
    from pg_rewrite w
    join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                    and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
    join pg_class rc on rc.oid = d.refobjid
   where w.ev_class = to_regclass('public.v_journey_progress');
  if v is distinct from '{journey_enrollments}' then
    bad := bad || format('v_journey_progress reads %s (expected {journey_enrollments})', v);
  end if;
  if not exists (select 1 from pg_rewrite w
                   join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                   and d.refclassid = 'pg_proc'::regclass
                  where w.ev_class = to_regclass('public.v_journey_progress')
                    and d.refobjid = to_regprocedure('public.journey_enrollment_state(uuid)')) then
    bad := bad || 'v_journey_progress does not depend on journey_enrollment_state'::text;
  end if;
  if exists (select 1 from pg_temp.pre_0109_views where name = 'v_journey_progress') then
    bad := bad || 'v_journey_progress existed before 0109'::text;
  end if;
  if coalesce(obj_description(to_regclass('public.v_journey_progress'), 'pg_class'), '') !~ 'ADR 0024 steps? 21\M' then
    bad := bad || 'v_journey_progress carries no comment that names step 21'::text;
  end if;

  -- the view's rows as the nightly run keeps them
  if not exists (select 1 from pg_class c
                  where c.oid = to_regclass('public.mv_journey_progress') and c.relkind = 'm' and c.relispopulated) then
    bad := bad || 'mv_journey_progress is not a populated materialized view'::text;
  end if;
  if (select array_agg(row(a.attname, a.atttypid, a.atttypmod)::text order by a.attnum) from pg_attribute a
       where a.attrelid = to_regclass('public.mv_journey_progress') and a.attnum > 0 and not a.attisdropped)
     is distinct from
     (select array_agg(row(a.attname, a.atttypid, a.atttypmod)::text order by a.attnum) from pg_attribute a
       where a.attrelid = to_regclass('public.v_journey_progress') and a.attnum > 0 and not a.attisdropped) then
    bad := bad || 'mv_journey_progress: its columns are not the view''s'::text;
  end if;
  select string_agg(pg_get_indexdef(i.indexrelid), ' | ') into v
    from pg_index i where i.indrelid = to_regclass('public.mv_journey_progress');
  if v is distinct from 'CREATE UNIQUE INDEX mv_journey_progress_idx ON public.mv_journey_progress USING btree (enrollment_id)' then
    bad := bad || format('mv_journey_progress indexes: %s', coalesce(v, 'none'));
  end if;
  select string_agg(distinct rc.relname::text, ',') into v
    from pg_rewrite w
    join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                    and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
    join pg_class rc on rc.oid = d.refobjid
   where w.ev_class = to_regclass('public.mv_journey_progress');
  if v is distinct from 'v_journey_progress' then
    bad := bad || format('mv_journey_progress reads %s (expected v_journey_progress)', v);
  end if;
  if exists (select 1 from pg_temp.pre_0109_matviews where name = 'mv_journey_progress') then
    bad := bad || 'mv_journey_progress existed before 0109'::text;
  end if;
  if coalesce(obj_description(to_regclass('public.mv_journey_progress'), 'pg_class'), '') !~ 'ADR 0024 steps? 21\M' then
    bad := bad || 'mv_journey_progress carries no comment that names step 21'::text;
  end if;

  -- the matview
  if not exists (select 1 from pg_class c
                  where c.oid = to_regclass('public.mv_journey_enrollment_status') and c.relkind = 'm' and c.relispopulated) then
    bad := bad || 'mv_journey_enrollment_status is not a populated materialized view'::text;
  end if;
  select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
    from pg_attribute a
   where a.attrelid = to_regclass('public.mv_journey_enrollment_status') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'organization_id uuid, program_id uuid, version_id uuid, total_enrolled bigint, '
                        || 'not_started bigint, in_progress bigint, completed bigint, failed bigint, overdue bigint, '
                        || 'behind bigint, late_days bigint, legacy_credits bigint, average_score numeric(5,4), '
                        || 'refreshed_at timestamp with time zone' then
    bad := bad || format('mv_journey_enrollment_status columns: %s', coalesce(v, 'none'));
  end if;
  select string_agg(pg_get_indexdef(i.indexrelid), ' | ' order by pg_get_indexdef(i.indexrelid)) into v
    from pg_index i where i.indrelid = to_regclass('public.mv_journey_enrollment_status');
  if v is distinct from 'CREATE UNIQUE INDEX mv_journey_enrollment_status_idx ON public.mv_journey_enrollment_status '
                        || 'USING btree (program_id, version_id)' then
    bad := bad || format('mv_journey_enrollment_status indexes: %s', coalesce(v, 'none'));
  end if;
  select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}')::text into v
    from pg_rewrite w
    join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                    and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
    join pg_class rc on rc.oid = d.refobjid
   where w.ev_class = to_regclass('public.mv_journey_enrollment_status');
  if v is distinct from '{journey_day_progress,mv_journey_progress}' then
    bad := bad || format('mv_journey_enrollment_status reads %s (expected {journey_day_progress,mv_journey_progress})', v);
  end if;
  if exists (select 1 from pg_temp.pre_0109_matviews where name = 'mv_journey_enrollment_status') then
    bad := bad || 'mv_journey_enrollment_status existed before 0109'::text;
  end if;
  if coalesce(obj_description(to_regclass('public.mv_journey_enrollment_status'), 'pg_class'), '') !~ 'ADR 0024 steps? 21\M' then
    bad := bad || 'mv_journey_enrollment_status carries no comment that names step 21'::text;
  end if;

  -- the privileges: the matrix of the three API roles, and PUBLIC's
  for m in
    select o.obj, ro.rol, p.priv
    from (values ('public.v_journey_progress'), ('public.mv_journey_progress'), ('public.mv_journey_enrollment_status')) as o(obj)
    cross join (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger'),
                       ('maintain')) as p(priv)
    where to_regclass(o.obj) is not null
      and has_table_privilege(ro.rol, o.obj, p.priv) is distinct from (p.priv = 'select' and ro.rol = 'service_role')
  loop
    bad := bad || format('%s: %s %s differs from the expectation', m.obj, m.rol, m.priv);
  end loop;
  for m in
    select s.sig, ro.rol
      from (values ('public.journey_enrollment_state(uuid)'), ('public.journey_day_funnel_svc(uuid,uuid)')) as s(sig)
      cross join (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
     where to_regprocedure(s.sig) is not null
       and has_function_privilege(ro.rol, s.sig, 'execute') is distinct from (ro.rol = 'service_role')
  loop
    bad := bad || format('%s: execute for %s differs from the expectation', m.sig, m.rol);
  end loop;
  if exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
              where c.oid in (to_regclass('public.v_journey_progress'), to_regclass('public.mv_journey_progress'),
                              to_regclass('public.mv_journey_enrollment_status'))
                and x.grantee = 0)
     or exists (select 1 from pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
                 where pr.oid in (to_regprocedure('public.journey_enrollment_state(uuid)'),
                                  to_regprocedure('public.journey_day_funnel_svc(uuid,uuid)'))
                   and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege on an object of the journey SQL'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) the Overview objects (ADR 0024 steps 21, 49 and 52), new, from the
-- catalog: product_metrics_daily, one table, its 15 columns with their
-- types, not null and defaults (instance_id the zero uuid, created_at
-- now()), its primary key, its two checks and its foreign key to
-- organizations with delete cascade and no other key or check, row level
-- security on and not forced, exactly one access rule (for all, false and
-- false) and one user trigger, before update or delete, for each row,
-- enabled, calling product_metrics_daily_append_only(); v_product_enrollments,
-- one view, security_invoker, its 12 columns with their types, reading
-- exactly the three product views and organization_members; mv_product_dashboard and
-- mv_product_dashboard_agg, one filled matview each, their 13 columns with
-- their types, the one unique index of each, reading exactly
-- v_product_enrollments, mv_journey_progress and organization_members, and
-- mv_product_dashboard and organizations; the
-- three functions, one of each name, with argument, result, language,
-- volatility, security definer on the snapshot only, not set-returning, no
-- argument default and a pinned search_path. None of the seven has a row in
-- the pre_0109 tables (each is new), and the four relations and the two
-- functions that are not the trigger's carry a comment that names ADR 0024.
-- The privilege matrix of the three API roles (maintain included): select
-- on the four relations and execute on the three functions for service_role
-- only, and nothing for PUBLIC.
do $$
declare
  bad text[] := '{}';
  n   bigint;
  v   text;
  m   record;
begin
  -- the three functions
  for m in
    select * from (values
      ('product_metrics_daily_append_only', 'public.product_metrics_daily_append_only()',
       '|trigger|plpgsql|v|false|false|0', false),
      ('overview_unique_learners', 'public.overview_unique_learners(uuid)',
       'p_org uuid|integer|sql|s|false|false|0', true),
      ('snapshot_product_metrics', 'public.snapshot_product_metrics()',
       '|integer|sql|v|true|false|0', true)
    ) as t(name, sig, attrs, commented)
  loop
    select count(*) into n from pg_proc pr
     where pr.pronamespace = 'public'::regnamespace and pr.proname = m.name;
    if n <> 1 or to_regprocedure(m.sig) is null then
      bad := bad || format('%s function(s) named public.%s, not the one %s', n, m.name, m.sig);
      continue;
    end if;
    select concat_ws('|', pg_get_function_identity_arguments(pr.oid), pg_get_function_result(pr.oid), l.lanname,
                     pr.provolatile, pr.prosecdef::text, pr.proretset::text, pr.pronargdefaults)
      into v
      from pg_proc pr
      join pg_language l on l.oid = pr.prolang
     where pr.oid = to_regprocedure(m.sig);
    if v is distinct from m.attrs then
      bad := bad || format('%s reads %s (expected %s)', m.sig, coalesce(v, 'none'), m.attrs);
    end if;
    if (select array_to_string(pr.proconfig, ',') from pg_proc pr where pr.oid = to_regprocedure(m.sig))
       is distinct from 'search_path=pg_catalog, public' then
      bad := bad || format('%s does not pin search_path to pg_catalog, public', m.sig);
    end if;
    if exists (select 1 from pg_temp.pre_0109_functions where name = m.name) then
      bad := bad || format('%s existed before 0109', m.sig);
    end if;
    if m.commented and coalesce(obj_description(to_regprocedure(m.sig), 'pg_proc'), '') !~ 'ADR 0024\M' then
      bad := bad || format('%s carries no comment that names ADR 0024', m.sig);
    end if;
  end loop;

  -- the table
  if not exists (select 1 from pg_class c
                  where c.oid = to_regclass('public.product_metrics_daily') and c.relkind = 'r'
                    and c.relrowsecurity and not c.relforcerowsecurity) then
    bad := bad || 'product_metrics_daily is not a table with row level security on and not forced'::text;
  end if;
  select string_agg(format('%s %s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
                           case when a.attnotnull then ' not null' else '' end,
                           coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '')), ', ' order by a.attnum)
    into v
    from pg_attribute a
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attrelid = to_regclass('public.product_metrics_daily') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'organization_id uuid not null, snapshot_date date not null, product_kind text not null, '
                        || 'instance_id uuid not null default ''00000000-0000-0000-0000-000000000000''::uuid, '
                        || 'enrolled bigint not null, not_started bigint not null, in_progress bigint not null, '
                        || 'completed bigint not null, failed bigint not null, overdue bigint not null, '
                        || 'behind bigint not null, unique_learners bigint not null, not_active bigint not null, '
                        || 'refreshed_at timestamp with time zone not null, '
                        || 'created_at timestamp with time zone not null default now()' then
    bad := bad || format('product_metrics_daily columns: %s', coalesce(v, 'none'));
  end if;
  if exists (select 1 from pg_attribute a
              where a.attrelid = to_regclass('public.product_metrics_daily') and a.attnum > 0
                and (a.attgenerated <> '' or a.attidentity <> '')) then
    bad := bad || 'product_metrics_daily has a generated or identity column'::text;
  end if;
  -- the foreign key by its column, target and delete action (its text names
  -- the target as the search path shows it); the others by their text
  select string_agg(format('%s|%s|%s', co.conname, co.contype,
                           case co.contype
                             when 'f' then format('(%s) organizations %s, on delete %s',
                                                  (select string_agg(a.attname, ',' order by k.ord)
                                                     from unnest(co.conkey) with ordinality as k(attnum, ord)
                                                     join pg_attribute a on a.attrelid = co.conrelid and a.attnum = k.attnum),
                                                  (co.confrelid = to_regclass('public.organizations'))::text, co.confdeltype)
                             else pg_get_constraintdef(co.oid) end), '; ' order by co.conname)
    into v
    from pg_constraint co
   where co.conrelid = to_regclass('public.product_metrics_daily') and co.contype in ('p', 'u', 'c', 'f', 'x');
  if v is distinct from
       'product_metrics_daily_organization_id_fkey|f|(organization_id) organizations true, on delete c; '
       || 'product_metrics_daily_pkey|p|PRIMARY KEY (organization_id, snapshot_date, product_kind, instance_id); '
       || 'product_metrics_daily_product_kind_check|c|CHECK ((product_kind = ANY (ARRAY[''individual''::text, ''path''::text, ''journey''::text, ''all''::text]))); '
       || 'product_metrics_daily_split_check|c|CHECK (((((not_started + in_progress) + completed) + failed) = enrolled))' then
    bad := bad || format('product_metrics_daily keys and checks: %s', coalesce(v, 'none'));
  end if;
  select string_agg(format('%s|%s|%s|%s|%s|%s', p.polname, p.polcmd, p.polpermissive::text,
                           (select coalesce(string_agg(r.rolname, ',' order by r.rolname), '')
                              from pg_roles r where r.oid = any (p.polroles)),
                           coalesce(pg_get_expr(p.polqual, p.polrelid), ''),
                           coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')), '; ' order by p.polname)
    into v
    from pg_policy p where p.polrelid = to_regclass('public.product_metrics_daily');
  if v is distinct from 'no direct access to product_metrics_daily|*|true||false|false' then
    bad := bad || format('product_metrics_daily access rules: %s', coalesce(v, 'none'));
  end if;
  select string_agg(format('%s|%s|%s|%s', t.tgname, t.tgtype, t.tgenabled, t.tgfoid::regprocedure::text),
                    '; ' order by t.tgname)
    into v
    from pg_trigger t
   where t.tgrelid = to_regclass('public.product_metrics_daily') and not t.tgisinternal;
  if v is distinct from 'product_metrics_daily_no_mutation|27|O|product_metrics_daily_append_only()' then
    bad := bad || format('product_metrics_daily user triggers: %s', coalesce(v, 'none'));
  end if;
  if coalesce(obj_description(to_regclass('public.product_metrics_daily'), 'pg_class'), '') !~ 'ADR 0024\M' then
    bad := bad || 'product_metrics_daily carries no comment that names ADR 0024'::text;
  end if;

  -- the view
  if not exists (select 1 from pg_class c, unnest(c.reloptions) o
                  where c.oid = to_regclass('public.v_product_enrollments') and c.relkind = 'v'
                    and o in ('security_invoker=on', 'security_invoker=true')) then
    bad := bad || 'v_product_enrollments is not a security_invoker view'::text;
  end if;
  select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
    from pg_attribute a
   where a.attrelid = to_regclass('public.v_product_enrollments') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'organization_id uuid, product_kind text, instance_id uuid, user_id uuid, enrollment_id uuid, '
                        || 'status text, overdue boolean, behind boolean, due_at timestamp with time zone, '
                        || 'started_at timestamp with time zone, completed_at timestamp with time zone, member_active boolean' then
    bad := bad || format('v_product_enrollments columns: %s', coalesce(v, 'none'));
  end if;
  if exists (select 1 from pg_temp.pre_0109_views where name = 'v_product_enrollments') then
    bad := bad || 'v_product_enrollments existed before 0109'::text;
  end if;
  if coalesce(obj_description(to_regclass('public.v_product_enrollments'), 'pg_class'), '') !~ 'ADR 0024\M' then
    bad := bad || 'v_product_enrollments carries no comment that names ADR 0024'::text;
  end if;

  -- the two matviews
  for m in
    select * from (values
      ('mv_product_dashboard',
       'organization_id uuid, product_kind text, instance_id uuid, user_id uuid, enrollment_id uuid, status text, '
       || 'overdue boolean, behind boolean, due_at timestamp with time zone, started_at timestamp with time zone, '
       || 'completed_at timestamp with time zone, member_active boolean, refreshed_at timestamp with time zone',
       'CREATE UNIQUE INDEX mv_product_dashboard_idx ON public.mv_product_dashboard USING btree '
       || '(organization_id, product_kind, instance_id, user_id, enrollment_id)'),
      ('mv_product_dashboard_agg',
       'organization_id uuid, product_kind text, instance_id uuid, enrolled bigint, not_started bigint, '
       || 'in_progress bigint, completed bigint, failed bigint, overdue bigint, behind bigint, unique_learners bigint, '
       || 'not_active bigint, refreshed_at timestamp with time zone',
       'CREATE UNIQUE INDEX mv_product_dashboard_agg_idx ON public.mv_product_dashboard_agg USING btree '
       || '(organization_id, product_kind, instance_id)')
    ) as t(name, cols, idx)
  loop
    if not exists (select 1 from pg_class c
                    where c.oid = to_regclass('public.' || m.name) and c.relkind = 'm' and c.relispopulated) then
      bad := bad || format('%s is not a populated materialized view', m.name);
      continue;
    end if;
    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.' || m.name) and a.attnum > 0 and not a.attisdropped;
    if v is distinct from m.cols then
      bad := bad || format('%s columns: %s', m.name, coalesce(v, 'none'));
    end if;
    select string_agg(pg_get_indexdef(i.indexrelid), ' | ' order by pg_get_indexdef(i.indexrelid)) into v
      from pg_index i where i.indrelid = to_regclass('public.' || m.name);
    if v is distinct from m.idx then
      bad := bad || format('%s indexes: %s', m.name, coalesce(v, 'none'));
    end if;
    if exists (select 1 from pg_temp.pre_0109_matviews where name = m.name) then
      bad := bad || format('%s existed before 0109', m.name);
    end if;
    if coalesce(obj_description(to_regclass('public.' || m.name), 'pg_class'), '') !~ 'ADR 0024\M' then
      bad := bad || format('%s carries no comment that names ADR 0024', m.name);
    end if;
  end loop;

  -- what the view and the two matviews read
  for m in
    select * from (values
      ('v_product_enrollments', '{organization_members,v_individual_enrollment_status,v_journey_progress,v_path_progress}'),
      ('mv_product_dashboard', '{mv_journey_progress,organization_members,v_product_enrollments}'),
      ('mv_product_dashboard_agg', '{mv_product_dashboard,organizations}')
    ) as t(name, reads)
  loop
    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}')::text into v
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.' || m.name);
    if v is distinct from m.reads then
      bad := bad || format('%s reads %s (expected %s)', m.name, v, m.reads);
    end if;
  end loop;

  -- the privileges: the matrix of the three API roles, and PUBLIC's
  for m in
    select o.obj, ro.rol, p.priv
    from (values ('public.product_metrics_daily'), ('public.v_product_enrollments'), ('public.mv_product_dashboard'),
                 ('public.mv_product_dashboard_agg')) as o(obj)
    cross join (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger'),
                       ('maintain')) as p(priv)
    where to_regclass(o.obj) is not null
      and has_table_privilege(ro.rol, o.obj, p.priv) is distinct from (p.priv = 'select' and ro.rol = 'service_role')
  loop
    bad := bad || format('%s: %s %s differs from the expectation', m.obj, m.rol, m.priv);
  end loop;
  for m in
    select s.sig, ro.rol
      from (values ('public.product_metrics_daily_append_only()'), ('public.overview_unique_learners(uuid)'),
                   ('public.snapshot_product_metrics()')) as s(sig)
      cross join (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
     where to_regprocedure(s.sig) is not null
       and has_function_privilege(ro.rol, s.sig, 'execute') is distinct from (ro.rol = 'service_role')
  loop
    bad := bad || format('%s: execute for %s differs from the expectation', m.sig, m.rol);
  end loop;
  if exists (select 1 from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
              where c.oid in (to_regclass('public.product_metrics_daily'), to_regclass('public.v_product_enrollments'),
                              to_regclass('public.mv_product_dashboard'), to_regclass('public.mv_product_dashboard_agg'))
                and x.grantee = 0)
     or exists (select 1 from pg_proc pr, aclexplode(coalesce(pr.proacl, acldefault('f', pr.proowner))) x
                 where pr.oid in (to_regprocedure('public.product_metrics_daily_append_only()'),
                                  to_regprocedure('public.overview_unique_learners(uuid)'),
                                  to_regprocedure('public.snapshot_product_metrics()'))
                   and x.grantee = 0) then
    bad := bad || 'PUBLIC holds a privilege on an Overview object'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) the three refresh functions (ADR 0024 steps 16, 21 and 71), from the
-- catalog; and the functions that run without just-in-time compilation:
-- exactly 0109's six, of every function in the schema
do $$
declare
  bad text[] := '{}';
  m   record;
  v   text;
begin
  for m in select * from (values ('refresh_report_views', '', 'steps 16, 21 and 71'), ('refresh_report_views_part', 'integer', 'steps 21 and 71'),
                                 ('refresh_gamification_views', '', 'steps 16, 21 and 71')) as t(name, args, steps) loop
    select string_agg(concat_ws('|', p.oid::regprocedure::text, pg_get_function_result(p.oid), l.lanname, p.provolatile,
                                p.prosecdef::text, p.proretset::text, p.proconfig::text,
                                (coalesce(obj_description(p.oid, 'pg_proc'), '') ~ ('ADR 0024 ' || m.steps))::text,
                                (select string_agg(coalesce(ro.rolname, 'PUBLIC'), ',' order by ro.rolname)
                                   from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                                   left join pg_roles ro on ro.oid = x.grantee
                                  where x.grantee <> p.proowner)), '; ')
      into v
      from pg_proc p
      join pg_language l on l.oid = p.prolang
     where p.pronamespace = 'public'::regnamespace and p.proname = m.name;
    if v is distinct from format('%s(%s)|jsonb|plpgsql|v|true|false|{"search_path=pg_catalog, public",jit=off}|true|service_role', m.name, m.args) then
      bad := bad || format('%s reads %s', m.name, coalesce(v, 'none'));
    end if;
  end loop;
  select string_agg(p.proname, ',' order by p.proname) into v
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proconfig::text ~ 'jit';
  if v is distinct from 'attention_overdue_count,journey_enrollment_state,learning_path_complete_finished,refresh_gamification_views,refresh_report_views,refresh_report_views_part' then
    bad := bad || format('the functions with a jit setting are %s', coalesce(v, 'none'));
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- (0) real refusals, as each API role, in a savepoint. One row of the log
-- exists (written as postgres), so a read that passes reads it.
insert into public.report_refresh_log (view_name, duration_ms, rows, error)
values ('assert-0109', 1, 0, null);

savepoint s0;
grant usage on schema public to anon, authenticated, service_role;
create temporary table r0109_roles (who text, what text, got text);
grant select, insert on pg_temp.r0109_roles to anon, authenticated, service_role;
grant execute on all functions in schema pg_temp to anon, authenticated, service_role;

set local role anon;
insert into pg_temp.r0109_roles
select 'anon', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the table', 'select 1 from public.report_refresh_log'),
  ('select the view', 'select 1 from public.v_individual_enrollment_status'),
  ('select a table it holds select on (control)', 'select 1 from public.courses where false'),
  ('select the path status matview', 'select 1 from public.mv_path_enrollment_status where false'),
  ('select the path performance matview', 'select 1 from public.mv_path_performance where false'),
  ('select the question breakdown matview', 'select 1 from public.mv_course_interaction_breakdown where false'),
  ('select the question top-wrong matview', 'select 1 from public.mv_course_interaction_top_wrong where false'),
  ('select the leaderboard matview', 'select 1 from public.mv_leaderboard where false'),
  ('select the learner metrics matview', 'select 1 from public.mv_learner_metrics where false'),
  ('select the product leaderboard matview', 'select 1 from public.mv_product_leaderboard where false'),
  ('call the overdue count', 'select * from public.attention_overdue_count(''00000000-0000-0000-0000-00000000000a'')'),
  ('select the feedback view', 'select 1 from public.v_course_feedback_responses where false'),
  ('call the feedback summary', 'select * from public.course_feedback_summary(''00000000-0000-0000-0000-0000000000c1'')'),
  ('call the feedback summary by product', 'select * from public.course_feedback_summary(''00000000-0000-0000-0000-0000000000c1'', ''individual'', null)'),
  ('select the journey progress view', 'select 1 from public.v_journey_progress where false'),
  ('select the journey rows matview', 'select 1 from public.mv_journey_progress where false'),
  ('select the journey status matview', 'select 1 from public.mv_journey_enrollment_status where false'),
  ('call the journey state', 'select * from public.journey_enrollment_state(''00000000-0000-0000-0000-000107063001'')'),
  ('call the journey day funnel by day id', 'select * from public.journey_day_funnel_svc(''00000000-0000-0000-0000-000109999999'', ''00000000-0000-0000-0000-00000000000a'')'),
  ('select the product enrolments view', 'select 1 from public.v_product_enrollments where false'),
  ('select the product dashboard matview', 'select 1 from public.mv_product_dashboard where false'),
  ('select the product dashboard aggregate', 'select 1 from public.mv_product_dashboard_agg where false'),
  ('select the daily table', 'select 1 from public.product_metrics_daily where false'),
  ('call the unique learner count', 'select public.overview_unique_learners(''00000000-0000-0000-0000-00000000000a'')'),
  ('call the daily snapshot', 'select public.snapshot_product_metrics()'),
  ('call the nightly refresh', 'select public.refresh_report_views()'),
  ('call one part of the nightly refresh', 'select public.refresh_report_views_part(1)'),
  ('call the 15-minute refresh', 'select public.refresh_gamification_views()'),
  ('call the path completion', 'select * from public.learning_path_complete_finished(''00000000-0000-0000-0000-000109999999'')')
) as s(what, stmt);
reset role;

set local role authenticated;
insert into pg_temp.r0109_roles
select 'authenticated', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the table', 'select 1 from public.report_refresh_log'),
  ('insert into the table', 'insert into public.report_refresh_log (view_name, duration_ms) values (''x'', 1)'),
  ('select the view (control)', 'select 1 from public.v_individual_enrollment_status where false'),
  ('select the path status matview', 'select 1 from public.mv_path_enrollment_status where false'),
  ('select the path performance matview', 'select 1 from public.mv_path_performance where false'),
  ('select the question breakdown matview', 'select 1 from public.mv_course_interaction_breakdown where false'),
  ('select the question top-wrong matview', 'select 1 from public.mv_course_interaction_top_wrong where false'),
  ('select the leaderboard matview', 'select 1 from public.mv_leaderboard where false'),
  ('select the learner metrics matview', 'select 1 from public.mv_learner_metrics where false'),
  ('select the product leaderboard matview', 'select 1 from public.mv_product_leaderboard where false'),
  ('call the overdue count', 'select * from public.attention_overdue_count(''00000000-0000-0000-0000-00000000000a'')'),
  ('select the feedback view', 'select 1 from public.v_course_feedback_responses where false'),
  ('call the feedback summary', 'select * from public.course_feedback_summary(''00000000-0000-0000-0000-0000000000c1'')'),
  ('call the feedback summary by product', 'select * from public.course_feedback_summary(''00000000-0000-0000-0000-0000000000c1'', ''individual'', null)'),
  ('select the journey progress view', 'select 1 from public.v_journey_progress where false'),
  ('select the journey rows matview', 'select 1 from public.mv_journey_progress where false'),
  ('select the journey status matview', 'select 1 from public.mv_journey_enrollment_status where false'),
  ('call the journey state', 'select * from public.journey_enrollment_state(''00000000-0000-0000-0000-000107063001'')'),
  ('call the journey day funnel by day id', 'select * from public.journey_day_funnel_svc(''00000000-0000-0000-0000-000109999999'', ''00000000-0000-0000-0000-00000000000a'')'),
  ('select the product enrolments view', 'select 1 from public.v_product_enrollments where false'),
  ('select the product dashboard matview', 'select 1 from public.mv_product_dashboard where false'),
  ('select the product dashboard aggregate', 'select 1 from public.mv_product_dashboard_agg where false'),
  ('select the daily table', 'select 1 from public.product_metrics_daily where false'),
  ('call the unique learner count', 'select public.overview_unique_learners(''00000000-0000-0000-0000-00000000000a'')'),
  ('call the daily snapshot', 'select public.snapshot_product_metrics()'),
  ('call the nightly refresh', 'select public.refresh_report_views()'),
  ('call one part of the nightly refresh', 'select public.refresh_report_views_part(1)'),
  ('call the 15-minute refresh', 'select public.refresh_gamification_views()'),
  ('call the path completion', 'select * from public.learning_path_complete_finished(''00000000-0000-0000-0000-000109999999'')')
) as s(what, stmt);
reset role;

set local role service_role;
insert into pg_temp.r0109_roles
select 'service_role', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('insert into the table', 'insert into public.report_refresh_log (view_name, duration_ms) values (''x'', 1)'),
  ('update the table', 'update public.report_refresh_log set error = ''x'''),
  ('delete from the table', 'delete from public.report_refresh_log'),
  ('select the table (control)', 'select 1 from public.report_refresh_log'),
  ('select the path status matview (control)', 'select 1 from public.mv_path_enrollment_status where false'),
  ('select the path performance matview (control)', 'select 1 from public.mv_path_performance where false'),
  ('select the question breakdown matview (control)', 'select 1 from public.mv_course_interaction_breakdown where false'),
  ('select the question top-wrong matview (control)', 'select 1 from public.mv_course_interaction_top_wrong where false'),
  ('select the leaderboard matview (control)', 'select 1 from public.mv_leaderboard where false'),
  ('select the learner metrics matview (control)', 'select 1 from public.mv_learner_metrics where false'),
  ('select the product leaderboard matview (control)', 'select 1 from public.mv_product_leaderboard where false'),
  ('call the overdue count (control)', 'select * from public.attention_overdue_count(''00000000-0000-0000-0000-00000000000a'')')
) as s(what, stmt);
reset role;

-- the controls: once the privileges are granted (and taken back right
-- after, as postgres), an anon and an authenticated select read no row of
-- the one the table holds (the policy), and the service_role writes pass,
-- so each 42501 above is the missing privilege
grant select on public.report_refresh_log to anon, authenticated;
grant insert, update, delete on public.report_refresh_log to service_role;
set local role anon;
insert into pg_temp.r0109_roles
values ('anon', 'select the table, granted (control: the policy)',
        pg_temp.as_owner_state('select 1 from public.report_refresh_log'));
reset role;
set local role authenticated;
insert into pg_temp.r0109_roles
values ('authenticated', 'select the table, granted (control: the policy)',
        pg_temp.as_owner_state('select 1 from public.report_refresh_log'));
reset role;
set local role service_role;
insert into pg_temp.r0109_roles
select 'service_role', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('insert into the table, granted (control)', 'insert into public.report_refresh_log (view_name, duration_ms) values (''x'', 1)'),
  ('update the table, granted (control)', 'update public.report_refresh_log set error = ''x'''),
  ('delete from the table, granted (control)', 'delete from public.report_refresh_log')
) as s(what, stmt);
reset role;
revoke select on public.report_refresh_log from anon, authenticated;
revoke insert, update, delete on public.report_refresh_log from service_role;

-- the control of the path matviews' 42501: once anon is granted select (and
-- it is taken back right after, as postgres), both reads pass
grant select on public.mv_path_enrollment_status, public.mv_path_performance to anon;
set local role anon;
insert into pg_temp.r0109_roles
select 'anon', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the path status matview, granted (control)', 'select 1 from public.mv_path_enrollment_status where false'),
  ('select the path performance matview, granted (control)', 'select 1 from public.mv_path_performance where false')
) as s(what, stmt);
reset role;
revoke select on public.mv_path_enrollment_status, public.mv_path_performance from anon;

-- the control of the question matviews' 42501, in the same way
grant select on public.mv_course_interaction_breakdown, public.mv_course_interaction_top_wrong to anon;
set local role anon;
insert into pg_temp.r0109_roles
select 'anon', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the question breakdown matview, granted (control)', 'select 1 from public.mv_course_interaction_breakdown where false'),
  ('select the question top-wrong matview, granted (control)', 'select 1 from public.mv_course_interaction_top_wrong where false')
) as s(what, stmt);
reset role;
revoke select on public.mv_course_interaction_breakdown, public.mv_course_interaction_top_wrong from anon;

-- the control of the leaderboard matviews' 42501, in the same way
grant select on public.mv_leaderboard, public.mv_learner_metrics, public.mv_product_leaderboard to anon;
set local role anon;
insert into pg_temp.r0109_roles
select 'anon', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the leaderboard matview, granted (control)', 'select 1 from public.mv_leaderboard where false'),
  ('select the learner metrics matview, granted (control)', 'select 1 from public.mv_learner_metrics where false'),
  ('select the product leaderboard matview, granted (control)', 'select 1 from public.mv_product_leaderboard where false')
) as s(what, stmt);
reset role;
revoke select on public.mv_leaderboard, public.mv_learner_metrics, public.mv_product_leaderboard from anon;

-- the control of the overdue count's 42501: once anon is granted execute
-- (and it is taken back right after, as postgres), the call answers its one
-- row
grant execute on function public.attention_overdue_count(uuid) to anon;
set local role anon;
insert into pg_temp.r0109_roles
values ('anon', 'call the overdue count, granted (control)', pg_temp.as_owner_state('select * from public.attention_overdue_count(''00000000-0000-0000-0000-00000000000a'')'));
reset role;
revoke execute on function public.attention_overdue_count(uuid) from anon;

-- the feedback view and its summary as service_role: the view is security
-- invoker and the summary security invoker, so the reader also needs select
-- on the tables the view reads. The shim's service_role holds no table
-- right; a real project's reads every table. So those tables and
-- journey_enrollments are granted to it here (undone with the savepoint),
-- the controls read no row
-- (no feedback statement exists yet), and with the view's select or the
-- summary's execute taken back (and given back right after) each raises
-- 42501
grant select on public.xapi_statements, public.course_attempts, public.course_versions, public.course_packages,
                public.profiles, public.organization_members, public.journey_enrollments to service_role;
set local role service_role;
insert into pg_temp.r0109_roles
select 'service_role', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the feedback view (control)', 'select 1 from public.v_course_feedback_responses where false'),
  ('call the feedback summary (control)', 'select * from public.course_feedback_summary(''00000000-0000-0000-0000-0000000000c1'')'),
  ('call the feedback summary by product (control)', 'select * from public.course_feedback_summary(''00000000-0000-0000-0000-0000000000c1'', ''individual'', null)')
) as s(what, stmt);
reset role;
revoke select on public.v_course_feedback_responses from service_role;
set local role service_role;
insert into pg_temp.r0109_roles
values ('service_role', 'select the feedback view, select taken back (control)',
        pg_temp.as_owner_state('select 1 from public.v_course_feedback_responses where false'));
reset role;
grant select on public.v_course_feedback_responses to service_role;
revoke execute on function public.course_feedback_summary(uuid) from service_role;
set local role service_role;
insert into pg_temp.r0109_roles
values ('service_role', 'call the feedback summary, execute taken back (control)',
        pg_temp.as_owner_state('select * from public.course_feedback_summary(''00000000-0000-0000-0000-0000000000c1'')'));
reset role;
grant execute on function public.course_feedback_summary(uuid) to service_role;
-- with execute on the three-argument form taken back (and given back right
-- after), both forms raise 42501: the one-argument form is security
-- invoker and opens nothing by itself
revoke execute on function public.course_feedback_summary(uuid, text, uuid) from service_role;
set local role service_role;
insert into pg_temp.r0109_roles
select 'service_role', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('call the feedback summary by product, execute taken back (control)', 'select * from public.course_feedback_summary(''00000000-0000-0000-0000-0000000000c1'', ''individual'', null)'),
  ('call the one-argument form alone', 'select * from public.course_feedback_summary(''00000000-0000-0000-0000-0000000000c1'')')
) as s(what, stmt);
reset role;
grant execute on function public.course_feedback_summary(uuid, text, uuid) to service_role;

-- the journey SQL as service_role: the view, the matview and both
-- functions are security invoker, so the reader also needs select on the
-- tables they read. The shim's service_role holds no table right; a real
-- project's reads every table. So every table of public is granted to it
-- here (undone with the savepoint): the view, the matview and the funnel
-- read no row, and the state function answers the seed's enrolment EJ
-- with one row. With execute on journey_enrollment_state taken back (and
-- given back right after) the call raises 42501, and so does a read of the
-- view: the view opens nothing by itself
grant select on all tables in schema public to service_role;
set local role service_role;
insert into pg_temp.r0109_roles
select 'service_role', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the journey progress view (control)', 'select 1 from public.v_journey_progress where false'),
  ('select the journey rows matview (control)', 'select 1 from public.mv_journey_progress where false'),
  ('select the journey status matview (control)', 'select 1 from public.mv_journey_enrollment_status where false'),
  ('call the journey state (control)', 'select * from public.journey_enrollment_state(''00000000-0000-0000-0000-000107063001'')'),
  ('call the journey day funnel by day id (control)', 'select * from public.journey_day_funnel_svc(''00000000-0000-0000-0000-000109999999'', ''00000000-0000-0000-0000-00000000000a'')')
) as s(what, stmt);
reset role;
revoke execute on function public.journey_enrollment_state(uuid) from service_role;
set local role service_role;
insert into pg_temp.r0109_roles
select 'service_role', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('call the journey state, execute taken back (control)', 'select * from public.journey_enrollment_state(''00000000-0000-0000-0000-000107063001'')'),
  ('read the journey progress view, the state''s execute taken back', 'select 1 from public.v_journey_progress limit 1')
) as s(what, stmt);
reset role;
grant execute on function public.journey_enrollment_state(uuid) to service_role;

-- the Overview objects as service_role (every table of public still granted
-- to it): the four relations read, the unique learner count answers its one
-- row and so does the daily snapshot (its rows are undone with the
-- savepoint); an insert, an update and a delete on the daily table raise
-- 42501: service_role holds select only, and the snapshot writes as the
-- table's owner
set local role service_role;
insert into pg_temp.r0109_roles
select 'service_role', s.what, pg_temp.as_owner_state(s.stmt)
from (values
  ('select the product enrolments view (control)', 'select 1 from public.v_product_enrollments where false'),
  ('select the product dashboard matview (control)', 'select 1 from public.mv_product_dashboard where false'),
  ('select the product dashboard aggregate (control)', 'select 1 from public.mv_product_dashboard_agg where false'),
  ('select the daily table (control)', 'select 1 from public.product_metrics_daily where false'),
  ('call the unique learner count (control)', 'select public.overview_unique_learners(''00000000-0000-0000-0000-00000000000a'')'),
  ('call the daily snapshot (control)', 'select public.snapshot_product_metrics()'),
  ('insert into the daily table', 'insert into public.product_metrics_daily (organization_id, snapshot_date, product_kind, enrolled, not_started, in_progress, completed, failed, overdue, behind, unique_learners, not_active, refreshed_at) values (''00000000-0000-0000-0000-00000000000a'', date ''2000-01-02'', ''all'', 0, 0, 0, 0, 0, 0, 0, 0, 0, now())'),
  ('update the daily table', 'update public.product_metrics_daily set overdue = overdue'),
  ('delete from the daily table', 'delete from public.product_metrics_daily'),
  ('call the nightly refresh (control)', 'select public.refresh_report_views()'),
  ('call one part of the nightly refresh (control)', 'select public.refresh_report_views_part(1)'),
  ('call the 15-minute refresh (control)', 'select public.refresh_gamification_views()'),
  ('call the path completion (control)', 'select * from public.learning_path_complete_finished(''00000000-0000-0000-0000-000109999999'')')
) as s(what, stmt);
reset role;

-- the access rule of the daily table, in its own savepoint: with one row
-- written as postgres and select granted to authenticated, a read as
-- authenticated passes and sees no row (the rule is false), while postgres
-- sees the row. It is checked before its savepoint is undone, so it is not
-- one of the pinned role cases below
savepoint s0_daily;
insert into public.product_metrics_daily (organization_id, snapshot_date, product_kind, enrolled, not_started,
                                          in_progress, completed, failed, overdue, behind, unique_learners, not_active, refreshed_at)
values ('00000000-0000-0000-0000-00000000000a', date '2000-01-01', 'all', 0, 0, 0, 0, 0, 0, 0, 0, 0, now());
grant select on public.product_metrics_daily to authenticated;
set local role authenticated;
insert into pg_temp.r0109_roles
values ('authenticated', 'select the daily table, granted (control: the access rule)',
        pg_temp.as_owner_state('select 1 from public.product_metrics_daily'));
reset role;
do $$
declare
  got text := (select string_agg(r.got, ', ') from pg_temp.r0109_roles r
                where r.who = 'authenticated' and r.what = 'select the daily table, granted (control: the access rule)');
  n   bigint := (select count(*) from public.product_metrics_daily where snapshot_date = date '2000-01-01');
begin
  if got is distinct from 'no error, 0 row(s)' or n <> 1 then
    raise exception 'assert-0109: (0) the daily table''s access rule: as authenticated, granted select, the read gave %, and postgres sees % row(s) of the one written (expected no error, 0 row(s) and 1)',
      coalesce(got, 'null'), n;
  end if;
end
$$;
rollback to savepoint s0_daily;

do $$
declare
  bad text[] := '{}';
  r   record;
  exp text;
begin
  if (select count(*) from pg_temp.r0109_roles) <> 110 then
    bad := bad || format('%s of the 110 role cases ran', (select count(*) from pg_temp.r0109_roles));
  end if;
  for r in select * from pg_temp.r0109_roles loop
    exp := case r.who || '/' || r.what
      when 'anon/select a table it holds select on (control)' then 'no error, 0 row(s)'
      when 'authenticated/select the view (control)' then 'no error, 0 row(s)'
      when 'service_role/select the table (control)' then 'no error, 1 row(s)'
      when 'service_role/insert into the table, granted (control)' then 'no error, 1 row(s)'
      when 'service_role/update the table, granted (control)' then 'no error, 2 row(s)'
      when 'service_role/delete from the table, granted (control)' then 'no error, 2 row(s)'
      when 'authenticated/select the table, granted (control: the policy)' then 'no error, 0 row(s)'
      when 'anon/select the table, granted (control: the policy)' then 'no error, 0 row(s)'
      when 'service_role/select the path status matview (control)' then 'no error, 0 row(s)'
      when 'service_role/select the path performance matview (control)' then 'no error, 0 row(s)'
      when 'anon/select the path status matview, granted (control)' then 'no error, 0 row(s)'
      when 'anon/select the path performance matview, granted (control)' then 'no error, 0 row(s)'
      when 'service_role/select the question breakdown matview (control)' then 'no error, 0 row(s)'
      when 'service_role/select the question top-wrong matview (control)' then 'no error, 0 row(s)'
      when 'anon/select the question breakdown matview, granted (control)' then 'no error, 0 row(s)'
      when 'anon/select the question top-wrong matview, granted (control)' then 'no error, 0 row(s)'
      when 'service_role/select the leaderboard matview (control)' then 'no error, 0 row(s)'
      when 'service_role/select the learner metrics matview (control)' then 'no error, 0 row(s)'
      when 'anon/select the leaderboard matview, granted (control)' then 'no error, 0 row(s)'
      when 'anon/select the learner metrics matview, granted (control)' then 'no error, 0 row(s)'
      when 'service_role/select the product leaderboard matview (control)' then 'no error, 0 row(s)'
      when 'anon/select the product leaderboard matview, granted (control)' then 'no error, 0 row(s)'
      when 'service_role/call the overdue count (control)' then 'no error, 1 row(s)'
      when 'anon/call the overdue count, granted (control)' then 'no error, 1 row(s)'
      when 'service_role/select the feedback view (control)' then 'no error, 0 row(s)'
      when 'service_role/call the feedback summary (control)' then 'no error, 0 row(s)'
      when 'service_role/call the feedback summary by product (control)' then 'no error, 0 row(s)'
      when 'service_role/select the journey progress view (control)' then 'no error, 0 row(s)'
      when 'service_role/select the journey rows matview (control)' then 'no error, 0 row(s)'
      when 'service_role/select the journey status matview (control)' then 'no error, 0 row(s)'
      when 'service_role/call the journey state (control)' then 'no error, 1 row(s)'
      when 'service_role/call the journey day funnel by day id (control)' then 'no error, 0 row(s)'
      when 'service_role/select the product enrolments view (control)' then 'no error, 0 row(s)'
      when 'service_role/select the product dashboard matview (control)' then 'no error, 0 row(s)'
      when 'service_role/select the product dashboard aggregate (control)' then 'no error, 0 row(s)'
      when 'service_role/select the daily table (control)' then 'no error, 0 row(s)'
      when 'service_role/call the unique learner count (control)' then 'no error, 1 row(s)'
      when 'service_role/call the daily snapshot (control)' then 'no error, 1 row(s)'
      when 'service_role/call the nightly refresh (control)' then 'no error, 1 row(s)'
      when 'service_role/call one part of the nightly refresh (control)' then 'no error, 1 row(s)'
      when 'service_role/call the 15-minute refresh (control)' then 'no error, 1 row(s)'
      when 'service_role/call the path completion (control)' then 'no error, 0 row(s)'
      else '42501'
    end;
    if r.got is distinct from exp then
      bad := bad || format('as %s, %s: %s (expected %s)', r.who, r.what, coalesce(r.got, 'null'), exp);
    end if;
  end loop;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (0) %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s0;

-- ---------------------------------------------------------------------------
-- (1) the view on the 0107 seed
-- ---------------------------------------------------------------------------
insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, assigned_by, due_at)
values (pg_temp.id_0109('000109020001'), '00000000-0000-0000-0000-000107040001', '00000000-0000-0000-0000-00000000000a',
        'user', '00000000-0000-0000-0000-000107010006', '00000000-0000-0000-0000-0000000000a2', null);

do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  li  constant uuid := '00000000-0000-0000-0000-000107010001';
  lp  constant uuid := '00000000-0000-0000-0000-000107010002';
  lb  constant uuid := '00000000-0000-0000-0000-000107010003';
  ls  constant uuid := '00000000-0000-0000-0000-000107010006';
  c1  constant uuid := '00000000-0000-0000-0000-0000000000c1';
  c2  constant uuid := '00000000-0000-0000-0000-0000000000c2';
  k   constant uuid := '00000000-0000-0000-0000-000107040001';
begin
  for r in
    select * from (values
      -- test 3: an official pass (the revision row is no attempt)
      ('I on C1', c1, li, 'completed passed=true score=0.9 started=true completed=true due=- overdue=false'),
      -- test 5: an open first attempt, no official attempt
      ('I on C2', c2, li, 'in_progress passed=false score=- started=true completed=false due=- overdue=false'),
      -- test 1: a live granted retake after a pass (B's path rows are not read)
      ('B on C1', c1, lb, 'in_progress passed=true score=0.95 started=true completed=true due=- overdue=false'),
      -- test 3: completed with no verdict on a course that requires no pass
      -- (S's previews, one of them a grant's target, are no attempt)
      ('S on K', k, ls, 'completed passed=false score=- started=true completed=true due=- overdue=false')
    ) as t(who, course, usr, want)
  loop
    got := pg_temp.row_0109(r.course, r.usr);
    if got is distinct from r.want then
      bad := bad || format('%s: %s (expected %s)', r.who, got, r.want);
    end if;
  end loop;

  -- the completed_at of a completed row is its official attempt's
  if (select completed_at from public.v_individual_enrollment_status where course_id = c1 and user_id = li)
     is distinct from (select completed_at from public.course_attempts where id = '00000000-0000-0000-0000-000107070001') then
    bad := bad || 'I on C1: completed_at is not the official attempt''s'::text;
  end if;
  -- started_at is the earliest live Individual row (B's abandoned and path rows are not read)
  if (select started_at from public.v_individual_enrollment_status where course_id = c1 and user_id = lb)
     is distinct from (select started_at from public.course_attempts where id = '00000000-0000-0000-0000-000107070007') then
    bad := bad || 'B on C1: started_at is not the earliest Individual row''s'::text;
  end if;

  -- P (path only) has no row; I, B and S have exactly the rows above
  if exists (select 1 from public.v_individual_enrollment_status where user_id = lp) then
    bad := bad || 'P (path only) has a row'::text;
  end if;
  if (select count(*) from public.v_individual_enrollment_status where user_id in (li, lb, ls)) <> 4 then
    bad := bad || format('I, B and S read %s rows (expected 4)',
                         (select count(*) from public.v_individual_enrollment_status where user_id in (li, lb, ls)));
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (1) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (2) one fixture learner per test
-- ---------------------------------------------------------------------------
-- Courses CN (no pass required) and CR (pass required), each with one
-- SCORM 1.2 version; learners F1 to F12, members of Org A, each assigned one
-- course by a user row. F9 is the control of test 1: F1's two rows without
-- the grant. F10 and F11 are on CR: a failed result, and the same result
-- with a live granted retake after it. F12 is test 1 on CR: F1's rows on a
-- course that needs a pass.
do $$
declare
  org constant uuid := '00000000-0000-0000-0000-00000000000a';
  i   int;
begin
  for i in 1..12 loop
    -- a synthetic login name, not an address (profiles.email is not null)
    insert into auth.users (id, email)
    values (pg_temp.id_0109('0001090100' || lpad(i::text, 2, '0')), format('learner-f%s-0109', i));
    insert into public.organization_members (organization_id, user_id, role)
    values (org, pg_temp.id_0109('0001090100' || lpad(i::text, 2, '0')), 'user');
  end loop;
  insert into public.courses (id, organization_id, title, slug, pass_required) values
    (pg_temp.id_0109('000109030001'), org, 'CN (0109)', 'cn-0109', false),
    (pg_temp.id_0109('000109030002'), org, 'CR (0109)', 'cr-0109', true);
  insert into public.course_packages (id, course_id, language, is_active) values
    (pg_temp.id_0109('000109031001'), pg_temp.id_0109('000109030001'), null, true),
    (pg_temp.id_0109('000109031002'), pg_temp.id_0109('000109030002'), null, true);
  insert into public.course_versions (id, course_id, package_id, version_number, manifest_type, launch_url,
                                      storage_prefix, manifest_data) values
    (pg_temp.id_0109('000109032001'), pg_temp.id_0109('000109030001'), pg_temp.id_0109('000109031001'), 1, 'scorm12',
     'index.html', 'courses/cn-0109/v1/', '{"title":"CN (0109)"}'),
    (pg_temp.id_0109('000109032002'), pg_temp.id_0109('000109030002'), pg_temp.id_0109('000109031002'), 1, 'scorm12',
     'index.html', 'courses/cr-0109/v1/', '{"title":"CR (0109)"}');
end
$$;

-- assignments: (learner, course, due date)
insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, assigned_by, due_at)
select pg_temp.id_0109('0001090400' || lpad(t.f::text, 2, '0')), pg_temp.id_0109(t.course),
       '00000000-0000-0000-0000-00000000000a', 'user', pg_temp.id_0109('0001090100' || lpad(t.f::text, 2, '0')),
       '00000000-0000-0000-0000-0000000000a2', t.due::timestamptz
from (values
  (1, '000109030001', '2000-01-01 00:00:00+00'),
  (2, '000109030001', '2000-01-01 00:00:00+00'),
  (3, '000109030002', '2000-01-01 00:00:00+00'),
  (4, '000109030002', '2000-01-01 00:00:00+00'),
  (5, '000109030001', null),
  (6, '000109030001', '2999-01-01 00:00:00+00'),
  (7, '000109030001', '2000-01-01 00:00:00+00'),
  (8, '000109030001', '2000-01-01 00:00:00+00'),
  (9, '000109030001', null),
  (10, '000109030002', '2000-01-01 00:00:00+00'),
  (11, '000109030002', '2000-01-01 00:00:00+00'),
  (12, '000109030002', '2000-01-01 00:00:00+00')
) as t(f, course, due);

-- attempts, each naming its context: (n, learner, version, status,
-- completion, success, score, minutes ago)
insert into public.course_attempts (id, course_version_id, user_id, organization_id, status, completion_status,
                                    success_status, score, started_at, completed_at, context_kind, is_preview,
                                    is_revision, launch_mode)
select pg_temp.id_0109('0001090500' || lpad(t.n::text, 2, '0')), pg_temp.id_0109(t.ver),
       pg_temp.id_0109('0001090100' || lpad(t.f::text, 2, '0')), '00000000-0000-0000-0000-00000000000a',
       t.st, t.comp, t.succ, t.score, now() - make_interval(mins => t.ago),
       case when t.comp = 'completed' then now() - make_interval(mins => t.ago - 1) end,
       'individual', false, false, 'Normal'
from (values
  -- F1, CN: a pass, then the retake a grant names, open
  (1, 1, '000109032001', 'passed',      'completed',   'passed',  0.9::numeric, 300),
  (2, 1, '000109032001', 'in_progress', 'in_progress', 'unknown', null,         60),
  -- F2, CN: a failed official result
  (3, 2, '000109032001', 'failed',      'completed',   'failed',  0.2,          300),
  -- F3, CR: a pass
  (4, 3, '000109032002', 'passed',      'completed',   'passed',  0.8,          300),
  -- F4, CR: completed with no verdict
  (5, 4, '000109032002', 'completed',   'completed',   'unknown', null,         300),
  -- F5, CN: completed with no verdict
  (6, 5, '000109032001', 'completed',   'completed',   'unknown', null,         300),
  -- F6, CN: an open first attempt
  (7, 6, '000109032001', 'in_progress', 'in_progress', 'unknown', null,         60),
  -- F7, CN: only reset rows, one of them completed
  (8, 7, '000109032001', 'abandoned',   'in_progress', 'unknown', null,         300),
  (9, 7, '000109032001', 'abandoned',   'completed',   'passed',  1.0,          200),
  -- F9, CN: F1's two rows, and no grant names the open one
  (10, 9, '000109032001', 'passed',     'completed',   'passed',  0.9,          300),
  (11, 9, '000109032001', 'in_progress', 'in_progress', 'unknown', null,        60),
  -- F10, CR: a failed official result
  (12, 10, '000109032002', 'failed',     'completed',   'failed',  0.2,          300),
  -- F11, CR: the same failed result, then the retake a grant names, open
  (13, 11, '000109032002', 'failed',     'completed',   'failed',  0.2,          300),
  (14, 11, '000109032002', 'in_progress', 'in_progress', 'unknown', null,        60),
  -- F12, CR: a pass, then the retake a grant names, open
  (15, 12, '000109032002', 'passed',     'completed',   'passed',  0.9,          300),
  (16, 12, '000109032002', 'in_progress', 'in_progress', 'unknown', null,        60)
) as t(n, f, ver, st, comp, succ, score, ago);

insert into public.attempt_requests (id, organization_id, course_id, user_id, status, decided_at, used_at, used_attempt_id)
values (pg_temp.id_0109('000109060001'), '00000000-0000-0000-0000-00000000000a', pg_temp.id_0109('000109030001'),
        pg_temp.id_0109('000109010001'), 'approved', now() - interval '2 hours', now() - interval '1 hour',
        pg_temp.id_0109('000109050002')),
       (pg_temp.id_0109('000109060002'), '00000000-0000-0000-0000-00000000000a', pg_temp.id_0109('000109030002'),
        pg_temp.id_0109('000109010011'), 'approved', now() - interval '2 hours', now() - interval '1 hour',
        pg_temp.id_0109('000109050014')),
       (pg_temp.id_0109('000109060003'), '00000000-0000-0000-0000-00000000000a', pg_temp.id_0109('000109030002'),
        pg_temp.id_0109('000109010012'), 'approved', now() - interval '2 hours', now() - interval '1 hour',
        pg_temp.id_0109('000109050016'));

do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  cn  constant uuid := pg_temp.id_0109('000109030001');
  cr  constant uuid := pg_temp.id_0109('000109030002');
begin
  for r in
    select * from (values
      ('test 1, F1: a live granted retake after a pass, due in the past', cn, 1,
       'in_progress passed=true score=0.9 started=true completed=true due=2000-01-01 overdue=false'),
      ('test 2, F2: a failed result on a course that needs no pass, due in the past', cn, 2,
       'failed passed=false score=0.2 started=true completed=true due=2000-01-01 overdue=false'),
      ('test 3, F3: a passed result, due in the past', cr, 3,
       'completed passed=true score=0.8 started=true completed=true due=2000-01-01 overdue=false'),
      ('test 4, F4: completed with no verdict on a course that needs a pass, due in the past', cr, 4,
       'in_progress passed=false score=- started=true completed=false due=2000-01-01 overdue=true'),
      ('test 3, F5: completed with no verdict on a course that needs no pass', cn, 5,
       'completed passed=false score=- started=true completed=true due=- overdue=false'),
      ('test 5, F6: an open first attempt, due in the future', cn, 6,
       'in_progress passed=false score=- started=true completed=false due=2999-01-01 overdue=false'),
      ('test 6, F7: only reset rows, due in the past', cn, 7,
       'not_started passed=false score=- started=false completed=false due=2000-01-01 overdue=true'),
      ('test 6, F8: no row, due in the past', cn, 8,
       'not_started passed=false score=- started=false completed=false due=2000-01-01 overdue=true'),
      ('control of test 1, F9: the same rows as F1 and no grant', cn, 9,
       'completed passed=true score=0.9 started=true completed=true due=- overdue=false'),
      ('test 2, F10: a failed result on a course that needs a pass, due in the past', cr, 10,
       'failed passed=false score=0.2 started=true completed=false due=2000-01-01 overdue=true'),
      ('test 1, F11: a live granted retake after a failed result on a course that needs a pass, due in the past', cr, 11,
       'in_progress passed=false score=0.2 started=true completed=false due=2000-01-01 overdue=true'),
      ('test 1, F12: a live granted retake after a pass on a course that needs a pass, due in the past', cr, 12,
       'in_progress passed=true score=0.9 started=true completed=true due=2000-01-01 overdue=false')
    ) as t(what, course, f, want)
  loop
    got := pg_temp.row_0109(r.course, pg_temp.id_0109('0001090100' || lpad(r.f::text, 2, '0')));
    if got is distinct from r.want then
      bad := bad || format('%s: %s (expected %s)', r.what, got, r.want);
    end if;
  end loop;

  -- while the granted retake is live, completed_at is the standing official
  -- attempt's (ADR 0014 steps 7 and 10)
  if (select completed_at from public.v_individual_enrollment_status
       where course_id = cn and user_id = pg_temp.id_0109('000109010001'))
     is distinct from (select completed_at from public.course_attempts where id = pg_temp.id_0109('000109050001')) then
    bad := bad || 'F1: completed_at is not the standing official attempt''s'::text;
  end if;
  if (select completed_at from public.v_individual_enrollment_status
       where course_id = cr and user_id = pg_temp.id_0109('000109010012'))
     is distinct from (select completed_at from public.course_attempts where id = pg_temp.id_0109('000109050015')) then
    bad := bad || 'F12: completed_at is not the standing official attempt''s'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (2) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (3) as authenticated
-- ---------------------------------------------------------------------------
-- a3, a member of QA Org, is assigned QA Org's course, so their own row
-- exists (the control of "reads none of Org A's rows").
insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, assigned_by, due_at)
values (pg_temp.id_0109('000109020002'), '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-00000000000b',
        'user', '00000000-0000-0000-0000-0000000000a3', null, null);

create temporary table r0109_reads (who text, what text, got text);
grant select, insert on pg_temp.r0109_reads to authenticated;
grant execute on all functions in schema pg_temp to authenticated;

-- F3, a learner
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-000109010003", "role": "authenticated"}', true);
set local role authenticated;
insert into pg_temp.r0109_reads values
  ('F3', 'own row', pg_temp.row_0109(pg_temp.id_0109('000109030002'), pg_temp.id_0109('000109010003'))),
  ('F3', 'other learners'' rows', pg_temp.as_owner_state(
     'select 1 from public.v_individual_enrollment_status where user_id <> ''00000000-0000-0000-0000-000109010003''')),
  ('F3', 'all rows', pg_temp.as_owner_state('select 1 from public.v_individual_enrollment_status'));
reset role;

-- S, an admin of Org A
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-000107010006", "role": "authenticated"}', true);
set local role authenticated;
insert into pg_temp.r0109_reads values
  ('S', 'Org A rows', pg_temp.org_0109('00000000-0000-0000-0000-00000000000a'));
reset role;

-- a3, a member of QA Org
select set_config('request.jwt.claims',
  '{"sub": "00000000-0000-0000-0000-0000000000a3", "role": "authenticated"}', true);
set local role authenticated;
insert into pg_temp.r0109_reads values
  ('a3', 'Org A rows', pg_temp.as_owner_state(
     'select 1 from public.v_individual_enrollment_status where organization_id = ''00000000-0000-0000-0000-00000000000a''')),
  ('a3', 'own row (control)', pg_temp.as_owner_state(
     'select 1 from public.v_individual_enrollment_status where user_id = ''00000000-0000-0000-0000-0000000000a3'''));
reset role;
select set_config('request.jwt.claims', '', true);

do $$
declare
  bad text[] := '{}';
  r   record;
  exp text;
begin
  if (select count(*) from pg_temp.r0109_reads) <> 6 then
    bad := bad || format('%s of the 6 read cases ran', (select count(*) from pg_temp.r0109_reads));
  end if;
  for r in select * from pg_temp.r0109_reads loop
    exp := case r.who || '/' || r.what
      when 'F3/own row' then pg_temp.row_0109(pg_temp.id_0109('000109030002'), pg_temp.id_0109('000109010003'))
      when 'F3/other learners'' rows' then 'no error, 0 row(s)'
      when 'F3/all rows' then 'no error, 1 row(s)'
      when 'S/Org A rows' then pg_temp.org_0109('00000000-0000-0000-0000-00000000000a')
      when 'a3/Org A rows' then 'no error, 0 row(s)'
      when 'a3/own row (control)' then 'no error, 1 row(s)'
    end;
    if r.got is distinct from exp then
      bad := bad || format('as %s, %s: %s (expected %s)', r.who, r.what, coalesce(r.got, 'null'), coalesce(exp, 'no case'));
    end if;
  end loop;
  -- the controls: the learner's own row is not empty, and the admin reads
  -- more than one learner
  if (select got from pg_temp.r0109_reads where who = 'F3' and what = 'own row') = 'none' then
    bad := bad || 'F3 reads no own row'::text;
  end if;
  if (select count(distinct user_id) from public.v_individual_enrollment_status
       where organization_id = '00000000-0000-0000-0000-00000000000a') < 13 then
    bad := bad || 'Org A has fewer than 13 learners in the view as postgres'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (3) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (4) one of four words, one row per enrolment
-- ---------------------------------------------------------------------------
do $$
declare
  bad text[] := '{}';
  n_view bigint;
  n_enr  bigint;
  n_pair bigint;
begin
  if exists (select 1 from public.v_individual_enrollment_status
              where status is null or status not in ('not_started', 'in_progress', 'completed', 'failed')) then
    bad := bad || 'a row reads a status outside the four words'::text;
  end if;
  if exists (select 1 from public.v_individual_enrollment_status
              where passed is null or overdue is null or organization_id is null) then
    bad := bad || 'a row reads a null passed, overdue or organization_id'::text;
  end if;
  -- overdue reads done, never status alone: a completed row, and a row whose
  -- completed_at is set, is never overdue (the control: some row is overdue)
  if exists (select 1 from public.v_individual_enrollment_status where status = 'completed' and overdue) then
    bad := bad || 'a row reads completed and overdue'::text;
  end if;
  if exists (select 1 from public.v_individual_enrollment_status where completed_at is not null and overdue) then
    bad := bad || 'a row reads a completed_at and overdue'::text;
  end if;
  if not exists (select 1 from public.v_individual_enrollment_status where overdue) then
    bad := bad || 'no row reads overdue (the control of the two checks above)'::text;
  end if;
  select count(*), count(distinct (course_id, user_id)) into n_view, n_pair from public.v_individual_enrollment_status;
  select count(*) into n_enr from public.v_course_enrollments_expanded;
  if n_view <> n_enr or n_pair <> n_view or n_view < 17 then
    bad := bad || format('the view has %s rows over %s (course, learner) pairs; v_course_enrollments_expanded has %s',
                         n_view, n_pair, n_enr);
  end if;
  if exists (select 1 from public.v_course_enrollments_expanded e
              where not exists (select 1 from public.v_individual_enrollment_status v
                                 where v.course_id = e.course_id and v.user_id = e.user_id)) then
    bad := bad || 'an enrolment of v_course_enrollments_expanded has no row'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (4) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (5) parity: the Individual status against its TypeScript twin
-- ---------------------------------------------------------------------------
-- The cases of fixtures/parity-individual.cases.json (ADR 0024 steps 52 and
-- 62), loaded by the scenario's cases step, run against the view: the world
-- once, each case in a subtransaction undone after it. Every case is due in
-- the past, so done is read as not overdue and checked against completed_at.
-- The scaffold is assert-0107-parity.sql's, cut to the tables this pair uses;
-- p109_diff is its par_diff renamed, and tests/unit/context-parity.test.ts
-- compares the two bodies.

-- The insert order: parents first (a grant after the attempt it names), in
-- assert-0107-parity.sql's order; the journey tables serve (11) and (12).
create function pg_temp.p109_tables() returns text[] language sql immutable as $$
  select array['organizations', 'users', 'courses', 'course_versions', 'learning_paths', 'journey_programs',
               'journey_days', 'journey_versions', 'journey_enrollments', 'course_assignments',
               'course_attempts', 'attempt_requests', 'journey_day_progress']
$$;

-- The NOT NULL columns a case does not care about; the row overrides each.
create function pg_temp.p109_defaults(p_table text, r jsonb) returns jsonb language sql immutable as $$
  select (case p_table
    when 'organizations' then jsonb_build_object('name', 'parity', 'slug', 'parity-' || (r ->> 'id'))
    when 'courses' then jsonb_build_object('title', 'parity', 'slug', 'parity-' || (r ->> 'id'))
    when 'course_versions' then jsonb_build_object(
      'version_number', 1, 'manifest_type', 'scorm12', 'launch_url', 'index.html',
      'storage_prefix', 'parity/' || (r ->> 'id') || '/', 'manifest_data', '{}'::jsonb,
      'package_id', md5((r ->> 'course_id') || 'pkg')::uuid)
    when 'learning_paths' then jsonb_build_object('name', 'parity', 'slug', 'parity-' || (r ->> 'id'))
    when 'journey_programs' then jsonb_build_object('name', 'parity-' || (r ->> 'id'))
    when 'journey_versions' then jsonb_build_object('name', 'parity', 'completion_title', 'parity',
                                                    'version_number', 1, 'count_sundays', false, 'day_ids', '{}'::jsonb)
    else '{}'::jsonb
  end) || r
$$;

-- One row into one table, through jsonb_populate_record: the insert names
-- exactly the row's keys and the defaults', never a generated column; then
-- each generated column the row names is compared with the stored value.
-- users is the scaffold's own: an auth.users row (a synthetic login name, not
-- an address, as section (2) writes) and, with organization_id, an
-- organization_members row.
create function pg_temp.p109_put(p_table text, r jsonb) returns void language plpgsql as $$
declare
  v_row  jsonb;
  v_gen  text[];
  v_cols text[];
  v_bad  text[];
  v_list text;
  g      text;
  v_got  text;
begin
  if p_table = 'users' then
    insert into auth.users (id, email)
    values ((r ->> 'id')::uuid, 'parity-' || right(r ->> 'id', 12) || '-0109');
    if r ? 'organization_id' then
      insert into public.organization_members (organization_id, user_id, role, status)
      values ((r ->> 'organization_id')::uuid, (r ->> 'id')::uuid,
              coalesce(r ->> 'role', 'user')::public.org_role, coalesce(r ->> 'status', 'active'));
    end if;
    return;
  end if;
  if p_table = 'course_versions' then
    -- one package a course: a second version of the course is of the same one
    insert into public.course_packages (id, course_id)
    values (md5((r ->> 'course_id') || 'pkg')::uuid, (r ->> 'course_id')::uuid)
    on conflict (id) do nothing;
  end if;
  v_row := pg_temp.p109_defaults(p_table, r);
  -- a program's current version is set once its versions exist (p109_load)
  if p_table = 'journey_programs' then
    v_row := v_row - 'current_version_id';
  end if;
  select coalesce(array_agg(a.attname::text), '{}') into v_gen
    from pg_attribute a
   where a.attrelid = ('public.' || p_table)::regclass and a.attnum > 0 and not a.attisdropped
     and a.attgenerated <> '';
  select coalesce(array_agg(k order by k), '{}') into v_cols
    from jsonb_object_keys(v_row) as k
   where not (k = any(v_gen));
  select coalesce(array_agg(k), '{}') into v_bad
    from unnest(v_cols) as k
   where not exists (select 1 from pg_attribute a
                      where a.attrelid = ('public.' || p_table)::regclass and a.attname = k
                        and a.attnum > 0 and not a.attisdropped);
  if cardinality(v_bad) > 0 then
    raise exception 'assert-0109: (5) % has no column %', p_table, array_to_string(v_bad, ', ');
  end if;
  select string_agg(format('%I', k), ', ') into v_list from unnest(v_cols) as k;
  execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)',
                 p_table, v_list, v_list, p_table)
    using v_row;
  foreach g in array v_gen loop
    if r ? g then
      execute format('select %I::text from public.%I where id = $1', g, p_table) into v_got using (r ->> 'id')::uuid;
      if v_got is distinct from (r ->> g) then
        raise exception 'assert-0109: (5) %.% of % is generated as % (the fixture says %)',
          p_table, g, r ->> 'id', coalesce(v_got, 'null'), coalesce(r ->> g, 'null');
      end if;
    end if;
  end loop;
end
$$;

-- Every table of a world or of a case's given, in the scaffold's order;
-- then each journey program's current_version_id, once its versions exist.
create function pg_temp.p109_load(p_tables jsonb) returns void language plpgsql as $$
declare
  t text;
  r jsonb;
  v_unknown text;
begin
  if p_tables is null or p_tables = '{}'::jsonb then
    return;
  end if;
  select string_agg(k, ', ') into v_unknown
    from jsonb_object_keys(p_tables) as k
   where not (k = any(pg_temp.p109_tables()));
  if v_unknown is not null then
    raise exception 'assert-0109: (5) the scaffold has no table %', v_unknown;
  end if;
  foreach t in array pg_temp.p109_tables() loop
    for r in select x from jsonb_array_elements(coalesce(p_tables -> t, '[]'::jsonb)) as x loop
      perform pg_temp.p109_put(t, r);
    end loop;
  end loop;
  for r in select x from jsonb_array_elements(coalesce(p_tables -> 'journey_programs', '[]'::jsonb)) as x
            where x ? 'current_version_id' loop
    update public.journey_programs set current_version_id = (r ->> 'current_version_id')::uuid
     where id = (r ->> 'id')::uuid;
  end loop;
end
$$;

-- The comparator, assert-0107-parity.sql's par_diff renamed: objects key by
-- key (a key on one side only is a mismatch), arrays in order, numbers at 4
-- decimals, an ISO time against an ISO time as timestamptz, anything else as
-- jsonb.
create function pg_temp.p109_diff(p text, want jsonb, got jsonb) returns setof text language plpgsql as $$
declare
  k  text;
  i  int;
  tw text := jsonb_typeof(want);
  tg text := jsonb_typeof(got);
  c_time constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}';
begin
  if tw = 'object' and tg = 'object' then
    for k in select x from jsonb_object_keys(want) as x union select x from jsonb_object_keys(got) as x order by 1 loop
      if not want ? k then
        return next format('%s.%s: not in expect (got %s)', p, k, got -> k);
      elsif not got ? k then
        return next format('%s.%s: expected %s, not produced', p, k, want -> k);
      else
        return query select * from pg_temp.p109_diff(p || '.' || k, want -> k, got -> k);
      end if;
    end loop;
  elsif tw = 'array' and tg = 'array' then
    if jsonb_array_length(want) <> jsonb_array_length(got) then
      return next format('%s: expected %s, got %s', p, want, got);
    else
      for i in 0 .. jsonb_array_length(want) - 1 loop
        return query select * from pg_temp.p109_diff(p || '[' || i || ']', want -> i, got -> i);
      end loop;
    end if;
  elsif tw = 'number' and tg = 'number' then
    if round((want #>> '{}')::numeric, 4) <> round((got #>> '{}')::numeric, 4) then
      return next format('%s: expected %s, got %s', p, want, got);
    end if;
  elsif tw = 'string' and tg = 'string' and (want #>> '{}') ~ c_time and (got #>> '{}') ~ c_time then
    if (want #>> '{}')::timestamptz <> (got #>> '{}')::timestamptz then
      return next format('%s: expected %s, got %s', p, want, got);
    end if;
  elsif want is distinct from got then
    return next format('%s: expected %s, got %s', p, coalesce(want::text, 'absent'), coalesce(got::text, 'absent'));
  end if;
end
$$;

-- The SQL answer of one case: the view's row for the call's (course,
-- learner), with done read as not overdue (every case is due in the past),
-- then three checks of the row itself: the due date is in the past,
-- completed_at agrees with done, and organization_id is the course's.
create function pg_temp.p109_read(c jsonb) returns setof text language plpgsql as $$
declare
  v_user   uuid := (c #>> '{call,user_id}')::uuid;
  v_course uuid := (c #>> '{call,course_id}')::uuid;
  v        record;
  n        int;
begin
  select count(*) into n from public.v_individual_enrollment_status x
   where x.course_id = v_course and x.user_id = v_user;
  if n <> 1 then
    return next format('the view has %s rows for the enrolment (expected 1)', n);
    return;
  end if;
  select * into v from public.v_individual_enrollment_status x
   where x.course_id = v_course and x.user_id = v_user;
  return query select * from pg_temp.p109_diff('expect', c -> 'expect', jsonb_build_object(
    'status', v.status, 'done', not v.overdue, 'passed', v.passed, 'official_score', v.official_score,
    'started_at', v.started_at, 'completed_at', v.completed_at, 'due_at', v.due_at, 'overdue', v.overdue));
  if v.due_at is null or v.due_at >= now() then
    return next format('due_at %s is not in the past', coalesce(v.due_at::text, 'null'));
  end if;
  if (v.completed_at is not null) is distinct from (not v.overdue) then
    return next format('completed_at %s and overdue %s disagree on done', coalesce(v.completed_at::text, 'null'), v.overdue);
  end if;
  if v.organization_id is distinct from (select co.organization_id from public.courses co where co.id = v_course) then
    return next format('organization_id %s is not the course''s', coalesce(v.organization_id::text, 'null'));
  end if;
end
$$;

-- One case in a subtransaction undone after it: its rows, its read, its
-- mismatches (a local variable keeps them past the undo).
create function pg_temp.p109_case(c jsonb) returns text[] language plpgsql as $$
declare
  bad text[] := '{}';
begin
  begin
    perform pg_temp.p109_load(c -> 'given');
    bad := array(select * from pg_temp.p109_read(c));
    raise exception using errcode = 'R0109', message = 'assert-0109: undo';
  exception when others then
    if sqlstate <> 'R0109' then
      bad := bad || format('error %s: %s', sqlstate, sqlerrm);
    end if;
  end;
  return bad;
end
$$;

-- The world, every case the SQL side runs and the control, all undone; the
-- results are kept in a local variable and checked after the undo.
do $$
declare
  d        jsonb;
  c        jsonb;
  res      jsonb := '[]'::jsonb;
  ctl      text[];
  failed   text;
  n_ran    int;
  n_file   int;
  n_before bigint;
begin
  if to_regclass('pg_temp.parity_cases') is null then
    raise exception 'assert-0109: (5) the individual parity cases are not loaded (the cases step comes before this file)';
  end if;
  if not exists (select 1 from pg_temp.parity_cases where pair = 'individual') then
    raise exception 'assert-0109: (5) the individual parity cases are not loaded (the cases step comes before this file)';
  end if;
  select doc into d from pg_temp.parity_cases where pair = 'individual';
  select count(*) into n_before from public.v_individual_enrollment_status;
  begin
    perform pg_temp.p109_load(d -> 'world');
    for c in select x from jsonb_array_elements(d -> 'cases') as x where x -> 'sides' ? 'sql' loop
      res := res || jsonb_build_array(jsonb_build_object('name', c ->> 'name', 'bad', to_jsonb(pg_temp.p109_case(c))));
    end loop;
    -- the control: a live granted retake after a pass, with done and status
    -- flipped, reports exactly those two fields (p109_diff walks the keys in
    -- sorted order, so done comes before status)
    select x into c from jsonb_array_elements(d -> 'cases') as x
     where x ->> 'name' = 'individual/a live granted retake after a pass, pass required';
    if c is null then
      res := res || jsonb_build_array(jsonb_build_object('name', '(the control)',
                                                         'bad', jsonb_build_array('the control case is missing')));
    else
      ctl := pg_temp.p109_case(jsonb_set(jsonb_set(c, '{expect,done}', 'false'), '{expect,status}', '"completed"'));
      if not (cardinality(ctl) = 2 and ctl[1] ~ '^expect\.done: ' and ctl[2] ~ '^expect\.status: ') then
        res := res || jsonb_build_array(jsonb_build_object('name', '(the control)',
          'bad', jsonb_build_array('the flipped case reported ' || coalesce(nullif(array_to_string(ctl, ' | '), ''), 'nothing'))));
      end if;
    end if;
    raise exception using errcode = 'R0109', message = 'assert-0109: undo';
  exception when others then
    if sqlstate <> 'R0109' then
      res := res || jsonb_build_array(jsonb_build_object('name', '(the world)',
                                                         'bad', jsonb_build_array(format('error %s: %s', sqlstate, sqlerrm))));
    end if;
  end;
  select string_agg(format('%s: %s', x ->> 'name',
                           (select string_agg(b, ' | ') from jsonb_array_elements_text(x -> 'bad') as b)),
                    '; ' order by x ->> 'name')
    into failed
    from jsonb_array_elements(res) as x
   where jsonb_array_length(x -> 'bad') > 0;
  if failed is not null then
    raise exception 'assert-0109: (5) %', failed;
  end if;
  -- every case the file gives the SQL side ran, once; pinned (H1)
  select count(*) into n_ran from jsonb_array_elements(res) as x where left(x ->> 'name', 1) <> '(';
  select count(*) into n_file from jsonb_array_elements(d -> 'cases') as x where x -> 'sides' ? 'sql';
  if n_ran <> n_file or n_ran <> 27 then
    raise exception 'assert-0109: (5) % cases ran on the SQL side; the file gives % (pinned: 27, parity-cases.mjs BOTH_SIDED.individual)',
      n_ran, n_file;
  end if;
  -- nothing left behind
  if (select count(*) from public.v_individual_enrollment_status) <> n_before then
    raise exception 'assert-0109: (5) the parity rows were not all undone';
  end if;
  raise notice 'assert-0109: (5) parity, the SQL side: % Individual cases agree', n_ran;
end
$$;
-- ---------------------------------------------------------------------------
-- (6) the path report matviews count by the path's own rule (step 21)
-- ---------------------------------------------------------------------------
-- Courses S1 (a pass required) and S2 (none), one SCORM 1.2 version each;
-- in Org A the paths PX and PY (S1 step 1, S2 step 2) and PW (no step);
-- learners Q1 to Q11 on PX, R1 on PY and W1 on PW, each enrolled by a user
-- row. Every attempt names its context; a completed row lasts one minute.
--   Q1  two Individual rows, S1 and S2 passed; nothing in the path
--   Q2  S1 passed; S2 completed with no verdict and no score
--   Q3  S1 and S2 passed; a stored path completion
--   Q4  S1 passed; S2 open
--   Q5  S1 failed
--   Q6  S1 failed, then the retake a grant names, open
--   Q7  only reset rows: one open, one completed and passed
--   Q8  no row
--   Q9  S1 passed, then a granted retake that failed; S2 passed
--   Q10 S1 completed with no verdict, done by its stored step fact; S2 passed
--   Q11 S1 and S2 passed, then the S1 retake a grant names, open; a stored
--       path completion
--   R1  (PY) S1 passed; a stored path completion; nothing on S2
--   W1  (PW) no row
-- After a plain refresh of the two matviews, as postgres and inside this
-- transaction, the rows of PX, PY, PW and the seed's P1 and P2 are asserted,
-- and four controls must differ from the matviews: the path status (status
-- is never read as done), the stored completion
-- (v_path_progress.completed), the Individual rule of the earlier bodies,
-- and a failed standing result read without the view's failed. Then, over
-- every path: the two matviews agree with v_path_progress and with each
-- other, and hold no null count.
create function pg_temp.q_0109(n int) returns uuid language sql immutable as $$
  select pg_temp.id_0109('0001091100' || lpad(n::text, 2, '0'))
$$;

-- one attempt row, in the form of assert-0107-views.sql's att_0107v: p_kind
-- is passed, failed, completed (no verdict), in_progress (open), abandoned
-- (reset while open) or abandoned_passed (reset after it completed and
-- passed); a row with a path names it and reads 'path', one without reads
-- 'individual'
create function pg_temp.att_0109p(p_n int, p_course int, p_user uuid, p_path uuid, p_kind text, p_minutes int,
                                  p_score numeric) returns uuid
language plpgsql as $$
declare
  v_id   uuid := pg_temp.id_0109('0001091500' || lpad(p_n::text, 2, '0'));
  v_st   timestamptz := now() - make_interval(mins => p_minutes);
  v_done boolean := p_kind in ('passed', 'failed', 'completed', 'abandoned_passed');
begin
  insert into public.course_attempts (id, course_version_id, user_id, organization_id, status, completion_status,
                                      success_status, score, started_at, completed_at, context_kind, is_preview,
                                      learning_path_id, launch_mode)
  values (v_id, pg_temp.id_0109('0001091220' || lpad(p_course::text, 2, '0')), p_user,
          '00000000-0000-0000-0000-00000000000a',
          case when p_kind in ('passed', 'failed', 'completed', 'in_progress') then p_kind else 'abandoned' end,
          case when v_done then 'completed' else 'in_progress' end,
          case when p_kind in ('passed', 'abandoned_passed') then 'passed' when p_kind = 'failed' then 'failed'
               else 'unknown' end,
          p_score, v_st, case when v_done then v_st + interval '1 minute' end,
          case when p_path is null then 'individual' else 'path' end, false, p_path, 'Normal');
  return v_id;
end
$$;

-- an approved grant, used by p_used (the retake), in the form of its
-- grant_0107v
create function pg_temp.grant_0109p(p_n int, p_course int, p_user uuid, p_used uuid) returns void
language sql as $$
  insert into public.attempt_requests (id, organization_id, course_id, user_id, status, decided_at, used_at,
                                       used_attempt_id)
  values (pg_temp.id_0109('0001091600' || lpad(p_n::text, 2, '0')), '00000000-0000-0000-0000-00000000000a',
          pg_temp.id_0109('0001091200' || lpad(p_course::text, 2, '0')), p_user, 'approved',
          now() - interval '6 hours', now() - interval '5 hours', p_used)
$$;

do $$
declare
  org constant uuid := '00000000-0000-0000-0000-00000000000a';
  s1  constant uuid := pg_temp.id_0109('000109120001');
  s2  constant uuid := pg_temp.id_0109('000109120002');
  px  constant uuid := pg_temp.id_0109('000109130001');
  py  constant uuid := pg_temp.id_0109('000109130002');
  pw  constant uuid := pg_temp.id_0109('000109130003');
  i   int;
  a   uuid;
begin
  for i in 1..13 loop
    -- a synthetic login name, not an address (profiles.email is not null)
    insert into auth.users (id, email) values (pg_temp.q_0109(i), format('learner-q%s-0109', i));
    insert into public.organization_members (organization_id, user_id, role) values (org, pg_temp.q_0109(i), 'user');
  end loop;
  insert into public.courses (id, organization_id, title, slug, pass_required) values
    (s1, org, 'S1 (0109)', 's1-0109', true),
    (s2, org, 'S2 (0109)', 's2-0109', false);
  insert into public.course_packages (id, course_id, language, is_active) values
    (pg_temp.id_0109('000109121001'), s1, null, true),
    (pg_temp.id_0109('000109121002'), s2, null, true);
  insert into public.course_versions (id, course_id, package_id, version_number, manifest_type, launch_url,
                                      storage_prefix, manifest_data) values
    (pg_temp.id_0109('000109122001'), s1, pg_temp.id_0109('000109121001'), 1, 'scorm12',
     'index.html', 'courses/s1-0109/v1/', '{"title":"S1 (0109)"}'),
    (pg_temp.id_0109('000109122002'), s2, pg_temp.id_0109('000109121002'), 1, 'scorm12',
     'index.html', 'courses/s2-0109/v1/', '{"title":"S2 (0109)"}');
  insert into public.learning_paths (id, organization_id, name, slug, is_active, visibility) values
    (px, org, 'PX (0109)', 'px-0109', true, 'private'),
    (py, org, 'PY (0109)', 'py-0109', true, 'private'),
    (pw, org, 'PW (0109)', 'pw-0109', true, 'private');
  insert into public.learning_path_courses (path_id, course_id, step_number) values
    (px, s1, 1), (px, s2, 2), (py, s1, 1), (py, s2, 2);
  insert into public.learning_path_assignments (id, path_id, organization_id, assignee_type, user_id, assigned_by)
  select pg_temp.id_0109('0001091400' || lpad(g.k::text, 2, '0')),
         case when g.k <= 11 then px when g.k = 12 then py else pw end,
         org, 'user', pg_temp.q_0109(g.k), '00000000-0000-0000-0000-0000000000a2'
    from generate_series(1, 13) as g(k);

  -- Q1: two Individual rows; nothing in the path
  perform pg_temp.att_0109p(1, 1, pg_temp.q_0109(1), null, 'passed', 300, 0.9);
  perform pg_temp.att_0109p(2, 2, pg_temp.q_0109(1), null, 'passed', 200, 0.9);
  -- Q2: S1 passed; S2 completed with no verdict and no score
  perform pg_temp.att_0109p(3, 1, pg_temp.q_0109(2), px, 'passed', 300, 0.8);
  perform pg_temp.att_0109p(4, 2, pg_temp.q_0109(2), px, 'completed', 200, null);
  -- Q3: both passed (and a stored path completion, below)
  perform pg_temp.att_0109p(5, 1, pg_temp.q_0109(3), px, 'passed', 300, 0.9);
  perform pg_temp.att_0109p(6, 2, pg_temp.q_0109(3), px, 'passed', 200, 0.7);
  -- Q4: S1 passed; S2 open
  perform pg_temp.att_0109p(7, 1, pg_temp.q_0109(4), px, 'passed', 300, 0.6);
  perform pg_temp.att_0109p(8, 2, pg_temp.q_0109(4), px, 'in_progress', 60, null);
  -- Q5: S1 failed
  perform pg_temp.att_0109p(9, 1, pg_temp.q_0109(5), px, 'failed', 300, 0.2);
  -- Q6: S1 failed, then the retake a grant names, open
  perform pg_temp.att_0109p(10, 1, pg_temp.q_0109(6), px, 'failed', 300, 0.2);
  a := pg_temp.att_0109p(11, 1, pg_temp.q_0109(6), px, 'in_progress', 60, null);
  perform pg_temp.grant_0109p(1, 1, pg_temp.q_0109(6), a);
  -- Q7: only reset rows, one open and one completed and passed
  perform pg_temp.att_0109p(12, 1, pg_temp.q_0109(7), px, 'abandoned', 300, null);
  perform pg_temp.att_0109p(13, 1, pg_temp.q_0109(7), px, 'abandoned_passed', 200, 1.0);
  -- Q8: no row
  -- Q9: S1 passed, then a granted retake that failed; S2 passed
  perform pg_temp.att_0109p(14, 1, pg_temp.q_0109(9), px, 'passed', 300, 0.9);
  a := pg_temp.att_0109p(15, 1, pg_temp.q_0109(9), px, 'failed', 200, 0.3);
  perform pg_temp.grant_0109p(2, 1, pg_temp.q_0109(9), a);
  perform pg_temp.att_0109p(16, 2, pg_temp.q_0109(9), px, 'passed', 100, 0.7);
  -- Q10: S1 completed with no verdict, done by its stored step fact; S2 passed
  a := pg_temp.att_0109p(17, 1, pg_temp.q_0109(10), px, 'completed', 300, null);
  insert into public.learning_path_step_completions (id, organization_id, path_id, course_id, user_id, attempt_id,
                                                     rule_pass_required)
  values (pg_temp.id_0109('000109180001'), org, px, s1, pg_temp.q_0109(10), a, false);
  perform pg_temp.att_0109p(18, 2, pg_temp.q_0109(10), px, 'passed', 200, 1.0);
  -- Q11: both passed, then the S1 retake a grant names, open (and a stored
  -- path completion, below)
  perform pg_temp.att_0109p(19, 1, pg_temp.q_0109(11), px, 'passed', 300, 0.9);
  perform pg_temp.att_0109p(20, 2, pg_temp.q_0109(11), px, 'passed', 200, 0.7);
  a := pg_temp.att_0109p(21, 1, pg_temp.q_0109(11), px, 'in_progress', 60, null);
  perform pg_temp.grant_0109p(3, 1, pg_temp.q_0109(11), a);
  -- R1 on PY: S1 passed (and a stored path completion, below); nothing on S2
  perform pg_temp.att_0109p(22, 1, pg_temp.q_0109(12), py, 'passed', 300, 0.9);

  insert into public.learning_path_completions (id, organization_id, path_id, user_id, completed_at) values
    (pg_temp.id_0109('000109170001'), org, px, pg_temp.q_0109(3), now() - interval '150 minutes'),
    (pg_temp.id_0109('000109170002'), org, px, pg_temp.q_0109(11), now() - interval '150 minutes'),
    (pg_temp.id_0109('000109170003'), org, py, pg_temp.q_0109(12), now() - interval '250 minutes');
end
$$;

refresh materialized view public.mv_path_enrollment_status;
refresh materialized view public.mv_path_performance;

-- One path's rows, rendered: enrolled/completed/in_progress/not_started,
-- and enrolled/completed/passed/failed with the rate (4 places), the score,
-- the minutes and the rating; 'none' when the matview has no row.
create function pg_temp.pst_0109(p uuid) returns text language sql stable as $$
  select coalesce((select format('%s/%s/%s/%s', m.total_enrolled, m.completed, m.in_progress, m.not_started)
                     from public.mv_path_enrollment_status m where m.path_id = p), 'none')
$$;
create function pg_temp.ppf_0109(p uuid) returns text language sql stable as $$
  select coalesce((select format('%s/%s/%s/%s rate=%s score=%s time=%s rating=%s/%s', m.total_enrolled,
                                 m.total_completed, m.total_passed, m.total_failed, round(m.completion_rate, 4),
                                 coalesce(m.average_score::text, '-'), coalesce(m.average_time_minutes::text, '-'),
                                 coalesce(m.overall_rating::text, '-'), m.rating_count)
                     from public.mv_path_performance m where m.path_id = p), 'none')
$$;

do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  n   bigint;
  px  constant uuid := pg_temp.id_0109('000109130001');
  py  constant uuid := pg_temp.id_0109('000109130002');
  pw  constant uuid := pg_temp.id_0109('000109130003');
  p1  constant uuid := '00000000-0000-0000-0000-000107050001';
  p2  constant uuid := '00000000-0000-0000-0000-000107050002';
  old_px_completed  bigint;
  old_p2_not_started bigint;
  old_p1_score      numeric;
begin
  for r in
    select * from (values
      ('PX', px, '11/5/3/3', '11/5/2/1 rate=0.4545 score=0.6125 time=1.67 rating=-/0'),
      ('PY', py, '1/0/1/0', '1/0/0/0 rate=0.0000 score=0.9000 time=1.00 rating=-/0'),
      ('PW (no step)', pw, 'none', 'none'),
      ('P1 (the 0107 seed)', p1, '2/0/2/0', '2/0/0/0 rate=0.0000 score=0.9000 time=- rating=-/0'),
      ('P2 (the 0107 seed)', p2, '1/0/1/0', '1/0/0/0 rate=0.0000 score=- time=- rating=-/0')
    ) as t(what, path_id, want_status, want_perf)
  loop
    got := pg_temp.pst_0109(r.path_id);
    if got is distinct from r.want_status then
      bad := bad || format('%s, mv_path_enrollment_status: %s (expected %s)', r.what, got, r.want_status);
    end if;
    got := pg_temp.ppf_0109(r.path_id);
    if got is distinct from r.want_perf then
      bad := bad || format('%s, mv_path_performance: %s (expected %s)', r.what, got, r.want_perf);
    end if;
  end loop;

  -- the path status control: done is never read from the status. On PX
  -- one learner's path status reads completed (Q3; Q11's live retake reads
  -- in_progress); the matview counts five.
  select count(*) into n from public.v_path_progress where path_id = px and status = 'completed';
  if n <> 1 or n = (select completed from public.mv_path_enrollment_status where path_id = px) then
    bad := bad || format('the path status control: %s PX learner(s) read status completed (expected 1, and not the matview''s count)', n);
  end if;

  -- the stored completion control: completed is every current step done,
  -- not the stored completion (v_path_progress.completed): two on PX, one
  -- on PY, where the matview counts five and none
  select count(*) into n from public.v_path_progress where path_id = px and completed;
  if n <> 2 or n = (select completed from public.mv_path_enrollment_status where path_id = px) then
    bad := bad || format('the stored completion control: %s PX learner(s) hold a stored completion (expected 2, and not the matview''s count)', n);
  end if;
  select count(*) into n from public.v_path_progress where path_id = py and completed;
  if n <> 1 or n = (select completed from public.mv_path_enrollment_status where path_id = py) then
    bad := bad || format('the stored completion control: %s PY learner(s) hold a stored completion (expected 1, and not the matview''s count)', n);
  end if;

  -- the earlier rule control: the counts are by context. The Individual
  -- rule of the earlier bodies (0099's mv_path_enrollment_status and 0090's
  -- mv_path_performance over v_course_attempt_summary, written here inline)
  -- counts Q1 completed on PX, O not started on P2 and a P1 score of 0.95
  with upp as (
    select
      pe.path_id,
      pe.user_id,
      pcc.total_courses,
      count(distinct lpc.course_id) filter (
        where case when coalesce(c.pass_required, false)
                   then coalesce(s.official_status = 'passed', false)
                   else s.ever_completed end
      ) as completed_courses,
      bool_or(coalesce(s.live_attempt_count, 0) > 0) as any_attempt
    from public.v_path_enrollments_expanded pe
    join public.learning_path_courses lpc on lpc.path_id = pe.path_id
    join (select path_id, count(*) as total_courses from public.learning_path_courses group by path_id) pcc
      on pcc.path_id = pe.path_id
    join public.courses c on c.id = lpc.course_id
    left join public.v_course_attempt_summary s
      on s.course_id = lpc.course_id and s.user_id = pe.user_id
    where pe.path_id in (px, p2)
    group by pe.path_id, pe.user_id, pcc.total_courses
  )
  select count(*) filter (where path_id = px and completed_courses >= total_courses),
         count(*) filter (where path_id = p2 and not any_attempt)
    into old_px_completed, old_p2_not_started
    from upp;
  select avg(u.user_avg_score)::numeric(5,4) into old_p1_score
    from (select pe.user_id, avg(s.official_score) as user_avg_score
            from public.v_path_enrollments_expanded pe
            join public.learning_path_courses lpc on lpc.path_id = pe.path_id
            left join public.v_course_attempt_summary s
              on s.course_id = lpc.course_id and s.user_id = pe.user_id
           where pe.path_id = p1
           group by pe.user_id) u;
  if old_px_completed <> 1 or old_px_completed = (select completed from public.mv_path_enrollment_status where path_id = px) then
    bad := bad || format('the earlier rule control: the earlier rule counts %s completed on PX (expected 1, and not the matview''s count)', old_px_completed);
  end if;
  if old_p2_not_started <> 1
     or old_p2_not_started = (select not_started from public.mv_path_enrollment_status where path_id = p2)
     or (select in_progress from public.mv_path_enrollment_status where path_id = p2) <> 1 then
    bad := bad || format('the earlier rule control: the earlier rule counts %s not started on P2 (expected 1, where the matview reads 0 not started and 1 in progress)',
                         old_p2_not_started);
  end if;
  if old_p1_score is distinct from 0.9500
     or old_p1_score = (select average_score from public.mv_path_performance where path_id = p1) then
    bad := bad || format('the earlier rule control: the earlier rule gives P1 the score %s (expected 0.9500, and not the matview''s)',
                         coalesce(old_p1_score::text, 'null'));
  end if;

  -- the failed control: total_failed reads the view's failed. On PX two
  -- learners have a step whose standing result is failed and not every step
  -- done (Q5, and Q6 with a live retake); the matview counts one
  select count(*) into n
    from (select st.user_id
            from public.v_path_step_status st
           where st.path_id = px
           group by st.user_id
          having bool_or(coalesce(st.latest_result = 'failed', false))
             and count(*) filter (where st.done) < count(*)) x;
  if n <> 2 or n = (select total_failed from public.mv_path_performance where path_id = px) then
    bad := bad || format('the failed control: %s PX learner(s) have a failed standing result and a step not done (expected 2, and not the matview''s count)', n);
  end if;

  -- every path: mv_path_enrollment_status holds exactly the paths of
  -- v_path_progress with a step, each with their learners and those with
  -- every step done
  select count(*) into n
    from public.mv_path_enrollment_status m
    full join (select path_id, count(*) as enrolled,
                      count(*) filter (where steps_done >= steps_total) as all_done
                 from public.v_path_progress where steps_total > 0 group by path_id) v using (path_id)
   where m.total_enrolled is distinct from v.enrolled or m.completed is distinct from v.all_done;
  if n <> 0 then
    bad := bad || format('%s path(s) where mv_path_enrollment_status and v_path_progress disagree', n);
  end if;
  -- the two matviews: the same paths, the same learners, and completed =
  -- total_completed
  select count(*) into n
    from public.mv_path_enrollment_status e
    full join public.mv_path_performance p using (path_id)
   where e.total_enrolled is distinct from p.total_enrolled or e.completed is distinct from p.total_completed;
  if n <> 0 then
    bad := bad || format('%s path(s) where the two matviews disagree', n);
  end if;
  if exists (select 1 from public.mv_path_enrollment_status
              where total_enrolled is null or completed is null or in_progress is null or not_started is null)
     or exists (select 1 from public.mv_path_performance
                 where total_enrolled is null or total_completed is null or total_passed is null
                    or total_failed is null or completion_rate is null or rating_count is null) then
    bad := bad || 'a matview row holds a null count'::text;
  end if;
  if (select count(*) from public.mv_path_enrollment_status) < 4 then
    bad := bad || 'mv_path_enrollment_status holds fewer than four paths (the checks over every path read nothing)'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (6) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (7) the question matviews count by product kind and by the official rule
-- (steps 21 and 49)
-- ---------------------------------------------------------------------------
-- Answered statements on the 0107 seed's attempts (learners I, P, B, J and S;
-- courses C1 and C2): on C1, question q1 once on each kind of attempt and
-- question q2 eleven times on one Individual and one path attempt each; on
-- C2, question q3 once on each kind; and two statements that are no answer.
-- After a plain refresh of both matviews, as postgres and inside this
-- transaction, every row is asserted, five controls must differ from the
-- matviews, and over every row the roll-up agrees with the kinds, a recount
-- from the base tables agrees by kind, and the ranks run from 1.

-- the seed is as this section expects, and nothing has answered yet
do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
begin
  if exists (select 1 from public.xapi_statements
              where verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered')) then
    bad := bad || 'an answered statement exists already'::text;
  end if;
  if exists (select 1 from public.mv_course_interaction_breakdown)
     or exists (select 1 from public.mv_course_interaction_top_wrong) then
    bad := bad || 'a question matview holds a row already'::text;
  end if;
  select string_agg(right(v.id::text, 2) || '>' || right(v.course_id::text, 2), ',' order by v.id) into got
    from public.course_versions v
   where v.id in (pg_temp.id_0109('0000000000e1'), pg_temp.id_0109('0000000000e2'), pg_temp.id_0109('0000000000e3'));
  if got is distinct from 'e1>c1,e2>c1,e3>c2' then
    bad := bad || format('the versions read %s (expected e1>c1,e2>c1,e3>c2)', coalesce(got, 'none'));
  end if;
  -- (attempt, learner, course, context_kind, is_revision, status); a null is
  -- not checked
  for r in
    select t.*, ca.user_id, cv.course_id, ca.context_kind, ca.is_revision, ca.status
      from (values
        ('000107070001', '000107010001', 'c1', 'individual', false, 'passed'),
        ('000107070003', '000107010001', 'c1', 'individual', true, null),
        ('000107070007', '000107010003', 'c1', 'individual', false, 'passed'),
        ('000107070010', '000107010003', 'c1', 'individual', false, 'in_progress'),
        ('000107070004', '000107010002', 'c1', 'path', false, 'passed'),
        ('000107070008', '000107010003', 'c1', 'path', false, 'passed'),
        ('000107070011', '000107010004', 'c1', 'journey', false, 'passed'),
        ('000107070014', '000107010006', 'c1', 'preview', null, null),
        ('000107070016', '000107010006', 'c1', 'preview', null, null),
        ('000107070002', '000107010001', 'c2', 'individual', false, 'in_progress'),
        ('000107070005', '000107010002', 'c2', 'path', false, 'in_progress'),
        ('000107070009', '000107010003', 'c2', 'path', false, 'abandoned'),
        ('000107070012', '000107010004', 'c2', 'journey', false, 'in_progress'),
        ('000107070015', '000107010006', 'c2', 'preview', null, null)
      ) as t(att, usr, course, kind, rev, st)
      left join public.course_attempts ca on ca.id = pg_temp.id_0109(t.att)
      left join public.course_versions cv on cv.id = ca.course_version_id
  loop
    if r.user_id is distinct from pg_temp.id_0109(r.usr)
       or right(r.course_id::text, 2) is distinct from r.course
       or r.context_kind is distinct from r.kind
       or (r.rev is not null and r.is_revision is distinct from r.rev)
       or (r.st is not null and r.status is distinct from r.st) then
      bad := bad || format('attempt %s reads %s %s %s %s %s', r.att, coalesce(right(r.user_id::text, 12), 'none'),
                           coalesce(right(r.course_id::text, 2), '-'), coalesce(r.context_kind, '-'),
                           coalesce(r.is_revision::text, '-'), coalesce(r.status, '-'));
    end if;
  end loop;
  if not exists (select 1 from public.attempt_requests ar
                  where ar.id = pg_temp.id_0109('000107080001') and ar.status = 'approved'
                    and ar.used_attempt_id = pg_temp.id_0109('000107070010')) then
    bad := bad || 'the approved grant 080001 does not name attempt 070010'::text;
  end if;
  if not exists (select 1 from public.course_attempts ca
                  where ca.id = pg_temp.id_0109('000107070014') and ca.preview_kind = 'legacy_role'
                    and ca.learning_path_id is not null)
     or not exists (select 1 from public.course_attempts ca
                     where ca.id = pg_temp.id_0109('000107070016') and ca.preview_kind = 'legacy_role'
                       and ca.journey_enrollment_id is not null) then
    bad := bad || 'the previews 070014 (with a path tag) and 070016 (with a journey tag) are not legacy_role rows'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (7) the seed is not as this section expects: %', array_to_string(bad, '; ');
  end if;
end
$$;

-- one answered (or other) statement on a seed attempt, p_times times;
-- p_question null leaves the object out, p_name null its name, and a null
-- success or response is left out of the result
create function pg_temp.ans_0109(p_attempt text, p_verb text, p_question text, p_success boolean, p_response text,
                                 p_name jsonb, p_times int default 1) returns void language sql as $$
  insert into public.xapi_statements (attempt_id, statement_id, verb, raw)
  select ('00000000-0000-0000-0000-' || p_attempt)::uuid, gen_random_uuid(), p_verb,
         jsonb_strip_nulls(jsonb_build_object(
           'verb', jsonb_build_object('id', p_verb),
           'object', case when p_question is null then null
                          else jsonb_strip_nulls(jsonb_build_object('id', p_question, 'objectType', 'Activity',
                                 'definition', case when p_name is null then null else jsonb_build_object('name', p_name) end)) end,
           'result', jsonb_strip_nulls(jsonb_build_object('success', p_success, 'response', p_response))))
    from generate_series(1, p_times)
$$;

do $$
declare
  iri constant text  := 'http://adlnet.gov/expapi/verbs/answered';
  nm  constant jsonb := '{"en-US":"Question one"}';
  hi  constant jsonb := '{"hi-Latn":"Sawaal teen"}';
  q1  constant text  := 'urn:0109:q1';
  q2  constant text  := 'urn:0109:q2';
  q3  constant text  := 'urn:0109:q3';
  n0  bigint;
begin
  select count(*) into n0 from public.xapi_statements;
  -- C1, q1
  perform pg_temp.ans_0109('000107070001', iri, q1, true, 'a', nm);          -- I, Individual, the official pass
  perform pg_temp.ans_0109('000107070007', iri, q1, false, 'b', null);       -- B, Individual, the standing pass (no name)
  perform pg_temp.ans_0109('000107070010', 'answered', q1, false, 'c', nm);  -- B, Individual, the live granted retake, open
  perform pg_temp.ans_0109('000107070003', iri, q1, false, 'z', nm);         -- I's revision row: out
  perform pg_temp.ans_0109('000107070004', iri, q1, false, 'c', nm);         -- P, path
  perform pg_temp.ans_0109('000107070008', iri, q1, false, 'c', nm);         -- B, path
  perform pg_temp.ans_0109('000107070011', iri, q1, false, 'b', nm);         -- J, journey
  perform pg_temp.ans_0109('000107070014', iri, q1, false, 'z', nm);         -- S, a preview with a path tag: out
  perform pg_temp.ans_0109('000107070016', iri, q1, false, 'z', nm);         -- S, a preview with a journey tag: out
  -- C1, q2 (no name)
  perform pg_temp.ans_0109('000107070001', iri, q2, false, 'w1', null, 3);
  perform pg_temp.ans_0109('000107070001', iri, q2, false, 'w2', null, 3);
  perform pg_temp.ans_0109('000107070001', iri, q2, false, 'w3', null, 3);
  perform pg_temp.ans_0109('000107070001', iri, q2, false, 'x', null, 2);
  perform pg_temp.ans_0109('000107070004', iri, q2, false, 'v1', null, 3);
  perform pg_temp.ans_0109('000107070004', iri, q2, false, 'v2', null, 3);
  perform pg_temp.ans_0109('000107070004', iri, q2, false, 'v3', null, 3);
  perform pg_temp.ans_0109('000107070004', iri, q2, false, 'x', null, 2);
  -- C2, q3
  perform pg_temp.ans_0109('000107070002', iri, q3, true, 'a', hi);                -- I, Individual, an open first attempt
  perform pg_temp.ans_0109('000107070005', 'answered', q3, null, 'free text', hi); -- P, path, open; no success
  perform pg_temp.ans_0109('000107070009', iri, q3, false, 'z', hi);               -- B, path, reset: out
  perform pg_temp.ans_0109('000107070012', iri, q3, false, '', hi);                -- J, journey, open; an empty response
  perform pg_temp.ans_0109('000107070015', iri, q3, false, 'z', hi);               -- S, a preview: out
  -- not answers
  perform pg_temp.ans_0109('000107070002', 'http://adlnet.gov/expapi/verbs/responded', 'urn:0109:f1', null,
                           'likert_3', null);                                       -- feedback: out
  perform pg_temp.ans_0109('000107070002', iri, null, false, 'n', null);            -- no object id: out
  if (select count(*) from public.xapi_statements) - n0 <> 38 then
    raise exception 'assert-0109: (7) % statements were written (expected 38)',
      (select count(*) from public.xapi_statements) - n0;
  end if;
end
$$;

refresh materialized view public.mv_course_interaction_breakdown;
refresh materialized view public.mv_course_interaction_top_wrong;

-- One course's rows, rendered: per question (its id's last two characters)
-- and kind, answers/learners/correct/incorrect, the rate (4 places) and the
-- label; and the top wrong responses as rank:response=frequency; 'none'
-- when the matview has no row for the course
create function pg_temp.qbd_0109(p_course uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s %s %s/%s/%s/%s rate=%s label=%s', right(m.interaction_id, 2), m.context_kind,
                                    m.total_responses, m.distinct_learners, m.correct_count, m.incorrect_count,
                                    round(m.correct_rate, 4), coalesce(m.interaction_label, '-')),
                             '; ' order by m.interaction_id collate "C", m.context_kind collate "C"), 'none')
    from public.mv_course_interaction_breakdown m
   where m.course_id = p_course
$$;
create function pg_temp.qtw_0109(p_course uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s %s %s:%s=%s', right(m.interaction_id, 2), m.context_kind, m.rank, m.response,
                                    m.freq),
                             '; ' order by m.interaction_id collate "C", m.context_kind collate "C", m.rank), 'none')
    from public.mv_course_interaction_top_wrong m
   where m.course_id = p_course
$$;

do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  n   bigint;
  n2  bigint;
  c1  constant uuid := '00000000-0000-0000-0000-0000000000c1';
  c2  constant uuid := '00000000-0000-0000-0000-0000000000c2';
begin
  -- every row
  for r in
    select * from (values
      ('C1 breakdown', pg_temp.qbd_0109(c1),
       'q1 all 6/4/1/5 rate=0.1667 label=Question one; q1 individual 3/2/1/2 rate=0.3333 label=Question one; '
       || 'q1 journey 1/1/0/1 rate=0.0000 label=Question one; q1 path 2/2/0/2 rate=0.0000 label=Question one; '
       || 'q2 all 22/2/0/22 rate=0.0000 label=-; q2 individual 11/1/0/11 rate=0.0000 label=-; '
       || 'q2 path 11/1/0/11 rate=0.0000 label=-'),
      ('C2 breakdown', pg_temp.qbd_0109(c2),
       'q3 all 3/3/1/1 rate=0.3333 label=-; q3 individual 1/1/1/0 rate=1.0000 label=-; '
       || 'q3 journey 1/1/0/1 rate=0.0000 label=-; q3 path 1/1/0/0 rate=0.0000 label=-'),
      ('C1 top wrong', pg_temp.qtw_0109(c1),
       'q1 all 1:c=3; q1 all 2:b=2; q1 individual 1:b=1; q1 individual 2:c=1; q1 journey 1:b=1; q1 path 1:c=2; '
       || 'q2 all 1:x=4; q2 all 2:v1=3; q2 all 3:v2=3; q2 individual 1:w1=3; q2 individual 2:w2=3; '
       || 'q2 individual 3:w3=3; q2 path 1:v1=3; q2 path 2:v2=3; q2 path 3:v3=3'),
      ('C2 top wrong', pg_temp.qtw_0109(c2), 'none')
    ) as t(what, got, want)
  loop
    if r.got is distinct from r.want then
      bad := bad || format('%s: %s (expected %s)', r.what, coalesce(r.got, 'null'), r.want);
    end if;
  end loop;

  -- the whole matviews: 11 and 15 rows; no feedback question, no null
  -- question, and no response of a row left out
  select count(*) into n from public.mv_course_interaction_breakdown;
  select count(*) into n2 from public.mv_course_interaction_top_wrong;
  if n <> 11 or n2 <> 15 then
    bad := bad || format('the matviews hold %s and %s rows (expected 11 and 15)', n, n2);
  end if;
  if exists (select 1 from public.mv_course_interaction_breakdown where interaction_id = 'urn:0109:f1' or interaction_id is null)
     or exists (select 1 from public.mv_course_interaction_top_wrong where interaction_id = 'urn:0109:f1' or interaction_id is null) then
    bad := bad || 'a row names the feedback question or no question'::text;
  end if;
  if exists (select 1 from public.mv_course_interaction_top_wrong where response in ('z', 'n')) then
    bad := bad || 'a response of a statement left out (z or n) is in mv_course_interaction_top_wrong'::text;
  end if;

  -- control (a), the earlier breakdown body: 0031's count, inline and with no
  -- rule, gives C1's q1 nine answers by five learners; the roll-up row reads
  -- six by four
  select count(*), count(distinct ca.user_id) into n, n2
    from public.xapi_statements s
    join public.course_attempts ca on ca.id = s.attempt_id
    join public.course_versions cv on cv.id = ca.course_version_id
   where s.verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered')
     and s.raw->'object'->>'id' = 'urn:0109:q1' and cv.course_id = c1;
  if n <> 9 or n2 <> 5
     or (n, n2) = (select total_responses, distinct_learners from public.mv_course_interaction_breakdown
                    where course_id = c1 and interaction_id = 'urn:0109:q1' and context_kind = 'all') then
    bad := bad || format('control (a): the earlier body counts %s answers by %s learners on C1 q1 (expected 9 by 5, and not the roll-up''s)', n, n2);
  end if;

  -- control (b), nothing reads the official attempt or a result: the q1
  -- answers of C1 on the official attempt of an Individual row of
  -- v_context_attempt_summary number two (I's pass and B's standing pass);
  -- the Individual row reads three (B's live granted retake counts)
  select count(*) into n
    from public.xapi_statements s
   where s.raw->'object'->>'id' = 'urn:0109:q1'
     and s.attempt_id in (select x.official_attempt_id from public.v_context_attempt_summary x
                           where x.course_id = c1 and x.context_kind = 'individual');
  if n <> 2
     or n = (select total_responses from public.mv_course_interaction_breakdown
              where course_id = c1 and interaction_id = 'urn:0109:q1' and context_kind = 'individual') then
    bad := bad || format('control (b): %s q1 answers of C1 on official Individual attempts (expected 2, and not the Individual row''s count)', n);
  end if;

  -- control (c), never summed: on C1's q1 the kinds' learners sum to five,
  -- the roll-up reads four
  select sum(distinct_learners) into n from public.mv_course_interaction_breakdown
   where course_id = c1 and interaction_id = 'urn:0109:q1' and context_kind <> 'all';
  if n is distinct from 5
     or n = (select distinct_learners from public.mv_course_interaction_breakdown
              where course_id = c1 and interaction_id = 'urn:0109:q1' and context_kind = 'all') then
    bad := bad || format('control (c): the kinds'' learners on C1 q1 sum to %s (expected 5, and not the roll-up''s)', coalesce(n::text, 'null'));
  end if;

  -- control (d), not merged: x is rank 1 of C1's q2 roll-up with frequency
  -- four, and in no per-kind row of q2
  if not exists (select 1 from public.mv_course_interaction_top_wrong
                  where course_id = c1 and interaction_id = 'urn:0109:q2' and context_kind = 'all'
                    and rank = 1 and response = 'x' and freq = 4)
     or exists (select 1 from public.mv_course_interaction_top_wrong
                 where course_id = c1 and interaction_id = 'urn:0109:q2' and context_kind <> 'all' and response = 'x') then
    bad := bad || 'control (d): x is not rank 1 of C1 q2''s roll-up with frequency 4 alone'::text;
  end if;

  -- control (e), the earlier top-wrong body: 0035's ranking, inline and with
  -- no rule, puts z at rank 2 of C1's q1 (c 3, z 3, b 2); no row of the
  -- matview holds z
  select string_agg(format('%s:%s=%s', w.rank, w.response, w.freq), '; ' order by w.rank) into got
    from (select response, freq,
                 row_number() over (order by freq desc, response asc) as rank
            from (select s.raw->'result'->>'response' as response, count(*) as freq
                    from public.xapi_statements s
                    join public.course_attempts ca on ca.id = s.attempt_id
                    join public.course_versions cv on cv.id = ca.course_version_id
                   where s.verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered')
                     and s.raw->'object'->>'id' = 'urn:0109:q1' and cv.course_id = c1
                     and (s.raw->'result'->>'success')::boolean is false
                     and s.raw->'result'->>'response' is not null
                     and length(s.raw->'result'->>'response') > 0
                   group by 1) c) w
   where w.rank <= 3;
  if got is distinct from '1:c=3; 2:z=3; 3:b=2'
     or exists (select 1 from public.mv_course_interaction_top_wrong where response = 'z') then
    bad := bad || format('control (e): the earlier top-wrong body ranks C1 q1 as %s (expected 1:c=3; 2:z=3; 3:b=2, and no z in the matview)',
                         coalesce(got, 'none'));
  end if;

  -- over every row: the kinds are the three products and the roll-up, never
  -- preview, and no count is null
  if exists (select 1 from public.mv_course_interaction_breakdown
              where context_kind is null or context_kind not in ('individual', 'path', 'journey', 'all')
                 or total_responses is null or distinct_learners is null or correct_count is null
                 or incorrect_count is null or correct_rate is null)
     or exists (select 1 from public.mv_course_interaction_top_wrong
                 where context_kind is null or context_kind not in ('individual', 'path', 'journey', 'all')
                    or rank is null or freq is null or response is null) then
    bad := bad || 'a row has another kind than individual, path, journey or all, or a null count'::text;
  end if;

  -- per (course, question): the roll-up's answers, correct and incorrect are
  -- the kinds' sums, its learners at most their sum and at least their
  -- largest; exactly one roll-up row where a kind row exists, none without
  select count(*) into n
    from (select course_id, interaction_id,
                 sum(total_responses)   filter (where context_kind <> 'all') as kinds_total,
                 sum(correct_count)     filter (where context_kind <> 'all') as kinds_correct,
                 sum(incorrect_count)   filter (where context_kind <> 'all') as kinds_incorrect,
                 sum(distinct_learners) filter (where context_kind <> 'all') as kinds_learners,
                 max(distinct_learners) filter (where context_kind <> 'all') as top_kind_learners,
                 count(*)               filter (where context_kind <> 'all') as kind_rows,
                 count(*)               filter (where context_kind = 'all')  as all_rows,
                 max(total_responses)   filter (where context_kind = 'all')  as all_total,
                 max(correct_count)     filter (where context_kind = 'all')  as all_correct,
                 max(incorrect_count)   filter (where context_kind = 'all')  as all_incorrect,
                 max(distinct_learners) filter (where context_kind = 'all')  as all_learners
            from public.mv_course_interaction_breakdown
           group by 1, 2) x
   where x.all_rows <> 1 or x.kind_rows = 0
      or x.all_total is distinct from x.kinds_total
      or x.all_correct is distinct from x.kinds_correct
      or x.all_incorrect is distinct from x.kinds_incorrect
      or x.all_learners > x.kinds_learners or x.all_learners < x.top_kind_learners;
  if n <> 0 then
    bad := bad || format('%s (course, question) pair(s) where the roll-up row disagrees with the kinds', n);
  end if;

  -- a recount from the base tables under the rule, by course and kind,
  -- equals the kinds' answers (31 in all)
  select count(*) into n
    from (select cv.course_id, ca.context_kind, count(*) as n
            from public.xapi_statements s
            join public.course_attempts ca on ca.id = s.attempt_id
            join public.course_versions cv on cv.id = ca.course_version_id
           where s.verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered')
             and s.raw->'object'->>'id' is not null
             and not ca.is_revision and ca.context_kind <> 'preview' and ca.status <> 'abandoned'
           group by 1, 2) rc
    full join (select course_id, context_kind, sum(total_responses) as n
                 from public.mv_course_interaction_breakdown
                where context_kind <> 'all'
                group by 1, 2) mv using (course_id, context_kind)
   where rc.n is distinct from mv.n;
  select sum(total_responses) into n2 from public.mv_course_interaction_breakdown where context_kind <> 'all';
  if n <> 0 or n2 is distinct from 31 then
    bad := bad || format('the recount from the base tables under the rule differs from the matview in %s (course, kind) pair(s), and the kinds hold %s answers (expected 0 and 31)',
                         n, coalesce(n2::text, 'null'));
  end if;

  -- top wrong: per (course, kind, question) the ranks run 1 to n, n at most
  -- three, and the breakdown row of the same group counts at least as many
  -- incorrect answers as the group's frequencies sum to
  select count(*) into n
    from (select t.course_id, t.context_kind, t.interaction_id, count(*) as k, min(t.rank) as lo, max(t.rank) as hi,
                 sum(t.freq) as freq_sum
            from public.mv_course_interaction_top_wrong t
           group by 1, 2, 3) g
    left join public.mv_course_interaction_breakdown b
      on b.course_id = g.course_id and b.context_kind = g.context_kind and b.interaction_id = g.interaction_id
   where g.lo <> 1 or g.hi <> g.k or g.k > 3
      or b.incorrect_count is null or b.incorrect_count < g.freq_sum;
  if n <> 0 then
    bad := bad || format('%s top-wrong group(s) whose ranks do not run from 1 or that outnumber the breakdown''s incorrect answers', n);
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (7) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (8) the leaderboard matviews read each product's own results (steps 21 and
-- 35)
-- ---------------------------------------------------------------------------
-- On the 0107 seed and the fixtures of sections (1), (2) and (6), with two
-- assignments (S on C2, J on C1) and nine points rows (I, P, B, J, Q1, Q9,
-- F10 and F7, and F3 opted out) written here: after a plain and then a
-- concurrent refresh of mv_leaderboard, mv_learner_metrics and
-- mv_product_leaderboard, as postgres and inside this transaction, their
-- rows are asserted. What they pin: a path score is averaged (P, Q2); two
-- contexts of one course give two scores and one course (B); a result in
-- another product completes nothing (Q1: two Individual passes, enrolled by
-- the path only); a reset result completes nothing (F7, Q7); a journey
-- result and a staff preview complete nothing (J on C1, S on C2); a fail on
-- a course that requires a pass still counts (F10, Q5); a completion with no
-- score counts and adds no score (F4, S, Q10); a live granted retake keeps
-- the standing result (F1, F11, Q6, Q11); a granted retake that failed is
-- the result (Q9); an opted-out learner has no rank (F3). The 0073 bodies,
-- written inline into two temporary tables before the refresh, give the
-- same courses_assigned on every row and the same points, streak and rank
-- columns, and differ where this section says. mv_product_leaderboard
-- equals a recount of the summary, and its roll-up rows equal their
-- instances. Org A = ...0a; C1, C2 and K the seed's courses; CN and CR the
-- courses of section (2); S1 and S2, PX, PY and PW the courses and paths of
-- section (6); P1 and P2 the seed's paths.

create function pg_temp.f_0109(n int) returns uuid language sql immutable as $$
  select pg_temp.id_0109('0001090100' || lpad(n::text, 2, '0'))
$$;

-- the seed is as this section expects
do $$
declare
  bad text[] := '{}';
  got text;
  org constant uuid := '00000000-0000-0000-0000-00000000000a';
begin
  -- the seven courses are active
  select string_agg(right(x::text, 12), ',' order by x) into got
    from unnest(array['00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2',
                      '00000000-0000-0000-0000-000107040001']::uuid[]
                || array[pg_temp.id_0109('000109030001'), pg_temp.id_0109('000109030002'),
                         pg_temp.id_0109('000109120001'), pg_temp.id_0109('000109120002')]) as x
   where not coalesce((select c.is_active from public.courses c where c.id = x), false);
  if got is not null then
    bad := bad || format('courses not active: %s', got);
  end if;
  -- Org A allows opting out (no settings row counts as allowing it)
  if coalesce((select g.allow_opt_out from public.gamification_settings g where g.organization_id = org), true)
     is not true then
    bad := bad || 'Org A does not allow opting out'::text;
  end if;

  -- the enrolling rows of the named learners, read with the ent of the new
  -- mv_learner_metrics written inline: (learner, course, context_key)
  with ent as (
    select c.organization_id, e.course_id, e.user_id, 'individual'::text as context_key
    from public.v_course_enrollments_expanded e
    join public.courses c on c.id = e.course_id and c.is_active
    union
    select c.organization_id, lpc.course_id, pe.user_id, 'path:' || pe.path_id::text
    from public.v_path_enrollments_expanded pe
    join public.learning_path_courses lpc on lpc.path_id = pe.path_id
    join public.courses c on c.id = lpc.course_id and c.is_active
  ),
  want as (
    select pg_temp.id_0109(t.u) as u, pg_temp.id_0109(t.course) as course,
           case when t.path is null then 'individual' else 'path:' || pg_temp.id_0109(t.path)::text end as ctx
      from (values
        ('000107010001', '0000000000c1', null), ('000107010001', '0000000000c2', null),                    -- I
        ('000107010002', '0000000000c1', '000107050001'), ('000107010002', '0000000000c2', '000107050001'), -- P
        ('000107010003', '0000000000c1', null), ('000107010003', '0000000000c1', '000107050001'),
        ('000107010003', '0000000000c2', '000107050001'),                                                  -- B
        ('000107010005', '000107040001', '000107050002'),                                                  -- O
        ('000107010006', '000107040001', null)                                                             -- S
      ) as t(u, course, path)
    union all
    select pg_temp.f_0109(g.f),
           pg_temp.id_0109(case when g.f in (3, 4, 10, 11, 12) then '000109030002' else '000109030001' end),
           'individual'
      from generate_series(1, 12) as g(f)
    union all
    select pg_temp.q_0109(g.k), pg_temp.id_0109(c.course),
           'path:' || pg_temp.id_0109(case when g.k = 12 then '000109130002' else '000109130001' end)::text
      from generate_series(1, 12) as g(k)
      cross join (values ('000109120001'), ('000109120002')) as c(course)
  ),
  named as (
    select distinct w.u from want w
    union select pg_temp.id_0109('000107010004')   -- J
    union select pg_temp.q_0109(13)                -- W1
  ),
  have as (
    select ent.user_id as u, ent.course_id as course, ent.context_key as ctx
      from ent
     where ent.organization_id = org and ent.user_id in (select n.u from named n)
  )
  select string_agg(format('%s %s %s %s', d.side, right(d.u::text, 12), right(d.course::text, 12), d.ctx), '; '
                    order by d.side, d.u, d.course, d.ctx)
    into got
    from ((select 'extra' as side, h.u, h.course, h.ctx from have h
           except select 'extra', w.u, w.course, w.ctx from want w)
          union all
          (select 'missing' as side, w.u, w.course, w.ctx from want w
           except select 'missing', h.u, h.course, h.ctx from have h)) d;
  if got is not null then
    bad := bad || format('the enrolling rows differ: %s', got);
  end if;

  -- mv_product_leaderboard was filled at the paste, before these fixtures
  if exists (select 1 from public.mv_product_leaderboard m
              where m.instance_id in (pg_temp.id_0109('000109030001'), pg_temp.id_0109('000109030002'),
                                      pg_temp.id_0109('000109120001'), pg_temp.id_0109('000109120002'),
                                      pg_temp.id_0109('000109130001'), pg_temp.id_0109('000109130002'))) then
    bad := bad || 'mv_product_leaderboard already names a fixture course or path'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) the seed is not as this section expects: %', array_to_string(bad, '; ');
  end if;
end
$$;

-- two assignments (user rows, no due date): S on C2, J on C1
insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, assigned_by, due_at)
values (pg_temp.id_0109('000109200001'), '00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-00000000000a',
        'user', '00000000-0000-0000-0000-000107010006', '00000000-0000-0000-0000-0000000000a2', null),
       (pg_temp.id_0109('000109200002'), '00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000000a',
        'user', '00000000-0000-0000-0000-000107010004', '00000000-0000-0000-0000-0000000000a2', null);

-- nine points rows of Org A: (learner, total_xp, courses_completed, opted_out)
insert into public.user_gamification (organization_id, user_id, total_xp, courses_completed, opted_out)
select '00000000-0000-0000-0000-00000000000a', t.u, t.xp, t.done, t.opted
  from (values
    ('00000000-0000-0000-0000-000107010001'::uuid, 55, 1, false),   -- I
    ('00000000-0000-0000-0000-000107010002'::uuid, 40, 0, false),   -- P
    ('00000000-0000-0000-0000-000107010003'::uuid, 30, 0, false),   -- B
    ('00000000-0000-0000-0000-000107010004'::uuid, 20, 0, false),   -- J
    (pg_temp.q_0109(1), 10, 0, false),                              -- Q1
    (pg_temp.q_0109(9), 9, 0, false),                               -- Q9
    (pg_temp.f_0109(10), 8, 0, false),                              -- F10
    (pg_temp.f_0109(7), 7, 0, false),                               -- F7
    (pg_temp.f_0109(3), 6, 0, true)                                 -- F3, opted out
  ) as t(u, xp, done, opted)
on conflict (organization_id, user_id) do update
  set total_xp = excluded.total_xp, courses_completed = excluded.courses_completed, opted_out = excluded.opted_out;

-- the Org A points rows whose learner has an official score in an
-- Individual or path context are exactly these seven: I, P, B, Q1, Q9, F10
-- and F3
do $$
declare
  got  text;
  want text;
  org  constant uuid := '00000000-0000-0000-0000-00000000000a';
begin
  select string_agg(right(ug.user_id::text, 12), ',' order by ug.user_id) into got
    from public.user_gamification ug
   where ug.organization_id = org
     and exists (select 1 from public.v_context_attempt_summary s
                   join public.courses c on c.id = s.course_id
                  where s.user_id = ug.user_id and c.organization_id = org
                    and s.context_kind in ('individual', 'path') and s.official_score is not null);
  select string_agg(right(x::text, 12), ',' order by x) into want
    from unnest(array['00000000-0000-0000-0000-000107010001', '00000000-0000-0000-0000-000107010002',
                      '00000000-0000-0000-0000-000107010003']::uuid[]
                || array[pg_temp.q_0109(1), pg_temp.q_0109(9), pg_temp.f_0109(10), pg_temp.f_0109(3)]) as x;
  if got is distinct from want then
    raise exception 'assert-0109: (8) the seed is not as this section expects: the Org A points rows with an official score are % (expected %)',
      coalesce(got, 'none'), want;
  end if;
end
$$;

-- the 0073 bodies, written inline and copied without a change, before any
-- refresh (both read the transaction's now(), as the matviews do)
create temporary table old_0109_lb as
with settings as (
  select organization_id, allow_opt_out from public.gamification_settings
),
xp_windows as (
  select e.organization_id, e.user_id,
    coalesce(sum(e.xp) filter (where e.created_at >= now() - interval '30 days'), 0) as xp_30d,
    coalesce(sum(e.xp) filter (where e.created_at >= now() - interval '60 days'
                                 and e.created_at <  now() - interval '30 days'), 0) as xp_prev_30d,
    count(*) filter (where e.rule = 'daily_activity'
                       and e.created_at >= now() - interval '30 days') as active_days_30d,
    max(e.created_at) as last_event_at
  from public.xp_events e
  group by 1, 2
),
scores as (
  -- Official score per completed course, scoped to the course's own org.
  select c.organization_id, s.user_id,
    avg(s.official_score) filter (where s.ever_completed) as avg_score
  from public.v_course_attempt_summary s
  join public.courses c on c.id = s.course_id
  group by 1, 2
),
badge_counts as (
  select organization_id, user_id, count(*) as badges_count
  from public.user_badges where revoked_at is null
  group by 1, 2
),
base as (
  select
    ug.organization_id, ug.user_id,
    p.first_name, p.last_name, p.email, p.avatar_url,
    ug.total_xp, ug.current_level, ug.current_streak_days, ug.longest_streak_days,
    ug.courses_completed,
    coalesce(b.badges_count, 0) as badges_count,
    coalesce(w.xp_30d, 0) as xp_30d,
    coalesce(w.xp_prev_30d, 0) as xp_prev_30d,
    coalesce(w.active_days_30d, 0) as active_days_30d,
    sc.avg_score,
    w.last_event_at,
    (ug.opted_out and coalesce(s.allow_opt_out, true)) as hidden
  from public.user_gamification ug
  join public.profiles p on p.id = ug.user_id
  left join settings s on s.organization_id = ug.organization_id
  left join xp_windows w
    on w.organization_id = ug.organization_id and w.user_id = ug.user_id
  left join scores sc
    on sc.organization_id = ug.organization_id and sc.user_id = ug.user_id
  left join badge_counts b
    on b.organization_id = ug.organization_id and b.user_id = ug.user_id
)
select
  base.*,
  case when hidden then null else
    rank() over (partition by organization_id, hidden
      order by total_xp desc, courses_completed desc, last_event_at asc nulls last, user_id)
  end as rank_overall,
  case when hidden then null else
    rank() over (partition by organization_id, hidden
      order by active_days_30d desc, xp_30d desc, user_id)
  end as rank_most_active,
  case when hidden or avg_score is null then null else
    rank() over (partition by organization_id, hidden, (avg_score is null)
      order by avg_score desc nulls last, courses_completed desc, user_id)
  end as rank_highest_scorer,
  case when hidden or xp_prev_30d < 50 then null else
    rank() over (partition by organization_id, hidden, (xp_prev_30d >= 50)
      order by (xp_30d - xp_prev_30d) desc, xp_30d desc, user_id)
  end as rank_most_improved,
  case when hidden then null else
    rank() over (partition by organization_id, hidden
      order by current_streak_days desc, longest_streak_days desc, user_id)
  end as rank_longest_streak,
  now() as refreshed_at
from base;

create temporary table old_0109_lm as
with ent as (
  select c.organization_id, e.course_id, e.user_id
  from public.v_course_enrollments_expanded e
  join public.courses c on c.id = e.course_id and c.is_active
  union
  select c.organization_id, lpc.course_id, pe.user_id
  from public.v_path_enrollments_expanded pe
  join public.learning_path_courses lpc on lpc.path_id = pe.path_id
  join public.courses c on c.id = lpc.course_id and c.is_active
),
done as (
  select distinct cv.course_id, ca.user_id
  from public.course_attempts ca
  join public.course_versions cv on cv.id = ca.course_version_id
  where ca.completion_status = 'completed' or ca.success_status = 'passed'
)
select
  om.organization_id,
  om.user_id,
  count(distinct ent.course_id)::int as courses_assigned,
  count(distinct ent.course_id) filter (where d.user_id is not null)::int as courses_completed,
  avg(s.official_score) filter (where s.official_score is not null)::numeric(6, 4) as avg_score,
  now() as refreshed_at
from public.organization_members om
left join ent
  on ent.organization_id = om.organization_id and ent.user_id = om.user_id
left join done d
  on d.user_id = om.user_id and d.course_id = ent.course_id
left join public.v_course_attempt_summary s
  on s.user_id = om.user_id and s.course_id = ent.course_id
group by om.organization_id, om.user_id;

-- a plain refresh, then a concurrent one on the unique indexes
refresh materialized view public.mv_leaderboard;
refresh materialized view public.mv_learner_metrics;
refresh materialized view public.mv_product_leaderboard;
refresh materialized view concurrently public.mv_leaderboard;
refresh materialized view concurrently public.mv_learner_metrics;
refresh materialized view concurrently public.mv_product_leaderboard;

-- One learner's mv_learner_metrics row in Org A, rendered
-- assigned/completed/avg_score; 'none' when the matview has no row.
create function pg_temp.lm_0109(p_user uuid) returns text language sql stable as $$
  select coalesce((select format('%s/%s/%s', m.courses_assigned, m.courses_completed, coalesce(m.avg_score::text, '-'))
                     from public.mv_learner_metrics m
                    where m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.user_id = p_user), 'none')
$$;
-- One learner's mv_leaderboard row in Org A, rendered; 'none' when the
-- matview has no row.
create function pg_temp.lb_0109(p_user uuid) returns text language sql stable as $$
  select coalesce((select format('avg=%s hidden=%s rank=%s', coalesce(round(m.avg_score, 4)::text, '-'), m.hidden::text,
                                 coalesce(m.rank_highest_scorer::text, '-'))
                     from public.mv_leaderboard m
                    where m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.user_id = p_user), 'none')
$$;
-- One instance of mv_product_leaderboard, rendered: each learner's
-- completions and mean score, ordered by learner; 'none' when it has no row.
create function pg_temp.plb_0109(p_kind text, p_instance uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s:%s/%s', right(m.user_id::text, 8), m.completions, coalesce(m.avg_score::text, '-')),
                             ' ' order by m.user_id), 'none')
    from public.mv_product_leaderboard m
   where m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.context_kind = p_kind and m.instance_id = p_instance
$$;
-- One learner's row of one instance (or of the roll-up, the zero uuid).
create function pg_temp.plb1_0109(p_kind text, p_instance uuid, p_user uuid) returns text language sql stable as $$
  select coalesce((select format('%s/%s', m.completions, coalesce(m.avg_score::text, '-'))
                     from public.mv_product_leaderboard m
                    where m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.context_kind = p_kind
                      and m.instance_id = p_instance and m.user_id = p_user), 'none')
$$;

-- mv_learner_metrics, row by row
do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
begin
  for r in
    select * from (values
      ('I', '00000000-0000-0000-0000-000107010001'::uuid, '2/1/0.9000'),
      ('P', '00000000-0000-0000-0000-000107010002'::uuid, '2/1/0.8000'),
      ('B', '00000000-0000-0000-0000-000107010003'::uuid, '2/1/0.9750'),
      ('O', '00000000-0000-0000-0000-000107010005'::uuid, '1/0/-'),
      ('S', '00000000-0000-0000-0000-000107010006'::uuid, '2/1/-'),
      ('J', '00000000-0000-0000-0000-000107010004'::uuid, '1/0/-'),
      ('F1', pg_temp.f_0109(1), '1/1/0.9000'),
      ('F2', pg_temp.f_0109(2), '1/1/0.2000'),
      ('F3', pg_temp.f_0109(3), '1/1/0.8000'),
      ('F4', pg_temp.f_0109(4), '1/1/-'),
      ('F5', pg_temp.f_0109(5), '1/1/-'),
      ('F6', pg_temp.f_0109(6), '1/0/-'),
      ('F7', pg_temp.f_0109(7), '1/0/-'),
      ('F8', pg_temp.f_0109(8), '1/0/-'),
      ('F9', pg_temp.f_0109(9), '1/1/0.9000'),
      ('F10', pg_temp.f_0109(10), '1/1/0.2000'),
      ('F11', pg_temp.f_0109(11), '1/1/0.2000'),
      ('F12', pg_temp.f_0109(12), '1/1/0.9000'),
      ('Q1', pg_temp.q_0109(1), '2/0/-'),
      ('Q2', pg_temp.q_0109(2), '2/2/0.8000'),
      ('Q3', pg_temp.q_0109(3), '2/2/0.8000'),
      ('Q4', pg_temp.q_0109(4), '2/1/0.6000'),
      ('Q5', pg_temp.q_0109(5), '2/1/0.2000'),
      ('Q6', pg_temp.q_0109(6), '2/1/0.2000'),
      ('Q7', pg_temp.q_0109(7), '2/0/-'),
      ('Q8', pg_temp.q_0109(8), '2/0/-'),
      ('Q9', pg_temp.q_0109(9), '2/2/0.5000'),
      ('Q10', pg_temp.q_0109(10), '2/2/1.0000'),
      ('Q11', pg_temp.q_0109(11), '2/2/0.8000'),
      ('R1', pg_temp.q_0109(12), '2/1/0.9000'),
      ('W1', pg_temp.q_0109(13), '0/0/-')
    ) as t(who, usr, want)
  loop
    got := pg_temp.lm_0109(r.usr);
    if got is distinct from r.want then
      bad := bad || format('mv_learner_metrics, %s: %s (expected %s)', r.who, got, r.want);
    end if;
  end loop;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- mv_learner_metrics against the 0073 body
do $$
declare
  bad text[] := '{}';
  r   record;
  n   bigint;
begin
  -- the same (organization_id, user_id) set, and courses_assigned equal on
  -- every row (the control: at least 30 rows are assigned a course)
  select count(*) into n
    from public.mv_learner_metrics m
    full join pg_temp.old_0109_lm o on o.organization_id = m.organization_id and o.user_id = m.user_id
   where m.user_id is null or o.user_id is null or m.courses_assigned is distinct from o.courses_assigned;
  if n <> 0 then
    bad := bad || format('%s row(s) where the learner set or courses_assigned differs from the 0073 body', n);
  end if;
  if (select count(*) from public.mv_learner_metrics where courses_assigned > 0) < 30 then
    bad := bad || 'fewer than 30 rows are assigned a course (the control of the comparison above)'::text;
  end if;

  -- courses_completed, earlier and now; where no number is given, the two
  -- must be equal
  for r in
    select t.who, t.old_n, t.new_n, o.courses_completed as got_old, m.courses_completed as got_new
      from (values
        ('F7', pg_temp.f_0109(7), 1, 0), ('Q1', pg_temp.q_0109(1), 2, 0), ('Q7', pg_temp.q_0109(7), 1, 0),
        ('S', '00000000-0000-0000-0000-000107010006'::uuid, 2, 1), ('J', '00000000-0000-0000-0000-000107010004'::uuid, 1, 0),
        ('I', '00000000-0000-0000-0000-000107010001'::uuid, null, null),
        ('P', '00000000-0000-0000-0000-000107010002'::uuid, null, null),
        ('B', '00000000-0000-0000-0000-000107010003'::uuid, null, null),
        ('F1', pg_temp.f_0109(1), null, null), ('F10', pg_temp.f_0109(10), null, null),
        ('Q2', pg_temp.q_0109(2), null, null), ('Q5', pg_temp.q_0109(5), null, null),
        ('Q9', pg_temp.q_0109(9), null, null), ('R1', pg_temp.q_0109(12), null, null)
      ) as t(who, usr, old_n, new_n)
      left join pg_temp.old_0109_lm o
        on o.organization_id = '00000000-0000-0000-0000-00000000000a' and o.user_id = t.usr
      left join public.mv_learner_metrics m
        on m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.user_id = t.usr
  loop
    if r.old_n is null then
      if r.got_old is null or r.got_old is distinct from r.got_new then
        bad := bad || format('courses_completed of %s: %s earlier, %s now (expected equal)', r.who,
                             coalesce(r.got_old::text, 'none'), coalesce(r.got_new::text, 'none'));
      end if;
    elsif r.got_old is distinct from r.old_n or r.got_new is distinct from r.new_n then
      bad := bad || format('courses_completed of %s: %s earlier, %s now (expected %s and %s)', r.who,
                           coalesce(r.got_old::text, 'none'), coalesce(r.got_new::text, 'none'), r.old_n, r.new_n);
    end if;
  end loop;

  -- avg_score, earlier and now
  for r in
    select t.who, t.want, coalesce(o.avg_score::text, '-') || ' ' || coalesce(m.avg_score::text, '-') as got
      from (values
        ('P', '00000000-0000-0000-0000-000107010002'::uuid, '- 0.8000'),
        ('B', '00000000-0000-0000-0000-000107010003'::uuid, '0.9500 0.9750'),
        ('Q1', pg_temp.q_0109(1), '0.9000 -'),
        ('Q9', pg_temp.q_0109(9), '- 0.5000')
      ) as t(who, usr, want)
      left join pg_temp.old_0109_lm o
        on o.organization_id = '00000000-0000-0000-0000-00000000000a' and o.user_id = t.usr
      left join public.mv_learner_metrics m
        on m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.user_id = t.usr
  loop
    if r.got is distinct from r.want then
      bad := bad || format('avg_score of %s, earlier and now: %s (expected %s)', r.who, r.got, r.want);
    end if;
  end loop;

  -- over every row: completed is at most assigned, and no count is null
  if exists (select 1 from public.mv_learner_metrics
              where courses_assigned is null or courses_completed is null or courses_completed > courses_assigned) then
    bad := bad || 'a row of mv_learner_metrics has a null count or more completed than assigned'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- mv_leaderboard, row by row and against the 0073 body
do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  n   bigint;
begin
  for r in
    select * from (values
      ('B', '00000000-0000-0000-0000-000107010003'::uuid, 'avg=0.9750 hidden=false rank=1'),
      ('I', '00000000-0000-0000-0000-000107010001'::uuid, 'avg=0.9000 hidden=false rank=2'),
      ('Q1', pg_temp.q_0109(1), 'avg=0.9000 hidden=false rank=3'),
      ('P', '00000000-0000-0000-0000-000107010002'::uuid, 'avg=0.8000 hidden=false rank=4'),
      ('Q9', pg_temp.q_0109(9), 'avg=0.5000 hidden=false rank=5'),
      ('F10', pg_temp.f_0109(10), 'avg=0.2000 hidden=false rank=6'),
      ('J', '00000000-0000-0000-0000-000107010004'::uuid, 'avg=- hidden=false rank=-'),
      ('F7', pg_temp.f_0109(7), 'avg=- hidden=false rank=-'),
      ('F3', pg_temp.f_0109(3), 'avg=0.8000 hidden=true rank=-')
    ) as t(who, usr, want)
  loop
    got := pg_temp.lb_0109(r.usr);
    if got is distinct from r.want then
      bad := bad || format('mv_leaderboard, %s: %s (expected %s)', r.who, got, r.want);
    end if;
  end loop;

  -- the same (organization_id, user_id) set, and on every row every column
  -- but avg_score and rank_highest_scorer equal (refreshed_at included: both
  -- read the transaction's now())
  select count(*) into n
    from public.mv_leaderboard m
    full join pg_temp.old_0109_lb o on o.organization_id = m.organization_id and o.user_id = m.user_id
   where m.user_id is null or o.user_id is null
      or (m.first_name, m.last_name, m.email, m.avatar_url, m.total_xp, m.current_level, m.current_streak_days,
          m.longest_streak_days, m.courses_completed, m.badges_count, m.xp_30d, m.xp_prev_30d, m.active_days_30d,
          m.last_event_at, m.hidden, m.rank_overall, m.rank_most_active, m.rank_most_improved, m.rank_longest_streak,
          m.refreshed_at)
         is distinct from
         (o.first_name, o.last_name, o.email, o.avatar_url, o.total_xp, o.current_level, o.current_streak_days,
          o.longest_streak_days, o.courses_completed, o.badges_count, o.xp_30d, o.xp_prev_30d, o.active_days_30d,
          o.last_event_at, o.hidden, o.rank_overall, o.rank_most_active, o.rank_most_improved, o.rank_longest_streak,
          o.refreshed_at);
  if n <> 0 then
    bad := bad || format('%s row(s) where mv_leaderboard differs from the 0073 body outside avg_score and rank_highest_scorer', n);
  end if;
  if (select count(*) from public.mv_leaderboard where organization_id = '00000000-0000-0000-0000-00000000000a') < 9 then
    bad := bad || 'mv_leaderboard holds fewer than nine Org A rows (the control of the comparison above)'::text;
  end if;

  -- avg_score and rank_highest_scorer, earlier and now; where no avg_score
  -- is given, the two must be equal
  for r in
    select t.who, t.want_avg, t.want_rank,
           coalesce(round(o.avg_score, 4)::text, '-') || ' ' || coalesce(round(m.avg_score, 4)::text, '-') as got_avg,
           coalesce(o.rank_highest_scorer::text, '-') || ' ' || coalesce(m.rank_highest_scorer::text, '-') as got_rank,
           o.avg_score as old_avg, m.avg_score as new_avg, o.user_id as old_u, m.user_id as new_u
      from (values
        ('B', '00000000-0000-0000-0000-000107010003'::uuid, '0.9500 0.9750', null),
        ('P', '00000000-0000-0000-0000-000107010002'::uuid, '- 0.8000', '- 4'),
        ('Q9', pg_temp.q_0109(9), '- 0.5000', '- 5'),
        ('F10', pg_temp.f_0109(10), null, '4 6'),
        ('I', '00000000-0000-0000-0000-000107010001'::uuid, null, null),
        ('Q1', pg_temp.q_0109(1), null, null),
        ('F3', pg_temp.f_0109(3), null, null),
        ('J', '00000000-0000-0000-0000-000107010004'::uuid, null, null),
        ('F7', pg_temp.f_0109(7), null, null)
      ) as t(who, usr, want_avg, want_rank)
      left join pg_temp.old_0109_lb o
        on o.organization_id = '00000000-0000-0000-0000-00000000000a' and o.user_id = t.usr
      left join public.mv_leaderboard m
        on m.organization_id = '00000000-0000-0000-0000-00000000000a' and m.user_id = t.usr
  loop
    if r.old_u is null or r.new_u is null then
      bad := bad || format('%s has no row in the 0073 body or in mv_leaderboard', r.who);
    elsif r.want_avg is null and r.old_avg is distinct from r.new_avg then
      bad := bad || format('avg_score of %s, earlier and now: %s (expected equal)', r.who, r.got_avg);
    elsif r.want_avg is not null and r.got_avg is distinct from r.want_avg then
      bad := bad || format('avg_score of %s, earlier and now: %s (expected %s)', r.who, r.got_avg, r.want_avg);
    end if;
    if r.want_rank is not null and r.got_rank is distinct from r.want_rank then
      bad := bad || format('rank_highest_scorer of %s, earlier and now: %s (expected %s)', r.who, r.got_rank, r.want_rank);
    end if;
  end loop;

  -- the control, journeys excluded: J has a journey row with an official
  -- score of 0.7, and J's avg_score is null
  if not exists (select 1 from public.v_context_attempt_summary s
                  where s.user_id = '00000000-0000-0000-0000-000107010004' and s.context_kind = 'journey'
                    and s.official_score = 0.7)
     or (select m.avg_score from public.mv_leaderboard m
          where m.organization_id = '00000000-0000-0000-0000-00000000000a'
            and m.user_id = '00000000-0000-0000-0000-000107010004') is not null then
    bad := bad || 'the journey control: J has no journey row with an official score of 0.7, or J has an avg_score'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- mv_product_leaderboard, row by row
do $$
declare
  bad  text[] := '{}';
  r    record;
  got  text;
  zero constant uuid := '00000000-0000-0000-0000-000000000000';
  c1   constant uuid := '00000000-0000-0000-0000-0000000000c1';
  k    constant uuid := '00000000-0000-0000-0000-000107040001';
  p1   constant uuid := '00000000-0000-0000-0000-000107050001';
  p2   constant uuid := '00000000-0000-0000-0000-000107050002';
  li   constant uuid := '00000000-0000-0000-0000-000107010001';
  lp   constant uuid := '00000000-0000-0000-0000-000107010002';
  lb   constant uuid := '00000000-0000-0000-0000-000107010003';
  lj   constant uuid := '00000000-0000-0000-0000-000107010004';
  lo   constant uuid := '00000000-0000-0000-0000-000107010005';
  ls   constant uuid := '00000000-0000-0000-0000-000107010006';
begin
  -- every learner's row on the six fixture instances
  for r in
    select * from (values
      ('individual, CN', 'individual', pg_temp.id_0109('000109030001'),
       '09010001:1/0.9000 09010002:1/0.2000 09010005:1/- 09010009:1/0.9000'),
      ('individual, CR', 'individual', pg_temp.id_0109('000109030002'),
       '09010003:1/0.8000 09010004:1/- 09010010:1/0.2000 09010011:1/0.2000 09010012:1/0.9000'),
      ('individual, S1', 'individual', pg_temp.id_0109('000109120001'), '09110001:1/0.9000'),
      ('individual, S2', 'individual', pg_temp.id_0109('000109120002'), '09110001:1/0.9000'),
      ('path, PX', 'path', pg_temp.id_0109('000109130001'),
       '09110002:2/0.8000 09110003:2/0.8000 09110004:1/0.6000 09110005:1/0.2000 09110006:1/0.2000 '
       || '09110009:2/0.5000 09110010:2/1.0000 09110011:2/0.8000'),
      ('path, PY', 'path', pg_temp.id_0109('000109130002'), '09110012:1/0.9000'),
      ('path, PW', 'path', pg_temp.id_0109('000109130003'), 'none'),
      ('path, P2', 'path', p2, 'none')
    ) as t(what, kind, inst, want)
  loop
    got := pg_temp.plb_0109(r.kind, r.inst);
    if got is distinct from r.want then
      bad := bad || format('mv_product_leaderboard, %s: %s (expected %s)', r.what, got, r.want);
    end if;
  end loop;

  -- named rows on the seed's instances, and the roll-up rows (the zero uuid)
  for r in
    select * from (values
      ('individual C1, I', 'individual', c1, li, '1/0.9000'),
      ('individual C1, P', 'individual', c1, lp, '1/-'),
      ('individual C1, B', 'individual', c1, lb, '1/0.9500'),
      ('individual K, S', 'individual', k, ls, '1/-'),
      ('path P1, P', 'path', p1, lp, '1/0.8000'),
      ('path P1, B', 'path', p1, lb, '1/1.0000'),
      ('individual roll-up, I', 'individual', zero, li, '1/0.9000'),
      ('individual roll-up, P', 'individual', zero, lp, '1/-'),
      ('individual roll-up, B', 'individual', zero, lb, '1/0.9500'),
      ('individual roll-up, S', 'individual', zero, ls, '1/-'),
      ('individual roll-up, F1', 'individual', zero, pg_temp.f_0109(1), '1/0.9000'),
      ('individual roll-up, F10', 'individual', zero, pg_temp.f_0109(10), '1/0.2000'),
      ('individual roll-up, Q1', 'individual', zero, pg_temp.q_0109(1), '2/0.9000'),
      ('path roll-up, P', 'path', zero, lp, '1/0.8000'),
      ('path roll-up, B', 'path', zero, lb, '1/1.0000'),
      ('path roll-up, Q2', 'path', zero, pg_temp.q_0109(2), '2/0.8000'),
      ('path roll-up, Q9', 'path', zero, pg_temp.q_0109(9), '2/0.5000'),
      ('path roll-up, R1', 'path', zero, pg_temp.q_0109(12), '1/0.9000')
    ) as t(what, kind, inst, usr, want)
  loop
    got := pg_temp.plb1_0109(r.kind, r.inst, r.usr);
    if got is distinct from r.want then
      bad := bad || format('mv_product_leaderboard, %s: %s (expected %s)', r.what, got, r.want);
    end if;
  end loop;

  -- no row of any kind for J, O, F6, F7, F8, Q7, Q8 or W1; no path row for
  -- Q1 or S; no Individual row for Q2
  select string_agg(distinct right(m.user_id::text, 12) || ' ' || m.context_kind, ', ') into got
    from public.mv_product_leaderboard m
   where m.user_id in (lj, lo, pg_temp.f_0109(6), pg_temp.f_0109(7), pg_temp.f_0109(8), pg_temp.q_0109(7),
                       pg_temp.q_0109(8), pg_temp.q_0109(13))
      or (m.context_kind = 'path' and m.user_id in (pg_temp.q_0109(1), ls))
      or (m.context_kind = 'individual' and m.user_id = pg_temp.q_0109(2));
  if got is not null then
    bad := bad || format('rows that must not exist: %s', got);
  end if;

  -- per kind on the six fixture instances: individual 11 rows and 11
  -- completions (CN 4, CR 5, S1 1, S2 1); path 9 rows and 14 completions
  -- (PX 8 rows and 13, PY 1 and 1)
  select string_agg(format('%s %s/%s', x.what, x.n, x.c), '; ' order by x.what) into got
    from (select case m.instance_id
                   when pg_temp.id_0109('000109030001') then 'CN' when pg_temp.id_0109('000109030002') then 'CR'
                   when pg_temp.id_0109('000109120001') then 'S1' when pg_temp.id_0109('000109120002') then 'S2'
                   when pg_temp.id_0109('000109130001') then 'PX' else 'PY' end as what,
                 count(*) as n, sum(m.completions) as c
            from public.mv_product_leaderboard m
           where (m.context_kind = 'individual'
                  and m.instance_id in (pg_temp.id_0109('000109030001'), pg_temp.id_0109('000109030002'),
                                        pg_temp.id_0109('000109120001'), pg_temp.id_0109('000109120002')))
              or (m.context_kind = 'path'
                  and m.instance_id in (pg_temp.id_0109('000109130001'), pg_temp.id_0109('000109130002')))
           group by 1) x;
  if got is distinct from 'CN 4/4; CR 5/5; PX 8/13; PY 1/1; S1 1/1; S2 1/1' then
    bad := bad || format('the fixture instances read %s (expected CN 4/4; CR 5/5; PX 8/13; PY 1/1; S1 1/1; S2 1/1)',
                         coalesce(got, 'none'));
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- mv_product_leaderboard over every row: a recount of the summary
do $$
declare
  bad  text[] := '{}';
  n    bigint;
  ni   bigint;
  np   bigint;
  ri   bigint;
  rp   bigint;
  zero constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if exists (select 1 from public.mv_product_leaderboard
              where context_kind is null or context_kind not in ('individual', 'path')
                 or organization_id is null or instance_id is null or user_id is null
                 or completions is null or refreshed_at is null or completions < 1) then
    bad := bad || 'a row has another kind than individual or path, a null column other than avg_score, or no completion'::text;
  end if;

  create temporary table rc_0109 as
  select c.organization_id, s.context_kind as kind,
         case when s.context_kind = 'path' then s.learning_path_id else s.course_id end as instance,
         s.user_id, s.official_score
    from public.v_context_attempt_summary s
    join public.courses c on c.id = s.course_id
    join public.organization_members om on om.organization_id = c.organization_id and om.user_id = s.user_id
   where s.context_kind in ('individual', 'path') and s.official_attempt_id is not null;

  -- the instance rows equal the recount by (organisation, kind, instance,
  -- learner): completions and the mean score at four places
  select count(*) into n
    from (select * from public.mv_product_leaderboard where instance_id <> zero) m
    full join (select organization_id, kind, instance, user_id, count(*) as n, round(avg(official_score), 4) as a
                 from pg_temp.rc_0109 group by 1, 2, 3, 4) r
      on r.organization_id = m.organization_id and r.kind = m.context_kind and r.instance = m.instance_id
     and r.user_id = m.user_id
   where m.user_id is null or r.user_id is null or m.completions <> r.n or m.avg_score is distinct from r.a;
  if n <> 0 then
    bad := bad || format('%s instance row(s) differ from the recount of the summary', n);
  end if;

  -- one roll-up row per (organisation, kind, learner) with an instance row,
  -- none alone; its completions are the sum of the instance rows, its mean
  -- the recount's over all the learner's rows of the kind
  select count(*) into n
    from (select organization_id, context_kind, user_id, sum(completions) as n
            from public.mv_product_leaderboard where instance_id <> zero group by 1, 2, 3) i
    full join (select organization_id, context_kind, user_id, count(*) as k, max(completions) as n, max(avg_score) as a
                 from public.mv_product_leaderboard where instance_id = zero group by 1, 2, 3) u
      on u.organization_id = i.organization_id and u.context_kind = i.context_kind and u.user_id = i.user_id
    left join (select organization_id, kind, user_id, round(avg(official_score), 4) as a
                 from pg_temp.rc_0109 group by 1, 2, 3) ra
      on ra.organization_id = coalesce(i.organization_id, u.organization_id)
     and ra.kind = coalesce(i.context_kind, u.context_kind) and ra.user_id = coalesce(i.user_id, u.user_id)
   where i.user_id is null or u.user_id is null or u.k <> 1 or u.n <> i.n or u.a is distinct from ra.a;
  if n <> 0 then
    bad := bad || format('%s (organisation, kind, learner) group(s) whose roll-up row differs from its instance rows', n);
  end if;

  -- by kind, the instance rows' completions sum to the recount's rows (the
  -- control: both kinds hold rows, and the summary holds a journey row with
  -- an official attempt, which no row of the matview counts)
  select coalesce(sum(completions) filter (where context_kind = 'individual'), 0),
         coalesce(sum(completions) filter (where context_kind = 'path'), 0)
    into ni, np
    from public.mv_product_leaderboard where instance_id <> zero;
  select count(*) filter (where kind = 'individual'), count(*) filter (where kind = 'path')
    into ri, rp
    from pg_temp.rc_0109;
  if ni <> ri or np <> rp or ni = 0 or np = 0 then
    bad := bad || format('by kind, the completions read individual %s and path %s, the recount %s and %s (expected equal and above 0)',
                         ni, np, ri, rp);
  end if;
  if not exists (select 1 from public.v_context_attempt_summary s
                  where s.context_kind = 'journey' and s.official_attempt_id is not null) then
    bad := bad || 'the control: the summary holds no journey row with an official attempt'::text;
  end if;

  drop table pg_temp.rc_0109;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (8) %', array_to_string(bad, '; ');
  end if;
end
$$;

drop table pg_temp.old_0109_lb;
drop table pg_temp.old_0109_lm;

-- ---------------------------------------------------------------------------
-- (9) the Attention Center's overdue count, per product (steps 21 and 49)
-- ---------------------------------------------------------------------------
-- public.attention_overdue_count(uuid), called as postgres inside this
-- transaction on Org A (the 0107 seed and the fixtures of the sections
-- above) and on three fixture organisations, one per product: OI (the
-- Individual arm), OP (the path arm) and OJ (the journey arm). Each count is
-- compared as a number and each latest_due as a timestamptz; a deadline day
-- ends at local midnight, in Asia/Kolkata at 18:30 UTC of that day. 0087's
-- body, copied without a change into pg_temp.old_0109_attention, is read
-- beside it. What it pins: a learner overdue on two courses, or in two
-- products, counts once; a Custom Group row counts; the learner's own due
-- date wins over a group's; an unreleased row is no enrolment, and a row
-- with no due date is never overdue; an inactive member is in the view and
-- not in the count or in latest_due; an inactive course, path or program
-- still counts; a stored path completion is done; a completed or reset
-- journey enrolment, a start in the future and a program with no deadline
-- never count; Sundays are skipped or counted as the pinned version says;
-- the organisation's timezone is read, and with no settings row the
-- default, Asia/Kolkata; the deadline day itself is not overdue, at any
-- hour of the run. Five controls must differ from the
-- function: 0087's body, the overdue rows counted as (learner, course)
-- pairs, the arms summed, the view's rows with no membership test, and the
-- learners with a past due date and a status other than completed. Over
-- every organisation, a random uuid and null: one row, a count between the
-- largest arm and the sum of the arms, and latest_due null exactly when the
-- count is 0. OI = ...000109300001, OP = ...000109300002 and OJ =
-- ...000109300003; U1 to U7, V1 to V6 and W1 to W8 are their members (U6,
-- V5 and W8 inactive).

-- 0087's body, copied without a change: the earlier count, for the controls
create function pg_temp.old_0109_attention(p_org uuid)
returns table (overdue_count integer, latest_due timestamptz)
language sql
stable
as $$
  with expanded as (
    select ca.course_id, m.user_id, min(ca.due_at) as due_at
      from public.course_assignments ca
      join public.organization_members m
        on m.organization_id = ca.organization_id
       and m.status = 'active'
       and (
            ca.assignee_type = 'org'
         or (ca.assignee_type = 'user' and ca.user_id = m.user_id)
         or (ca.assignee_type = 'team' and exists (
               select 1 from public.team_members tm
                where tm.team_id = ca.team_id and tm.user_id = m.user_id))
       )
     where ca.organization_id = p_org
       and ca.due_at is not null
       and ca.due_at < now()
     group by ca.course_id, m.user_id
  ),
  outstanding as (
    select e.due_at
      from expanded e
     where not exists (
            select 1
              from public.course_attempts a
              join public.course_versions v on v.id = a.course_version_id
             where v.course_id = e.course_id
               and a.user_id = e.user_id
               and (a.completion_status = 'completed' or a.success_status = 'passed')
           )
  )
  select coalesce(count(*), 0)::int as overdue_count, max(due_at) as latest_due
    from outstanding;
$$;

create function pg_temp.u_0109(n int) returns uuid language sql immutable as $$
  select pg_temp.id_0109('0001093101' || lpad(n::text, 2, '0'))
$$;
create function pg_temp.v_0109(n int) returns uuid language sql immutable as $$
  select pg_temp.id_0109('0001093102' || lpad(n::text, 2, '0'))
$$;
create function pg_temp.w_0109(n int) returns uuid language sql immutable as $$
  select pg_temp.id_0109('0001093103' || lpad(n::text, 2, '0'))
$$;

-- One call rendered count|latest_due (UTC, to the minute; '-' for none): the
-- function's, or with p_old 0087's body's
create function pg_temp.att_0109c(p_org uuid, p_old boolean default false) returns text language plpgsql as $$
declare
  n int;
  d timestamptz;
begin
  if p_old then
    select a.overdue_count, a.latest_due into n, d from pg_temp.old_0109_attention(p_org) a;
  else
    select a.overdue_count, a.latest_due into n, d from public.attention_overdue_count(p_org) a;
  end if;
  return format('%s|%s', coalesce(n::text, 'null'), coalesce(to_char(d at time zone 'UTC', 'YYYY-MM-DD HH24:MI'), '-'));
end
$$;

-- One check of a call against the expected count and latest_due, compared
-- as an integer and a timestamptz: null when they agree, else the message
create function pg_temp.att_0109k(p_what text, p_org uuid, p_count int, p_due timestamptz,
                                  p_old boolean default false) returns text language plpgsql as $$
declare
  n int;
  d timestamptz;
begin
  if p_old then
    select a.overdue_count, a.latest_due into n, d from pg_temp.old_0109_attention(p_org) a;
  else
    select a.overdue_count, a.latest_due into n, d from public.attention_overdue_count(p_org) a;
  end if;
  if n is not distinct from p_count and d is not distinct from p_due then
    return null;
  end if;
  return format('%s: %s reads %s (expected %s|%s)', p_what,
                case when p_old then '0087''s body' else 'the function' end, pg_temp.att_0109c(p_org, p_old),
                p_count, coalesce(to_char(p_due at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS'), '-'));
end
$$;

-- the seed is as this section expects (Org A, before any fixture of (9))
do $$
declare
  bad text[] := '{}';
  got text;
  org constant uuid := '00000000-0000-0000-0000-00000000000a';
begin
  -- the overdue rows of the Individual view in Org A: F4, F10 and F11 on CR,
  -- F7 and F8 on CN, each due 2000-01-01
  with want as (
    select pg_temp.id_0109(t.course) as course_id, pg_temp.f_0109(t.f) as user_id,
           '2000-01-01 00:00:00+00'::timestamptz as due_at
      from (values ('000109030002', 4), ('000109030001', 7), ('000109030001', 8),
                   ('000109030002', 10), ('000109030002', 11)) as t(course, f)
  ),
  have as (
    select s.course_id, s.user_id, s.due_at
      from public.v_individual_enrollment_status s
     where s.organization_id = org and s.overdue
  )
  select string_agg(format('%s %s/%s due %s', d.side, right(d.course_id::text, 12), right(d.user_id::text, 12),
                           to_char(d.due_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI')), '; '
                    order by d.side, d.course_id, d.user_id)
    into got
    from ((select 'extra' as side, h.course_id, h.user_id, h.due_at from have h
           except select 'extra', w.course_id, w.user_id, w.due_at from want w)
          union all
          (select 'missing' as side, w.course_id, w.user_id, w.due_at from want w
           except select 'missing', h.course_id, h.user_id, h.due_at from have h)) d;
  if got is not null then
    bad := bad || format('the overdue rows of v_individual_enrollment_status in Org A differ: %s', got);
  end if;
  if exists (select 1 from public.v_path_progress p where p.organization_id = org and p.overdue) then
    bad := bad || 'a row of v_path_progress in Org A is overdue'::text;
  end if;
  if exists (select 1 from public.journey_programs jp where jp.organization_id = org and jp.deadline_days is not null) then
    bad := bad || 'a journey program of Org A has a deadline'::text;
  end if;
  if coalesce((select gs.timezone from public.gamification_settings gs where gs.organization_id = org), 'Asia/Kolkata')
     is distinct from 'Asia/Kolkata' then
    bad := bad || 'the timezone of Org A is not Asia/Kolkata'::text;
  end if;
  -- the function counts the five; 0087's body only F8 (F4, F7, F10 and F11
  -- hold a completed row of some kind)
  bad := bad || array_remove(array[
    pg_temp.att_0109k('Org A', org, 5, '2000-01-01 00:00:00+00'),
    pg_temp.att_0109k('Org A', org, 1, '2000-01-01 00:00:00+00', true)], null);
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (9) the seed is not as this section expects: %', array_to_string(bad, '; ');
  end if;
end
$$;

-- the three fixture organisations: members first (the auto-enrol trigger
-- fires on a new member), then the content
do $$
declare
  oi  constant uuid := pg_temp.id_0109('000109300001');
  op  constant uuid := pg_temp.id_0109('000109300002');
  oj  constant uuid := pg_temp.id_0109('000109300003');
  xc1 constant uuid := pg_temp.id_0109('000109320001');
  xc2 constant uuid := pg_temp.id_0109('000109320002');
  xs  constant uuid := pg_temp.id_0109('000109320003');
  gi  constant uuid := pg_temp.id_0109('000109330001');
  gp  constant uuid := pg_temp.id_0109('000109330002');
  xp  constant uuid := pg_temp.id_0109('000109350001');
  xq  constant uuid := pg_temp.id_0109('000109350002');
  i   int;
begin
  insert into public.organizations (id, name, slug) values
    (oi, 'OI (0109)', 'oi-0109'), (op, 'OP (0109)', 'op-0109'), (oj, 'OJ (0109)', 'oj-0109');
  -- OJ keeps no settings row (the trigger of 0053 made one), so steps 1 to 4
  -- read the function's default, Asia/Kolkata
  delete from public.gamification_settings where organization_id = oj;
  -- a synthetic login name, not an address (profiles.email is not null)
  for i in 1..7 loop
    insert into auth.users (id, email) values (pg_temp.u_0109(i), format('learner-u%s-0109', i));
    insert into public.organization_members (organization_id, user_id, role, status)
    values (oi, pg_temp.u_0109(i), 'user', case when i = 6 then 'inactive' else 'active' end);
  end loop;
  for i in 1..6 loop
    insert into auth.users (id, email) values (pg_temp.v_0109(i), format('learner-v%s-0109', i));
    insert into public.organization_members (organization_id, user_id, role, status)
    values (op, pg_temp.v_0109(i), 'user', case when i = 5 then 'inactive' else 'active' end);
  end loop;
  for i in 1..8 loop
    insert into auth.users (id, email) values (pg_temp.w_0109(i), format('learner-w%s-0109', i));
    insert into public.organization_members (organization_id, user_id, role, status)
    values (oj, pg_temp.w_0109(i), 'user', case when i = 8 then 'inactive' else 'active' end);
  end loop;

  -- OI: XC1, and XC2 inactive (no version: no attempt is read); GI holds U2,
  -- U3 and U6. OP: XS
  insert into public.courses (id, organization_id, title, slug, pass_required, is_active) values
    (xc1, oi, 'XC1 (0109)', 'xc1-0109', false, true),
    (xc2, oi, 'XC2 (0109)', 'xc2-0109', false, false),
    (xs, op, 'XS (0109)', 'xs-0109', false, true);
  insert into public.org_groups (id, organization_id, name, group_type, rules, is_active, system_key) values
    (gi, oi, 'GI (0109)', 'static', null, true, null),
    (gp, op, 'GP (0109)', 'static', null, true, null);
  insert into public.org_group_members (group_id, organization_id, user_id) values
    (gi, oi, pg_temp.u_0109(2)), (gi, oi, pg_temp.u_0109(3)), (gi, oi, pg_temp.u_0109(6)),
    (gp, op, pg_temp.v_0109(2)), (gp, op, pg_temp.v_0109(3)), (gp, op, pg_temp.v_0109(5));
  insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, group_id, due_at,
                                         release_at) values
    (pg_temp.id_0109('000109340001'), xc1, oi, 'user', pg_temp.u_0109(1), null, '2000-01-01 00:00:00+00', null),
    (pg_temp.id_0109('000109340002'), xc2, oi, 'user', pg_temp.u_0109(1), null, '2000-06-01 00:00:00+00', null),
    (pg_temp.id_0109('000109340003'), xc1, oi, 'group', null, gi, '2000-09-01 00:00:00+00', null),
    (pg_temp.id_0109('000109340004'), xc1, oi, 'user', pg_temp.u_0109(3), null, '2999-01-01 00:00:00+00', null),
    (pg_temp.id_0109('000109340005'), xc1, oi, 'user', pg_temp.u_0109(4), null, '2000-01-01 00:00:00+00',
     '2999-01-01 00:00:00+00'),
    (pg_temp.id_0109('000109340006'), xc1, oi, 'user', pg_temp.u_0109(5), null, null, null),
    (pg_temp.id_0109('000109340007'), xc2, oi, 'user', pg_temp.u_0109(6), null, '2000-12-01 00:00:00+00', null),
    (pg_temp.id_0109('000109340008'), xc2, oi, 'user', pg_temp.u_0109(7), null, '2000-07-01 00:00:00+00', null);

  -- OP: XP, and XQ inactive, each with XS as step 1; GP holds V2, V3 and V5;
  -- V4 holds a stored completion of XP
  insert into public.learning_paths (id, organization_id, name, slug, is_active, visibility) values
    (xp, op, 'XP (0109)', 'xp-0109', true, 'private'),
    (xq, op, 'XQ (0109)', 'xq-0109', false, 'private');
  insert into public.learning_path_courses (path_id, course_id, step_number) values (xp, xs, 1), (xq, xs, 1);
  insert into public.learning_path_assignments (id, path_id, organization_id, assignee_type, user_id, group_id,
                                                due_at) values
    (pg_temp.id_0109('000109360001'), xp, op, 'user', pg_temp.v_0109(1), null, '2000-02-01 00:00:00+00'),
    (pg_temp.id_0109('000109360002'), xp, op, 'group', null, gp, '2000-04-01 00:00:00+00'),
    (pg_temp.id_0109('000109360003'), xp, op, 'user', pg_temp.v_0109(3), null, '2999-01-01 00:00:00+00'),
    (pg_temp.id_0109('000109360004'), xp, op, 'user', pg_temp.v_0109(4), null, '2000-02-01 00:00:00+00'),
    (pg_temp.id_0109('000109360005'), xq, op, 'user', pg_temp.v_0109(6), null, '2000-03-01 00:00:00+00');
  insert into public.learning_path_completions (id, organization_id, path_id, user_id, completed_at)
  values (pg_temp.id_0109('000109370001'), op, xp, pg_temp.v_0109(4), now() - interval '1 day');

  -- OJ: programs JA (a deadline of 5 days), JB (2 days, paused), JC (no
  -- deadline), JD (2 days) and JT (1 day), auto-enrol off; versions VA, VB,
  -- VC and VD1 skip Sundays, VD2 and VT count them
  insert into public.journey_programs (id, organization_id, name, days_total, deadline_days, is_active) values
    (pg_temp.id_0109('000109380001'), oj, 'JA (0109)', 5, 5, true),
    (pg_temp.id_0109('000109380002'), oj, 'JB (0109)', 2, 2, false),
    (pg_temp.id_0109('000109380003'), oj, 'JC (0109)', 5, null, true),
    (pg_temp.id_0109('000109380004'), oj, 'JD (0109)', 2, 2, true),
    (pg_temp.id_0109('000109380005'), oj, 'JT (0109)', 1, 1, true);
  insert into public.journey_versions (id, program_id, organization_id, version_number, name, days_total, count_sundays,
                                       completion_title, days, day_ids, day_ids_source)
  select pg_temp.id_0109('0001093900' || t.v), pg_temp.id_0109('0001093800' || t.prog), oj, t.n, t.name, t.days,
         t.sundays, 'Yoddha', '[]', '{}', 'editor'
    from (values
      ('01', '01', 1, 'JA (0109)', 5, false),   -- VA
      ('02', '02', 1, 'JB (0109)', 2, false),   -- VB
      ('03', '03', 1, 'JC (0109)', 5, false),   -- VC
      ('04', '04', 1, 'JD (0109)', 2, false),   -- VD1
      ('05', '04', 2, 'JD (0109)', 2, true),    -- VD2
      ('06', '05', 1, 'JT (0109)', 1, true)     -- VT
    ) as t(v, prog, n, name, days, sundays);
  -- enrolments: (n, learner, program, version, start, status); 2000-01-01 is
  -- a Saturday
  insert into public.journey_enrollments (id, program_id, version_id, organization_id, user_id, start_date, status)
  select pg_temp.id_0109('0001094000' || lpad(t.n::text, 2, '0')), pg_temp.id_0109('0001093800' || t.prog),
         pg_temp.id_0109('0001093900' || t.ver), oj, pg_temp.w_0109(t.w), t.start::date, t.st
    from (values
      (1, 1, '01', '01', '2000-01-03', 'active'),      -- deadline Fri 2000-01-07
      (2, 2, '01', '01', '2000-01-03', 'completed'),
      (3, 3, '01', '01', '2000-01-03', 'reset'),
      (4, 4, '01', '01', '2999-01-01', 'active'),      -- a start in the future
      (5, 5, '02', '02', '2000-01-03', 'active'),      -- deadline Tue 2000-01-04, a paused program
      (6, 6, '03', '03', '2000-01-03', 'active'),      -- no deadline
      (7, 7, '04', '04', '2000-01-01', 'active'),      -- deadline Mon 2000-01-03, the Sunday skipped
      (8, 2, '04', '05', '2000-01-01', 'active'),      -- deadline Sun 2000-01-02, the Sunday counted
      (9, 8, '04', '05', '2000-06-01', 'active')       -- an inactive member
    ) as t(n, w, prog, ver, start, st);
end
$$;

-- OI, the Individual arm, and OP, the path arm
do $$
declare
  bad text[] := '{}';
  got text;
  oi  constant uuid := pg_temp.id_0109('000109300001');
  op  constant uuid := pg_temp.id_0109('000109300002');
  xc1 constant uuid := pg_temp.id_0109('000109320001');
  xc2 constant uuid := pg_temp.id_0109('000109320002');
  xp  constant uuid := pg_temp.id_0109('000109350001');
  xq  constant uuid := pg_temp.id_0109('000109350002');
begin
  -- the view's overdue rows in OI are exactly six: XC1 and XC2 for U1, XC1
  -- for U2 (the group row; U3's own later row wins over it, U4's row is not
  -- released and U5's has no due date), XC1 and XC2 for U6 (an inactive
  -- member) and XC2 for U7 (an inactive course)
  with want as (
    select t.c as course_id, pg_temp.u_0109(t.u) as user_id
      from (values (xc1, 1), (xc2, 1), (xc1, 2), (xc1, 6), (xc2, 6), (xc2, 7)) as t(c, u)
  ),
  have as (
    select s.course_id, s.user_id from public.v_individual_enrollment_status s
     where s.organization_id = oi and s.overdue
  )
  select string_agg(format('%s %s/%s', d.side, right(d.course_id::text, 12), right(d.user_id::text, 12)), '; '
                    order by d.side, d.course_id, d.user_id)
    into got
    from ((select 'extra' as side, h.course_id, h.user_id from have h
           except select 'extra', w.course_id, w.user_id from want w)
          union all
          (select 'missing' as side, w.course_id, w.user_id from want w
           except select 'missing', h.course_id, h.user_id from have h)) d;
  if got is not null then
    bad := bad || format('OI: the overdue rows of v_individual_enrollment_status differ: %s', got);
  end if;

  -- the view's overdue rows in OP are exactly four: XP for V1, and for V2
  -- and V5 (the group row; V3's own later row wins over it), and XQ for V6
  -- (an inactive path); V4's stored completion is done
  with want as (
    select t.p as path_id, pg_temp.v_0109(t.v) as user_id
      from (values (xp, 1), (xp, 2), (xp, 5), (xq, 6)) as t(p, v)
  ),
  have as (
    select p.path_id, p.user_id from public.v_path_progress p
     where p.organization_id = op and p.overdue
  )
  select string_agg(format('%s %s/%s', d.side, right(d.path_id::text, 12), right(d.user_id::text, 12)), '; '
                    order by d.side, d.path_id, d.user_id)
    into got
    from ((select 'extra' as side, h.path_id, h.user_id from have h
           except select 'extra', w.path_id, w.user_id from want w)
          union all
          (select 'missing' as side, w.path_id, w.user_id from want w
           except select 'missing', h.path_id, h.user_id from have h)) d;
  if got is not null then
    bad := bad || format('OP: the overdue rows of v_path_progress differ: %s', got);
  end if;

  -- the function counts U1, U2 and U7 (U6 is inactive, so its 2000-12-01 is
  -- not latest_due) and V1, V2 and V6 (V5 is inactive); 0087's body counts
  -- the pairs U1/XC1, U1/XC2, U4/XC1 and U7/XC2 (no group row, no release
  -- gate) and no path
  bad := bad || array_remove(array[
    pg_temp.att_0109k('OI', oi, 3, '2000-09-01 00:00:00+00'),
    pg_temp.att_0109k('OI', oi, 4, '2000-07-01 00:00:00+00', true),
    pg_temp.att_0109k('OP', op, 3, '2000-04-01 00:00:00+00'),
    pg_temp.att_0109k('OP', op, 0, null, true)], null);

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (9) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- OJ, the journey arm, step by step
do $$
declare
  bad  text[] := '{}';
  oj   constant uuid := pg_temp.id_0109('000109300003');
  d_lo date;
begin
  -- 1. W1 (JA, Fri 2000-01-07), W5 (JB, paused, Tue 2000-01-04), W7 (VD1,
  -- Mon 2000-01-03, the Sunday skipped) and W2 (VD2, Sun 2000-01-02, the
  -- Sunday counted; W2's completed JA enrolment does not count); W3 (reset),
  -- W4 (a start in the future), W6 (no deadline) and W8 (inactive) do not.
  -- OJ holds no settings row, so the function reads its default timezone,
  -- Asia/Kolkata. 0087's body reads no journey.
  bad := bad || array_remove(array[
    pg_temp.att_0109k('OJ, step 1', oj, 4, '2000-01-07 18:30:00+00'),
    pg_temp.att_0109k('OJ, step 1', oj, 0, null, true)], null);
  if exists (select 1 from public.gamification_settings gs where gs.organization_id = oj) then
    bad := bad || 'OJ, step 1: OJ holds a settings row, so the default is not read'::text;
  end if;
  -- 2. W1's enrolment completed
  update public.journey_enrollments set status = 'completed', completed_at = now()
   where id = pg_temp.id_0109('000109400001');
  bad := bad || array_remove(array[pg_temp.att_0109k('OJ, step 2', oj, 3, '2000-01-04 18:30:00+00')], null);
  -- 3. W5's enrolment completed
  update public.journey_enrollments set status = 'completed', completed_at = now()
   where id = pg_temp.id_0109('000109400005');
  bad := bad || array_remove(array[pg_temp.att_0109k('OJ, step 3', oj, 2, '2000-01-03 18:30:00+00')], null);
  -- 4. W7's enrolment reset
  update public.journey_enrollments set status = 'reset'
   where id = pg_temp.id_0109('000109400007');
  bad := bad || array_remove(array[pg_temp.att_0109k('OJ, step 4', oj, 1, '2000-01-02 18:30:00+00')], null);
  -- 5. a settings row with the timezone UTC added: W2's deadline day ends at
  -- midnight UTC
  insert into public.gamification_settings (organization_id, timezone) values (oj, 'UTC')
  on conflict (organization_id) do update set timezone = excluded.timezone;
  bad := bad || array_remove(array[pg_temp.att_0109k('OJ, step 5', oj, 1, '2000-01-03 00:00:00+00')], null);
  -- 6. the deadline day itself is not overdue, at any hour of the run: W4
  -- on JT (1 day, Sundays counted) from d_lo, today in Etc/GMT+12 (UTC-12),
  -- so its deadline day is d_lo. In Etc/GMT+12 today is d_lo: not overdue,
  -- and W2's deadline day ends at 12:00 UTC. In Pacific/Kiritimati (UTC+14)
  -- today is after d_lo: overdue, and latest_due is the end of d_lo there.
  d_lo := (now() at time zone 'Etc/GMT+12')::date;
  insert into public.journey_enrollments (id, program_id, version_id, organization_id, user_id, start_date, status)
  values (pg_temp.id_0109('000109400010'), pg_temp.id_0109('000109380005'), pg_temp.id_0109('000109390006'), oj,
          pg_temp.w_0109(4), d_lo, 'active');
  update public.gamification_settings set timezone = 'Etc/GMT+12' where organization_id = oj;
  bad := bad || array_remove(array[pg_temp.att_0109k('OJ, step 6, Etc/GMT+12', oj, 1, '2000-01-03 12:00:00+00')], null);
  update public.gamification_settings set timezone = 'Pacific/Kiritimati' where organization_id = oj;
  bad := bad || array_remove(array[pg_temp.att_0109k('OJ, step 6, Pacific/Kiritimati', oj, 2,
                                                     (d_lo + 1)::timestamp at time zone 'Pacific/Kiritimati')], null);
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (9) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- Org A, the union of the three products
do $$
declare
  bad text[] := '{}';
  res text;
  org constant uuid := '00000000-0000-0000-0000-00000000000a';
begin
  -- 0. (undone) program JU (1 day, Sundays counted) with one enrolment, F8
  -- from 2000-01-01: F8 is counted already, and latest_due becomes the end
  -- of that deadline day
  begin
    insert into public.journey_programs (id, organization_id, name, days_total, deadline_days, is_active)
    values (pg_temp.id_0109('000109380006'), org, 'JU (0109)', 1, 1, true);
    insert into public.journey_versions (id, program_id, organization_id, version_number, name, days_total, count_sundays,
                                         completion_title, days, day_ids, day_ids_source)
    values (pg_temp.id_0109('000109390007'), pg_temp.id_0109('000109380006'), org, 1, 'JU (0109)', 1, true, 'Yoddha',
            '[]', '{}', 'editor');
    insert into public.journey_enrollments (id, program_id, version_id, organization_id, user_id, start_date, status)
    values (pg_temp.id_0109('000109400011'), pg_temp.id_0109('000109380006'), pg_temp.id_0109('000109390007'), org,
            pg_temp.f_0109(8), '2000-01-01', 'active');
    res := pg_temp.att_0109k('Org A, step 0', org, 5, '2000-01-01 18:30:00+00');
    raise exception using errcode = 'R0109', message = 'assert-0109: undo';
  exception when sqlstate 'R0109' then
    null;
  end;
  if res is not null then
    bad := bad || res;
  end if;
  if exists (select 1 from public.journey_programs where id = pg_temp.id_0109('000109380006')) then
    bad := bad || 'Org A, step 0: program JU was not undone'::text;
  end if;
  bad := bad || array_remove(array[pg_temp.att_0109k('Org A, after step 0', org, 5, '2000-01-01 00:00:00+00')], null);

  -- 1. F8 on path PY, due 2000-05-01: F8 was counted already
  insert into public.learning_path_assignments (id, path_id, organization_id, assignee_type, user_id, due_at)
  values (pg_temp.id_0109('000109360010'), pg_temp.id_0109('000109130002'), org, 'user', pg_temp.f_0109(8),
          '2000-05-01 00:00:00+00');
  bad := bad || array_remove(array[pg_temp.att_0109k('Org A, step 1', org, 5, '2000-05-01 00:00:00+00')], null);
  -- 2. Q5's row on PX due 2000-07-01: Q5 has a failed step, so the path is
  -- not done
  update public.learning_path_assignments set due_at = '2000-07-01 00:00:00+00'
   where id = pg_temp.id_0109('000109140005');
  bad := bad || array_remove(array[pg_temp.att_0109k('Org A, step 2', org, 6, '2000-07-01 00:00:00+00')], null);
  -- 3. Q3's and Q11's rows on PX due 2000-08-01: each holds a stored path
  -- completion (Q11 also a live granted retake), so neither counts
  update public.learning_path_assignments set due_at = '2000-08-01 00:00:00+00'
   where id in (pg_temp.id_0109('000109140003'), pg_temp.id_0109('000109140011'));
  bad := bad || array_remove(array[pg_temp.att_0109k('Org A, step 3', org, 6, '2000-07-01 00:00:00+00')], null);
  -- 4. program JU (1 day, Sundays counted), enrolments of F8 from 2000-01-01
  -- and of learner I from 2000-10-01
  insert into public.journey_programs (id, organization_id, name, days_total, deadline_days, is_active)
  values (pg_temp.id_0109('000109380006'), org, 'JU (0109)', 1, 1, true);
  insert into public.journey_versions (id, program_id, organization_id, version_number, name, days_total, count_sundays,
                                       completion_title, days, day_ids, day_ids_source)
  values (pg_temp.id_0109('000109390007'), pg_temp.id_0109('000109380006'), org, 1, 'JU (0109)', 1, true, 'Yoddha',
          '[]', '{}', 'editor');
  insert into public.journey_enrollments (id, program_id, version_id, organization_id, user_id, start_date, status) values
    (pg_temp.id_0109('000109400011'), pg_temp.id_0109('000109380006'), pg_temp.id_0109('000109390007'), org,
     pg_temp.f_0109(8), '2000-01-01', 'active'),
    (pg_temp.id_0109('000109400012'), pg_temp.id_0109('000109380006'), pg_temp.id_0109('000109390007'), org,
     '00000000-0000-0000-0000-000107010001', '2000-10-01', 'active');
  -- the arms: Individual F4, F7, F8, F10 and F11; path F8 and Q5; journey F8
  -- and I: seven learners
  bad := bad || array_remove(array[
    pg_temp.att_0109k('Org A, step 4', org, 7, '2000-10-01 18:30:00+00'),
    pg_temp.att_0109k('Org A, step 4', org, 1, '2000-01-01 00:00:00+00', true)], null);
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (9) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- the five controls, then every organisation
do $$
declare
  bad text[] := '{}';
  r   record;
  n   bigint;
  m   bigint;
  d   timestamptz;
  ni  bigint;
  np  bigint;
  nj  bigint;
  k   int := 0;
  org constant uuid := '00000000-0000-0000-0000-00000000000a';
  oi  constant uuid := pg_temp.id_0109('000109300001');
  op  constant uuid := pg_temp.id_0109('000109300002');
  oj  constant uuid := pg_temp.id_0109('000109300003');
begin
  -- the journey arm's learners, from the fixtures: W2 and W4 in OJ, F8 and
  -- I in Org A
  create temporary table att_0109_jw as
  select t.org_id, t.user_id
    from (values (oj, pg_temp.w_0109(2)), (oj, pg_temp.w_0109(4)),
                 (org, pg_temp.f_0109(8)), (org, '00000000-0000-0000-0000-000107010001'::uuid)) as t(org_id, user_id);

  -- (a) 0087's body differs from the function: OI 4 against 3, OP 0
  -- against 3, OJ 0 against 2 (after its six steps) and Org A 1 against 7
  for r in
    select * from (values ('OI', oi, 4, 3), ('OP', op, 0, 3), ('OJ', oj, 0, 2), ('Org A', org, 1, 7))
      as t(what, o, old_n, new_n)
  loop
    select a.overdue_count into n from pg_temp.old_0109_attention(r.o) a;
    select a.overdue_count into m from public.attention_overdue_count(r.o) a;
    if n is distinct from r.old_n or m is distinct from r.new_n or n = m then
      bad := bad || format('control (a), %s: 0087''s body reads %s, the function %s (expected %s and %s)',
                           r.what, n, m, r.old_n, r.new_n);
    end if;
  end loop;

  -- (b) the overdue rows counted as (learner, course) pairs: OI's active
  -- members hold four, where the function counts three learners
  select count(*) into n
    from public.v_individual_enrollment_status s
    join public.organization_members om
      on om.organization_id = s.organization_id and om.status = 'active' and om.user_id = s.user_id
   where s.organization_id = oi and s.overdue;
  select a.overdue_count into m from public.attention_overdue_count(oi) a;
  if n <> 4 or n = m then
    bad := bad || format('control (b): OI''s active members hold %s overdue rows (expected 4), the function counts %s', n, m);
  end if;

  -- (c) the arms summed: in Org A 5 + 2 + 2 = 9, where the function counts 7
  select count(distinct s.user_id) into ni
    from public.v_individual_enrollment_status s
    join public.organization_members om
      on om.organization_id = s.organization_id and om.status = 'active' and om.user_id = s.user_id
   where s.organization_id = org and s.overdue;
  select count(distinct p.user_id) into np
    from public.v_path_progress p
    join public.organization_members om
      on om.organization_id = p.organization_id and om.status = 'active' and om.user_id = p.user_id
   where p.organization_id = org and p.overdue;
  select count(*) into nj from pg_temp.att_0109_jw j where j.org_id = org;
  select a.overdue_count into m from public.attention_overdue_count(org) a;
  if ni <> 5 or np <> 2 or nj <> 2 or ni + np + nj = m then
    bad := bad || format('control (c): the arms of Org A count %s, %s and %s (expected 5, 2 and 2), summed %s, the function %s',
                         ni, np, nj, ni + np + nj, m);
  end if;

  -- (d) the view's rows with no membership test: OI gives four learners (U6
  -- among them) and a latest due date of 2000-12-01, where the function
  -- reads three and 2000-09-01
  select count(distinct s.user_id), max(s.due_at) into n, d
    from public.v_individual_enrollment_status s
   where s.organization_id = oi and s.overdue;
  if n <> 4 or d is distinct from '2000-12-01 00:00:00+00'::timestamptz
     or exists (select 1 from public.attention_overdue_count(oi) a where a.overdue_count = n and a.latest_due = d) then
    bad := bad || format('control (d): OI''s overdue rows with no membership test count %s learners and the latest due %s (expected 4 and 2000-12-01)',
                         n, d);
  end if;

  -- (e) a past due date and a status other than completed: eight learners
  -- of Org A (F1, F2, F4, F7, F8, F10, F11 and F12), where the Individual
  -- arm counts five
  select count(distinct s.user_id) into n
    from public.v_individual_enrollment_status s
   where s.organization_id = org and s.due_at < now() and s.status <> 'completed';
  if n <> 8 or ni <> 5 or n = ni then
    bad := bad || format('control (e): %s learners of Org A have a past due date and a status other than completed (expected 8), the Individual arm counts %s (expected 5)',
                         n, ni);
  end if;

  -- every organisation, a random uuid and null: one row; the count not null
  -- and not negative; latest_due null exactly when the count is 0; the
  -- count at least the largest arm and at most the sum of the arms (the two
  -- views joined to the active members, recounted here, and the journey arm
  -- of the fixtures)
  for r in
    select g.what, g.o,
           (select count(*) from public.attention_overdue_count(g.o)) as n_rows,
           a.overdue_count, a.latest_due,
           (select count(distinct s.user_id)
              from public.v_individual_enrollment_status s
              join public.organization_members om
                on om.organization_id = s.organization_id and om.status = 'active' and om.user_id = s.user_id
             where s.organization_id = g.o and s.overdue) as ni,
           (select count(distinct p.user_id)
              from public.v_path_progress p
              join public.organization_members om
                on om.organization_id = p.organization_id and om.status = 'active' and om.user_id = p.user_id
             where p.organization_id = g.o and p.overdue) as np,
           (select count(*) from pg_temp.att_0109_jw j where j.org_id = g.o) as nj
      from (select o.slug as what, o.id as o from public.organizations o
            union all select 'a random uuid', gen_random_uuid()
            union all select 'null', null::uuid) g
      left join lateral public.attention_overdue_count(g.o) a on true
  loop
    k := k + 1;
    if r.n_rows <> 1 then
      bad := bad || format('%s: %s row(s), not 1', r.what, r.n_rows);
    elsif r.overdue_count is null or r.overdue_count < 0 then
      bad := bad || format('%s: the count reads %s', r.what, coalesce(r.overdue_count::text, 'null'));
    elsif (r.latest_due is null) <> (r.overdue_count = 0) then
      bad := bad || format('%s: the count %s with latest_due %s', r.what, r.overdue_count, coalesce(r.latest_due::text, 'null'));
    elsif r.overdue_count < greatest(r.ni, r.np, r.nj) or r.overdue_count > r.ni + r.np + r.nj then
      bad := bad || format('%s: the count %s is outside its arms %s, %s and %s', r.what, r.overdue_count, r.ni, r.np, r.nj);
    end if;
  end loop;
  if k < 7 then
    bad := bad || format('only %s calls were judged over every organisation', k);
  end if;

  drop table pg_temp.att_0109_jw;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (9) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (10) learner feedback, per product context (steps 21 and 50)
-- ---------------------------------------------------------------------------
-- Responded statements on the 0107 seed's attempts of every kind (learners
-- I, P, B, J and S; courses C1 and C2), and on two more contexts: a second
-- path PF of course C1 (B, completed) and a second journey day of J's
-- enrolment EJ (day 3, course C1 again, open). Question fb1 is a likert
-- item, fb2 a written comment; every statement carries its own stored time,
-- so the newest of each group is fixed. Then every row of the view, the
-- figures of each product, the arguments that answer no row, four controls
-- that must differ from the new objects, and over every row and every
-- product the view and the figures agree. Feedback given in a path or a
-- journey no longer replaces the Individual answer; a granted retake still
-- replaces the first answer inside its own context; two paths are two
-- contexts; one learner with the course on two journey days counts once per
-- day; an open attempt counts; a revision row, two previews and a reset row
-- count nowhere; the same question id on two courses stays apart; both verb
-- spellings count; an unanswered item is its own bucket; a comment is
-- bucketed as __text__; the wording is the newest of the product.

-- the seed is as this section expects, and section (7) left one feedback
-- statement
do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  p1  constant uuid := pg_temp.id_0109('000107050001');
  ej  constant uuid := pg_temp.id_0109('000107063001');
  d1  constant uuid := pg_temp.id_0109('000107061001');
begin
  select string_agg(format('%s %s %s %s %s %s', right(v.course_id::text, 2), right(v.user_id::text, 6), v.interaction_id,
                           v.response, v.context_kind, v.is_latest), '; ')
    into got
    from public.v_course_feedback_responses v;
  if got is distinct from 'c2 010001 urn:0109:f1 likert_3 individual t' then
    bad := bad || format('the view reads %s (expected the one statement of section (7))', coalesce(got, 'no row'));
  end if;
  -- (attempt, learner, course, context_kind, context_key, is_revision,
  -- is_preview, status); a null is not checked
  for r in
    select t.*, ca.user_id, cv.course_id, ca.context_kind, ca.context_key, ca.is_revision, ca.is_preview, ca.status
      from (values
        ('000107070001', '000107010001', 'c1', 'individual', 'individual', false, false, 'passed'),
        ('000107070003', '000107010001', 'c1', 'individual', null, true, false, null),
        ('000107070006', '000107010002', 'c1', 'individual', 'individual', false, false, 'completed'),
        ('000107070007', '000107010003', 'c1', 'individual', 'individual', false, false, 'passed'),
        ('000107070010', '000107010003', 'c1', 'individual', 'individual', false, false, 'in_progress'),
        ('000107070004', '000107010002', 'c1', 'path', 'path:' || p1, false, false, 'passed'),
        ('000107070008', '000107010003', 'c1', 'path', 'path:' || p1, false, false, 'passed'),
        ('000107070005', '000107010002', 'c2', 'path', 'path:' || p1, false, false, 'in_progress'),
        ('000107070009', '000107010003', 'c2', 'path', null, false, false, 'abandoned'),
        ('000107070011', '000107010004', 'c1', 'journey', 'journey:' || ej || ':' || d1, false, false, 'passed'),
        ('000107070014', '000107010006', 'c1', 'preview', null, null, true, null),
        ('000107070016', '000107010006', 'c1', 'preview', null, null, true, null)
      ) as t(att, usr, course, kind, ckey, rev, prev, st)
      left join public.course_attempts ca on ca.id = pg_temp.id_0109(t.att)
      left join public.course_versions cv on cv.id = ca.course_version_id
  loop
    if r.user_id is distinct from pg_temp.id_0109(r.usr)
       or right(r.course_id::text, 2) is distinct from r.course
       or r.context_kind is distinct from r.kind
       or (r.ckey is not null and r.context_key is distinct from r.ckey)
       or (r.rev is not null and r.is_revision is distinct from r.rev)
       or r.is_preview is distinct from r.prev
       or (r.st is not null and r.status is distinct from r.st) then
      bad := bad || format('attempt %s reads %s %s %s %s %s %s %s', r.att, coalesce(right(r.user_id::text, 12), 'none'),
                           coalesce(right(r.course_id::text, 2), '-'), coalesce(r.context_kind, '-'),
                           coalesce(r.context_key, '-'), coalesce(r.is_revision::text, '-'),
                           coalesce(r.is_preview::text, '-'), coalesce(r.status, '-'));
    end if;
  end loop;
  if not exists (select 1 from public.journey_enrollments e
                  where e.id = ej and e.user_id = pg_temp.id_0109('000107010004')
                    and e.program_id = pg_temp.id_0109('000107060001')
                    and e.organization_id = '00000000-0000-0000-0000-00000000000a') then
    bad := bad || 'EJ is not J''s enrolment in program JP in Org A'::text;
  end if;
  if not exists (select 1 from public.journey_days d
                  where d.id = pg_temp.id_0109('000107061003') and d.program_id = pg_temp.id_0109('000107060001')
                    and d.day_number = 3 and d.course_id = '00000000-0000-0000-0000-0000000000c1') then
    bad := bad || 'D3 is not day 3 of JP with course C1'::text;
  end if;
  if exists (select 1 from public.learning_paths where id = pg_temp.id_0109('000109500001'))
     or exists (select 1 from public.course_attempts
                 where id in (pg_temp.id_0109('000109510001'), pg_temp.id_0109('000109510002'))) then
    bad := bad || 'the path PF or the attempt APF or AJ3 exists already'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (10) the seed is not as this section expects: %', array_to_string(bad, '; ');
  end if;
end
$$;

-- the fixtures: a second path PF holding C1, B's completed attempt in it,
-- and J's open attempt on day 3 of the enrolment EJ (C1 again)
insert into public.learning_paths (id, organization_id, name, slug, is_active, visibility) values
  (pg_temp.id_0109('000109500001'), '00000000-0000-0000-0000-00000000000a', 'PF (0109)', 'pf-0109', true, 'private');
insert into public.learning_path_courses (path_id, course_id, step_number) values
  (pg_temp.id_0109('000109500001'), '00000000-0000-0000-0000-0000000000c1', 1);
insert into public.course_attempts
  (id, course_version_id, user_id, organization_id, status, completion_status, success_status, score,
   started_at, completed_at, context_kind, learning_path_id, journey_enrollment_id, journey_day,
   journey_day_id, journey_version_id, is_preview, preview_kind, preview_run_id, is_revision)
values
  (pg_temp.id_0109('000109510001'), pg_temp.id_0109('0000000000e1'), pg_temp.id_0109('000107010003'),
   '00000000-0000-0000-0000-00000000000a', 'completed', 'completed', 'unknown', null,
   now() - interval '2 hours', now() - interval '2 hours' + interval '5 minutes', 'path',
   pg_temp.id_0109('000109500001'), null, null, null, null, false, null, null, false),
  (pg_temp.id_0109('000109510002'), pg_temp.id_0109('0000000000e1'), pg_temp.id_0109('000107010004'),
   '00000000-0000-0000-0000-00000000000a', 'in_progress', 'in_progress', 'unknown', null,
   now() - interval '1 hour', null, 'journey', null, pg_temp.id_0109('000107063001'), 3,
   pg_temp.id_0109('000107061003'), null, false, null, null, false);

-- one responded statement in the A.1 engine's shape, as assert-0106.sql's
-- pg_temp.responded writes it, with the object id passed whole, the verb
-- spelling passed (the column and the raw verb id), the stored time
-- passed, the question's wording passed or 'Question <id>', and the likert
-- scale for a likert item. A null response is an item left blank: no
-- result.response, the unanswered extension true.
create function pg_temp.fb_0109(p_attempt uuid, p_question text, p_type text, p_response text, p_stored timestamptz,
                                p_wording text default null,
                                p_verb text default 'http://adlnet.gov/expapi/verbs/responded') returns void
language sql as $$
  insert into public.xapi_statements (attempt_id, statement_id, verb, stored, raw)
  values (
    p_attempt, gen_random_uuid(), p_verb, p_stored,
    jsonb_build_object(
      'verb', jsonb_build_object('id', p_verb),
      'object', jsonb_build_object(
        'id', p_question,
        'objectType', 'Activity',
        'definition', jsonb_build_object(
          'type', 'http://adlnet.gov/expapi/activities/cmi.interaction',
          'interactionType', p_type,
          'name', jsonb_build_object('en-US', 'Slide ' || split_part(p_question, ':', 3)),
          'description', jsonb_build_object('en-US', coalesce(p_wording, 'Question ' || split_part(p_question, ':', 3)))
        ) || case when p_type = 'likert' then jsonb_build_object('scale', jsonb_build_array(
               jsonb_build_object('id', 'likert_0', 'description', jsonb_build_object('en-US', 'Not Applicable')),
               jsonb_build_object('id', 'likert_1', 'description', jsonb_build_object('en-US', 'Strongly Disagree')),
               jsonb_build_object('id', 'likert_2', 'description', jsonb_build_object('en-US', 'Disagree')),
               jsonb_build_object('id', 'likert_3', 'description', jsonb_build_object('en-US', 'Agree')),
               jsonb_build_object('id', 'likert_4', 'description', jsonb_build_object('en-US', 'Strongly Agree'))))
             else '{}'::jsonb end),
      'result', case
        when p_response is null then jsonb_build_object(
          'extensions', jsonb_build_object('https://ambak.com/xapi/ext/question/unanswered', true))
        else jsonb_build_object(
          'response', p_response,
          'extensions', jsonb_build_object('https://e-learning-engine/extensions/raw-response', p_response))
      end,
      'context', jsonb_build_object('registration', p_attempt),
      'timestamp', to_char(p_stored at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
$$;

do $$
declare
  fb1 constant text := 'urn:0109:fb1';
  fb2 constant text := 'urn:0109:fb2';
  n0  bigint;
begin
  select count(*) into n0 from public.xapi_statements;
  -- C1, fb1 (likert)
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070001'), fb1, 'likert', 'likert_3', '2000-03-01 00:01:00+00');  -- I, Individual
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070007'), fb1, 'likert', 'likert_4', '2000-03-01 00:02:00+00');  -- B, Individual, the first answer
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070010'), fb1, 'likert', 'likert_1', '2000-03-01 00:10:00+00',
                          'Question fb1, individual wording');                                                    -- B, the live granted retake, open
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070004'), fb1, 'likert', 'likert_2', '2000-03-01 00:03:00+00');  -- P, path P1
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070008'), fb1, 'likert', 'likert_2', '2000-03-01 00:04:00+00',
                          'Question fb1, path wording');                                                          -- B, path P1
  perform pg_temp.fb_0109(pg_temp.id_0109('000109510001'), fb1, 'likert', 'likert_0', '2000-03-01 00:05:00+00');  -- B, path PF
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070011'), fb1, 'likert', 'likert_4', '2000-03-01 00:06:00+00');  -- J, journey day 1
  perform pg_temp.fb_0109(pg_temp.id_0109('000109510002'), fb1, 'likert', 'likert_1', '2000-03-01 00:07:00+00');  -- J, journey day 3, open
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070006'), fb1, 'likert', 'likert_3', '2000-03-01 00:08:00+00');  -- P, the deleted path's row: Individual
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070003'), fb1, 'likert', 'EXCLUDED-REVISION', '2000-03-01 00:20:00+00'); -- I's revision row: out
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070014'), fb1, 'likert', 'EXCLUDED-PREVIEW', '2000-03-01 00:21:00+00');  -- S, a preview with a path tag: out
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070016'), fb1, 'likert', 'EXCLUDED-PREVIEW', '2000-03-01 00:22:00+00');  -- S, a preview with a journey tag: out
  -- C1, fb2 (a written comment)
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070001'), fb2, 'long-fill-in', 'i-individual', '2000-03-01 00:11:00+00'); -- I, Individual
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070008'), fb2, 'long-fill-in', 'b-path', '2000-03-01 00:12:00+00');       -- B, path P1
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070011'), fb2, 'long-fill-in', null, '2000-03-01 00:13:00+00');           -- J, journey day 1, left blank
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070007'), fb2, 'long-fill-in', 'b-first', '2000-03-01 00:14:00+00');      -- B, Individual, the first answer
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070010'), fb2, 'long-fill-in', 'b-second', '2000-03-01 00:15:00+00');     -- B, the live granted retake
  -- C2, fb1 (the same question id on another course)
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070009'), fb1, 'likert', 'EXCLUDED-RESET', '2000-03-01 00:23:00+00');     -- B, path P1, reset: out
  perform pg_temp.fb_0109(pg_temp.id_0109('000107070005'), fb1, 'likert', 'likert_3', '2000-03-01 00:16:00+00',
                          null, 'responded');                                                                     -- P, path P1, open; the bare verb
  if (select count(*) from public.xapi_statements) - n0 <> 19 then
    raise exception 'assert-0109: (10) % statements were written (expected 19)',
      (select count(*) from public.xapi_statements) - n0;
  end if;
end
$$;

-- One course's rows of the view, rendered: the attempt (its id's last six
-- characters), the question, the response, the kind, the path and the
-- program (last six characters) and is_latest, in stored order
create function pg_temp.fbv_0109(p_course uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s %s %s %s %s %s %s', right(v.attempt_id::text, 6), split_part(v.interaction_id, ':', 3),
                                    coalesce(v.response, '-'), v.context_kind, coalesce(right(v.learning_path_id::text, 6), '-'),
                                    coalesce(right(v.journey_program_id::text, 6), '-'), v.is_latest),
                             '; ' order by v.stored, v.statement_row_id), 'none')
    from public.v_course_feedback_responses v
   where v.course_id = p_course
$$;

-- One call of the three-argument form, rendered: question, bucket,
-- learners/responses; 'none' when it answers no row
create function pg_temp.fbs_0109(p_course uuid, p_kind text, p_instance uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s %s %s/%s', split_part(f.interaction_id, ':', 3), coalesce(f.response, '-'),
                                    f.learners, f.responses),
                             '; ' order by f.interaction_id collate "C", f.response collate "C" nulls last), 'none')
    from public.course_feedback_summary(p_course, p_kind, p_instance) f
$$;

do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
  n   bigint;
  c1  constant uuid := '00000000-0000-0000-0000-0000000000c1';
  c2  constant uuid := '00000000-0000-0000-0000-0000000000c2';
  p1  constant uuid := pg_temp.id_0109('000107050001');
  pf  constant uuid := pg_temp.id_0109('000109500001');
  jp  constant uuid := pg_temp.id_0109('000107060001');
  je  constant uuid := pg_temp.id_0109('000107060002');
  ej  constant uuid := pg_temp.id_0109('000107063001');
  d1  constant uuid := pg_temp.id_0109('000107061001');
  d3  constant uuid := pg_temp.id_0109('000107061003');
begin
  -- the view, every row
  got := pg_temp.fbv_0109(c1);
  if got is distinct from '070001 fb1 likert_3 individual - - t; 070007 fb1 likert_4 individual - - f; '
                          || '070004 fb1 likert_2 path 050001 - t; 070008 fb1 likert_2 path 050001 - t; '
                          || '510001 fb1 likert_0 path 500001 - t; 070011 fb1 likert_4 journey - 060001 t; '
                          || '510002 fb1 likert_1 journey - 060001 t; 070006 fb1 likert_3 individual - - t; '
                          || '070010 fb1 likert_1 individual - - t; 070001 fb2 i-individual individual - - t; '
                          || '070008 fb2 b-path path 050001 - t; 070011 fb2 - journey - 060001 t; '
                          || '070007 fb2 b-first individual - - f; 070010 fb2 b-second individual - - t' then
    bad := bad || format('C1 rows: %s', got);
  end if;
  got := pg_temp.fbv_0109(c2);
  if got is distinct from '070005 fb1 likert_3 path 050001 - t; 070002 f1 likert_3 individual - - t' then
    bad := bad || format('C2 rows: %s', got);
  end if;
  select count(*) into n from public.v_course_feedback_responses;
  if n <> 16 then
    bad := bad || format('the view holds %s rows (expected 16)', n);
  end if;
  if exists (select 1 from public.v_course_feedback_responses where response like 'EXCLUDED-%' or context_kind = 'preview') then
    bad := bad || 'a revision, preview or reset row is in the view'::text;
  end if;

  -- rows / is_latest rows per context on C1, per kind on C1, per kind over the view
  for r in
    select t.ckey, t.want, coalesce((select format('%s/%s', count(*), count(*) filter (where v.is_latest))
                                       from public.v_course_feedback_responses v
                                      where v.course_id = c1 and v.context_key = t.ckey), '0/0') as got
      from (values ('individual', '7/5'), ('path:' || p1, '3/3'), ('path:' || pf, '1/1'),
                   ('journey:' || ej || ':' || d1, '2/2'), ('journey:' || ej || ':' || d3, '1/1')) as t(ckey, want)
  loop
    if r.got is distinct from r.want then
      bad := bad || format('C1 context %s: %s (expected %s)', r.ckey, r.got, r.want);
    end if;
  end loop;
  select count(distinct v.context_key) into n from public.v_course_feedback_responses v where v.course_id = c1;
  if n <> 5 then
    bad := bad || format('C1 holds %s contexts (expected 5)', n);
  end if;
  select string_agg(format('%s %s/%s', k.context_kind, k.rows, k.latest), '; ' order by k.context_kind) into got
    from (select v.context_kind, count(*) as rows, count(*) filter (where v.is_latest) as latest
            from public.v_course_feedback_responses v where v.course_id = c1 group by 1) k;
  if got is distinct from 'individual 7/5; journey 3/3; path 4/4' then
    bad := bad || format('C1 by kind: %s', coalesce(got, 'none'));
  end if;
  select string_agg(format('%s %s/%s', k.context_kind, k.rows, k.latest), '; ' order by k.context_kind) into got
    from (select v.context_kind, count(*) as rows, count(*) filter (where v.is_latest) as latest
            from public.v_course_feedback_responses v group by 1) k;
  if got is distinct from 'individual 8/6; journey 3/3; path 5/5' then
    bad := bad || format('the view by kind: %s', coalesce(got, 'none'));
  end if;

  -- the figures of each product
  for r in
    select t.what, t.want, pg_temp.fbs_0109(t.course, t.kind, t.inst) as got
      from (values
        ('C1 individual', c1, 'individual', null::uuid, 'fb1 likert_1 1/4; fb1 likert_3 2/4; fb2 __text__ 2/3'),
        ('C1 path P1', c1, 'path', p1, 'fb1 likert_2 2/2; fb2 __text__ 1/1'),
        ('C1 path PF', c1, 'path', pf, 'fb1 likert_0 1/1'),
        ('C1 journey JP', c1, 'journey', jp, 'fb1 likert_1 1/2; fb1 likert_4 1/2; fb2 - 1/1'),
        ('C2 individual', c2, 'individual', null::uuid, 'f1 likert_3 1/1'),
        ('C2 path P1', c2, 'path', p1, 'fb1 likert_3 1/1'),
        ('C2 journey JP', c2, 'journey', jp, 'none')
      ) as t(what, course, kind, inst, want)
  loop
    if r.got is distinct from r.want then
      bad := bad || format('%s: %s (expected %s)', r.what, r.got, r.want);
    end if;
  end loop;

  -- the one-argument form is the Individual figures, row for row, all
  -- twelve columns, both ways
  for r in select unnest(array[c1, c2]) as course loop
    select count(*) into n from (
      (select * from public.course_feedback_summary(r.course)
       except all
       select * from public.course_feedback_summary(r.course, 'individual', null))
      union all
      (select * from public.course_feedback_summary(r.course, 'individual', null)
       except all
       select * from public.course_feedback_summary(r.course))) x;
    if n <> 0 then
      bad := bad || format('course %s: the one-argument form differs from the Individual figures in %s row(s)',
                           right(r.course::text, 2), n);
    end if;
  end loop;
  if (select count(*) from public.course_feedback_summary(c1)) <> 3 then
    bad := bad || 'the one-argument form on C1 does not answer 3 rows'::text;
  end if;
  if not exists (select 1 from public.course_feedback_summary(c1, 'individual', null) f
                  where f.interaction_id = 'urn:0109:fb1' and f.response = 'likert_3'
                    and f.first_at = '2000-03-01 00:01:00+00'::timestamptz
                    and f.last_at = '2000-03-01 00:08:00+00'::timestamptz) then
    bad := bad || 'C1 individual: fb1 likert_3 is not first at 00:01 and last at 00:08'::text;
  end if;
  if (select string_agg(distinct f.question->>'en-US', ',') from public.course_feedback_summary(c1, 'individual', null) f
       where f.interaction_id = 'urn:0109:fb1') is distinct from 'Question fb1, individual wording'
     or (select string_agg(distinct f.question->>'en-US', ',') from public.course_feedback_summary(c1, 'path', p1) f
          where f.interaction_id = 'urn:0109:fb1') is distinct from 'Question fb1, path wording' then
    bad := bad || 'the fb1 wording is not the newest of each product'::text;
  end if;
  if (select string_agg(f.interaction_type, ',') from public.course_feedback_summary(c2, 'individual', null) f)
     is distinct from 'other' then
    bad := bad || 'the C2 Individual row''s interaction_type is not other'::text;
  end if;

  -- the arguments that answer no row, and the instance not read for
  -- individual
  for r in
    select t.what, (select count(*) from public.course_feedback_summary(t.course, t.kind, t.inst)) as rows
      from (values
        ('journey with the program JE', c1, 'journey', je),
        ('journey with no instance', c1, 'journey', null::uuid),
        ('path with no instance', c1, 'path', null::uuid),
        ('path with a program id', c1, 'path', jp),
        ('the kind all', c1, 'all', null::uuid),
        ('no kind', c1, null::text, null::uuid),
        ('the kind preview', c1, 'preview', null::uuid),
        ('a random course', gen_random_uuid(), 'individual', null::uuid)
      ) as t(what, course, kind, inst)
  loop
    if r.rows <> 0 then
      bad := bad || format('%s answers %s row(s), not none', r.what, r.rows);
    end if;
  end loop;
  if pg_temp.fbs_0109(c1, 'individual', p1) is distinct from pg_temp.fbs_0109(c1, 'individual', null) then
    bad := bad || 'individual with an instance differs from individual without one'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (10) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- four controls, each must hold and differ from the new objects
do $$
declare
  bad text[] := '{}';
  got text;
  n   bigint;
  n2  bigint;
  c1  constant uuid := '00000000-0000-0000-0000-0000000000c1';
  p1  constant uuid := pg_temp.id_0109('000107050001');
  pf  constant uuid := pg_temp.id_0109('000109500001');
  jp  constant uuid := pg_temp.id_0109('000107060001');
begin
  -- 0106's rule written inline over the view's C1 rows (newest per course,
  -- learner and question, every product merged): 7 counted rows where the
  -- view marks 12, and figures that differ from the Individual figures
  select count(*) filter (where o.rn = 1), count(*) filter (where o.is_latest) into n, n2
    from (select v.is_latest,
                 row_number() over (partition by v.course_id, v.user_id, v.interaction_id
                                    order by v.stored desc, v.statement_row_id desc) as rn
            from public.v_course_feedback_responses v where v.course_id = c1) o;
  if n <> 7 or n2 <> 12 then
    bad := bad || format('0106''s rule counts %s rows and the view marks %s (expected 7 and 12)', n, n2);
  end if;
  with e as (
    select v.*, row_number() over (partition by v.course_id, v.user_id, v.interaction_id
                                   order by v.stored desc, v.statement_row_id desc) = 1 as old_latest
      from public.v_course_feedback_responses v where v.course_id = c1
  ),
  totals as (select e.interaction_id, count(*) as responses from e group by 1),
  latest as (
    select e.interaction_id,
           case when e.response is null then null
                when e.interaction_type in ('long-fill-in', 'fill-in') then '__text__'
                else e.response end as bucket
      from e where e.old_latest
  )
  select string_agg(format('%s %s %s/%s', split_part(g.interaction_id, ':', 3), coalesce(g.bucket, '-'), g.learners,
                           g.responses), '; ' order by g.interaction_id collate "C", g.bucket collate "C" nulls last)
    into got
    from (select l.interaction_id, l.bucket, count(*) as learners, t.responses
            from latest l join totals t on t.interaction_id = l.interaction_id
           group by l.interaction_id, l.bucket, t.responses) g;
  if got is distinct from 'fb1 likert_1 2/9; fb1 likert_3 2/9; fb2 __text__ 2/5; fb2 - 1/5' then
    bad := bad || format('0106''s figures written inline read %s', coalesce(got, 'none'));
  elsif got = pg_temp.fbs_0109(c1, 'individual', null) then
    bad := bad || '0106''s figures written inline equal the Individual figures'::text;
  end if;

  -- the comment read of the course page before phase 7 on the new view: 3
  -- comments, the path's among them, under an Individual total of 2; with
  -- the Individual kind named it reads 2
  select count(*), count(*) filter (where v.response = 'b-path') into n, n2
    from public.v_course_feedback_responses v
   where v.course_id = c1 and v.interaction_type in ('long-fill-in', 'fill-in') and v.response is not null and v.is_latest;
  if n <> 3 or n2 <> 1 then
    bad := bad || format('the comment read finds %s comment(s), %s of them the path''s (expected 3 and 1)', n, n2);
  end if;
  if (select f.learners from public.course_feedback_summary(c1, 'individual', null) f
       where f.interaction_id = 'urn:0109:fb2' and f.response = '__text__') is distinct from 2::bigint then
    bad := bad || 'the Individual comment total is not 2'::text;
  end if;
  select count(*) into n
    from public.v_course_feedback_responses v
   where v.course_id = c1 and v.interaction_type in ('long-fill-in', 'fill-in') and v.response is not null and v.is_latest
     and v.context_kind = 'individual';
  if n <> 2 then
    bad := bad || format('the comment read of the Individual kind finds %s (expected 2)', n);
  end if;

  -- the kinds are never merged: on C1 fb1 the learners of the four
  -- products sum to the is_latest rows of fb1, 8; 0106's rule gives 4
  select coalesce(sum(f.learners), 0) into n
    from (select * from public.course_feedback_summary(c1, 'individual', null)
          union all select * from public.course_feedback_summary(c1, 'path', p1)
          union all select * from public.course_feedback_summary(c1, 'path', pf)
          union all select * from public.course_feedback_summary(c1, 'journey', jp)) f
   where f.interaction_id = 'urn:0109:fb1';
  select count(*) into n2 from public.v_course_feedback_responses v
   where v.course_id = c1 and v.interaction_id = 'urn:0109:fb1' and v.is_latest;
  if n <> 8 or n2 <> 8 then
    bad := bad || format('fb1 on C1: the products'' learners sum to %s and the view marks %s (expected 8 and 8)', n, n2);
  end if;
  select count(*) into n
    from (select row_number() over (partition by v.user_id order by v.stored desc, v.statement_row_id desc) as rn
            from public.v_course_feedback_responses v
           where v.course_id = c1 and v.interaction_id = 'urn:0109:fb1') o
   where o.rn = 1;
  if n <> 4 then
    bad := bad || format('0106''s rule gives %s fb1 learners on C1 (expected 4)', n);
  end if;

  -- an open attempt counts: the three open attempts' statements are each
  -- the newest of their context
  select count(*) into n
    from public.v_course_feedback_responses v
    join public.course_attempts ca on ca.id = v.attempt_id
   where ca.status = 'in_progress' and v.is_latest and v.stored in ('2000-03-01 00:10:00+00', '2000-03-01 00:07:00+00',
                                                                    '2000-03-01 00:16:00+00');
  if n <> 3 then
    bad := bad || format('%s of the three statements on open attempts are counted (expected 3)', n);
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (10) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- over every row of the view, and over every product the view holds
do $$
declare
  bad text[] := '{}';
  r   record;
  n   bigint;
  k   int := 0;
begin
  for r in
    select v.statement_row_id, v.context_kind, v.context_key, v.learning_path_id, v.journey_program_id,
           ca.context_kind as a_kind, ca.context_key as a_key, ca.learning_path_id as a_path, je.program_id as a_prog
      from public.v_course_feedback_responses v
      join public.course_attempts ca on ca.id = v.attempt_id
      left join public.journey_enrollments je on je.id = ca.journey_enrollment_id
     where v.context_kind not in ('individual', 'path', 'journey')
        or v.context_kind is distinct from ca.context_kind or v.context_key is distinct from ca.context_key
        or (v.learning_path_id is not null) <> (v.context_kind = 'path')
        or v.learning_path_id is distinct from ca.learning_path_id
        or (v.journey_program_id is not null) <> (v.context_kind = 'journey')
        or v.journey_program_id is distinct from je.program_id
  loop
    bad := bad || format('row %s reads %s %s %s %s (its attempt %s %s %s %s)', r.statement_row_id, r.context_kind,
                         r.context_key, coalesce(r.learning_path_id::text, '-'), coalesce(r.journey_program_id::text, '-'),
                         r.a_kind, r.a_key, coalesce(r.a_path::text, '-'), coalesce(r.a_prog::text, '-'));
  end loop;
  select count(*) into n
    from (select 1 from public.v_course_feedback_responses v
           group by v.course_id, v.user_id, v.interaction_id, v.context_key
          having count(*) filter (where v.is_latest) <> 1) x;
  if n <> 0 then
    bad := bad || format('%s group(s) of course, learner, question and context hold not exactly one is_latest row', n);
  end if;

  for r in
    select l.course_id, l.kind, l.inst,
           (select coalesce(sum(f.learners), 0) from public.course_feedback_summary(l.course_id, l.kind, l.inst) f) as learners,
           (select count(*) from public.v_course_feedback_responses v
             where v.course_id = l.course_id and v.context_kind = l.kind and v.is_latest
               and (l.kind = 'individual' or coalesce(v.learning_path_id, v.journey_program_id) = l.inst)) as latest_rows,
           (select count(*) from (
              select f.interaction_id, max(f.responses) as responses
                from public.course_feedback_summary(l.course_id, l.kind, l.inst) f group by 1) q
             where q.responses is distinct from (
               select count(*) from public.v_course_feedback_responses v
                where v.course_id = l.course_id and v.context_kind = l.kind and v.interaction_id = q.interaction_id
                  and (l.kind = 'individual' or coalesce(v.learning_path_id, v.journey_program_id) = l.inst))) as bad_questions
      from (select distinct v.course_id, v.context_kind as kind,
                   case v.context_kind when 'path' then v.learning_path_id when 'journey' then v.journey_program_id end as inst
              from public.v_course_feedback_responses v) l
  loop
    k := k + 1;
    if r.learners <> r.latest_rows or r.bad_questions <> 0 then
      bad := bad || format('course %s, %s %s: learners %s for %s is_latest rows, %s question(s) whose responses differ',
                           right(r.course_id::text, 2), r.kind, coalesce(right(r.inst::text, 6), '-'), r.learners,
                           r.latest_rows, r.bad_questions);
    end if;
  end loop;
  if k < 6 then
    bad := bad || format('only %s products were judged (expected at least 6)', k);
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (10) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- as the reader's role: service_role, with select on the seven tables the
-- view reads (the shim's service_role holds no table right; a real
-- project's reads every table), reads the same rows
savepoint s10;
grant usage on schema public to service_role;
grant select on public.xapi_statements, public.course_attempts, public.course_versions, public.course_packages,
                public.profiles, public.organization_members, public.journey_enrollments to service_role;
set local role service_role;
do $$
declare
  n bigint;
begin
  select count(*) into n from public.v_course_feedback_responses where course_id = '00000000-0000-0000-0000-0000000000c1';
  if n <> 14 then
    raise exception 'assert-0109: (10) as service_role the view reads % row(s) on C1 (expected 14)', n;
  end if;
  select count(*) into n from public.course_feedback_summary('00000000-0000-0000-0000-0000000000c1');
  if n <> 3 then
    raise exception 'assert-0109: (10) as service_role the one-argument form answers % row(s) on C1 (expected 3)', n;
  end if;
end
$$;
reset role;
rollback to savepoint s10;

drop function pg_temp.fbv_0109(uuid);
drop function pg_temp.fbs_0109(uuid, text, uuid);
drop function pg_temp.fb_0109(uuid, text, text, text, timestamptz, text, text);

-- ---------------------------------------------------------------------------
-- (11) the journey SQL on fixtures (steps 13, 21, 45 and 52; decision D17)
-- ---------------------------------------------------------------------------
-- v_journey_progress, journey_enrollment_state, mv_journey_enrollment_status
-- and journey_day_funnel_svc on fixed-date fixtures in organisation OS
-- (timezone UTC), and the journey arm of attention_overdue_count against the
-- view. now() is the transaction's, so today is one date for the whole file.
-- OS = ...000109600001; learners Y1 to Y12 (...0001096101nn), all active;
-- courses SC1 (a pass required) and SC2 (none), one version each. Program GA
-- (5 days, a deadline of 3 days) has days d1 to d6 (d3 with no course) and
-- two versions: GV1 (Sundays not counted, calendar; days 1 SC1, 2 SC2, 3
-- none, 4 SC1, 5 SC2) and GV2, its current version (Sundays counted,
-- progress mode; days 1 SC1, 2 SC2 and 4 SC1, day_ids 1 to 4). Program GB
-- (no deadline) has GV3, one day and no course day. Program GC (5 days, a
-- deadline of 2 days) has GV4 (Sundays counted, calendar, five SC2 days).
-- Enrolment n (...0001097100nn) is learner Yn's:
--   01 GV1 from 2000-01-03: d1 and d2 credited (d2 late), a failed result
--      on the open day d4 that does not satisfy its rule: blocked
--   02 GV1 from 2000-01-03: a failed result on d1 and an unused grant of
--      that context: not blocked
--   03 GV1 from 2000-01-03: a failed result on d1 and a live granted retake:
--      not blocked
--   04 GV1 from 2999-01-01: a start in the future
--   05 GV2 from 2000-01-01 (progress mode): d1 credited, and a credit on d5,
--      a day GV2 does not hold, that counts towards nothing
--   06 GV2 from 2000-01-01, completed: d1, d2 (a legacy credit, no attempt)
--      and d4 credited
--   07 GV1, reset: no row in the view; the funnel leaves it out
--   08 GV3 from 2000-01-03: no course day, no deadline
--   09 to 12 GV4 from today minus 2, minus 1, today and today plus 1: the
--      deadline day itself is not overdue
-- What it pins: every column of the view on the eleven rows (the twin's
-- columns are tied to computeJourneyState by tests/unit/migration-0109.test.ts
-- (p)); the matview after a plain and a concurrent refresh; the funnel by
-- day id with the row for credits on days no longer in the current version;
-- the overdue count's journey arm agreeing with the view enrolment by
-- enrolment over every organisation (its copy here, pg_temp.arm_0109, is tied
-- to the migration's text by the unit test's rule (q)); and over every row of
-- the view, the rules that hold whatever the fixtures.

create function pg_temp.y_0109(n int) returns uuid language sql immutable as $$
  select pg_temp.id_0109('0001096101' || lpad(n::text, 2, '0'))
$$;
create function pg_temp.je_0109(n int) returns uuid language sql immutable as $$
  select pg_temp.id_0109('0001097100' || lpad(n::text, 2, '0'))
$$;

-- One enrolment of the view rendered; today's neighbours as days from today
create function pg_temp.jpr_0109(p_enr uuid) returns text language sql stable as $$
  select coalesce((
    select format('%s %s t=%s r=%s c=%s a=%s cur=%s next=%s un=%s open=%s pend=%s beh=%s rem=%s pct=%s fin=%s blk=%s late=%s score=%s dl=%s od=%s',
                  right(v.enrollment_id::text, 6), v.status, v.days_total, v.required_days, v.credited_days,
                  v.allowed_day, v.current_day, coalesce(v.next_day::text, '-'), left(v.today_unlocked::text, 1),
                  v.openable_day, v.pending_days, v.behind_days, v.days_remaining, v.pct, left(v.finished::text, 1),
                  left(v.blocked_failed::text, 1), v.late_days, coalesce(round(v.journey_score, 4)::text, '-'),
                  case
                    when v.deadline_date is null then '-'
                    when abs(v.deadline_date - (now() at time zone 'UTC')::date) <= 30
                      then 'today' || case when v.deadline_date >= (now() at time zone 'UTC')::date then '+' else '-' end
                           || abs(v.deadline_date - (now() at time zone 'UTC')::date)
                    else v.deadline_date::text
                  end,
                  left(v.overdue::text, 1))
      from public.v_journey_progress v
     where v.enrollment_id = p_enr), 'none')
$$;

-- The funnel of one program in one organisation rendered, in its own order
create function pg_temp.jfn_0109(p_prog uuid, p_org uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s:%s/%s', coalesce(f.day_number::text, '-'), f.learners, f.legacy_learners), ' '
                             order by f.ord), 'none')
    from public.journey_day_funnel_svc(p_prog, p_org) with ordinality as f(day_id, day_number, learners, legacy_learners, ord)
$$;

-- The journey arm of 0109's section 6, copied without a change, with its z
-- CTE, plus the enrolment's id (tests/unit/migration-0109.test.ts (q))
create function pg_temp.arm_0109(p_org uuid)
returns table (organization_id uuid, user_id uuid, enrollment_id uuid, due_at timestamptz)
language sql
stable
as $$
  with z as (
    select coalesce((select gs.timezone
                       from public.gamification_settings gs
                      where gs.organization_id = p_org), 'Asia/Kolkata') as tz
  )
    select e.organization_id, e.user_id, e.id as enrollment_id,
           ((d.deadline + 1)::timestamp at time zone z.tz) as due_at
      from public.journey_enrollments e
      join public.journey_programs jp on jp.id = e.program_id and jp.organization_id = e.organization_id
      join public.journey_versions jv on jv.id = e.version_id
      cross join z
      cross join lateral (
        select g.x::date as deadline
          from generate_series(
                 e.start_date::timestamp,
                 least((now() at time zone z.tz)::date - 1, e.start_date + 999)::timestamp,
                 interval '1 day') as g(x)
         where jv.count_sundays or extract(dow from g.x) <> 0
         order by g.x
        offset greatest(jp.deadline_days, 1) - 1
         limit 1
      ) d
     where e.organization_id = p_org
       and e.status = 'active'
       and jp.deadline_days is not null
$$;

-- The opening check: the database is as this section expects
do $$
declare
  bad text[] := '{}';
  got text;
  s   record;
  os  constant uuid := pg_temp.id_0109('000109600001');
  ej  constant uuid := '00000000-0000-0000-0000-000107063001';
  es  constant uuid := '00000000-0000-0000-0000-000107063002';
  eb  constant uuid := '00000000-0000-0000-0000-000107063003';
  ei  constant uuid := '00000000-0000-0000-0000-000107063004';
begin
  if exists (select 1 from public.organizations where id = os) then
    bad := bad || 'organisation OS exists already'::text;
  end if;
  -- the view's overdue rows before any fixture: W2, W8 and W4 in OJ, F8 and I
  -- in Org A, the enrolments of (9)
  select string_agg(right(v.enrollment_id::text, 12), ' ' order by v.enrollment_id) into got
    from public.v_journey_progress v where v.overdue;
  if got is distinct from '000109400008 000109400009 000109400010 000109400011 000109400012' then
    bad := bad || format('the overdue rows of the view read %s (expected the five enrolments of (9))', coalesce(got, 'none'));
  end if;

  -- the 0107 seed's enrolments, on the columns that do not depend on today
  -- (the seed starts them a few weeks before it)
  select * into s from public.v_journey_progress where enrollment_id = ej;
  if s.enrollment_id is null
     or format('%s r=%s c=%s next=%s fin=%s blk=%s late=%s score=%s dl=%s od=%s', s.status, s.required_days,
               s.credited_days, s.next_day, s.finished, s.blocked_failed, s.late_days,
               coalesce(round(s.journey_score, 4)::text, '-'), coalesce(s.deadline_date::text, '-'), s.overdue)
        is distinct from 'in_progress r=4 c=1 next=2 fin=f blk=f late=0 score=0.7000 dl=- od=f' then
    bad := bad || format('EJ reads %s', coalesce(to_jsonb(s)::text, 'no row'));
  end if;
  select * into s from public.v_journey_progress where enrollment_id = es;
  if s.enrollment_id is null
     or format('%s c=%s score=%s', s.status, s.credited_days, coalesce(round(s.journey_score, 4)::text, '-'))
        is distinct from 'in_progress c=1 score=-' then
    bad := bad || format('ES reads %s', coalesce(to_jsonb(s)::text, 'no row'));
  end if;
  select * into s from public.v_journey_progress where enrollment_id = eb;
  if s.enrollment_id is null
     or format('%s score=%s od=%s', s.status, coalesce(round(s.journey_score, 4)::text, '-'), s.overdue)
        is distinct from 'completed score=- od=f' then
    bad := bad || format('EB reads %s', coalesce(to_jsonb(s)::text, 'no row'));
  end if;
  if exists (select 1 from public.v_journey_progress where enrollment_id = ei)
     or (select count(*) from public.journey_enrollment_state(ei)) <> 1 then
    bad := bad || 'EI (reset): a row in the view, or not one row from the function'::text;
  end if;
  select string_agg(format('%s %s r=%s dl=%s od=%s', right(v.enrollment_id::text, 6), v.status, v.required_days,
                           v.deadline_date, v.overdue), '; ' order by v.enrollment_id) into got
    from public.v_journey_progress v
   where v.enrollment_id in (pg_temp.id_0109('000109400011'), pg_temp.id_0109('000109400012'));
  if got is distinct from '400011 not_started r=0 dl=2000-01-01 od=t; 400012 not_started r=0 dl=2000-10-01 od=t' then
    bad := bad || format('the enrolments 11 and 12 of (9) read %s', coalesce(got, 'none'));
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (11) the database is not as this section expects: %', array_to_string(bad, '; ');
  end if;
end
$$;

-- The fixtures. Members first (the auto-enrol trigger fires on a new
-- member), then the content, through the scaffold of (5)
do $$
declare
  os    constant uuid := pg_temp.id_0109('000109600001');
  sc1   constant uuid := pg_temp.id_0109('000109620001');
  sc2   constant uuid := pg_temp.id_0109('000109620002');
  sv1   constant uuid := pg_temp.id_0109('000109630001');
  sv2   constant uuid := pg_temp.id_0109('000109630002');
  ga    constant uuid := pg_temp.id_0109('000109680001');
  gb    constant uuid := pg_temp.id_0109('000109680002');
  gc    constant uuid := pg_temp.id_0109('000109680003');
  gv1   constant uuid := pg_temp.id_0109('000109700001');
  gv2   constant uuid := pg_temp.id_0109('000109700002');
  gv3   constant uuid := pg_temp.id_0109('000109700003');
  gv4   constant uuid := pg_temp.id_0109('000109700004');
  today constant date := (now() at time zone 'UTC')::date;
  i     int;
  d     uuid[];
  g     uuid[];
begin
  perform pg_temp.p109_put('organizations', jsonb_build_object('id', os, 'name', 'OS (0109)', 'slug', 'os-0109'));
  -- the organisation's settings row (written by a trigger), set to UTC
  insert into public.gamification_settings (organization_id, timezone) values (os, 'UTC')
  on conflict (organization_id) do update set timezone = excluded.timezone;
  for i in 1..12 loop
    perform pg_temp.p109_put('users', jsonb_build_object('id', pg_temp.y_0109(i), 'organization_id', os));
  end loop;
  perform pg_temp.p109_put('courses', jsonb_build_object('id', sc1, 'organization_id', os, 'pass_required', true));
  perform pg_temp.p109_put('courses', jsonb_build_object('id', sc2, 'organization_id', os, 'pass_required', false));
  perform pg_temp.p109_put('course_versions', jsonb_build_object('id', sv1, 'course_id', sc1));
  perform pg_temp.p109_put('course_versions', jsonb_build_object('id', sv2, 'course_id', sc2));

  perform pg_temp.p109_put('journey_programs', x)
     from jsonb_array_elements(jsonb_build_array(
            jsonb_build_object('id', ga, 'organization_id', os, 'days_total', 5, 'deadline_days', 3),
            jsonb_build_object('id', gb, 'organization_id', os, 'days_total', 1, 'deadline_days', null),
            jsonb_build_object('id', gc, 'organization_id', os, 'days_total', 5, 'deadline_days', 2))) as x;
  d := array(select pg_temp.id_0109('0001096900' || lpad(n::text, 2, '0')) from generate_series(1, 6) as n);
  g := array(select pg_temp.id_0109('00010969001' || n::text) from generate_series(1, 5) as n);
  for i in 1..6 loop
    perform pg_temp.p109_put('journey_days', jsonb_build_object(
      'id', d[i], 'program_id', ga, 'organization_id', os, 'day_number', i,
      'course_id', case i when 1 then sc1 when 2 then sc2 when 3 then null when 4 then sc1 else sc2 end));
  end loop;
  for i in 1..5 loop
    perform pg_temp.p109_put('journey_days', jsonb_build_object(
      'id', g[i], 'program_id', gc, 'organization_id', os, 'day_number', i, 'course_id', sc2));
  end loop;
  perform pg_temp.p109_put('journey_versions', jsonb_build_object(
    'id', gv1, 'program_id', ga, 'organization_id', os, 'version_number', 1, 'days_total', 5,
    'count_sundays', false, 'unlock_mode', 'calendar', 'day_ids_source', 'editor',
    'days', jsonb_build_array(jsonb_build_object('day', 1, 'course_id', sc1), jsonb_build_object('day', 2, 'course_id', sc2),
                              jsonb_build_object('day', 3, 'course_id', null), jsonb_build_object('day', 4, 'course_id', sc1),
                              jsonb_build_object('day', 5, 'course_id', sc2)),
    'day_ids', jsonb_build_object('1', d[1], '2', d[2], '3', d[3], '4', d[4], '5', d[5])));
  perform pg_temp.p109_put('journey_versions', jsonb_build_object(
    'id', gv2, 'program_id', ga, 'organization_id', os, 'version_number', 2, 'days_total', 5,
    'count_sundays', true, 'unlock_mode', 'progress', 'day_ids_source', 'editor',
    'days', jsonb_build_array(jsonb_build_object('day', 1, 'course_id', sc1), jsonb_build_object('day', 2, 'course_id', sc2),
                              jsonb_build_object('day', 4, 'course_id', sc1)),
    'day_ids', jsonb_build_object('1', d[1], '2', d[2], '3', d[3], '4', d[4])));
  perform pg_temp.p109_put('journey_versions', jsonb_build_object(
    'id', gv3, 'program_id', gb, 'organization_id', os, 'version_number', 1, 'days_total', 1,
    'count_sundays', false, 'unlock_mode', 'calendar', 'day_ids_source', 'editor',
    'days', '[]'::jsonb, 'day_ids', '{}'::jsonb));
  perform pg_temp.p109_put('journey_versions', jsonb_build_object(
    'id', gv4, 'program_id', gc, 'organization_id', os, 'version_number', 1, 'days_total', 5,
    'count_sundays', true, 'unlock_mode', 'calendar', 'day_ids_source', 'editor',
    'days', (select jsonb_agg(jsonb_build_object('day', n, 'course_id', sc2) order by n) from generate_series(1, 5) as n),
    'day_ids', (select jsonb_object_agg(n::text, g[n]) from generate_series(1, 5) as n)));
  update public.journey_programs set current_version_id = gv2 where id = ga;
  update public.journey_programs set current_version_id = gv3 where id = gb;
  update public.journey_programs set current_version_id = gv4 where id = gc;

  -- the enrolments: (n, version, program, start, status)
  perform pg_temp.p109_put('journey_enrollments', jsonb_build_object(
            'id', pg_temp.je_0109(t.n), 'program_id', t.prog, 'version_id', t.ver, 'organization_id', os,
            'user_id', pg_temp.y_0109(t.n), 'start_date', t.start, 'status', t.st,
            'completed_at', case when t.st = 'completed' then now() - interval '1 day' end))
     from (values
       (1, gv1, ga, '2000-01-03'::date, 'active'),
       (2, gv1, ga, '2000-01-03'::date, 'active'),
       (3, gv1, ga, '2000-01-03'::date, 'active'),
       (4, gv1, ga, '2999-01-01'::date, 'active'),
       (5, gv2, ga, '2000-01-01'::date, 'active'),
       (6, gv2, ga, '2000-01-01'::date, 'completed'),
       (7, gv1, ga, '2000-01-03'::date, 'reset'),
       (8, gv3, gb, '2000-01-03'::date, 'active'),
       (9, gv4, gc, today - 2, 'active'),
       (10, gv4, gc, today - 1, 'active'),
       (11, gv4, gc, today, 'active'),
       (12, gv4, gc, today + 1, 'active')
     ) as t(n, ver, prog, start, st);

  -- the journey attempts: (attempt, enrolment, version, day, course version,
  -- status, score, minutes ago); a completed row is completed one minute
  -- after its start
  perform pg_temp.p109_put('course_attempts', jsonb_build_object(
            'id', pg_temp.id_0109('0001097200' || lpad(t.a::text, 2, '0')),
            'course_version_id', t.cv, 'user_id', pg_temp.y_0109(t.e), 'organization_id', os,
            'context_kind', 'journey', 'journey_enrollment_id', pg_temp.je_0109(t.e), 'journey_day', t.day,
            'journey_day_id', d[t.day], 'journey_version_id', t.ver,
            'status', t.st,
            'completion_status', case when t.st = 'in_progress' then 'in_progress' else 'completed' end,
            'success_status', case t.st when 'passed' then 'passed' when 'failed' then 'failed' else 'unknown' end,
            'score', t.score, 'started_at', now() - make_interval(mins => t.ago),
            'completed_at', case when t.st <> 'in_progress' then now() - make_interval(mins => t.ago - 1) end,
            'is_revision', false, 'is_preview', false))
     from (values
       (1, 1, gv1, 1, sv1, 'passed', 0.8, 600),
       (2, 1, gv1, 2, sv2, 'completed', 0.6, 500),
       (3, 1, gv1, 4, sv1, 'failed', 0.3, 400),
       (4, 2, gv1, 1, sv1, 'failed', 0.2, 600),
       (5, 3, gv1, 1, sv1, 'failed', 0.2, 600),
       (6, 3, gv1, 1, sv1, 'in_progress', null, 60),
       (7, 5, gv2, 1, sv1, 'passed', 1.0, 600),
       (8, 5, gv2, 5, sv2, 'completed', 0.4, 500),
       (9, 6, gv2, 1, sv1, 'passed', 0.9, 600),
       (10, 6, gv2, 4, sv1, 'passed', 0.5, 500),
       (11, 7, gv1, 1, sv1, 'passed', 0.9, 600)
     ) as t(a, e, ver, day, cv, st, score, ago);

  -- the grants: Y2's approved and unused, Y3's approved and used by the open
  -- retake, each of its learner's d1 context
  perform pg_temp.p109_put('attempt_requests', jsonb_build_object(
            'id', pg_temp.id_0109('0001097400' || lpad(t.n::text, 2, '0')), 'organization_id', os, 'course_id', sc1,
            'user_id', pg_temp.y_0109(t.e), 'status', 'approved', 'context_kind', 'journey',
            'journey_enrollment_id', pg_temp.je_0109(t.e), 'journey_day', 1, 'journey_day_id', d[1],
            'decided_at', now() - interval '3 hours', 'used_at', t.used_at, 'used_attempt_id', t.used))
     from (values
       (1, 2, null::timestamptz, null::uuid),
       (2, 3, now() - interval '1 hour', pg_temp.id_0109('000109720006'))
     ) as t(n, e, used_at, used);

  -- the credits: (credit, enrolment, day, attempt, kind, late)
  perform pg_temp.p109_put('journey_day_progress', jsonb_build_object(
            'id', pg_temp.id_0109('0001097300' || lpad(t.n::text, 2, '0')), 'enrollment_id', pg_temp.je_0109(t.e),
            'organization_id', os, 'user_id', pg_temp.y_0109(t.e), 'day_number', t.day, 'day_id', d[t.day],
            'course_id', case when t.day in (1, 4) then sc1 else sc2 end,
            'attempt_id', case when t.a is null then null else pg_temp.id_0109('0001097200' || lpad(t.a::text, 2, '0')) end,
            'credit_kind', t.kind, 'late', t.late, 'completed_at', now() - interval '1 day'))
     from (values
       (1, 1, 1, 1, 'attempt', false),
       (2, 1, 2, 2, 'attempt', true),
       (3, 5, 1, 7, 'attempt', false),
       (4, 5, 5, 8, 'attempt', false),
       (5, 6, 1, 9, 'attempt', false),
       (6, 6, 2, null, 'legacy_cross_context', false),
       (7, 6, 4, 10, 'attempt', false),
       (8, 7, 1, 11, 'attempt', false)
     ) as t(n, e, day, a, kind, late);
end
$$;

-- The view, the matview, the funnel, the overdue arm, and the rules over
-- every row
do $$
declare
  bad   text[] := '{}';
  got   text;
  ctl   text;
  r     record;
  n     bigint;
  m     bigint;
  os    constant uuid := pg_temp.id_0109('000109600001');
  ga    constant uuid := pg_temp.id_0109('000109680001');
  gb    constant uuid := pg_temp.id_0109('000109680002');
  org   constant uuid := '00000000-0000-0000-0000-00000000000a';
  today constant date := (now() at time zone 'UTC')::date;
begin
  -- the view in OS, row by row (blocked: a failed open day; not blocked:
  -- an unused grant, a live granted retake; a late day; the mean score; a
  -- rest day; progress mode; a future start; Sundays counted or skipped; the
  -- deadline day itself not overdue)
  for r in
    select * from (values
      (1, '710001 failed t=5 r=4 c=2 a=5 cur=4 next=4 un=t open=4 pend=2 beh=1 rem=2 pct=50 fin=f blk=t late=1 score=0.7000 dl=2000-01-05 od=t'),
      (2, '710002 in_progress t=5 r=4 c=0 a=5 cur=1 next=1 un=t open=1 pend=4 beh=3 rem=4 pct=0 fin=f blk=f late=0 score=- dl=2000-01-05 od=t'),
      (3, '710003 in_progress t=5 r=4 c=0 a=5 cur=1 next=1 un=t open=1 pend=4 beh=3 rem=4 pct=0 fin=f blk=f late=0 score=- dl=2000-01-05 od=t'),
      (4, '710004 not_started t=5 r=4 c=0 a=0 cur=1 next=1 un=f open=0 pend=0 beh=0 rem=4 pct=0 fin=f blk=f late=0 score=- dl=2999-01-03 od=f'),
      (5, '710005 in_progress t=5 r=3 c=1 a=5 cur=2 next=2 un=t open=2 pend=0 beh=0 rem=2 pct=33 fin=f blk=f late=0 score=1.0000 dl=2000-01-03 od=t'),
      (6, '710006 completed t=5 r=3 c=3 a=5 cur=5 next=- un=f open=0 pend=0 beh=0 rem=0 pct=100 fin=t blk=f late=0 score=0.7000 dl=2000-01-03 od=f'),
      (7, 'none'),
      (8, '710008 not_started t=1 r=0 c=0 a=1 cur=1 next=- un=f open=0 pend=0 beh=0 rem=0 pct=0 fin=f blk=f late=0 score=- dl=- od=f'),
      (9, '710009 not_started t=5 r=5 c=0 a=3 cur=1 next=1 un=t open=1 pend=3 beh=2 rem=5 pct=0 fin=f blk=f late=0 score=- dl=today-1 od=t'),
      (10, '710010 not_started t=5 r=5 c=0 a=2 cur=1 next=1 un=t open=1 pend=2 beh=1 rem=5 pct=0 fin=f blk=f late=0 score=- dl=today+0 od=f'),
      (11, '710011 not_started t=5 r=5 c=0 a=1 cur=1 next=1 un=t open=1 pend=1 beh=0 rem=5 pct=0 fin=f blk=f late=0 score=- dl=today+1 od=f'),
      (12, '710012 not_started t=5 r=5 c=0 a=0 cur=1 next=1 un=f open=0 pend=0 beh=0 rem=5 pct=0 fin=f blk=f late=0 score=- dl=today+2 od=f')
    ) as t(e, want)
  loop
    got := pg_temp.jpr_0109(pg_temp.je_0109(r.e));
    if got is distinct from r.want then
      bad := bad || format('enrolment %s reads %s (expected %s)', r.e, got, r.want);
    end if;
  end loop;
  select count(*) into n from public.v_journey_progress where organization_id = os;
  if n <> 11 then
    bad := bad || format('the view holds %s rows in OS (expected 11)', n);
  end if;
  if (select deadline_at from public.v_journey_progress where enrollment_id = pg_temp.je_0109(1))
     is distinct from '2000-01-06 00:00:00+00'::timestamptz then
    bad := bad || 'enrolment 1: deadline_at is not the end of 2000-01-05 in UTC'::text;
  end if;
  -- started_at is the earliest journey attempt that is not abandoned
  if (select started_at from public.v_journey_progress where enrollment_id = pg_temp.je_0109(3))
     is distinct from (select started_at from public.course_attempts where id = pg_temp.id_0109('000109720005')) then
    bad := bad || 'enrolment 3: started_at is not its earliest journey attempt''s'::text;
  end if;
  -- the reset enrolment answers one row from the function
  if (select count(*) from public.journey_enrollment_state(pg_temp.je_0109(7))) <> 1 then
    bad := bad || 'enrolment 7 (reset): the function answers no row'::text;
  end if;

  -- the two matviews, after a plain and a concurrent refresh; the first holds
  -- the view's rows, every column
  refresh materialized view public.mv_journey_progress;
  refresh materialized view concurrently public.mv_journey_progress;
  select count(*) into n
    from ((select * from public.mv_journey_progress except all select * from public.v_journey_progress)
          union all (select * from public.v_journey_progress except all select * from public.mv_journey_progress)) x;
  if n <> 0 or not exists (select 1 from public.mv_journey_progress) then
    bad := bad || format('%s row(s) differ between mv_journey_progress and the view, or it is empty', n);
  end if;
  refresh materialized view public.mv_journey_enrollment_status;
  refresh materialized view concurrently public.mv_journey_enrollment_status;
  select string_agg(format('%s/%s %s/%s/%s/%s/%s/%s/%s/%s/%s/%s', right(x.program_id::text, 6), right(x.version_id::text, 6),
                           x.total_enrolled, x.not_started, x.in_progress, x.completed, x.failed, x.overdue, x.behind,
                           x.late_days, x.legacy_credits, coalesce(x.average_score::text, '-')),
                    '; ' order by x.program_id, x.version_id)
    into got
    from public.mv_journey_enrollment_status x where x.organization_id = os;
  if got is distinct from '680001/700001 4/1/2/0/1/3/3/1/0/0.7000; 680001/700002 2/0/1/1/0/1/0/0/1/0.8500; '
                          || '680002/700003 1/1/0/0/0/0/0/0/0/-; 680003/700004 4/4/0/0/0/1/2/0/0/-' then
    bad := bad || format('the matview reads %s in OS', coalesce(got, 'no row'));
  end if;
  if exists (select 1 from public.mv_journey_enrollment_status x
              where x.not_started + x.in_progress + x.completed + x.failed <> x.total_enrolled) then
    bad := bad || 'a matview row''s four status counts do not sum to total_enrolled'::text;
  end if;
  select coalesce(sum(total_enrolled), 0) into n from public.mv_journey_enrollment_status;
  select count(*) into m from public.v_journey_progress;
  if n <> m then
    bad := bad || format('the matview counts %s enrolments, the view holds %s rows', n, m);
  end if;

  -- the funnel; the control, 0059's body written inline with no guard,
  -- counts by the credit's day number and reads the reset enrolment
  got := concat_ws(' | ', pg_temp.jfn_0109(ga, os), pg_temp.jfn_0109(gb, os), pg_temp.jfn_0109(ga, org),
                   pg_temp.jfn_0109(gen_random_uuid(), os));
  if got is distinct from '1:3/0 2:2/1 4:1/0 -:1/0 | -:0/0 | none | none' then
    bad := bad || format('the funnel reads %s (expected 1:3/0 2:2/1 4:1/0 -:1/0 | -:0/0 | none | none)', got);
  end if;
  select string_agg(format('%s:%s', x.day_number, x.learners), ' ' order by x.day_number) into got
    from (select p.day_number, count(distinct p.user_id)::int as learners
            from public.journey_day_progress p
            join public.journey_enrollments e on e.id = p.enrollment_id
           where e.program_id = ga
           group by p.day_number) x;
  if got is distinct from '1:4 2:2 4:1 5:1' then
    bad := bad || format('control: 0059''s body reads %s for GA (expected 1:4 2:2 4:1 5:1)', coalesce(got, 'none'));
  end if;

  -- the overdue count's journey arm agrees with the view, enrolment by
  -- enrolment (enrolment, learner, due instant), both ways, over every
  -- organisation
  n := 0;
  for r in select o.id, o.slug from public.organizations o loop
    select string_agg(format('%s %s %s %s', x.side, right(x.enrollment_id::text, 12), right(x.user_id::text, 12), x.due_at),
                      '; ' order by x.side, x.enrollment_id)
      into got
      from ((select 'arm only' as side, a.enrollment_id, a.user_id, a.due_at from pg_temp.arm_0109(r.id) a
             except
             select 'arm only', v.enrollment_id, v.user_id, v.deadline_at
               from public.v_journey_progress v where v.organization_id = r.id and v.overdue)
            union all
            (select 'view only', v.enrollment_id, v.user_id, v.deadline_at
               from public.v_journey_progress v where v.organization_id = r.id and v.overdue
             except
             select 'view only', a.enrollment_id, a.user_id, a.due_at from pg_temp.arm_0109(r.id) a)) x;
    if got is not null then
      bad := bad || format('%s: the arm and the view differ: %s', r.slug, got);
    end if;
    n := n + (select count(*) from pg_temp.arm_0109(r.id));
  end loop;
  select string_agg(right(v.enrollment_id::text, 12), ' ' order by v.enrollment_id) into got
    from public.v_journey_progress v where v.overdue;
  if n <> 10 or got is distinct from '000109400008 000109400009 000109400010 000109400011 000109400012 '
                                     || '000109710001 000109710002 000109710003 000109710005 000109710009' then
    bad := bad || format('the arm counts %s overdue enrolments and the view %s (expected the ten)', n, coalesce(got, 'none'));
  end if;
  bad := bad || array_remove(array[
    pg_temp.att_0109k('OS', os, 5, today::timestamp at time zone 'UTC')], null);
  -- control: the view's rows whose status is not completed (in place of
  -- overdue) differ from the arm
  if not exists (select v.enrollment_id, v.user_id, v.deadline_at
                   from public.v_journey_progress v where v.organization_id = os and v.status <> 'completed'
                 except
                 select a.enrollment_id, a.user_id, a.due_at from pg_temp.arm_0109(os) a) then
    bad := bad || 'control: the rows not completed agree with the arm'::text;
  end if;
  -- an active enrolment of a paused program is counted by both (undone)
  begin
    update public.journey_programs set is_active = false where id = ga;
    if not exists (select 1 from pg_temp.arm_0109(os) a where a.enrollment_id = pg_temp.je_0109(1))
       or not exists (select 1 from public.v_journey_progress v where v.enrollment_id = pg_temp.je_0109(1) and v.overdue) then
      ctl := 'enrolment 1 of the paused program GA is not counted by both';
    end if;
    raise exception using errcode = 'R0109', message = 'assert-0109: undo';
  exception when sqlstate 'R0109' then
    null;
  end;
  if ctl is not null then
    bad := bad || ctl;
  end if;
  if not (select is_active from public.journey_programs where id = ga) then
    bad := bad || 'the pause of GA was not undone'::text;
  end if;

  -- over every row of the view
  for r in select * from public.v_journey_progress v loop
    if r.status not in ('not_started', 'in_progress', 'completed', 'failed')
       or r.credited_days > r.required_days
       or r.pending_days > r.required_days - r.credited_days
       or r.behind_days not in (0, r.pending_days - 1)
       or (r.finished and r.next_day is not null)
       or (r.overdue and (r.enrollment_status <> 'active' or r.deadline_date is null)) then
      bad := bad || format('row %s breaks a rule: %s', right(r.enrollment_id::text, 12), to_jsonb(r));
    end if;
  end loop;
  select count(*) into n
    from public.v_journey_progress v
   where not exists (
     select 1 from public.journey_enrollment_state(v.enrollment_id) s
      where (s.enrollment_id, s.status, s.started_at, s.days_total, s.required_days, s.credited_days, s.allowed_day,
             s.current_day, s.next_day, s.next_day_id, s.today_unlocked, s.openable_day, s.pending_days, s.behind_days,
             s.days_remaining, s.pct, s.finished, s.resumable_day_ids, s.blocked_failed, s.late_days, s.journey_score,
             s.deadline_date, s.deadline_at, s.overdue)
            is not distinct from
            (v.enrollment_id, v.status, v.started_at, v.days_total, v.required_days, v.credited_days, v.allowed_day,
             v.current_day, v.next_day, v.next_day_id, v.today_unlocked, v.openable_day, v.pending_days, v.behind_days,
             v.days_remaining, v.pct, v.finished, v.resumable_day_ids, v.blocked_failed, v.late_days, v.journey_score,
             v.deadline_date, v.deadline_at, v.overdue));
  if n <> 0 then
    bad := bad || format('%s row(s) of the view differ from the function''s answer for the enrolment', n);
  end if;
  if exists (select 1 from public.journey_enrollment_state(gen_random_uuid())) then
    bad := bad || 'the function answers a row for a random uuid'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (11) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (12) parity: journey_enrollment_state against its TypeScript twin
-- ---------------------------------------------------------------------------
-- The cases of fixtures/parity-journey.cases.json (ADR 0024 steps 45, 62 and
-- 63), loaded by the scenario's cases step, run through
-- journey_enrollment_state in the form of (5): the world once, each case in a
-- subtransaction undone after it. Per case, the function's one row for the
-- call's enrolment is compared with expect's required_days, credited_days,
-- next_day, next_day_id, finished and resumable_day_ids, and with every field
-- of the case's state, the twin's computeJourneyState
-- (tests/unit/context-parity.test.ts (c) compares the same state with the
-- twin); then the row agrees with journey_credit_state on those columns, and
-- credited_days equals journey_reminder_counts' done. A control case with
-- state.pct and state.behind_days changed must report exactly those two
-- fields. 17 cases (pinned), and nothing left behind.

-- The SQL answer of one journey case
create function pg_temp.p109_jread(c jsonb) returns setof text language plpgsql as $$
declare
  v_id uuid := (c #>> '{call,enrollment_id}')::uuid;
  s    record;
  k    record;
  n    int;
  v_done int;
begin
  select count(*) into n from public.journey_enrollment_state(v_id);
  if n <> 1 then
    return next format('journey_enrollment_state answers %s rows for the enrolment (expected 1)', n);
    return;
  end if;
  select * into s from public.journey_enrollment_state(v_id);
  return query select * from pg_temp.p109_diff('expect',
    (select jsonb_object_agg(x.key, x.value) from jsonb_each(c -> 'expect') as x
      where x.key in ('required_days', 'credited_days', 'next_day', 'next_day_id', 'finished', 'resumable_day_ids')),
    jsonb_build_object('required_days', s.required_days, 'credited_days', s.credited_days, 'next_day', s.next_day,
                       'next_day_id', s.next_day_id, 'finished', s.finished, 'resumable_day_ids', to_jsonb(s.resumable_day_ids)));
  return query select * from pg_temp.p109_diff('state', c -> 'state', jsonb_build_object(
    'days_total', s.days_total, 'allowed_day', s.allowed_day, 'current_day', s.current_day,
    'today_unlocked', s.today_unlocked, 'openable_day', s.openable_day, 'pending_days', s.pending_days,
    'behind_days', s.behind_days, 'days_remaining', s.days_remaining, 'pct', s.pct,
    'blocked_failed', s.blocked_failed));
  select * into k from public.journey_credit_state(array[v_id]);
  if (s.required_days, s.credited_days, s.next_day, s.next_day_id, s.resumable_day_ids)
     is distinct from (k.required_days, k.credited_days, k.next_day, k.next_day_id, k.resumable_day_ids)
     or s.finished is distinct from (k.required_days > 0 and k.next_day is null) then
    return next 'the row differs from journey_credit_state''s';
  end if;
  select r.done into v_done from public.journey_reminder_counts(array[v_id]) r;
  if v_done is distinct from s.credited_days then
    return next format('credited_days %s differs from journey_reminder_counts'' done %s', s.credited_days, v_done);
  end if;
end
$$;

-- One journey case in a subtransaction undone after it
create function pg_temp.p109_jcase(c jsonb) returns text[] language plpgsql as $$
declare
  bad text[] := '{}';
begin
  begin
    perform pg_temp.p109_load(c -> 'given');
    bad := array(select * from pg_temp.p109_jread(c));
    raise exception using errcode = 'R0109', message = 'assert-0109: undo';
  exception when others then
    if sqlstate <> 'R0109' then
      bad := bad || format('error %s: %s', sqlstate, sqlerrm);
    end if;
  end;
  return bad;
end
$$;

do $$
declare
  d        jsonb;
  c        jsonb;
  res      jsonb := '[]'::jsonb;
  ctl      text[];
  failed   text;
  n_ran    int;
  n_file   int;
  n_before bigint;
begin
  if to_regclass('pg_temp.parity_cases') is null
     or not exists (select 1 from pg_temp.parity_cases where pair = 'journey') then
    raise exception 'assert-0109: (12) the journey parity cases are not loaded (the cases step comes before this file)';
  end if;
  select doc into d from pg_temp.parity_cases where pair = 'journey';
  -- the database's clock is at or after the file's: every case's state is
  -- the same at both (context-parity.test.ts's clock guard)
  if now() < (d ->> 'now')::timestamptz then
    raise exception 'assert-0109: (12) now() % is before the file''s now %', now(), d ->> 'now';
  end if;
  select count(*) into n_before from public.journey_enrollments;
  begin
    perform pg_temp.p109_load(d -> 'world');
    for c in select x from jsonb_array_elements(d -> 'cases') as x where x -> 'sides' ? 'sql' loop
      res := res || jsonb_build_array(jsonb_build_object('name', c ->> 'name', 'bad', to_jsonb(pg_temp.p109_jcase(c))));
    end loop;
    -- the control: the first case with state.pct and state.behind_days
    -- changed reports exactly those two fields (p109_diff walks the keys in
    -- sorted order, so behind_days comes before pct)
    select x into c from jsonb_array_elements(d -> 'cases') as x where x -> 'sides' ? 'sql' limit 1;
    ctl := pg_temp.p109_jcase(jsonb_set(jsonb_set(c, '{state,pct}', to_jsonb((c #>> '{state,pct}')::int + 1)),
                                        '{state,behind_days}', to_jsonb((c #>> '{state,behind_days}')::int + 1)));
    if not (cardinality(ctl) = 2 and ctl[1] ~ '^state\.behind_days: ' and ctl[2] ~ '^state\.pct: ') then
      res := res || jsonb_build_array(jsonb_build_object('name', '(the control)',
        'bad', jsonb_build_array('the changed case reported ' || coalesce(nullif(array_to_string(ctl, ' | '), ''), 'nothing'))));
    end if;
    raise exception using errcode = 'R0109', message = 'assert-0109: undo';
  exception when others then
    if sqlstate <> 'R0109' then
      res := res || jsonb_build_array(jsonb_build_object('name', '(the world)',
                                                         'bad', jsonb_build_array(format('error %s: %s', sqlstate, sqlerrm))));
    end if;
  end;
  select string_agg(format('%s: %s', x ->> 'name',
                           (select string_agg(b, ' | ') from jsonb_array_elements_text(x -> 'bad') as b)),
                    '; ' order by x ->> 'name')
    into failed
    from jsonb_array_elements(res) as x
   where jsonb_array_length(x -> 'bad') > 0;
  if failed is not null then
    raise exception 'assert-0109: (12) %', failed;
  end if;
  -- every case the file gives the SQL side ran, once; pinned (H1)
  select count(*) into n_ran from jsonb_array_elements(res) as x where left(x ->> 'name', 1) <> '(';
  select count(*) into n_file from jsonb_array_elements(d -> 'cases') as x where x -> 'sides' ? 'sql';
  if n_ran <> n_file or n_ran <> 17 then
    raise exception 'assert-0109: (12) % cases ran on the SQL side; the file gives % (pinned: 17, parity-cases.mjs BOTH_SIDED.journey)',
      n_ran, n_file;
  end if;
  -- nothing left behind
  if (select count(*) from public.journey_enrollments) <> n_before then
    raise exception 'assert-0109: (12) the parity rows were not all undone';
  end if;
  raise notice 'assert-0109: (12) parity, the SQL side: % journey cases agree', n_ran;
end
$$;

-- ---------------------------------------------------------------------------
-- (13) the Overview objects on fixtures (steps 21, 49 and 52)
-- ---------------------------------------------------------------------------
-- v_product_enrollments, mv_product_dashboard, mv_product_dashboard_agg,
-- overview_unique_learners, product_metrics_daily and
-- snapshot_product_metrics, on two fixture organisations, on OI, OP and OS
-- of (9) and (11), and over every organisation. OV = ...000109900001 with
-- learners Z1 to Z9 (...0001099101nn, Z8 inactive, Z9 removed after the
-- fixtures), courses C1 (a pass required), C2 (none), C4 and, later, C3, and paths P1 (C1, C2), P2 (C1) and P0
-- (no step). OE = ...000109900002 has no member and no course.
--   Individual, C1: Z1 passed; Z2 failed; Z3 failed, then the retake a grant
--     names, open; Z4 open, due in the future; Z5 no row, no due date;
--     Z9 passed
--   Individual, C4: Z9 only, no row: a course whose learners all left
--   Individual, C2: Z2 failed (no pass required: done); Z8 no row
--   P1: Z1 both passed, a stored completion; Z2 C1 failed; Z6 as Z1, then
--     the C1 retake a grant names, open; Z7 C1 open, no due date
--   P2: Z1 no row, due in the future; Z9 no row, overdue. P0: Z5
-- OS gains a second enrolment of Y6 on program GA (its first is completed),
-- so one learner holds two enrolments of one program, and one course
-- assignment of Y1; and Z1, an active member of OV and none of OS, holds an
-- enrolment on GB there. Every count is of active members' enrolments;
-- not_active holds the rest; unique_learners counts a learner once within its
-- row and is not the sum of other rows.

-- The aggregate's rows of one organisation: kind/instance ('-' for the zero
-- uuid) enrolled not_started/in_progress/completed/failed, overdue, behind,
-- unique learners and the enrolments of people who are not active members
create function pg_temp.ovw_0109(p_org uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s/%s %s %s/%s/%s/%s od=%s bh=%s ul=%s na=%s', a.product_kind,
                                    case when a.instance_id = '00000000-0000-0000-0000-000000000000' then '-'
                                         else right(a.instance_id::text, 6) end,
                                    a.enrolled, a.not_started, a.in_progress, a.completed, a.failed, a.overdue,
                                    a.behind, a.unique_learners, a.not_active),
                             '; ' order by a.product_kind, a.instance_id), 'none')
    from public.mv_product_dashboard_agg a
   where a.organization_id = p_org
$$;

-- The dashboard's rows of one organisation
create function pg_temp.ovd_0109(p_org uuid) returns text language sql stable as $$
  select coalesce(string_agg(format('%s/%s/%s %s od=%s bh=%s due=%s st=%s co=%s me=%s', d.product_kind,
                                    right(d.instance_id::text, 6), right(d.user_id::text, 6), d.status,
                                    d.overdue::text, d.behind::text,
                                    coalesce(to_char(d.due_at at time zone 'UTC', 'YYYY-MM-DD'), '-'),
                                    (d.started_at is not null)::text, (d.completed_at is not null)::text, d.member_active::text),
                             '; ' order by d.product_kind, d.instance_id, d.user_id, d.enrollment_id), 'none')
    from public.mv_product_dashboard d
   where d.organization_id = p_org
$$;

-- One attempt row of OV, in the form of (6)'s att_0109p; p_grant (null for
-- none) adds the approved grant this attempt used
create function pg_temp.att_0109z(p_n int, p_course int, p_user int, p_path uuid, p_kind text, p_minutes int,
                                  p_score numeric, p_grant int default null) returns void
language plpgsql as $$
declare
  v_id   uuid := pg_temp.id_0109('0001099500' || lpad(p_n::text, 2, '0'));
  v_user uuid := pg_temp.id_0109('0001099101' || lpad(p_user::text, 2, '0'));
  v_org  uuid := pg_temp.id_0109('000109900001');
  v_st   timestamptz := now() - make_interval(mins => p_minutes);
  v_done boolean := p_kind in ('passed', 'failed');
begin
  insert into public.course_attempts (id, course_version_id, user_id, organization_id, status, completion_status,
                                      success_status, score, started_at, completed_at, context_kind, is_preview,
                                      learning_path_id, launch_mode)
  values (v_id, pg_temp.id_0109('0001099220' || lpad(p_course::text, 2, '0')), v_user, v_org, p_kind,
          case when v_done then 'completed' else 'in_progress' end,
          case when v_done then p_kind else 'unknown' end,
          p_score, v_st, case when v_done then v_st + interval '1 minute' end,
          case when p_path is null then 'individual' else 'path' end, false, p_path, 'Normal');
  if p_grant is not null then
    insert into public.attempt_requests (id, organization_id, course_id, user_id, status, decided_at, used_at,
                                         used_attempt_id)
    values (pg_temp.id_0109('0001099600' || lpad(p_grant::text, 2, '0')), v_org,
            pg_temp.id_0109('0001099200' || lpad(p_course::text, 2, '0')), v_user, 'approved',
            now() - interval '6 hours', now() - interval '5 hours', v_id);
  end if;
end
$$;

-- The opening check, by counts only: the database is as this section expects
do $$
declare
  bad text[] := '{}';
  got text;
  r   record;
  oi  constant uuid := pg_temp.id_0109('000109300001');
  op  constant uuid := pg_temp.id_0109('000109300002');
  os  constant uuid := pg_temp.id_0109('000109600001');
begin
  if exists (select 1 from public.product_metrics_daily) then
    bad := bad || 'product_metrics_daily holds a row'::text;
  end if;
  if exists (select 1 from public.organizations where id::text like '00000000-0000-0000-0000-0001099%') then
    bad := bad || 'an organisation of this section exists already'::text;
  end if;
  for r in
    select * from (values
      ('OI', oi, '8 rows 8/0/0/0 overdue 6', 'no row', 'no row'),
      ('OP', op, 'no row', '6 rows 5/0/1/0 overdue 4', 'no row'),
      ('OS', os, 'no row', 'no row', '11 rows 6/3/1/1 overdue 5')
    ) as t(what, org, individual, path, journey)
  loop
    select string_agg(k.kind || ' ' || coalesce(x.got, 'no row'), ', ' order by k.kind) into got
      from (values ('individual'), ('path'), ('journey')) as k(kind)
      left join (
        select s.kind, format('%s rows %s/%s/%s/%s overdue %s', count(*),
                              count(*) filter (where s.status = 'not_started'),
                              count(*) filter (where s.status = 'in_progress'),
                              count(*) filter (where s.status = 'completed'),
                              count(*) filter (where s.status = 'failed'), count(*) filter (where s.overdue)) as got
          from (select 'individual' as kind, v.status, v.overdue
                  from public.v_individual_enrollment_status v where v.organization_id = r.org
                union all
                select 'path', v.status, v.overdue from public.v_path_progress v where v.organization_id = r.org
                union all
                select 'journey', v.status, v.overdue
                  from public.v_journey_progress v where v.organization_id = r.org) s
         group by s.kind) x on x.kind = k.kind;
    if got is distinct from format('individual %s, journey %s, path %s', r.individual, r.journey, r.path) then
      bad := bad || format('%s reads %s', r.what, got);
    end if;
  end loop;
  if exists (select 1 from public.course_assignments where organization_id in (op, os))
     or exists (select 1 from public.learning_path_assignments where organization_id in (oi, os))
     or exists (select 1 from public.journey_enrollments where organization_id in (oi, op)) then
    bad := bad || 'OI, OP or OS holds an enrolment of another product'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (13) the database is not as this section expects: %', array_to_string(bad, '; ');
  end if;
end
$$;

-- The fixtures. Members first (the auto-enrol trigger fires on a new member)
do $$
declare
  ov constant uuid := pg_temp.id_0109('000109900001');
  oe constant uuid := pg_temp.id_0109('000109900002');
  os constant uuid := pg_temp.id_0109('000109600001');
  c1 constant uuid := pg_temp.id_0109('000109920001');
  c2 constant uuid := pg_temp.id_0109('000109920002');
  c4 constant uuid := pg_temp.id_0109('000109920004');
  p1 constant uuid := pg_temp.id_0109('000109930001');
  p2 constant uuid := pg_temp.id_0109('000109930002');
  p0 constant uuid := pg_temp.id_0109('000109930003');
  i  int;
begin
  insert into public.organizations (id, name, slug) values
    (ov, 'OV (0109)', 'ov-0109'), (oe, 'OE (0109)', 'oe-0109');
  for i in 1..9 loop
    -- a synthetic login name, not an address (profiles.email is not null)
    insert into auth.users (id, email)
    values (pg_temp.id_0109('0001099101' || lpad(i::text, 2, '0')), format('learner-z%s-0109', i));
    insert into public.organization_members (organization_id, user_id, role, status)
    values (ov, pg_temp.id_0109('0001099101' || lpad(i::text, 2, '0')), 'user',
            case when i = 8 then 'inactive' else 'active' end);
  end loop;
  insert into public.courses (id, organization_id, title, slug, pass_required) values
    (c1, ov, 'C1 (0109)', 'ov-c1-0109', true),
    (c2, ov, 'C2 (0109)', 'ov-c2-0109', false),
    (c4, ov, 'C4 (0109)', 'ov-c4-0109', false);
  insert into public.course_packages (id, course_id, language, is_active) values
    (pg_temp.id_0109('000109921001'), c1, null, true),
    (pg_temp.id_0109('000109921002'), c2, null, true);
  insert into public.course_versions (id, course_id, package_id, version_number, manifest_type, launch_url,
                                      storage_prefix, manifest_data) values
    (pg_temp.id_0109('000109922001'), c1, pg_temp.id_0109('000109921001'), 1, 'scorm12',
     'index.html', 'courses/ov-c1-0109/v1/', '{"title":"C1 (0109)"}'),
    (pg_temp.id_0109('000109922002'), c2, pg_temp.id_0109('000109921002'), 1, 'scorm12',
     'index.html', 'courses/ov-c2-0109/v1/', '{"title":"C2 (0109)"}');
  insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, due_at)
  select pg_temp.id_0109('0001099400' || lpad(t.n::text, 2, '0')), t.c, ov, 'user',
         pg_temp.id_0109('0001099101' || lpad(t.z::text, 2, '0')), t.due::timestamptz
    from (values
      (1, c1, 1, '2000-01-01 00:00:00+00'),
      (2, c1, 2, '2000-01-01 00:00:00+00'),
      (3, c1, 3, '2000-01-01 00:00:00+00'),
      (4, c1, 4, '2999-01-01 00:00:00+00'),
      (5, c1, 5, null),
      (6, c2, 2, '2000-01-01 00:00:00+00'),
      (7, c2, 8, '2000-01-01 00:00:00+00'),
      (8, c1, 9, '2000-01-01 00:00:00+00'),
      (10, c4, 9, null)
    ) as t(n, c, z, due);
  insert into public.learning_paths (id, organization_id, name, slug, is_active, visibility) values
    (p1, ov, 'P1 (0109)', 'ov-p1-0109', true, 'private'),
    (p2, ov, 'P2 (0109)', 'ov-p2-0109', true, 'private'),
    (p0, ov, 'P0 (0109)', 'ov-p0-0109', true, 'private');
  insert into public.learning_path_courses (path_id, course_id, step_number) values
    (p1, c1, 1), (p1, c2, 2), (p2, c1, 1);
  insert into public.learning_path_assignments (id, path_id, organization_id, assignee_type, user_id, due_at)
  select pg_temp.id_0109('0001099410' || lpad(t.n::text, 2, '0')), t.p, ov, 'user',
         pg_temp.id_0109('0001099101' || lpad(t.z::text, 2, '0')), t.due::timestamptz
    from (values
      (1, p1, 1, '2000-01-01 00:00:00+00'),
      (2, p1, 2, '2000-01-01 00:00:00+00'),
      (3, p1, 6, '2000-01-01 00:00:00+00'),
      (4, p1, 7, null),
      (5, p2, 1, '2999-01-01 00:00:00+00'),
      (6, p0, 5, '2000-01-01 00:00:00+00'),
      (7, p2, 9, '2000-01-01 00:00:00+00')
    ) as t(n, p, z, due);

  -- the Individual attempts
  perform pg_temp.att_0109z(1, 1, 1, null, 'passed', 300, 0.9);
  perform pg_temp.att_0109z(2, 1, 2, null, 'failed', 300, 0.2);
  perform pg_temp.att_0109z(3, 1, 3, null, 'failed', 300, 0.2);
  perform pg_temp.att_0109z(4, 1, 3, null, 'in_progress', 60, null, 1);
  perform pg_temp.att_0109z(5, 1, 4, null, 'in_progress', 60, null);
  perform pg_temp.att_0109z(6, 2, 2, null, 'failed', 200, 0.2);
  perform pg_temp.att_0109z(14, 1, 9, null, 'passed', 300, 0.9);
  -- path P1's
  perform pg_temp.att_0109z(7, 1, 1, p1, 'passed', 300, 0.9);
  perform pg_temp.att_0109z(8, 2, 1, p1, 'passed', 200, 0.9);
  perform pg_temp.att_0109z(9, 1, 2, p1, 'failed', 300, 0.2);
  perform pg_temp.att_0109z(10, 1, 6, p1, 'passed', 300, 0.9);
  perform pg_temp.att_0109z(11, 2, 6, p1, 'passed', 200, 0.9);
  perform pg_temp.att_0109z(12, 1, 6, p1, 'in_progress', 60, null, 2);
  perform pg_temp.att_0109z(13, 1, 7, p1, 'in_progress', 60, null);
  insert into public.learning_path_completions (id, organization_id, path_id, user_id, completed_at) values
    (pg_temp.id_0109('000109970001'), ov, p1, pg_temp.id_0109('000109910101'), now() - interval '150 minutes'),
    (pg_temp.id_0109('000109970002'), ov, p1, pg_temp.id_0109('000109910106'), now() - interval '150 minutes');

  -- OS: Y6's second enrolment on GA, and Y1 assigned SC1
  perform pg_temp.p109_put('journey_enrollments', jsonb_build_object(
    'id', pg_temp.je_0109(13), 'program_id', pg_temp.id_0109('000109680001'),
    'version_id', pg_temp.id_0109('000109700001'), 'organization_id', os, 'user_id', pg_temp.y_0109(6),
    'start_date', '2999-01-01', 'status', 'active'));
  insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, due_at)
  values (pg_temp.id_0109('000109940011'), pg_temp.id_0109('000109620001'), os, 'user', pg_temp.y_0109(1), null);
  -- Z1, a member of OV only, enrolled on GB of OS
  perform pg_temp.p109_put('journey_enrollments', jsonb_build_object(
    'id', pg_temp.je_0109(14), 'program_id', pg_temp.id_0109('000109680002'),
    'version_id', pg_temp.id_0109('000109700003'), 'organization_id', os, 'user_id', pg_temp.id_0109('000109910101'),
    'start_date', '2999-01-01', 'status', 'active'));

  -- Z9 leaves: the membership row goes, the assignments and results stay
  delete from public.organization_members where organization_id = ov and user_id = pg_temp.id_0109('000109910109');
end
$$;

refresh materialized view public.mv_journey_progress;
refresh materialized view public.mv_product_dashboard;
refresh materialized view public.mv_product_dashboard_agg;
refresh materialized view public.mv_path_enrollment_status;
refresh materialized view public.mv_course_enrollment_status;
refresh materialized view public.mv_journey_enrollment_status;

-- The rows of the five organisations, exactly
do $$
declare
  bad text[] := '{}';
  got text;
  r   record;
  n   bigint;
  m   bigint;
  ov  constant uuid := pg_temp.id_0109('000109900001');
  oe  constant uuid := pg_temp.id_0109('000109900002');
  oi  constant uuid := pg_temp.id_0109('000109300001');
  op  constant uuid := pg_temp.id_0109('000109300002');
  os  constant uuid := pg_temp.id_0109('000109600001');
begin
  got := pg_temp.ovd_0109(ov);
  if got is distinct from concat_ws('; ',
       'individual/920001/910101 completed od=false bh=false due=2000-01-01 st=true co=true me=true',
       'individual/920001/910102 failed od=true bh=false due=2000-01-01 st=true co=false me=true',
       'individual/920001/910103 in_progress od=true bh=false due=2000-01-01 st=true co=false me=true',
       'individual/920001/910104 in_progress od=false bh=false due=2999-01-01 st=true co=false me=true',
       'individual/920001/910105 not_started od=false bh=false due=- st=false co=false me=true',
       'individual/920001/910109 completed od=false bh=false due=2000-01-01 st=true co=true me=false',
       'individual/920002/910102 failed od=false bh=false due=2000-01-01 st=true co=true me=true',
       'individual/920002/910108 not_started od=true bh=false due=2000-01-01 st=false co=false me=false',
       'individual/920004/910109 not_started od=false bh=false due=- st=false co=false me=false',
       'path/930001/910101 completed od=false bh=false due=2000-01-01 st=true co=true me=true',
       'path/930001/910102 failed od=true bh=false due=2000-01-01 st=true co=false me=true',
       'path/930001/910106 in_progress od=false bh=false due=2000-01-01 st=true co=true me=true',
       'path/930001/910107 in_progress od=false bh=false due=- st=true co=false me=true',
       'path/930002/910101 not_started od=false bh=false due=2999-01-01 st=false co=false me=true',
       'path/930002/910109 not_started od=true bh=false due=2000-01-01 st=false co=false me=false',
       'path/930003/910105 not_started od=true bh=false due=2000-01-01 st=false co=false me=true') then
    bad := bad || format('the dashboard reads %s in OV', got);
  end if;

  -- the aggregate. Left out of the counts, and in na: Z8 (inactive) and Z9
  -- (removed) in OV, U6 and V5 (inactive) in OI and OP, and Z1 in OS (a member
  -- of another organisation). Two controls must differ: OV with its learners
  -- summed over the products (10) in place of counted once (7), and OV with
  -- everyone counted, which is what the other answer to the question in the
  -- migration's header ("who the Overview counts") would give
  for r in
    select * from (values
      ('OV', ov, true, 'all/- 12 3/4/2/3 od=4 bh=0 ul=7 na=4; individual/- 6 1/2/1/2 od=2 bh=0 ul=5 na=3; '
         || 'individual/920001 5 1/2/1/1 od=2 bh=0 ul=5 na=1; individual/920002 1 0/0/0/1 od=0 bh=0 ul=1 na=1; '
         || 'individual/920004 0 0/0/0/0 od=0 bh=0 ul=0 na=1; journey/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0; '
         || 'path/- 6 2/2/1/1 od=2 bh=0 ul=5 na=1; path/930001 4 0/2/1/1 od=1 bh=0 ul=4 na=0; '
         || 'path/930002 1 1/0/0/0 od=0 bh=0 ul=1 na=1; path/930003 1 1/0/0/0 od=1 bh=0 ul=1 na=0'),
      ('OS', os, true, 'all/- 13 8/3/1/1 od=5 bh=5 ul=11 na=1; individual/- 1 1/0/0/0 od=0 bh=0 ul=1 na=0; '
         || 'individual/620001 1 1/0/0/0 od=0 bh=0 ul=1 na=0; journey/- 12 7/3/1/1 od=5 bh=5 ul=11 na=1; '
         || 'journey/680001 7 2/3/1/1 od=4 bh=3 ul=6 na=0; journey/680002 1 1/0/0/0 od=0 bh=0 ul=1 na=1; '
         || 'journey/680003 4 4/0/0/0 od=1 bh=2 ul=4 na=0; path/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0'),
      ('OI', oi, true, 'all/- 6 6/0/0/0 od=4 bh=0 ul=5 na=2; individual/- 6 6/0/0/0 od=4 bh=0 ul=5 na=2; '
         || 'individual/320001 4 4/0/0/0 od=2 bh=0 ul=4 na=1; individual/320002 2 2/0/0/0 od=2 bh=0 ul=2 na=1; '
         || 'journey/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0; path/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0'),
      ('OP', op, true, 'all/- 5 4/0/1/0 od=3 bh=0 ul=5 na=1; individual/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0; '
         || 'journey/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0; path/- 5 4/0/1/0 od=3 bh=0 ul=5 na=1; '
         || 'path/350001 4 3/0/1/0 od=2 bh=0 ul=4 na=1; path/350002 1 1/0/0/0 od=1 bh=0 ul=1 na=0'),
      ('OE', oe, true, 'all/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0; individual/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0; '
         || 'journey/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0; path/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0'),
      ('control: OV, learners summed', ov, false, 'all/- 12 3/4/2/3 od=4 bh=0 ul=10 na=4; individual/- 6 1/2/1/2 od=2 bh=0 ul=5 na=3; '
         || 'individual/920001 5 1/2/1/1 od=2 bh=0 ul=5 na=1; individual/920002 1 0/0/0/1 od=0 bh=0 ul=1 na=1; '
         || 'individual/920004 0 0/0/0/0 od=0 bh=0 ul=0 na=1; journey/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0; '
         || 'path/- 6 2/2/1/1 od=2 bh=0 ul=5 na=1; path/930001 4 0/2/1/1 od=1 bh=0 ul=4 na=0; '
         || 'path/930002 1 1/0/0/0 od=0 bh=0 ul=1 na=1; path/930003 1 1/0/0/0 od=1 bh=0 ul=1 na=0'),
      ('control: OV, everyone counted', ov, false, 'all/- 16 6/4/3/3 od=6 bh=0 ul=9 na=4; individual/- 9 3/2/2/2 od=3 bh=0 ul=7 na=3; '
         || 'individual/920001 6 1/2/2/1 od=2 bh=0 ul=6 na=1; individual/920002 2 1/0/0/1 od=1 bh=0 ul=2 na=1; '
         || 'individual/920004 1 1/0/0/0 od=0 bh=0 ul=1 na=1; journey/- 0 0/0/0/0 od=0 bh=0 ul=0 na=0; '
         || 'path/- 7 3/2/1/1 od=3 bh=0 ul=6 na=1; path/930001 4 0/2/1/1 od=1 bh=0 ul=4 na=0; '
         || 'path/930002 2 2/0/0/0 od=1 bh=0 ul=2 na=1; path/930003 1 1/0/0/0 od=1 bh=0 ul=1 na=0')
    ) as t(what, org, agrees, want)
  loop
    got := pg_temp.ovw_0109(r.org);
    if (got is not distinct from r.want) is distinct from r.agrees then
      bad := bad || format('%s: the aggregate reads %s', r.what, got);
    end if;
  end loop;

  -- the learners of an organisation, each once: OV's products sum to 10 and
  -- OS's to 12
  for r in
    select * from (values ('OV', ov, 7), ('OS', os, 11), ('OI', oi, 5), ('OP', op, 5), ('OE', oe, 0),
                          ('a random uuid', gen_random_uuid(), 0), ('null', null::uuid, 0)) as t(what, org, want)
  loop
    if public.overview_unique_learners(r.org) is distinct from r.want then
      bad := bad || format('%s: overview_unique_learners reads %s (expected %s)', r.what,
                           coalesce(public.overview_unique_learners(r.org)::text, 'null'), r.want);
    end if;
  end loop;
  for r in select * from (values ('OV', ov, 10), ('OS', os, 12)) as t(what, org, want) loop
    select sum(a.unique_learners) filter (where a.product_kind <> 'all'),
           sum(a.unique_learners) filter (where a.product_kind = 'all')
      into n, m
      from public.mv_product_dashboard_agg a
     where a.organization_id = r.org and a.instance_id = '00000000-0000-0000-0000-000000000000';
    if n is distinct from r.want or n is not distinct from m then
      bad := bad || format('control: %s''s learners sum to %s over the products (expected %s), its all row reads %s',
                           r.what, n, r.want, m);
    end if;
  end loop;

  -- the Overview's overdue counts active members' enrolments (4 in OI); the Attention
  -- Center counts active learners once (3)
  bad := bad || array_remove(array[pg_temp.att_0109k('OI', oi, 3, '2000-09-01 00:00:00+00')], null);

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (13) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- Over every organisation. The three views' rows, projected a second time by
-- hand, outside v_product_enrollments
create temporary table ovu_0109 as
select v.organization_id, 'individual' as product_kind, v.course_id as instance_id, v.user_id,
       '00000000-0000-0000-0000-000000000000'::uuid as enrollment_id, v.status, v.overdue, false as behind,
       v.due_at, v.started_at, v.completed_at,
       (v.organization_id, v.user_id) in (select om.organization_id, om.user_id from public.organization_members om
                                           where om.status = 'active') as member_active
  from public.v_individual_enrollment_status v
union all
select v.organization_id, 'path', v.path_id, v.user_id, '00000000-0000-0000-0000-000000000000'::uuid, v.status,
       v.overdue, false, v.due_at, v.started_at, v.completed_at,
       (v.organization_id, v.user_id) in (select om.organization_id, om.user_id from public.organization_members om
                                           where om.status = 'active')
  from public.v_path_progress v
union all
select v.organization_id, 'journey', v.program_id, v.user_id, v.enrollment_id, v.status, v.overdue,
       case when v.finished or v.enrollment_status <> 'active' then false else v.behind_days > 0 end,
       v.deadline_at, v.started_at, v.completed_at,
       (v.organization_id, v.user_id) in (select om.organization_id, om.user_id from public.organization_members om
                                           where om.status = 'active')
  from public.v_journey_progress v;

do $$
declare
  bad  text[] := '{}';
  n    bigint;
  zero constant uuid := '00000000-0000-0000-0000-000000000000';
  was  text;
  got  text;
begin
  -- the comparisons below are not of empty sets
  select count(distinct product_kind) into n from ovu_0109;
  if n <> 3 or (select count(distinct organization_id) from ovu_0109) < 5 then
    bad := bad || 'the three views hold too few rows for this check'::text;
  end if;
  if (select count(distinct product_kind) from ovu_0109 where not member_active) <> 3 then
    bad := bad || 'not every product has an enrolment of a person who left'::text;
  end if;

  -- the dashboard is the view
  select count(*) into n from (
    (select organization_id, product_kind, instance_id, user_id, enrollment_id, status, overdue, behind, due_at,
            started_at, completed_at, member_active from public.mv_product_dashboard
     except all
     select organization_id, product_kind, instance_id, user_id, enrollment_id, status, overdue, behind, due_at,
            started_at, completed_at, member_active from public.v_product_enrollments)
    union all
    (select organization_id, product_kind, instance_id, user_id, enrollment_id, status, overdue, behind, due_at,
            started_at, completed_at, member_active from public.v_product_enrollments
     except all
     select organization_id, product_kind, instance_id, user_id, enrollment_id, status, overdue, behind, due_at,
            started_at, completed_at, member_active from public.mv_product_dashboard)) x;
  if n <> 0 then
    bad := bad || format('%s row(s) differ between the dashboard and the view', n);
  end if;
  -- the view is the three views
  select count(*) into n from (
    (select organization_id, product_kind, instance_id, user_id, enrollment_id, status, overdue, behind, due_at,
            started_at, completed_at, member_active from public.v_product_enrollments
     except all select * from ovu_0109)
    union all
    (select * from ovu_0109
     except all
     select organization_id, product_kind, instance_id, user_id, enrollment_id, status, overdue, behind, due_at,
            started_at, completed_at, member_active from public.v_product_enrollments)) x;
  if n <> 0 then
    bad := bad || format('%s row(s) differ between v_product_enrollments and the three views', n);
  end if;

  -- one row per enrolment
  if exists (select 1 from public.mv_product_dashboard d
              group by d.organization_id, d.product_kind, d.instance_id, d.user_id, d.enrollment_id
             having count(*) > 1) then
    bad := bad || 'the dashboard holds a key twice'::text;
  end if;
  if exists (select 1 from public.mv_product_dashboard d where d.product_kind in ('individual', 'path')
              group by d.organization_id, d.product_kind, d.instance_id, d.user_id
             having count(*) > 1 or bool_or(d.enrollment_id <> zero)) then
    bad := bad || 'an Individual or path learner has two rows on one instance, or an enrolment id'::text;
  end if;
  if exists (select 1 from public.mv_product_dashboard d
              where d.product_kind = 'journey'
                and not exists (select 1 from public.journey_enrollments e
                                 where e.id = d.enrollment_id and e.program_id = d.instance_id
                                   and e.user_id = d.user_id and e.status <> 'reset')) then
    bad := bad || 'a journey row names no enrolment that is not reset'::text;
  end if;
  if (select count(*) from public.mv_product_dashboard d
       where d.product_kind = 'journey' and d.instance_id = pg_temp.id_0109('000109680001')
         and d.user_id = pg_temp.y_0109(6)) <> 2 then
    bad := bad || 'Y6 does not have two rows on GA'::text;
  end if;
  if exists (select 1 from public.mv_product_dashboard d
              where d.organization_id is null or d.product_kind is null or d.instance_id is null or d.user_id is null
                 or d.enrollment_id is null or d.overdue is null or d.behind is null
                 or d.member_active is null
                 or d.status is null or d.status not in ('not_started', 'in_progress', 'completed', 'failed')) then
    bad := bad || 'a dashboard row has a null or a status outside the four words'::text;
  end if;

  -- every row of the aggregate equals a recount from the three views: the
  -- instances, the product roll-ups and the all rows
  with want as (
    select u.organization_id, u.product_kind, u.instance_id, sum(u.me) as enrolled,
           sum(u.me * (u.status = 'not_started')::int) as not_started, sum(u.me * (u.status = 'in_progress')::int) as in_progress,
           sum(u.me * (u.status = 'completed')::int) as completed, sum(u.me * (u.status = 'failed')::int) as failed,
           sum(u.me * u.overdue::int) as overdue, sum(u.me * u.behind::int) as behind,
           count(distinct case when u.me = 1 then u.user_id end) as unique_learners, sum(1 - u.me) as not_active
      from (select organization_id, product_kind, instance_id, user_id, status, overdue, behind, member_active::int as me from ovu_0109
            union all
            select organization_id, product_kind, zero, user_id, status, overdue, behind, member_active::int from ovu_0109
            union all
            select organization_id, 'all', zero, user_id, status, overdue, behind, member_active::int from ovu_0109) u
     group by u.organization_id, u.product_kind, u.instance_id
  ),
  have as (
    select a.organization_id, a.product_kind, a.instance_id, a.enrolled, a.not_started, a.in_progress, a.completed,
           a.failed, a.overdue, a.behind, a.unique_learners, a.not_active
      from public.mv_product_dashboard_agg a
     where a.enrolled + a.not_active > 0
  )
  select count(*) into n
    from ((select * from want except all select * from have) union all (select * from have except all select * from want)) x;
  if n <> 0 then
    bad := bad || format('%s row(s) differ between the aggregate and a recount from the three views', n);
  end if;
  if exists (select 1 from public.mv_product_dashboard_agg a where a.instance_id <> zero and a.enrolled + a.not_active < 1) then
    bad := bad || 'an instance row counts no enrolment'::text;
  end if;
  if exists (select 1 from public.mv_product_dashboard_agg a
              where (a.not_started + a.in_progress + a.completed + a.failed = a.enrolled
                     and a.overdue <= a.enrolled and a.behind <= a.enrolled and a.unique_learners <= a.enrolled
                     and a.not_active >= 0 and (a.behind = 0 or a.product_kind in ('journey', 'all'))
                     and a.refreshed_at is not null) is not true) then
    bad := bad || 'an aggregate row does not add up, or holds a null'::text;
  end if;

  -- the roll-ups: enrolment counts are sums of their parts, learners are not
  if exists (
    select 1
      from public.mv_product_dashboard_agg r
      cross join lateral (
        select coalesce(sum(p.enrolled), 0) as enrolled, coalesce(sum(p.not_started), 0) as not_started,
               coalesce(sum(p.in_progress), 0) as in_progress, coalesce(sum(p.completed), 0) as completed,
               coalesce(sum(p.failed), 0) as failed, coalesce(sum(p.overdue), 0) as overdue,
               coalesce(sum(p.behind), 0) as behind, coalesce(sum(p.not_active), 0) as not_active,
               coalesce(sum(p.unique_learners), 0) as ul_sum,
               coalesce(max(p.unique_learners), 0) as ul_max
          from public.mv_product_dashboard_agg p
         where p.organization_id = r.organization_id
           and case when r.product_kind = 'all' then p.product_kind <> 'all' and p.instance_id = zero
                    else p.product_kind = r.product_kind and p.instance_id <> zero end) p
     where r.instance_id = zero
       and ((r.enrolled, r.not_started, r.in_progress, r.completed, r.failed, r.overdue, r.behind, r.not_active)
            is distinct from (p.enrolled, p.not_started, p.in_progress, p.completed, p.failed, p.overdue, p.behind, p.not_active)
            or r.unique_learners < p.ul_max or r.unique_learners > p.ul_sum)) then
    bad := bad || 'a roll-up row does not follow from its parts'::text;
  end if;
  -- every organisation has exactly its four roll-up rows
  if exists (select 1 from public.organizations o
              where (select string_agg(a.product_kind, ',' order by a.product_kind)
                       from public.mv_product_dashboard_agg a
                      where a.organization_id = o.id and a.instance_id = zero)
                    is distinct from 'all,individual,journey,path') then
    bad := bad || 'an organisation has not exactly its four roll-up rows'::text;
  end if;
  if exists (select 1 from public.organizations o
              join public.mv_product_dashboard_agg a on a.organization_id = o.id and a.product_kind = 'all'
              where public.overview_unique_learners(o.id) is distinct from a.unique_learners::integer) then
    bad := bad || 'overview_unique_learners differs from an all row'::text;
  end if;

  -- the report matviews make no membership test: each counts the same
  -- enrolments as enrolled and not_active together; the journey one is
  -- compared in every column, over the dashboard's rows of everyone
  with want as (
    select x.organization_id, x.program_id, sum(x.total_enrolled) as enrolled, sum(x.not_started) as not_started,
           sum(x.in_progress) as in_progress, sum(x.completed) as completed, sum(x.failed) as failed,
           sum(x.overdue) as overdue, sum(x.behind) as behind
      from public.mv_journey_enrollment_status x
     group by x.organization_id, x.program_id
  ),
  have as (
    select d.organization_id, d.instance_id, count(*)::numeric, sum((d.status = 'not_started')::int)::numeric,
           sum((d.status = 'in_progress')::int)::numeric, sum((d.status = 'completed')::int)::numeric,
           sum((d.status = 'failed')::int)::numeric, sum(d.overdue::int)::numeric, sum(d.behind::int)::numeric
      from public.mv_product_dashboard d
     where d.product_kind = 'journey'
     group by d.organization_id, d.instance_id
  )
  select count(*) into n
    from ((select * from want except all select * from have) union all (select * from have except all select * from want)) x;
  if n <> 0 then
    bad := bad || format('%s journey row(s) differ from mv_journey_enrollment_status', n);
  end if;
  select count(*) into n
    from (select x.program_id, sum(x.total_enrolled) as total from public.mv_journey_enrollment_status x group by 1) x
    full join (select a.instance_id, a.enrolled + a.not_active as total from public.mv_product_dashboard_agg a
                where a.product_kind = 'journey' and a.instance_id <> zero) a on a.instance_id = x.program_id
   where a.total is distinct from x.total;
  if n <> 0 then
    bad := bad || format('%s journey program(s) have another total than mv_journey_enrollment_status', n);
  end if;
  select count(*) into n
    from public.mv_path_enrollment_status x
    full join (select a.instance_id, a.enrolled + a.not_active as total from public.mv_product_dashboard_agg a
                where a.product_kind = 'path' and a.instance_id <> zero) a on a.instance_id = x.path_id
   where case when x.path_id is null
              then exists (select 1 from public.learning_path_courses s where s.path_id = a.instance_id)
              else a.total is distinct from x.total_enrolled end;
  if n <> 0 then
    bad := bad || format('%s path row(s) differ from mv_path_enrollment_status (a path with no step has none there)', n);
  end if;
  select count(*) into n
    from public.mv_course_enrollment_status x
    full join (select a.instance_id, a.enrolled + a.not_active as total from public.mv_product_dashboard_agg a
                where a.product_kind = 'individual' and a.instance_id <> zero) a on a.instance_id = x.course_id
   where a.total is distinct from x.total_enrolled;
  if n <> 0 then
    bad := bad || format('%s Individual row(s) differ from mv_course_enrollment_status', n);
  end if;

  -- a concurrent refresh, the dashboard first, gives the same rows
  select string_agg(format('%s: %s | %s', o.id, pg_temp.ovd_0109(o.id), pg_temp.ovw_0109(o.id)), E'\n' order by o.id)
    into was from public.organizations o;
  refresh materialized view concurrently public.mv_product_dashboard;
  refresh materialized view concurrently public.mv_product_dashboard_agg;
  select string_agg(format('%s: %s | %s', o.id, pg_temp.ovd_0109(o.id), pg_temp.ovw_0109(o.id)), E'\n' order by o.id)
    into got from public.organizations o;
  if was is null or got is distinct from was then
    bad := bad || 'the concurrent refresh changed a row'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (13) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- The daily snapshot, as the table's owner. now() is the transaction's, so
-- every refresh here has one refreshed_at and every call is on one day. Its
-- rows and fixtures are undone after it
savepoint s13_daily;
do $$
declare
  bad  text[] := '{}';
  got  text;
  n    bigint;
  m    bigint;
  r    record;
  zero constant uuid := '00000000-0000-0000-0000-000000000000';
  ov   constant uuid := pg_temp.id_0109('000109900001');
  oe   constant uuid := pg_temp.id_0109('000109900002');
  onew constant uuid := pg_temp.id_0109('000109900003');
  odel constant uuid := pg_temp.id_0109('000109900004');
  c3   constant uuid := pg_temp.id_0109('000109920003');
begin
  -- the first call copies the aggregate whole
  select count(*) into m from public.mv_product_dashboard_agg;
  n := public.snapshot_product_metrics();
  if n <> m or m = 0 then
    bad := bad || format('the first call returns %s (the aggregate holds %s rows)', n, m);
  end if;
  with want as (
    select a.organization_id, (a.refreshed_at at time zone 'UTC')::date as snapshot_date, a.product_kind,
           a.instance_id, a.enrolled, a.not_started, a.in_progress, a.completed, a.failed, a.overdue, a.behind,
           a.unique_learners, a.not_active, a.refreshed_at
      from public.mv_product_dashboard_agg a
  ),
  have as (
    select p.organization_id, p.snapshot_date, p.product_kind, p.instance_id, p.enrolled, p.not_started,
           p.in_progress, p.completed, p.failed, p.overdue, p.behind, p.unique_learners, p.not_active, p.refreshed_at
      from public.product_metrics_daily p
  )
  select count(*) into n
    from ((select * from want except all select * from have) union all (select * from have except all select * from want)) x;
  if n <> 0 then
    bad := bad || format('%s row(s) differ between the daily table and the aggregate', n);
  end if;

  -- the second call on the same day adds and changes nothing
  create temporary table ovp_0109 as select * from public.product_metrics_daily;
  n := public.snapshot_product_metrics();
  if n <> 0 then
    bad := bad || format('the second call returns %s (expected 0)', n);
  end if;

  -- a course assigned later the same day: the aggregate counts it, the day's
  -- set stays as it was written
  insert into public.courses (id, organization_id, title, slug, pass_required)
  values (c3, ov, 'C3 (0109)', 'ov-c3-0109', false);
  insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, due_at)
  values (pg_temp.id_0109('000109940009'), c3, ov, 'user', pg_temp.id_0109('000109910101'), null);
  refresh materialized view public.mv_journey_progress;
  refresh materialized view public.mv_product_dashboard;
  refresh materialized view public.mv_product_dashboard_agg;
  select a.enrolled into m from public.mv_product_dashboard_agg a
   where a.organization_id = ov and a.product_kind = 'individual' and a.instance_id = zero;
  n := public.snapshot_product_metrics();
  if m is distinct from 7 or n <> 0 then
    bad := bad || format('after C3 the Individual roll-up of OV reads %s and the call returns %s (expected 7 and 0)', m, n);
  end if;
  select p.enrolled into m from public.product_metrics_daily p
   where p.organization_id = ov and p.product_kind = 'individual' and p.instance_id = zero;
  if m is distinct from 6 or exists (select 1 from public.product_metrics_daily where instance_id = c3) then
    bad := bad || format('after C3 the stored roll-up of OV reads %s (expected 6), or C3 has a stored row', m);
  end if;
  select count(*) into n
    from ((select * from ovp_0109 except all select * from public.product_metrics_daily)
          union all
          (select * from public.product_metrics_daily except all select * from ovp_0109)) x;
  if n <> 0 then
    bad := bad || format('%s stored row(s) changed after the first call', n);
  end if;

  -- an organisation created later the same day gets its four rows, all zero
  insert into public.organizations (id, name, slug) values (onew, 'ON (0109)', 'on-0109');
  refresh materialized view public.mv_journey_progress;
  refresh materialized view public.mv_product_dashboard;
  refresh materialized view public.mv_product_dashboard_agg;
  n := public.snapshot_product_metrics();
  select count(*) into m from public.product_metrics_daily p
   where p.organization_id = onew and p.instance_id = zero
     and p.enrolled + p.not_started + p.in_progress + p.completed + p.failed + p.overdue + p.behind
         + p.unique_learners + p.not_active = 0;
  if n <> 4 or m <> 4 then
    bad := bad || format('the late organisation: the call returns %s and %s zero rows are stored (expected 4 and 4)', n, m);
  end if;

  -- an organisation removed after the refresh: the aggregate still holds it,
  -- the call raises nothing and writes no row for it
  insert into public.organizations (id, name, slug) values (odel, 'OD (0109)', 'od-0109');
  refresh materialized view public.mv_journey_progress;
  refresh materialized view public.mv_product_dashboard;
  refresh materialized view public.mv_product_dashboard_agg;
  delete from public.organizations where id = odel;
  select count(*) into m from public.mv_product_dashboard_agg where organization_id = odel;
  begin
    got := public.snapshot_product_metrics()::text;
  exception when others then
    got := format('error %s: %s', sqlstate, sqlerrm);
  end;
  if m <> 4 or got is distinct from '0' or exists (select 1 from public.product_metrics_daily where organization_id = odel) then
    bad := bad || format('the removed organisation: the aggregate holds %s rows (expected 4), the call gives %s (expected 0), or a row was written',
                         m, got);
  end if;

  -- append-only, for the owner too; the shape of a row
  for r in
    select * from (values
      ('an update', 'update public.product_metrics_daily set overdue = overdue', 'P0001 product_metrics_daily is append-only'),
      ('a delete', 'delete from public.product_metrics_daily', 'P0001 product_metrics_daily is append-only'),
      ('an unknown product kind',
       'insert into public.product_metrics_daily values (%1$L, date ''2000-01-01'', ''x'', %2$L, 0, 0, 0, 0, 0, 0, 0, 0, 0, now())',
       '23514 new row for relation "product_metrics_daily" violates check constraint "product_metrics_daily_product_kind_check"'),
      ('a split that does not add up',
       'insert into public.product_metrics_daily values (%1$L, date ''2000-01-01'', ''all'', %2$L, 2, 1, 0, 0, 0, 0, 0, 1, 0, now())',
       '23514 new row for relation "product_metrics_daily" violates check constraint "product_metrics_daily_split_check"'),
      ('a row with no instance',
       'insert into public.product_metrics_daily (organization_id, snapshot_date, product_kind, enrolled, not_started, in_progress, completed, failed, overdue, behind, unique_learners, not_active, refreshed_at) values (%1$L, date ''2000-01-01'', ''all'', 1, 1, 0, 0, 0, 0, 0, 1, 0, now())',
       'no error'),
      ('a repeated key',
       'insert into public.product_metrics_daily values (%1$L, date ''2000-01-01'', ''all'', %2$L, 1, 1, 0, 0, 0, 0, 0, 1, 0, now())',
       '23505 duplicate key value violates unique constraint "product_metrics_daily_pkey"')
    ) as t(what, stmt, want)
  loop
    begin
      execute format(r.stmt, oe, zero);
      got := 'no error';
    exception when others then
      got := sqlstate || ' ' || sqlerrm;
    end;
    if left(got, length(r.want)) is distinct from r.want then
      bad := bad || format('%s gives %s (expected %s)', r.what, got, r.want);
    end if;
  end loop;
  if (select count(*) from public.product_metrics_daily
       where snapshot_date = date '2000-01-01' and organization_id = oe and instance_id = zero) <> 1 then
    bad := bad || 'the row with no instance does not hold the zero uuid'::text;
  end if;

  -- removing an organisation takes its daily rows and no other
  select count(*) into m from public.product_metrics_daily;
  begin
    delete from public.organizations where id = onew;
    got := 'no error';
  exception when others then
    got := sqlstate || ' ' || sqlerrm;
  end;
  select count(*) into n from public.product_metrics_daily;
  if got <> 'no error' or n <> m - 4 or exists (select 1 from public.product_metrics_daily where organization_id = onew) then
    bad := bad || format('removing the late organisation gives %s and leaves %s of %s daily rows (expected 4 fewer)', got, n, m);
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (13) the daily snapshot: %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s13_daily;

-- ---------------------------------------------------------------------------
-- (14) the three refresh functions (steps 16, 21 and 71)
-- ---------------------------------------------------------------------------
-- refresh_report_views(), refresh_gamification_views() and
-- refresh_report_views_part(integer) on the fixtures of (1) to (13), with no daily row stored. Each case is its own savepoint. A
-- matview "cannot refresh" here because its unique index is dropped, which a
-- concurrent refresh needs. now() is the transaction's, so a refresh cannot
-- be told by refreshed_at: C3 of OV, assigned just before the call, is what
-- shows that the dashboard and the aggregate were refreshed, in that order.

-- One call, checked and rendered. The answer's entries by position, each as
-- name, rows and error ('ok' when null), and every fault of its form: an
-- entry other than the sweep's has the four keys and a duration of 0 or
-- more; the sweep's is last, with five; an entry with no error carries the
-- rows its matview holds; the log rows the call added equal the entries but
-- the sweep's, and but those of a part whose log could not be written: the
-- answer says so in an entry right after that part's. With p_part the
-- function takes that number and answers no entry of the sweep.
create temporary table t14_parts as select * from (values
  ('mv_leaderboard', 0), ('mv_learner_metrics', 0),
  ('mv_course_enrollment_status', 1), ('mv_course_performance', 1),
  ('mv_path_enrollment_status', 2), ('mv_path_performance', 2),
  ('mv_course_interaction_breakdown', 3), ('mv_course_interaction_top_wrong', 3), ('mv_product_leaderboard', 3),
  ('mv_journey_progress', 4), ('mv_journey_enrollment_status', 4), ('mv_product_dashboard', 4),
  ('mv_product_dashboard_agg', 4), ('product_metrics_snapshot', 4)) as t(view_name, part);
create function pg_temp.run_0109(p_fn text, p_part integer default null, out entries text, out faults text, out added bigint) language plpgsql as $$
declare
  bad    text[] := '{}';
  before uuid[];
  res    jsonb;
  last   jsonb;
  e      record;
  n      bigint;
  views  integer;
  unlogged integer[];
begin
  select coalesce(array_agg(l.id), '{}') into before from public.report_refresh_log l;
  execute format('select public.%I(%s)', p_fn, p_part) into res;
  last := res -> (jsonb_array_length(res) - 1);
  views := jsonb_array_length(res) - (p_part is null)::int;
  if p_part is not null then
    if position('completion_sweep' in res::text) > 0 then
      bad := bad || 'a part answers for the sweep'::text;
    end if;
  elsif last ->> 'view' is distinct from 'completion_sweep'
     or (select string_agg(k, ',' order by k) from jsonb_object_keys(last) k) is distinct from 'error,ms,rows,sweep,view'
     or last ->> 'error' is not null or last -> 'sweep' ->> 'stopped' is distinct from 'done' then
    bad := bad || format('the last entry is %s, not the sweep''s', last);
  end if;
  select coalesce(array_agg((select t.part from pg_temp.t14_parts t where t.view_name = res -> (x.i::int - 2) ->> 'view')), '{}') into unlogged
    from jsonb_array_elements(res) with ordinality as x(v, i) where x.v ->> 'view' = 'report_refresh_log';
  for e in select x.v, x.i from jsonb_array_elements(res) with ordinality as x(v, i) where x.i <= views
  loop
    if (select string_agg(k, ',' order by k) from jsonb_object_keys(e.v) k) is distinct from 'error,ms,rows,view'
       or jsonb_typeof(e.v -> 'ms') <> 'number' or (e.v ->> 'ms')::numeric < 0 then
      bad := bad || format('entry %s is %s', e.i, e.v);
    end if;
    if to_regclass('public.' || (e.v ->> 'view')) is not null and e.v ->> 'view' like 'mv\_%' and e.v ->> 'error' is null then
      execute format('select count(*) from public.%I', e.v ->> 'view') into n;
      if (e.v ->> 'rows')::bigint is distinct from n then
        bad := bad || format('%s answers %s rows and holds %s', e.v ->> 'view', e.v ->> 'rows', n);
      end if;
    end if;
  end loop;
  select count(*) into added from public.report_refresh_log l where l.id <> all (before);
  with want as (
    select x ->> 'view' as view_name, (x ->> 'ms')::numeric as duration_ms, (x ->> 'rows')::bigint as rows,
           x ->> 'error' as error, now() as refreshed_at
      from jsonb_array_elements(res) x left join pg_temp.t14_parts t on t.view_name = x ->> 'view'
     where x ->> 'view' not in ('completion_sweep', 'report_refresh_log')
       and coalesce(t.part <> all (unlogged), true)
  ),
  have as (
    select l.view_name, l.duration_ms, l.rows, l.error, l.refreshed_at
      from public.report_refresh_log l where l.id <> all (before)
  )
  select count(*) into n
    from ((select * from want except all select * from have) union all (select * from have except all select * from want)) x;
  if n <> 0 then
    bad := bad || format('%s row(s) differ between the answer and the run log', n);
  end if;
  select string_agg(format('%s %s %s', x.v ->> 'view', coalesce(x.v ->> 'rows', '-'), coalesce(x.v ->> 'error', 'ok')), E'\n' order by x.i)
    into entries
    from jsonb_array_elements(res) with ordinality as x(v, i) where x.i <= views;
  faults := nullif(array_to_string(bad, '; '), '');
end
$$;

-- The names of a rendered answer, in order; and the lines that carry an error
create function pg_temp.names_0109(p_entries text) returns text language sql immutable as $$
  select string_agg(split_part(l.t, ' ', 1), ',' order by l.i) from unnest(string_to_array(p_entries, E'\n')) with ordinality as l(t, i)
$$;
create function pg_temp.errors_0109(p_entries text) returns text language sql immutable as $$
  select coalesce(string_agg(l.t, ' | ' order by l.i), 'none')
    from unnest(string_to_array(p_entries, E'\n')) with ordinality as l(t, i) where l.t !~ ' ok$'
$$;

create temporary table t14_names as select
  'mv_course_enrollment_status,mv_course_performance,mv_path_enrollment_status,mv_path_performance,'
  || 'mv_course_interaction_breakdown,mv_course_interaction_top_wrong,mv_product_leaderboard,mv_journey_progress,'
  || 'mv_journey_enrollment_status,mv_product_dashboard,mv_product_dashboard_agg,product_metrics_snapshot' as nightly,
  'mv_leaderboard,mv_learner_metrics' as quarter_hour;

-- C3 of OV, assigned before every call below: 7 Individual enrolments of OV
-- in the aggregate before a refresh, 8 after it
insert into public.courses (id, organization_id, title, slug, pass_required)
values (pg_temp.id_0109('000109920003'), pg_temp.id_0109('000109900001'), 'C3 (0109)', 'ov-c3-0109', false);
insert into public.course_assignments (id, course_id, organization_id, assignee_type, user_id, due_at)
values (pg_temp.id_0109('000109940009'), pg_temp.id_0109('000109920003'), pg_temp.id_0109('000109900001'), 'user',
        pg_temp.id_0109('000109910101'), null);
create function pg_temp.ov14() returns bigint language sql stable as $$
  select a.enrolled from public.mv_product_dashboard_agg a
   where a.organization_id = pg_temp.id_0109('000109900001') and a.product_kind = 'individual'
     and a.instance_id = '00000000-0000-0000-0000-000000000000'
$$;
do $$
begin
  if pg_temp.ov14() is distinct from 6 or (select count(*) from public.product_metrics_daily) <> 0 then
    raise exception 'assert-0109: (14) the database is not as this section expects: OV reads % (expected 6), % daily row(s) (expected 0)',
      pg_temp.ov14(), (select count(*) from public.product_metrics_daily);
  end if;
end
$$;

-- a first nightly run, a second one the same day, then the 15-minute run.
-- The nightly run works each journey out once: the engine's own count of the
-- calls of journey_enrollment_state in one run is the enrolments that are
-- not reset
savepoint s14a;
set local track_functions = 'all';
do $$
declare
  bad text[] := '{}';
  r   record;
  agg bigint;
  got text;
  was bigint;
  now_calls bigint;
begin
  select * into r from pg_temp.run_0109('refresh_gamification_views');
  if r.faults is not null or pg_temp.names_0109(r.entries) is distinct from (select quarter_hour from t14_names)
     or pg_temp.errors_0109(r.entries) <> 'none' or r.added <> 2 then
    bad := bad || format('the 15-minute run answers %s; %s log rows (expected 2); faults: %s', r.entries, r.added, coalesce(r.faults, 'none'));
  end if;
  if (select count(*) from public.product_metrics_daily) <> 0 or pg_temp.ov14() <> 6 then
    bad := bad || 'the 15-minute run stored a daily row or refreshed the aggregate'::text;
  end if;

  select coalesce(sum(calls), 0) into was from pg_stat_xact_user_functions where funcname = 'journey_enrollment_state';
  select * into r from pg_temp.run_0109('refresh_report_views');
  select coalesce(sum(calls), 0) into now_calls from pg_stat_xact_user_functions where funcname = 'journey_enrollment_state';
  if now_calls - was <> (select count(*) from public.journey_enrollments where status <> 'reset') or now_calls = was then
    bad := bad || format('one nightly run calls the journey state %s times for %s enrolments', now_calls - was,
                         (select count(*) from public.journey_enrollments where status <> 'reset'));
  end if;
  select count(*) into agg from public.mv_product_dashboard_agg;
  if r.faults is not null or pg_temp.names_0109(r.entries) is distinct from (select nightly from t14_names)
     or pg_temp.errors_0109(r.entries) <> 'none' or r.added <> 12 then
    bad := bad || format('the first nightly run answers %s; %s log rows (expected 12); faults: %s', r.entries, r.added, coalesce(r.faults, 'none'));
  end if;
  if pg_temp.ov14() is distinct from 7 then
    bad := bad || format('after the nightly run the aggregate reads %s Individual enrolments of OV (expected 7: the dashboard first)', pg_temp.ov14());
  end if;
  if agg = 0 or r.entries !~ format(E'\nproduct_metrics_snapshot %s ok$', agg)
     or (select count(*) from public.product_metrics_daily) <> agg then
    bad := bad || format('the snapshot''s entry is "%s" and %s daily rows are stored (the aggregate holds %s)',
                         split_part(r.entries, E'\n', 12), (select count(*) from public.product_metrics_daily), agg);
  end if;

  select * into r from pg_temp.run_0109('refresh_report_views');
  if r.faults is not null or pg_temp.errors_0109(r.entries) <> 'none' or r.added <> 12
     or r.entries !~ E'\nproduct_metrics_snapshot 0 ok$' or (select count(*) from public.product_metrics_daily) <> agg then
    bad := bad || format('the second nightly run answers %s; %s log rows (expected 12), %s daily rows (expected %s); faults: %s',
                         r.entries, r.added, (select count(*) from public.product_metrics_daily), agg, coalesce(r.faults, 'none'));
  end if;
  -- the header's read after a refresh: per product and by context the same
  select string_agg(x::text, ' ') into got from (
    select what, kind, report, by_context from (
      select 'answers' as what, context_kind as kind, sum(total_responses) as report from public.mv_course_interaction_breakdown where context_kind <> 'all' group by 2
      union all
      select 'results', context_kind, sum(completions) from public.mv_product_leaderboard where instance_id <> '00000000-0000-0000-0000-000000000000' group by 2) r
      full join (
      select 'answers' as what, ca.context_kind as kind, count(*) as by_context from public.xapi_statements s join public.course_attempts ca on ca.id = s.attempt_id
       where s.verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered') and s.raw->'object'->>'id' is not null and not ca.is_revision and ca.context_kind <> 'preview' and ca.status <> 'abandoned' group by 2
      union all
      select 'results', s.context_kind, count(*) from public.v_context_attempt_summary s join public.courses c on c.id = s.course_id
        join public.organization_members om on om.organization_id = c.organization_id and om.user_id = s.user_id
       where s.context_kind in ('individual', 'path') and s.official_attempt_id is not null group by 2) b using (what, kind)
     where report is distinct from by_context
  ) x;
  if got is not null or (select count(distinct context_kind) from public.mv_course_interaction_breakdown) <> 4
     or (select count(distinct context_kind) from public.mv_product_leaderboard) <> 2 then
    bad := bad || format('per product against by context: %s, or a product has no row', coalesce(got, 'equal'));
  end if;
  if exists (select 1 from public.report_refresh_log where view_name = 'completion_sweep') then
    bad := bad || 'the run log holds a row of the sweep'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (14) %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s14a;

-- one of the two Overview matviews cannot refresh: its entry carries the
-- error, the snapshot is not run and stores no day, every other matview is
-- refreshed, and the log holds the two errors. With the dashboard failing
-- the aggregate still refreshes, from the rows of before (7, not 8): that is
-- the day the snapshot must not store
savepoint s14b;
do $$
declare
  bad  text[] := '{}';
  r    record;
  c    record;
  want text;
  got  text;
begin
  for c in select * from (values ('mv_product_dashboard'), ('mv_product_dashboard_agg')) as t(name) loop
    begin
      execute format('drop index public.%I', c.name || '_idx');
      select * into r from pg_temp.run_0109('refresh_report_views');
      want := format('%s - 55000 cannot refresh materialized view | product_metrics_snapshot - not run: '
                     || 'mv_product_dashboard or mv_product_dashboard_agg did not refresh', c.name);
      if r.faults is not null or pg_temp.names_0109(r.entries) is distinct from (select nightly from t14_names)
         or pg_temp.errors_0109(r.entries) is distinct from want or r.added <> 12 then
        bad := bad || format('%s cannot refresh: the errors read %s (expected %s); %s log rows (expected 12); faults: %s',
                             c.name, pg_temp.errors_0109(r.entries), want, r.added, coalesce(r.faults, 'none'));
      end if;
      if (select count(*) from public.product_metrics_daily) <> 0 or pg_temp.ov14() is distinct from 6 then
        bad := bad || format('%s cannot refresh: %s daily row(s) stored (expected 0), the aggregate reads %s (expected 7)',
                             c.name, (select count(*) from public.product_metrics_daily), pg_temp.ov14());
      end if;
      raise exception using errcode = 'R0109', message = 'undo';
    exception when sqlstate 'R0109' then
      null;
    end;
  end loop;

  -- a matview the snapshot does not read cannot refresh: the day is stored
  begin
    drop index public.mv_product_leaderboard_idx;
    select * into r from pg_temp.run_0109('refresh_report_views');
    got := pg_temp.errors_0109(r.entries);
    if r.faults is not null or r.added <> 12
       or got is distinct from 'mv_product_leaderboard - 55000 cannot refresh materialized view'
       or (select count(*) from public.product_metrics_daily) <> (select count(*) from public.mv_product_dashboard_agg) then
      bad := bad || format('mv_product_leaderboard cannot refresh: the errors read %s, %s daily rows; faults: %s', got,
                           (select count(*) from public.product_metrics_daily), coalesce(r.faults, 'none'));
    end if;
    raise exception using errcode = 'R0109', message = 'undo';
  exception when sqlstate 'R0109' then
    null;
  end;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (14) %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s14b;

-- the snapshot raises: its entry carries the code and the message up to its
-- first double quote, every matview stays refreshed and the log is written
savepoint s14c;
create or replace function public.snapshot_product_metrics() returns integer
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
begin
  raise exception 'assert-0109 (14): the snapshot raised on purpose "Marker_0109" %', repeat('x', 200)
    using detail = 'a detail no answer may carry, Marker_0109';
end
$$;
do $$
declare
  r record;
begin
  select * into r from pg_temp.run_0109('refresh_report_views');
  if r.faults is not null or pg_temp.names_0109(r.entries) is distinct from (select nightly from t14_names) or r.added <> 12
     or pg_temp.errors_0109(r.entries) <> 'product_metrics_snapshot - P0001 assert-0109 (14): the snapshot raised on purpose'
     or pg_temp.ov14() is distinct from 7 or (select count(*) from public.product_metrics_daily) <> 0 then
    raise exception 'assert-0109: (14) the snapshot raises: the answer is %; % log rows (expected 12); the aggregate reads % (expected 8); faults: %',
      r.entries, r.added, pg_temp.ov14(), coalesce(r.faults, 'none');
  end if;
end
$$;
rollback to savepoint s14c;

-- the log cannot be written (one of its rows breaks a check): no log row of
-- that part (the seven of parts 1 to 3 stand), one more entry with the start
-- of the error's message and not its detail, which holds the row's values;
-- every matview stays refreshed and the day is stored
savepoint s14d;
alter table public.report_refresh_log add constraint report_refresh_log_plant_0109
  check (view_name not in ('mv_product_dashboard_agg', 'mv_learner_metrics'));
do $$
declare
  bad  text[] := '{}';
  r    record;
  want constant text := 'report_refresh_log - 23514 new row for relation';
begin
  select * into r from pg_temp.run_0109('refresh_gamification_views');
  if r.faults is not null or pg_temp.names_0109(r.entries) is distinct from (select quarter_hour || ',report_refresh_log' from t14_names)
     or pg_temp.errors_0109(r.entries) is distinct from want or r.added <> 0 then
    bad := bad || format('the 15-minute run answers %s; %s log rows (expected 0); faults: %s', r.entries, r.added, coalesce(r.faults, 'none'));
  end if;
  select * into r from pg_temp.run_0109('refresh_report_views');
  if r.faults is not null or pg_temp.names_0109(r.entries) is distinct from (select nightly || ',report_refresh_log' from t14_names)
     or pg_temp.errors_0109(r.entries) is distinct from want or r.added <> 7 or pg_temp.ov14() is distinct from 7
     or (select count(*) from public.product_metrics_daily) <> (select count(*) from public.mv_product_dashboard_agg) then
    bad := bad || format('the nightly run answers %s; %s log rows (expected 7); the aggregate reads %s (expected 8); faults: %s',
                         r.entries, r.added, pg_temp.ov14(), coalesce(r.faults, 'none'));
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (14) the log cannot be written: %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s14d;

-- a stored value that stops a refresh is in neither the answer nor the log:
-- an unknown time zone, which Postgres quotes in its message, written with
-- the guard of section 12 switched off. The journey rows fail, the two that
-- read them are not run, every other matview is refreshed, and the error
-- names no value
savepoint s14e;
alter table public.gamification_settings disable trigger gamification_settings_timezone_guard;
update public.gamification_settings set timezone = 'Marker/Zone' where organization_id = pg_temp.id_0109('000109600001');
do $$
declare
  bad text[] := '{}';
  r   record;
  got text;
begin
  -- the control: the message itself holds the value
  begin
    perform now() at time zone 'Marker/Zone';
    got := 'no error';
  exception when others then
    got := sqlstate || ' ' || sqlerrm;
  end;
  if got !~* '^22023 .*"marker/zone"' then
    bad := bad || format('control: the engine says %s', got);
  end if;
  select * into r from pg_temp.run_0109('refresh_report_views');
  if r.faults is not null or r.added <> 12
     or pg_temp.errors_0109(r.entries) is distinct from 'mv_journey_progress - 22023 time zone | '
        || 'mv_journey_enrollment_status - not run: mv_journey_progress did not refresh | '
        || 'mv_product_dashboard - not run: mv_journey_progress did not refresh | product_metrics_snapshot - not run: mv_product_dashboard or '
        || 'mv_product_dashboard_agg did not refresh' then
    bad := bad || format('the errors read %s; %s log rows (expected 12); faults: %s', pg_temp.errors_0109(r.entries), r.added,
                         coalesce(r.faults, 'none'));
  end if;
  if r.entries ~* 'marker' or exists (select 1 from public.report_refresh_log l where l::text ~* 'marker') then
    bad := bad || 'the stored value is in the answer or in the log'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (14) a stored value in an error: %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s14e;

-- the journey rows cannot refresh, with a journey enrolment added since the
-- last run: the two matviews that read them are not run, say so in the answer
-- and in the log, and keep every row and their refreshed_at (the dashboard
-- does not hold C3); the aggregate repeats the dashboard's time, no day is
-- stored, every other matview is refreshed. The control: without the test
-- both would be refreshed over the old rows with no error of their own
savepoint s14h;
do $$
declare
  bad  text[] := '{}';
  r    record;
  was  text;
  got  text;
  src  text;
  c_read constant text := $q$
    select concat_ws(' | ',
      (select string_agg(m::text, ',' order by m.program_id, m.version_id) from public.mv_journey_enrollment_status m),
      (select md5(string_agg(d::text, ',' order by d::text)) from public.mv_product_dashboard d))
  $q$;
begin
  execute c_read into was;
  drop index public.mv_journey_progress_idx;
  perform pg_temp.p109_put('journey_enrollments', jsonb_build_object(
    'id', pg_temp.id_0109('0001099e0003'), 'program_id', pg_temp.id_0109('000109680001'),
    'version_id', pg_temp.id_0109('000109700001'), 'organization_id', pg_temp.id_0109('000109600001'),
    'user_id', pg_temp.id_0109('000109610112'), 'start_date', '2000-01-01', 'status', 'active'));
  select * into r from pg_temp.run_0109('refresh_report_views');
  execute c_read into got;
  if r.faults is not null or r.added <> 12 or pg_temp.names_0109(r.entries) is distinct from (select nightly from t14_names)
     or pg_temp.errors_0109(r.entries) is distinct from 'mv_journey_progress - 55000 cannot refresh materialized view | '
        || 'mv_journey_enrollment_status - not run: mv_journey_progress did not refresh | '
        || 'mv_product_dashboard - not run: mv_journey_progress did not refresh | product_metrics_snapshot - not run: '
        || 'mv_product_dashboard or mv_product_dashboard_agg did not refresh' then
    bad := bad || format('the errors read %s; %s log rows (expected 12); faults: %s', pg_temp.errors_0109(r.entries), r.added,
                         coalesce(r.faults, 'none'));
  end if;
  if (select count(*) from public.report_refresh_log l where l.error = 'not run: mv_journey_progress did not refresh') <> 2 then
    bad := bad || 'the run log does not name the two that were not run'::text;
  end if;
  if was is null or got is distinct from was or pg_temp.ov14() is distinct from 6
     or (select count(*) from public.product_metrics_daily) <> 0 then
    bad := bad || format('the two hold other rows than before, the aggregate reads %s (expected 6) or a day is stored', pg_temp.ov14());
  end if;

  src := pg_get_functiondef('public.refresh_report_views_part(integer)'::regprocedure);
  if position('if journeys_failed and view_name in' in src) = 0 then
    bad := bad || 'control: the test was not found in the function'::text;
  end if;
  execute replace(src, 'if journeys_failed and view_name in', 'if false and view_name in');
  select * into r from pg_temp.run_0109('refresh_report_views');
  if pg_temp.errors_0109(r.entries) is distinct from 'mv_journey_progress - 55000 cannot refresh materialized view'
     or pg_temp.ov14() is distinct from 7
     or (select sum(m.total_enrolled) from public.mv_journey_enrollment_status m) >= (select count(*) from public.v_journey_progress) then
    bad := bad || format('control: without the test the errors read %s and the aggregate %s', pg_temp.errors_0109(r.entries), pg_temp.ov14());
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (14) the journey rows cannot refresh: %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s14h;

-- an answered statement whose result.success is no JSON boolean (a text the
-- learner typed, the text "true", a number): both question matviews refresh,
-- the answer is counted, and it is neither correct nor incorrect
savepoint s14f;
do $$
declare
  bad    text[] := '{}';
  r      record;
  before text;
  got    text;
begin
  perform pg_temp.run_0109('refresh_report_views');
  select format('%s %s %s, wrong %s', b.total_responses, b.correct_count, b.incorrect_count,
                (select count(*) from public.mv_course_interaction_top_wrong w where w.course_id = b.course_id))
    into before
    from public.mv_course_interaction_breakdown b
   where b.interaction_id = 'urn:0109:q1' and b.context_kind = 'individual';
  insert into public.xapi_statements (attempt_id, statement_id, verb, raw)
  select '00000000-0000-0000-0000-000107070001', gen_random_uuid(), 'http://adlnet.gov/expapi/verbs/answered',
         jsonb_build_object('object', jsonb_build_object('id', 'urn:0109:q1'),
                            'result', jsonb_build_object('success', v.x, 'response', 'Marker_0109'))
    from (values ('"Marker_0109 typed"'::jsonb), ('"true"'::jsonb), ('1'::jsonb)) as v(x);
  select * into r from pg_temp.run_0109('refresh_report_views');
  select format('%s %s %s, wrong %s', b.total_responses - 3, b.correct_count, b.incorrect_count,
                (select count(*) from public.mv_course_interaction_top_wrong w where w.course_id = b.course_id))
    into got
    from public.mv_course_interaction_breakdown b
   where b.interaction_id = 'urn:0109:q1' and b.context_kind = 'individual';
  if r.faults is not null or pg_temp.errors_0109(r.entries) <> 'none' or before is null or got is distinct from before then
    bad := bad || format('the errors read %s, the question reads %s (three answers less; before: %s); faults: %s',
                         pg_temp.errors_0109(r.entries), coalesce(got, 'nothing'), coalesce(before, 'nothing'), coalesce(r.faults, 'none'));
  end if;
  if exists (select 1 from public.mv_course_interaction_top_wrong w where w.response = 'Marker_0109')
     or exists (select 1 from public.report_refresh_log l where l::text ~ 'Marker_0109') then
    bad := bad || 'the typed text is a wrong response or in the log'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (14) a result.success that is no boolean: %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s14f;

-- an enrolment whose organisation is not its program's (nothing in the
-- database forbids it): a new active member of OI on program GA of OS, past
-- its deadline. Both journey reads leave it out, for both organisations
savepoint s14g;
do $$
declare
  bad  text[] := '{}';
  r    record;
  was  text;
  got  text;
  enr  constant uuid := pg_temp.id_0109('0001099e0001');
  usr  constant uuid := pg_temp.id_0109('0001099e0002');
  oi   constant uuid := pg_temp.id_0109('000109300001');
  os   constant uuid := pg_temp.id_0109('000109600001');
  c_read constant text := $q$
    select concat_ws(' | ',
      (select string_agg((to_jsonb(m) - 'refreshed_at')::text, ',' order by m.program_id, m.version_id) from public.mv_journey_enrollment_status m),
      (select string_agg((to_jsonb(a) - 'refreshed_at')::text, ',' order by a.organization_id, a.product_kind, a.instance_id)
         from public.mv_product_dashboard_agg a where a.product_kind in ('journey', 'all')),
      (select a::text from public.attention_overdue_count($1) a), (select a::text from public.attention_overdue_count($2) a))
  $q$;
begin
  insert into auth.users (id, email) values (usr, 'learner-mismatch-0109');
  insert into public.organization_members (organization_id, user_id, role, status) values (oi, usr, 'user', 'active');
  perform pg_temp.run_0109('refresh_report_views');
  execute c_read into was using oi, os;
  perform pg_temp.p109_put('journey_enrollments', jsonb_build_object(
    'id', enr, 'program_id', pg_temp.id_0109('000109680001'), 'version_id', pg_temp.id_0109('000109700001'),
    'organization_id', oi, 'user_id', usr, 'start_date', '2000-01-01', 'status', 'active'));
  select * into r from pg_temp.run_0109('refresh_report_views');
  if r.faults is not null or pg_temp.errors_0109(r.entries) <> 'none' then
    bad := bad || format('the errors read %s; faults: %s', pg_temp.errors_0109(r.entries), coalesce(r.faults, 'none'));
  end if;
  execute c_read into got using oi, os;
  if was is null or got is distinct from was then
    bad := bad || format('a journey count moved: %s, before %s', got, was);
  end if;
  if exists (select 1 from public.journey_enrollment_state(enr)) or exists (select 1 from public.v_journey_progress v where v.enrollment_id = enr) then
    bad := bad || 'the enrolment has a state'::text;
  end if;
  -- the control: the same enrolment with its program's organisation counts
  update public.journey_enrollments set organization_id = os where id = enr;
  insert into public.organization_members (organization_id, user_id, role, status) values (os, usr, 'user', 'active');
  if not exists (select 1 from public.v_journey_progress v where v.enrollment_id = enr and v.overdue)
     or (select a.overdue_count from public.attention_overdue_count(os) a) is not distinct from
        (select (regexp_match(was, '\| \((\d+),[^|]*$'))[1]::int) then
    bad := bad || 'control: in its program''s organisation the enrolment does not count as overdue'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (14) an enrolment of another organisation''s program: %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s14g;

-- the four parts, each called alone, against one nightly call from the same
-- state: the sweep is run once before, as the nightly route runs it, then the
-- single call's rows are kept and the call undone. Every row of the eleven
-- matviews and of the day is compared, both ways
create function pg_temp.state14() returns text[] language plpgsql as $$
declare
  v   text;
  one text[];
  res text[] := '{}';
begin
  for v in select t.view_name from pg_temp.t14_parts t where t.part between 1 and 4 and t.view_name like 'mv\_%'
           union all select 'product_metrics_daily' loop
    execute format('select coalesce(array_agg(%L || t::text), ''{}'') from public.%I t', v || ' ', v) into one;
    res := res || one;
  end loop;
  return res;
end
$$;
create function pg_temp.differ14(a text[], b text[]) returns bigint language sql immutable as $$
  select count(*) from ((select unnest(a) except all select unnest(b)) union all (select unnest(b) except all select unnest(a))) x
$$;
savepoint s14i;
do $$
declare
  bad   text[] := '{}';
  r     record;
  stale text[];
  one   text[];
  got   text[];
  names text;
  k     integer;
  days  bigint;
begin
  perform public.sweep_completion_side_effects_timed(200, 1500);
  stale := pg_temp.state14();
  begin
    select * into r from pg_temp.run_0109('refresh_report_views');
    one := pg_temp.state14();
    raise exception using errcode = 'R0109', message = 'undo';
  exception when sqlstate 'R0109' then
    null;
  end;
  if pg_temp.differ14(pg_temp.state14(), stale) <> 0 or pg_temp.differ14(stale, one) = 0 then
    bad := bad || 'control: the single call is not undone, or it moved no row'::text;
  end if;
  for k in 1 .. 4 loop
    select * into r from pg_temp.run_0109('refresh_report_views_part', k);
    select string_agg(t.view_name, ',') into names from pg_temp.t14_parts t where t.part = k;
    if r.faults is not null or pg_temp.names_0109(r.entries) is distinct from names or pg_temp.errors_0109(r.entries) <> 'none'
       or r.added <> (select count(*) from pg_temp.t14_parts t where t.part = k) then
      bad := bad || format('part %s answers %s (expected %s); %s log rows; faults: %s', k, r.entries, names, r.added, coalesce(r.faults, 'none'));
    end if;
    if k = 3 and pg_temp.differ14(pg_temp.state14(), one) = 0 then
      bad := bad || 'control: parts 1 to 3 alone give the single call''s rows'::text;
    end if;
  end loop;
  got := pg_temp.state14();
  if pg_temp.differ14(got, one) <> 0 or cardinality(one) = 0 then
    bad := bad || format('%s row(s) of %s differ between the four parts and the single call', pg_temp.differ14(got, one), cardinality(one));
  end if;
  days := (select count(*) from public.product_metrics_daily);
  select * into r from pg_temp.run_0109('refresh_report_views_part', 4);
  if r.faults is not null or r.entries !~ E'\nproduct_metrics_snapshot 0 ok$' or days = 0
     or (select count(*) from public.product_metrics_daily) <> days
     or (select count(distinct p.snapshot_date) from public.product_metrics_daily p) <> 1 then
    bad := bad || format('a second part 4 the same day answers %s and leaves %s daily rows (before: %s); faults: %s', r.entries,
                         (select count(*) from public.product_metrics_daily), days, coalesce(r.faults, 'none'));
  end if;
  -- any other number is refused, and nothing is refreshed or logged
  days := (select count(*) from public.report_refresh_log);
  foreach k in array array[0, 5, 9, -1, null]::integer[] loop
    names := 'no error';
    begin
      perform public.refresh_report_views_part(k);
    exception when others then
      names := sqlstate;
    end;
    if names <> '22023' or (select count(*) from public.report_refresh_log) <> days then
      bad := bad || format('part %s gives %s (expected 22023)', coalesce(k::text, 'null'), names);
    end if;
  end loop;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (14) the four parts: %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s14i;

-- the journey rows cannot refresh, part by part: parts 1 to 3 answer as
-- before; part 4 says "not run" for the two that read those rows, stores no
-- day and logs its five entries
savepoint s14j;
drop index public.mv_journey_progress_idx;
do $$
declare
  bad text[] := '{}';
  r   record;
  k   integer;
begin
  for k in 1 .. 4 loop
    select * into r from pg_temp.run_0109('refresh_report_views_part', k);
    if r.faults is not null or r.added <> (select count(*) from pg_temp.t14_parts t where t.part = k)
       or pg_temp.errors_0109(r.entries) is distinct from (case when k < 4 then 'none' else
          'mv_journey_progress - 55000 cannot refresh materialized view | '
          || 'mv_journey_enrollment_status - not run: mv_journey_progress did not refresh | '
          || 'mv_product_dashboard - not run: mv_journey_progress did not refresh | product_metrics_snapshot - not run: '
          || 'mv_product_dashboard or mv_product_dashboard_agg did not refresh' end) then
      bad := bad || format('part %s: the errors read %s; %s log rows; faults: %s', k, pg_temp.errors_0109(r.entries), r.added, coalesce(r.faults, 'none'));
    end if;
  end loop;
  if (select count(*) from public.product_metrics_daily) <> 0 then
    bad := bad || 'a day is stored'::text;
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (14) the parts, the journey rows cannot refresh: %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s14j;

-- which matviews of a part read another matview, itself or through views,
-- from the catalog; the lists are read from the function's own body
create function pg_temp.reads14(p_src text) returns table (part integer, view_name text, reads_matview text) language sql stable as $$
  with recursive listed as (
    select m[1]::integer as part, trim(both ' ''' from x) as view_name
      from regexp_matches(p_src, 'when (\d) then array\[([^]]*)\]', 'g') m, unnest(string_to_array(m[2], ',')) x
  ),
  walk (part, view_name, rel) as (
    select l.part, l.view_name, to_regclass('public.' || l.view_name)::oid from listed l
    union
    select w.part, w.view_name, d.refobjid
      from walk w
      join pg_class c on c.oid = w.rel and (c.relkind = 'v' or w.view_name = c.relname)
      join pg_rewrite rw on rw.ev_class = w.rel
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = rw.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.rel
  )
  select w.part, w.view_name, c.relname::text
    from walk w join pg_class c on c.oid = w.rel and c.relkind = 'm'
   where c.relname <> w.view_name
$$;
savepoint s14k;
create materialized view public.mv_plant_direct_0109 as select course_id from public.mv_course_performance;
create view public.v_plant_0109 as select course_id from public.mv_course_enrollment_status;
create materialized view public.mv_plant_through_0109 as select course_id from public.v_plant_0109;
do $$
declare
  bad text[] := '{}';
  src text := (select p.prosrc from pg_proc p where p.oid = 'public.refresh_report_views_part(integer)'::regprocedure);
  got text;
begin
  select string_agg(format('%s %s > %s', x.part, x.view_name, x.reads_matview), ', ' order by x.part, x.view_name, x.reads_matview) into got
    from pg_temp.reads14(src) x;
  if got is distinct from '4 mv_journey_enrollment_status > mv_journey_progress, 4 mv_product_dashboard > mv_journey_progress, '
     || '4 mv_product_dashboard_agg > mv_product_dashboard' then
    bad := bad || format('the matviews that read a matview are %s (expected three pairs, all of part 4)', coalesce(got, 'none'));
  end if;
  select string_agg(format('%s > %s', x.view_name, x.reads_matview), ', ' order by x.view_name) into got
    from pg_temp.reads14(replace(src, 'when 1 then array[', 'when 1 then array[''mv_plant_direct_0109'', ''mv_plant_through_0109'', ')) x
   where x.part < 4;
  if got is distinct from 'mv_plant_direct_0109 > mv_course_performance, mv_plant_through_0109 > mv_course_enrollment_status' then
    bad := bad || format('control: two planted matviews of part 1 read as %s', coalesce(got, 'none'));
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (14) a matview that reads a matview: %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s14k;

-- ---------------------------------------------------------------------------
-- (15) a path whose last open step was removed (step 14; the owner's answer
-- to P2-Q3)
-- ---------------------------------------------------------------------------
-- learning_path_complete_finished(uuid) on two fixture organisations, OF =
-- ...000109a00001 with learners G1 to G9 and G11 (...000109a101nn, G8
-- inactive, G11 removed: the membership row is gone and the path assignment
-- is still there) and OG = ...000109a00002 with G10. Courses A (a pass required), B and C (none)
-- of OF. Path X holds A, B and C; path Y holds A; path W holds C alone; path
-- V of OG holds its own course D. Before C leaves X nobody has started it.
--   G1  A passed 0.9, B passed 0.7: completes. G1 is also on Y (A passed
--       there) and on W (nothing started)
--   G2  A passed, B open: not done; later the writer completes G2 with the
--       same scores (the twin)
--   G3  as G1, with a stored completion of 2000: unchanged
--   G4  as G1, no enrolment: nothing
--   G5  A passed, B failed while B required no pass, then B's rule is
--       tightened: done by the stored fact, completes
--   G6  as G1, then the retake of A a grant names, open: completes
--   G7  as G1, with a claim of 2000 and no completion: completes, no notice
--   G8  as G1, inactive: completes, as the writer completes an inactive
--       member, with no claim and no notice
--   G11 as G1, removed: completes, with no claim and no notice
--   G9  A failed, B passed: not done
--   G10 D passed on V, no completion: another organisation, untouched
create function pg_temp.f_0109(p_tail text) returns uuid language sql immutable as $$
  select pg_temp.id_0109('000109a' || p_tail)
$$;
create function pg_temp.att_0109f(p_n int, p_course int, p_user int, p_path int, p_kind text, p_minutes int,
                                  p_score numeric, p_grant int default null) returns void
language plpgsql as $$
declare
  v_id   uuid := pg_temp.f_0109('50' || lpad(p_n::text, 3, '0'));
  v_user uuid := pg_temp.f_0109('10' || lpad(p_user::text, 3, '0'));
  v_org  uuid := pg_temp.f_0109(case when p_user = 10 then '00002' else '00001' end);
  v_st   timestamptz := now() - make_interval(mins => p_minutes);
  v_done boolean := p_kind in ('passed', 'failed');
begin
  insert into public.course_attempts (id, course_version_id, user_id, organization_id, status, completion_status,
                                      success_status, score, started_at, completed_at, context_kind, is_preview,
                                      learning_path_id, launch_mode)
  values (v_id, pg_temp.f_0109('22' || lpad(p_course::text, 3, '0')), v_user, v_org, p_kind,
          case when v_done then 'completed' else 'in_progress' end, case when v_done then p_kind else 'unknown' end,
          p_score, v_st, case when v_done then v_st + interval '1 minute' end, 'path', false,
          pg_temp.f_0109('30' || lpad(p_path::text, 3, '0')), 'Normal');
  if p_grant is not null then
    insert into public.attempt_requests (id, organization_id, course_id, user_id, status, decided_at, used_at,
                                         used_attempt_id)
    values (pg_temp.f_0109('60' || lpad(p_grant::text, 3, '0')), v_org, pg_temp.f_0109('20' || lpad(p_course::text, 3, '0')),
            v_user, 'approved', now() - interval '6 hours', now() - interval '5 hours', v_id);
  end if;
end
$$;

do $$
declare
  oo constant uuid := pg_temp.f_0109('00001');
  og constant uuid := pg_temp.f_0109('00002');
  i  int;
begin
  insert into public.organizations (id, name, slug) values (oo, 'OF (0109)', 'of-0109'), (og, 'OG (0109)', 'og-0109');
  for i in 1..11 loop
    insert into auth.users (id, email)
    values (pg_temp.f_0109('10' || lpad(i::text, 3, '0')), format('learner-g%s-0109', i));
    insert into public.organization_members (organization_id, user_id, role, status)
    values (case when i = 10 then og else oo end, pg_temp.f_0109('10' || lpad(i::text, 3, '0')), 'user',
            case when i = 8 then 'inactive' else 'active' end);
  end loop;
  insert into public.courses (id, organization_id, title, slug, pass_required)
  select pg_temp.f_0109('20' || lpad(t.n::text, 3, '0')), case when t.n = 4 then og else oo end,
         t.name || ' (0109)', 'of-' || lower(t.name) || '-0109', t.n = 1
    from (values (1, 'A'), (2, 'B'), (3, 'C'), (4, 'D')) as t(n, name);
  insert into public.course_packages (id, course_id, language, is_active)
  select pg_temp.f_0109('21' || lpad(n::text, 3, '0')), pg_temp.f_0109('20' || lpad(n::text, 3, '0')), null, true
    from generate_series(1, 4) n;
  insert into public.course_versions (id, course_id, package_id, version_number, manifest_type, launch_url,
                                      storage_prefix, manifest_data)
  select pg_temp.f_0109('22' || lpad(n::text, 3, '0')), pg_temp.f_0109('20' || lpad(n::text, 3, '0')),
         pg_temp.f_0109('21' || lpad(n::text, 3, '0')), 1, 'scorm12', 'index.html',
         format('courses/of-%s-0109/v1/', n), '{}'::jsonb
    from generate_series(1, 4) n;
  insert into public.learning_paths (id, organization_id, name, slug, is_active, visibility)
  select pg_temp.f_0109('30' || lpad(t.n::text, 3, '0')), case when t.n = 4 then og else oo end,
         t.name || ' (0109)', 'of-p' || lower(t.name) || '-0109', true, 'private'
    from (values (1, 'X'), (2, 'Y'), (3, 'W'), (4, 'V')) as t(n, name);
  insert into public.learning_path_courses (path_id, course_id, step_number)
  select pg_temp.f_0109('30' || lpad(t.p::text, 3, '0')), pg_temp.f_0109('20' || lpad(t.c::text, 3, '0')), t.s
    from (values (1, 1, 1), (1, 2, 2), (1, 3, 3), (2, 1, 1), (3, 3, 1), (4, 4, 1)) as t(p, c, s);
  -- G4 is on no list
  insert into public.learning_path_assignments (id, path_id, organization_id, assignee_type, user_id, due_at)
  select pg_temp.f_0109('41' || lpad(row_number() over ()::text, 3, '0')), pg_temp.f_0109('30' || lpad(t.p::text, 3, '0')),
         case when t.p = 4 then og else oo end, 'user', pg_temp.f_0109('10' || lpad(t.u::text, 3, '0')),
         '2999-01-01 00:00:00+00'
    from (values (1, 1), (1, 2), (1, 3), (1, 5), (1, 6), (1, 7), (1, 8), (1, 9), (1, 11), (2, 1), (3, 1), (4, 10)) as t(p, u);

  perform pg_temp.att_0109f(10 * u + 1, 1, u, 1, case when u = 9 then 'failed' else 'passed' end, 600, 0.9)
    from unnest(array[1, 2, 3, 4, 5, 6, 7, 8, 9, 11]) u;
  perform pg_temp.att_0109f(10 * u + 2, 2, u, 1,
                            case u when 2 then 'in_progress' when 5 then 'failed' else 'passed' end, 500,
                            case when u = 2 then null else 0.7 end)
    from unnest(array[1, 2, 3, 4, 5, 6, 7, 8, 9, 11]) u;
  -- G11 leaves the organisation: the membership row goes, nothing else
  delete from public.organization_members where user_id = pg_temp.f_0109('10011');
  perform pg_temp.att_0109f(63, 1, 6, 1, 'in_progress', 300, null, 1);
  perform pg_temp.att_0109f(14, 1, 1, 2, 'passed', 400, 0.9);
  perform pg_temp.att_0109f(101, 4, 10, 4, 'passed', 400, 0.8);

  insert into public.learning_path_completions (organization_id, path_id, user_id, completed_at, path_score, steps)
  values (oo, pg_temp.f_0109('30001'), pg_temp.f_0109('10003'), '2000-01-01 00:00:00+00', 0.1, '[]');
  insert into public.completion_notices (organization_id, user_id, product_kind, instance_id, event_type, origin,
                                         claimed_at, sent_at)
  values (oo, pg_temp.f_0109('10007'), 'path', pg_temp.f_0109('30001'), 'path_completion', 'learner',
          '2000-01-01 00:00:00+00', '2000-01-01 00:00:00+00');
  -- B's rule is tightened: the trigger stores the fact of every learner
  -- whose B reads done, G5's failed one among them
  update public.learning_path_courses set pass_required = true
   where path_id = pg_temp.f_0109('30001') and course_id = pg_temp.f_0109('20002');
end
$$;

-- Everything the function must not touch, as one line
create function pg_temp.rest_0109f() returns text language sql stable as $$
  select concat_ws(' ',
    (select format('attempts %s %s', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), ''))) from public.course_attempts t),
    (select format('facts %s %s', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), ''))) from public.learning_path_step_completions t),
    (select format('grants %s %s', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), ''))) from public.attempt_requests t),
    (select format('events %s %s', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), ''))) from public.xp_events t),
    (select format('points %s %s', count(*), md5(coalesce(string_agg(t::text, '|' order by t::text), ''))) from public.user_gamification t),
    (select format('enrolments %s %s', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), ''))) from public.journey_enrollments t),
    (select format('credits %s %s', count(*), md5(coalesce(string_agg(t::text, '|' order by t.id), ''))) from public.journey_day_progress t),
    (select format('steps %s %s', count(*), md5(coalesce(string_agg(t::text, '|' order by t::text), ''))) from public.learning_path_courses t))
$$;
-- The completions and the path claims, G for the learner's number
create function pg_temp.done_0109f() returns text language sql stable as $$
  select 'done ' || coalesce((select string_agg(format('%s/%s %s %s', right(c.path_id::text, 1), right(c.user_id::text, 2),
                                                       coalesce(round(c.path_score, 4)::text, '-'),
                                                       case when c.completed_at = now() then 'now' else to_char(c.completed_at at time zone 'UTC', 'YYYY') end),
                                                ', ' order by c.path_id, c.user_id)
                                from public.learning_path_completions c where c.path_id::text like '%000109a30%'), 'none')
      || '; claims ' || coalesce((select string_agg(format('%s/%s %s %s %s %s', right(n.instance_id::text, 1), right(n.user_id::text, 2),
                                                           n.event_type, n.origin,
                                                           case when n.claimed_at = now() then 'now' else to_char(n.claimed_at at time zone 'UTC', 'YYYY') end,
                                                           case when n.attempt_id is null then 'no attempt' else right(n.attempt_id::text, 3) end
                                                           || case when n.sent_at is null then '' else ' sent' end),
                                                    ', ' order by n.instance_id, n.user_id)
                                    from public.completion_notices n
                                   where n.product_kind = 'path' and n.instance_id::text like '%000109a30%'), 'none')
$$;
-- One call, as "learner score true": true when the notice returned is the
-- learner's own claim (read after the call: its own statement cannot see it)
create function pg_temp.call_0109f(p_path int) returns text language plpgsql volatile as $$
declare
  got text[] := '{}';
  r   record;
begin
  for r in select * from public.learning_path_complete_finished(pg_temp.f_0109('30' || lpad(p_path::text, 3, '0'))) loop
    got := got || format('%s %s %s', right(r.user_id::text, 2), round(r.path_score, 4),
                         (r.organization_id = pg_temp.f_0109('00001')
                          and exists (select 1 from public.completion_notices n
                                       where n.id = r.notice_id and n.user_id = r.user_id))::text);
  end loop;
  return coalesce(nullif(array_to_string(got, ', '), ''), 'nothing');
end
$$;

do $$
declare
  bad    text[] := '{}';
  got    text;
  before text;
  steps1 jsonb;
  steps2 jsonb;
  score1 numeric;
  score2 numeric;
  r      record;
  x      constant uuid := pg_temp.f_0109('30001');
  start  constant text := 'done 1/03 0.1000 2000; claims 1/07 path_completion learner 2000 no attempt sent';
  after1 constant text := 'done 1/01 0.8000 now, 1/03 0.1000 2000, 1/05 0.8000 now, 1/06 0.8000 now, 1/07 0.8000 now, 1/08 0.8000 now, 1/11 0.8000 now; '
    || 'claims 1/01 path_completion learner now no attempt, 1/05 path_completion learner now no attempt, '
    || '1/06 path_completion learner now no attempt, 1/07 path_completion learner 2000 no attempt sent';
begin
  -- the fixtures read as written, C still in X
  select string_agg(format('%s/%s %s of %s %s', right(p.path_id::text, 1), right(p.user_id::text, 2), p.steps_done,
                           p.steps_total, p.completed), ', ' order by p.path_id, p.user_id)
    into got from public.v_path_progress p where p.path_id::text like '%000109a30%';
  if got is distinct from '1/01 2 of 3 f, 1/02 1 of 3 f, 1/03 2 of 3 t, 1/05 2 of 3 f, 1/06 2 of 3 f, 1/07 2 of 3 f, '
                          || '1/08 2 of 3 f, 1/09 1 of 3 f, 1/11 2 of 3 f, 2/01 1 of 1 f, 3/01 0 of 1 f, 4/10 1 of 1 f' then
    bad := bad || format('the fixtures read %s', got);
  end if;
  if not exists (select 1 from public.v_path_step_status s
                  where s.path_id = x and right(s.user_id::text, 2) = '05' and s.step_number = 2
                    and s.done and not s.passed_by_rule and s.done_recorded_at is not null) then
    bad := bad || 'G5''s step B is not done by its stored fact alone'::text;
  end if;
  if not exists (select 1 from public.v_path_step_status s
                  where s.path_id = x and right(s.user_id::text, 2) = '06' and s.step_number = 1
                    and s.done and s.retake_live) then
    bad := bad || 'G6''s step A is not done with a live granted retake'::text;
  end if;
  if pg_temp.done_0109f() is distinct from start then
    bad := bad || format('before any call: %s', pg_temp.done_0109f());
  end if;

  -- with C still there nobody is finished
  before := pg_temp.rest_0109f();
  got := pg_temp.call_0109f(1);
  if got <> 'nothing' or pg_temp.done_0109f() is distinct from start then
    bad := bad || format('with C in the path the call returns %s and leaves %s', got, pg_temp.done_0109f());
  end if;

  -- C goes; the delete itself completes nobody
  delete from public.learning_path_courses where path_id = x and course_id = pg_temp.f_0109('20003');
  if pg_temp.done_0109f() is distinct from start then
    bad := bad || format('the delete alone leaves %s', pg_temp.done_0109f());
  end if;

  -- the call: G1, G5 and G6 with a notice; G7 (a claim of before), G8
  -- (inactive) and G11 (removed) without one
  before := pg_temp.rest_0109f();
  got := pg_temp.call_0109f(1);
  if got is distinct from '01 0.8000 true, 05 0.8000 true, 06 0.8000 true' then
    bad := bad || format('the call returns %s', got);
  end if;
  if pg_temp.done_0109f() is distinct from after1 then
    bad := bad || format('after the call: %s', pg_temp.done_0109f());
  end if;
  -- the same call again
  got := pg_temp.call_0109f(1);
  if got <> 'nothing' or pg_temp.done_0109f() is distinct from after1 then
    bad := bad || format('the second call returns %s and leaves %s', got, pg_temp.done_0109f());
  end if;
  if pg_temp.rest_0109f() is distinct from before then
    bad := bad || format('another table changed: %s, before %s', pg_temp.rest_0109f(), before);
  end if;

  -- the only step of W goes: no step left, nobody completes. No path and an
  -- unknown one: nothing
  delete from public.learning_path_courses where path_id = pg_temp.f_0109('30003');
  if not exists (select 1 from public.v_path_progress p where p.path_id = pg_temp.f_0109('30003') and p.steps_total = 0) then
    bad := bad || 'W does not read as a path with no step'::text;
  end if;
  got := concat_ws(' / ', pg_temp.call_0109f(3), pg_temp.call_0109f(999),
                   (select count(*) from public.learning_path_complete_finished(null)));
  if got <> 'nothing / nothing / 0' or pg_temp.done_0109f() is distinct from after1 then
    bad := bad || format('W, an unknown path and null return %s and leave %s', got, pg_temp.done_0109f());
  end if;

  -- G2, the twin: the learner's own completion, through the writer, stores
  -- the same steps and score as G1's
  update public.course_attempts set status = 'passed', completion_status = 'completed', success_status = 'passed',
         score = 0.7, completed_at = now() - interval '10 minutes'
   where id = pg_temp.f_0109('50022');
  got := public.record_learning_activity(pg_temp.f_0109('50022'), false) ->> 'path_completed';
  select c.steps, c.path_score into steps1, score1 from public.learning_path_completions c
   where c.path_id = x and c.user_id = pg_temp.f_0109('10001');
  select c.steps, c.path_score into steps2, score2 from public.learning_path_completions c
   where c.path_id = x and c.user_id = pg_temp.f_0109('10002');
  if got is distinct from 'true' or score1 is distinct from score2
     or steps1 is distinct from jsonb_build_array(
          jsonb_build_object('step_number', 1, 'course_id', pg_temp.f_0109('20001'), 'attempt_id', pg_temp.f_0109('50011'), 'score', 0.9),
          jsonb_build_object('step_number', 2, 'course_id', pg_temp.f_0109('20002'), 'attempt_id', pg_temp.f_0109('50012'), 'score', 0.7))
     or replace(replace(steps1::text, pg_temp.f_0109('50011')::text, pg_temp.f_0109('50021')::text),
                pg_temp.f_0109('50012')::text, pg_temp.f_0109('50022')::text)::jsonb is distinct from steps2 then
    bad := bad || format('the writer''s twin: completed %s, G1 %s %s, G2 %s %s', got, score1, steps1, score2, steps2);
  end if;

  -- the sweep's writer call on every attempt of X, afterwards: each is
  -- handled and stamped, and no completion or claim is added
  before := pg_temp.done_0109f();
  for r in select ca.id from public.course_attempts ca
            where ca.learning_path_id = x and ca.completion_status = 'completed' order by ca.id
  loop
    if public.record_learning_activity(r.id, false) ? 'skipped' then
      bad := bad || format('the writer skipped %s', r.id);
    end if;
  end loop;
  if exists (select 1 from public.course_attempts ca where ca.learning_path_id = x and ca.completion_status = 'completed'
                and ca.side_effects_sig is distinct from ca.settle_sig) then
    bad := bad || 'an attempt of X is not stamped after the writer''s call'::text;
  end if;
  if pg_temp.done_0109f() is distinct from before
     or before is distinct from replace(replace(after1, '1/03 0.1000', '1/02 0.8000 now, 1/03 0.1000'),
                                        '1/05 path_completion', '1/02 path_completion learner now 022, 1/05 path_completion') then
    bad := bad || format('after the writer''s calls: %s, before them: %s', pg_temp.done_0109f(), before);
  end if;
  got := pg_temp.call_0109f(1);
  if got <> 'nothing' then
    bad := bad || format('a last call returns %s', got);
  end if;

  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (15) %', array_to_string(bad, '; ');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- (16) the time zone guard of gamification_settings (step 21)
-- ---------------------------------------------------------------------------
-- One organisation, OT = ...000109b00001. Its settings row is the default one
-- its creation makes. Accepted and refused names, each as an update and as an
-- insert with on conflict do update (the settings route's form), as postgres,
-- as service_role and as an admin on their own session (S of Org A, on Org
-- A's row); the refusal is 22023 and its message holds no value; every stored
-- row passes the test; an update of another column does not run the guard,
-- even on a row that holds an unknown name.
create temporary table r0109_zone (who text, how text, zone text, got text);
grant select, insert on pg_temp.r0109_zone to authenticated, service_role;
create function pg_temp.zone_0109(p_who text, p_org uuid) returns void language plpgsql as $$
declare
  z   text;
  got text;
  how text;
  n   bigint;
begin
  foreach z in array array['Asia/Kolkata', 'asia/kolkata', 'UTC', 'India', 'IST', '+05:30', 'UTC+5', '',
                          'Etc/UTC', 'America/Argentina/Buenos_Aires', 'Factory', 'localtime', 'posixrules',
                          'posix/Asia/Kolkata', 'right/UTC'] loop
    foreach how in array array['update', 'insert'] loop
      begin
        if how = 'update' then
          update public.gamification_settings set timezone = z where organization_id = p_org;
        else
          insert into public.gamification_settings (organization_id, timezone) values (p_org, z)
          on conflict (organization_id) do update set timezone = excluded.timezone;
        end if;
        get diagnostics n = row_count;
        got := format('%s row', n);
      exception when others then
        got := sqlstate || case when sqlerrm = 'gamification_settings.timezone is not a time zone name the database and the app know'
                                then '' else ' ' || sqlerrm end;
      end;
      insert into pg_temp.r0109_zone values (p_who, how, z, got);
    end loop;
  end loop;
end
$$;
insert into public.organizations (id, name, slug) values (pg_temp.id_0109('000109b00001'), 'OT (0109)', 'ot-0109');
savepoint s16;
grant usage on schema public to authenticated, service_role;
grant execute on all functions in schema pg_temp to authenticated, service_role;
grant select, insert, update on public.gamification_settings to authenticated, service_role;
do $$
begin
  if (select g.timezone from public.gamification_settings g where g.organization_id = pg_temp.id_0109('000109b00001'))
     is distinct from 'Asia/Kolkata' then
    raise exception 'assert-0109: (16) a new organisation has no default settings row';
  end if;
  perform pg_temp.zone_0109('postgres', pg_temp.id_0109('000109b00001'));
end
$$;
set local role service_role;
select pg_temp.zone_0109('service_role', pg_temp.id_0109('000109b00001'));
reset role;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-000107010006", "role": "authenticated"}', true);
set local role authenticated;
select pg_temp.zone_0109('an admin', '00000000-0000-0000-0000-00000000000a');
reset role;
select set_config('request.jwt.claims', '', true);
do $$
declare
  bad text[] := '{}';
  got text;
  n   bigint;
begin
  select string_agg(format('%s %s %s: %s', r.who, r.how, r.zone, r.got), ', ') into got
    from pg_temp.r0109_zone r
   where r.got is distinct from case when r.zone in ('Asia/Kolkata', 'asia/kolkata', 'UTC', 'Etc/UTC', 'America/Argentina/Buenos_Aires') then '1 row' else '22023' end;
  select count(*) into n from pg_temp.r0109_zone;
  if got is not null or n <> 90 then
    bad := bad || format('%s of 90 cases ran; not as expected: %s', n, coalesce(got, 'none'));
  end if;
  -- every stored row passes, the default among them
  select count(*) into n from public.gamification_settings g
   where not exists (select 1 from pg_catalog.pg_timezone_names n where lower(n.name) = lower(g.timezone)
                       and n.name !~* '^(posix|right)/' and lower(n.name) not in ('factory', 'localtime', 'posixrules'));
  if n <> 0 or not exists (select 1 from public.gamification_settings g where g.timezone = 'Asia/Kolkata') then
    bad := bad || format('%s stored row(s) hold an unknown name, or none holds the default', n);
  end if;
  -- the control of Factory: the database lists it, so only the rule refuses it
  if not exists (select 1 from pg_catalog.pg_timezone_names t where t.name = 'Factory') then
    bad := bad || 'this database does not list Factory, so its refusal shows nothing'::text;
  end if;
  -- an update of another column does not run the guard; one that names
  -- timezone does (the control)
  alter table public.gamification_settings disable trigger gamification_settings_timezone_guard;
  update public.gamification_settings set timezone = 'India' where organization_id = pg_temp.id_0109('000109b00001');
  alter table public.gamification_settings enable trigger gamification_settings_timezone_guard;
  got := pg_temp.as_owner_state('update public.gamification_settings set enabled = not enabled, updated_at = now() '
                                || 'where timezone = ''India''')
      || ' / ' || pg_temp.as_owner_state('update public.gamification_settings set timezone = timezone where timezone = ''India''');
  if got <> 'no error, 1 row(s) / 22023' then
    bad := bad || format('on a row that holds an unknown name, another column and then the zone itself: %s', got);
  end if;
  -- no API role may call the function
  select string_agg(ro.rol, ',') into got
    from (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
   where has_function_privilege(ro.rol, 'public.gamification_settings_timezone_guard()', 'execute');
  if got is not null then
    bad := bad || format('%s may call the guard''s function', got);
  end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (16) %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s16;

-- ---------------------------------------------------------------------------
-- (17) the enrolment view and its due dates view hold the same rows
-- ---------------------------------------------------------------------------
create function pg_temp.enrolment_rows_0109() returns text[] language plpgsql as $$
declare
  bad text[] := '{}';
  n bigint;
begin
  select count(*) into n from (
    (select course_id, user_id from public.v_course_enrollment_terms
     except select course_id, user_id from public.v_course_enrollments_expanded)
    union all
    (select course_id, user_id from public.v_course_enrollments_expanded
     except select course_id, user_id from public.v_course_enrollment_terms)) d;
  if n <> 0 then bad := bad || 'pairs differ'::text; end if;
  if (select count(*) - count(distinct (course_id, user_id)) from public.v_course_enrollment_terms) <> 0
     or (select count(*) from public.v_individual_enrollment_status) <> (select count(*) from public.v_course_enrollment_terms) then
    bad := bad || 'not one row per pair'::text;
  end if;
  if exists (select 1 from public.v_course_enrollment_terms where user_id is null)
     or exists (select 1 from public.v_course_enrollments_expanded where user_id is null) then
    bad := bad || 'a null learner'::text;
  end if;
  return bad;
end
$$;
savepoint s17;
do $$
declare
  bad text[] := '{}';
  got text;
  body text;
  v text;
begin
  got := array_to_string(pg_temp.enrolment_rows_0109(), ', ');
  if got <> '' then bad := bad || format('the two views: %s', got); end if;
  if not exists (select 1 from public.course_assignments a cross join lateral public.group_member_ids(a.group_id) x where a.assignee_type = 'group') then
    bad := bad || 'no Custom Group enrolment to check'::text;
  end if;
  -- controls: one arm gone from either view
  foreach v in array array['v_course_enrollment_terms', 'v_course_enrollments_expanded'] loop
    begin
      body := pg_get_viewdef(('public.' || v)::regclass);
      execute format('create or replace view public.%I as %s', v, replace(body, '''group''::', '''team''::'));
      got := array_to_string(pg_temp.enrolment_rows_0109(), ', ');
      raise exception using errcode = 'ZZ017', message = 'undo';
    exception when sqlstate 'ZZ017' then null;
    end;
    if got not like 'pairs differ%' then bad := bad || format('the control: %s without its Custom Group arm reads "%s"', v, got); end if;
  end loop;
  -- control: one learner null in both
  begin
    foreach v in array array['v_course_enrollment_terms', 'v_course_enrollments_expanded'] loop
      body := rtrim(pg_get_viewdef(('public.' || v)::regclass), ';');
      execute format('create or replace view public.%I as select q.course_id, nullif(q.user_id, %L::uuid) as user_id%s from (%s) q', v,
                     (select user_id from public.course_assignments where assignee_type = 'user' and release_at is null order by user_id limit 1),
                     case when v = 'v_course_enrollment_terms' then ', q.organization_id, q.due_at, q.enrolled_at' else '' end, body);
    end loop;
    got := array_to_string(pg_temp.enrolment_rows_0109(), ', ');
    raise exception using errcode = 'ZZ017', message = 'undo';
  exception when sqlstate 'ZZ017' then null;
  end;
  if got <> 'a null learner' then bad := bad || format('the control: a null learner in both views reads "%s"', got); end if;
  if array_length(pg_temp.enrolment_rows_0109(), 1) is not null then bad := bad || 'the controls were not undone'::text; end if;
  if cardinality(bad) > 0 then
    raise exception 'assert-0109: (17) %', array_to_string(bad, '; ');
  end if;
end
$$;
rollback to savepoint s17;

rollback;
