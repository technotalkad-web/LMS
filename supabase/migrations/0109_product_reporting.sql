-- 0109_product_reporting.sql — reports per product (ADR 0024 phase 7, step 21).
-- STATUS: complete, not pasted anywhere yet. The timed run passed on 30
-- December 2026 (the fourth run; TIME, below). Staging first.
--
-- What it is: the one file that makes every report follow each product's own
-- rule (ADR 0024 step 21, section I, steps 49 to 52; ADR 0033 section 1 and
-- step 8 keep it one file, its journey SQL included). Hand-apply in the SQL
-- editor with the role selector on postgres, staging first; never `supabase
-- db push` and never the Supabase CLI (the CLI is linked to production).
--
-- WHAT THE FILE HOLDS (one transaction; the numbers are this list's, not the
-- sections'):
--   0. Prerequisites: 0107 whole, 0112, 0122's one-pass
--      scoring views, 0108's end state, 0106's feedback objects, and no
--      stored time zone name the database or the app does not know. One block
--      collects every reason and raises once, so a refused paste changes
--      nothing.
--   1. public.report_refresh_log, new: one row per refreshed view per run
--      (name, time, duration, row count, error), no learner data: of an error
--      the refresh functions (section 10) write its code and the start of
--      its message up to the first double quote. Row level security on with
--      one deny-all policy; service_role reads it; no API role writes it
--      (only the refresh functions of section 10 do, as security definer).
--   2. public.v_individual_enrollment_status, new, security_invoker: one row
--      per (course, learner) of v_course_enrollments_expanded, with the
--      Individual status in four words (not_started, in_progress, completed,
--      failed; step 52), passed, the official score, started_at,
--      completed_at, due_at and overdue.
--  2b. public.v_path_step_status, last defined in 0107 (section 4f), replaced
--      in place: the same columns, rows, option, comment and grants, with the
--      summary read one learner at a time (TIME, below). The file compares
--      every row of it and of v_path_progress before and after, and refuses
--      on a difference.
--   3. public.mv_path_enrollment_status and public.mv_path_performance,
--      dropped and created again on the path's own rule (step 21): since
--      0107 they counted Individual results for path learners (step 59).
--      Every count is read in the path's context, 'path:' || path_id: a
--      step's done is v_path_step_status.done (passed_ever, step 44);
--      completed and total_completed count the learners whose every current
--      step is done; in_progress and
--      not_started read the live attempts of the path's key
--      (v_context_attempt_summary.live_attempt_count); total_failed reads
--      v_path_step_status.failed. Neither reads v_path_progress.
--      One row per path with at least one step, as before; same names,
--      columns, column order, types and unique indexes. Select for
--      service_role only.
--   4. mv_course_enrollment_status (0099) and mv_course_performance (0090)
--      are NOT recreated: their bodies do not change. Since 0107 the two
--      views they read are the Individual product's (step 59), so they keep
--      their definition, index, rows and privileges.
--   5. public.mv_course_interaction_breakdown and
--      public.mv_course_interaction_top_wrong, dropped and created again per
--      product kind (steps 21 and 49): one row per course, product kind and
--      question (individual, path, journey), and one roll-up row per course
--      and question with context_kind 'all', whose distinct learners are
--      counted once across products and never summed, and whose top three
--      wrong responses are ranked over all products' answers. Counted are
--      the answered statements of attempts that are not revision visits
--      (ADR 0014 step 2), not previews and not reset; an open attempt's
--      answers count, and no enrolment is read. The earlier columns keep
--      their names, types and order, and context_kind is the last column;
--      the unique indexes keep their names and gain context_kind. Select for
--      service_role only.
--   6. public.mv_leaderboard and public.mv_learner_metrics, dropped and
--      created again per product (steps 21 and 35), and
--      public.mv_product_leaderboard, new. Since 0107 the two averaged
--      Individual scores only (step 59). The average score is now taken over
--      the official scores of the Individual and path contexts, one per
--      course and context; journeys and previews are not read. Done is the
--      official attempt of v_context_attempt_summary: no body reads a
--      status, a completion column or a pass rule. mv_learner_metrics counts
--      a course completed in the context that enrols the member, and
--      courses_assigned is unchanged; mv_leaderboard differs from 0073 in
--      its scores CTE only. Both keep their names, columns, column order,
--      types and unique indexes. mv_product_leaderboard holds, per
--      organisation, product kind (individual or path), instance (the course
--      or the path) and member, the official results and their mean score,
--      with one roll-up row per member and kind whose instance_id is the
--      zero uuid. Select for service_role only on all three.
--   7. public.attention_overdue_count(uuid), last defined in 0087, replaced
--      in place (steps 21 and 49): one row per call, as before, now the
--      number of the organisation's active members who are overdue in at
--      least one product, each counted once: an Individual course enrolment
--      (v_individual_enrollment_status.overdue), a learning path enrolment
--      (v_path_progress.overdue), or an active journey enrolment past its
--      program's live deadline (decision D17), read in the organisation's
--      timezone, when the program is the organisation's own; latest_due is the latest due moment among them. It reads
--      no attempt row itself. The same signature, columns and grants as 0087
--      (execute for service_role only), and its attributes with one more,
--      `set jit = off` (TIME, below).
--   8. public.v_course_feedback_responses, last defined in 0106 (ADR 0021),
--      replaced in place (steps 21 and 50, decision D12): is_latest marks a
--      learner's newest response to a question within one product context
--      (course, learner, question and context_key; 0106 decided it per
--      course, learner and question, so feedback given in a path replaced
--      the Individual feedback), and context_kind, context_key,
--      learning_path_id and journey_program_id are appended after its 25
--      earlier columns, which keep their names, types and order. The
--      eligibility rule is 0106's and lives only in the view.
--      public.course_feedback_summary(uuid, text, uuid), new: the figures of
--      one course in one product (individual, a learning path, a journey
--      program), counted from the view's is_latest rows, with no rule of its
--      own and no argument default. public.course_feedback_summary(uuid)
--      keeps its signature and result and answers the Individual product
--      through it. Select on the view and execute on both forms for
--      service_role only, 0106's statements restated.
--   9. The journey SQL (steps 13, 21, 45 and 52; decision D17), new:
--      public.journey_enrollment_state(uuid), the SQL twin of
--      computeJourneyState for one enrolment: its counts, open day,
--      finished and resumable day ids are journey_credit_state's; it adds
--      the released course days not credited (pending and behind), the open
--      day's blocked_failed (a failed official result that does not satisfy
--      the day's rule, judged by journey_attempt_satisfies, with no live
--      granted retake and no unused grant), late_days, journey_score (the
--      mean score of the journey attempts on the credited days), the live
--      deadline (decision D17), overdue and the status in four words.
--      public.v_journey_progress, security_invoker: one row per enrolment
--      that is not reset, with organization_id, a plain projection of the
--      function. public.mv_journey_progress: that view as of its refresh,
--      unique on enrollment_id, so a night works each journey out once; the
--      next one and the Overview's dashboard read it.
--      public.mv_journey_enrollment_status: per program and pinned
--      version, the enrolments split once by the view's status, with
--      overdue, behind, late days, legacy credits in their own count (step
--      45) and the mean journey score. public.journey_day_funnel_svc(uuid,
--      uuid): the learners credited per day of a program's current version,
--      by day id, one row more for credits on days no longer in it, reset
--      enrolments left out. Select or execute for service_role only on all
--      five. An enrolment whose organisation is not its program's has no
--      state and no row: no organisation's report counts it.
--  10. The Overview objects (steps 21, 49 and 52), new.
--      public.v_product_enrollments, security_invoker: one row per enrolment
--      of the three products, an Individual course enrolment
--      (v_individual_enrollment_status), a learning path enrolment
--      (v_path_progress) and a journey enrolment that is not reset
--      (v_journey_progress), with product_kind, instance_id (the course, the
--      path or the journey program), enrollment_id (the journey enrolment;
--      the zero uuid for the other two), the status in four words, overdue,
--      behind (journeys only), due_at, started_at and completed_at. It is a
--      union of the three views with one column of its own, member_active:
--      whether the learner has an active membership of that organisation. It
--      drops no row.
--      public.mv_product_dashboard: the rows of the view, the journeys taken
--      from mv_journey_progress, as of its refresh, one row per enrolment,
--      unique on (organization_id, product_kind, instance_id,
--      user_id, enrollment_id), for the Overview's counts and its drill-down.
--      public.mv_product_dashboard_agg: per organisation, product kind and
--      instance, the enrolments of active members in mv_product_dashboard
--      split once by status, with overdue, behind and unique_learners, and
--      in not_active the enrolments of everyone else, which are in no other
--      count; each organisation also has
--      four roll-up rows (individual, path, journey and all, the zero uuid as
--      instance_id), present even when empty. It counts enrolments;
--      unique_learners counts each learner once within its row and is never
--      summed. Its refreshed_at is the time the dashboard was filled.
--      public.overview_unique_learners(uuid): the organisation's active
--      members with an enrolment in any product, each counted once, read from
--      mv_product_dashboard. public.product_metrics_daily: one row per
--      organisation, day, product kind and instance, counts only, kept for
--      the Overview's trends; append-only (its trigger calls
--      public.product_metrics_daily_append_only()), row level security on
--      with one deny-all access rule, no API role writes it.
--      public.snapshot_product_metrics(), security definer: copies the
--      aggregate into the table once per organisation and day, the day being
--      the UTC date of the aggregate's refreshed_at, and returns the rows it
--      inserted. refresh_report_views() (section 10) refreshes both matviews,
--      the dashboard before the aggregate, and calls the snapshot after
--      both. The paste writes no row to product_metrics_daily. Select or execute for service_role only on
--      all seven.
--  11. The refresh functions (steps 21 and 71).
--      public.refresh_report_views_part(integer), new, security definer: one
--      part of the nightly run, called by the nightly route as a statement of
--      its own. Part 1: mv_course_enrollment_status, mv_course_performance.
--      Part 2: mv_path_enrollment_status, mv_path_performance. Part 3:
--      mv_course_interaction_breakdown, mv_course_interaction_top_wrong,
--      mv_product_leaderboard. Part 4: mv_journey_progress,
--      mv_journey_enrollment_status, mv_product_dashboard,
--      mv_product_dashboard_agg (the aggregate reads the dashboard, so it is
--      refreshed after it), then snapshot_product_metrics() in a block of its
--      own, answered as the
--      entry product_metrics_snapshot with the rows it inserted. Any other
--      number raises 22023. Each matview is in its own exception block. The
--      snapshot runs only when both Overview matviews refreshed in the same
--      call: an aggregate over an empty dashboard is stamped with the time of
--      its refresh, so on a database whose dashboard is still empty a failed
--      dashboard refresh would otherwise store a day of zeros for ever.
--      public.refresh_report_views(), recreated from 0112: the sweep, then the
--      four parts in one statement. It holds no list of views.
--      public.refresh_gamification_views(), recreated from 0112, every 15
--      minutes: the same two
--      matviews as before. A part, and this one, then write one row per entry to
--      report_refresh_log, the snapshot's among them and the sweep's not (it
--      is no view, and its answer names attempts), in a block of its own: a
--      log that cannot be written undoes no refresh and is answered as one
--      more entry, report_refresh_log, with its error. completion_sweep
--      stays the last entry of the two of 0112, and both bodies call
--      sweep_completion_side_effects_timed(200, 1500), as 0112's do; a part
--      does not. A
--      duration is the whole elapsed time: 0112 read the seconds field of
--      the interval, which loses every full minute. Execute for service_role
--      only.
--  12. public.learning_path_complete_finished(uuid) (step 14; the owner's
--      answer to P2-Q3), new, security definer: completes a learning path
--      for every enrolled learner who has no stored completion and whose
--      steps, at least one, all read done (v_path_step_status). One statement
--      inserts one row per such learner into learning_path_completions, with
--      the steps as the completion writer stores them, and claims one
--      completion notice for each row it inserted whose learner is an active
--      member (a person who left gets the completion and no mail); it returns
--      the claims it made. Both inserts are on conflict do nothing, so a second call
--      returns nothing. The step editor's delete route calls it after it
--      removed a step; nothing in this file calls it, and the paste
--      completes no path. Execute for service_role only.
--  13. A guard on public.gamification_settings (0053), new: a trigger before
--      an insert or an update of timezone refuses (22023) a value that is not
--      a full zone name the database knows, in any case of letters. Short
--      forms (IST) and offsets (+05:30) are refused too: the database and the
--      app read them differently or not at all. So are the names a database may
--      list and the app's date code refuses: Factory, localtime, posixrules and
--      every name under posix/ or right/. The message does not hold the
--      value. The list of names is read once per write of a settings row that
--      names the column and never per enrolment. Its function,
--      gamification_settings_timezone_guard(), can be called by no API role.
--      This changes what may be written to a table of 0053; no stored row is
--      changed. After the trigger is made the stored names are counted once
--      more, for a row written while this file ran; one found rolls the file
--      back.
--  14. After-checks, in this file (section 13): they read the catalog only
--      and compare no row. They cover seventeen relations and thirteen functions:
--      attention_overdue_count(uuid), the two forms of
--      course_feedback_summary, journey_enrollment_state(uuid),
--      journey_day_funnel_svc(uuid, uuid), overview_unique_learners(uuid),
--      snapshot_product_metrics(), product_metrics_daily_append_only(),
--      refresh_report_views_part(integer), refresh_report_views(),
--      refresh_gamification_views(),
--      learning_path_complete_finished(uuid) and
--      gamification_settings_timezone_guard(), with its trigger.
--      The relations: report_refresh_log, v_individual_enrollment_status,
--      mv_path_enrollment_status, mv_path_performance,
--      mv_course_interaction_breakdown, mv_course_interaction_top_wrong,
--      mv_leaderboard, mv_learner_metrics, mv_product_leaderboard,
--      v_course_feedback_responses, v_journey_progress,
--      mv_journey_progress, mv_journey_enrollment_status, product_metrics_daily,
--      v_product_enrollments, mv_product_dashboard and
--      mv_product_dashboard_agg. They also check that journey_day_funnel(uuid)
--      is still present. The last one
--      reads the privileges of all thirty in one matrix. They raise on any failure, which rolls the whole
--      file back.
--
-- completed in mv_path_enrollment_status (and total_completed in
-- mv_path_performance) means every current step is done. It is not
-- v_path_progress.completed, which says a stored completion exists (step
-- 14): a step added later does not undo that one, and a path finished
-- before 0107 has none (note N22).
--
-- mv_leaderboard.courses_completed is the points engine's counter
-- (user_gamification) and does not change.
-- mv_learner_metrics.courses_completed is the one this file moves.
--
-- mv_product_leaderboard, mv_journey_progress, mv_journey_enrollment_status,
-- mv_product_dashboard and mv_product_dashboard_agg are refreshed by the
-- nightly run only. Until the first run after the paste their rows are those
-- of the paste, and product_metrics_daily holds no row.
--
-- TIME. A caller whose statement timeout ends a refresh gets no refresh, no
-- log row and no daily row from that statement. The Data API's role cancels a
-- statement at 8 s (read on the staging database 2026-12-30), and the nightly
-- work took 9.5 s at 60,000 attempts in one call: so the nightly route makes
-- four calls, one for each part of refresh_report_views_part. This file is
-- pasted only when the timed run of step 71 has
-- passed on Postgres 17 (scripts/refresh-timing, --gate; the manual job
-- .github/workflows/report-timing.yml): each part alone within 3.75 s at
-- 60,000 attempts and within 1.25 s at 20,000, the four together within 0.5 s
-- at 1,000; the nightly run in one call within 0.5 s at 1,000 (its
-- 3.0 s at 20,000 is printed and decides nothing); the 15-minute run within 3.0 s at 60,000;
-- and the overdue count of the largest organisation, which the
-- Attention Center reads while a person waits, within 250 ms from 1,000 to
-- 20,000 and 500 ms at 60,000, without statistics, with fresh ones and with old
-- ones, under a normal and a generic plan. The fourth run passed; its figures and
-- the time of the paste itself stand below.
-- The first run (30 December 2026, Postgres 17.12) did not pass. The server
-- compiles a costly query to machine code before it runs it (jit, on by
-- default), and it compiles a function's query again at every call: with one
-- call for each journey enrolment the nightly run took 10.2 s at 1,000
-- attempts and 27.3 s at 20,000, and 0.5 s and 3.1 s with jit off for the
-- session. So the six functions here that read a scoring or progress view
-- or refresh a matview carry `set jit = off`: attention_overdue_count,
-- journey_enrollment_state, refresh_report_views_part, refresh_report_views
-- (which calls it), refresh_gamification_views
-- and learning_path_complete_finished. It holds for every query inside the
-- function, whoever calls it, so a read of v_journey_progress is covered. A
-- direct read of another view is not: the steps of one path took 92 to 102
-- ms with jit and 8 to 9 without. No page makes such a read until the path
-- report pages are merged; they read the steps of one path, and with jit that
-- read took 0.1 s up to 20,000 attempts and 1.3 s at 60,000 and with many
-- enrolments (the fourth run). The
-- staging database has no JIT compiler (read 2026-12-30): there the figures
-- without jit are the ones that count, and the setting changes nothing.
-- Production's own setting is read, read-only, before this file is pasted there.
-- The second run (30 December 2026, with the setting) took 0.5 s at 1,000
-- attempts, 3.3 s at 20,000 and 9.5 s at 60,000 for the nightly run in one
-- call. No view leads, so the work was cut into the four parts.
-- The fourth run (30 December 2026, Postgres 17.12, Intel Xeon 6973P-C, the
-- server's own settings) passed every limit. The middle one of three, at
-- 1,000, 20,000 and 60,000 attempts: the slowest part 0.15, 0.74 and 2.2 s;
-- the four parts together 0.34, 2.4 and 6.8 s; the nightly run in one call
-- 0.33, 2.3 and 6.8 s; the 15-minute run 0.05, 0.58 and 1.7 s; the overdue
-- count of the largest organisation, its slowest state, 17, 58 and 151 ms.
-- With many enrolments at 20,000: the slowest part 1.2 s, one call 2.9 and
-- 3.4 s, the overdue count 296 ms. A cancel at half of the single call's time
-- ended that call with nothing refreshed, and each part finished under it.
-- The time of the paste itself (30 December 2026, PGlite, Postgres 18 in
-- WebAssembly on a PC: not a server's figure): 0.8 s at 1,000 attempts and
-- 6.3 s at 20,000, nearly all of it from section 2b to the commit, which is
-- how long its locks are held (Locks, below).
-- journey_enrollment_state reads the official result of the open day through
-- a lateral subquery that ends in offset 0. Joined in the usual way, the
-- planner filled the whole context summary once for every enrolment, and the
-- two matviews that read v_journey_progress took minutes at 20,000 attempts.
-- They read mv_journey_progress now, so the nightly run works each journey
-- out once and not twice.
-- v_individual_enrollment_status (section 2) reads the course summary in the
-- same form, for the same reason: with a filter on the organisation and on
-- overdue the planner expected one enrolment and scored the whole database
-- again for each one it met, about a second at 1,000 attempts and ten at
-- 4,000, with fresh statistics too. It takes the enrolments and their due dates
-- from one view, not from two joined: with statistics older than an
-- organisation's assignments the join took over a second at 20,000. In
-- attention_overdue_count (section 6) the list of overdue enrolments is
-- materialized, so it is made once and not once per member.
-- v_path_step_status (section 2b) reads the context summary in the same form
-- as the course summary: the path arm of that count, the nightly run and the function of
-- section 11 read the steps of a whole organisation or path.
--
-- learning_path_complete_finished(uuid) completes every enrolled learner of
-- the path whose steps all read done, not only those the removed step held
-- back: a learner who finished before 0107 (note N22), and one whose steps
-- all read done with no completion for another reason (a rule relaxed since,
-- a completion the sweep has not reached), are completed by the next step
-- removed from that path. completed_at is the time of the call, so such a
-- learner gets that day's date and one late mail, and a learner past the due
-- date reads as finished late. A learner whose membership is not active,
-- or is gone, is completed like the others when still enrolled, and gets no
-- claim and so no mail. Its claims carry origin 'learner' and no
-- attempt: 0107 describes that word as the learner's own completion, and this
-- is its second use. It does not run for a step that goes in another way: a
-- course deleted (its steps go by cascade), a step row deleted directly, or
-- a course hidden, which removes no step. Those paths stay in progress until
-- a step is removed through the editor.
--
-- journey_day_funnel(uuid) of 0059 is not touched.
--
-- Who the Overview counts: the enrolments of active members. When a person
-- leaves (the membership row is removed, or is not active) their courses,
-- paths and journeys, completed ones too, leave every count and the unique
-- learners from the next nightly run and stand in not_active, so enrolled
-- plus not_active is every enrolment; they count again if the person returns.
-- A stored day keeps the counts of its day. The owner confirmed this rule on
-- 2026-12-30, for people removed, inactive or suspended. A stored day is
-- never corrected, so a change after the production paste is a new migration
-- and leaves the days before it as they are. The rule is one predicate in two readers,
-- "(d.member_active)" in mv_product_dashboard_agg and in
-- overview_unique_learners (section 9). For the other answer both become
-- "(true)" and the prose about active members changes with them: every
-- enrolment then counts and not_active is still filled.
--
-- The Overview's overdue counts enrolments and the Attention Center's count
-- (section 6) counts learners, each once, both of active members only, so the
-- two numbers still differ. The Overview's completed path is v_path_progress's status
-- (a stored completion, with no live granted retake), not the "every current
-- step done" of mv_path_enrollment_status.
--
-- The Attention Center's number changes at the paste: it counted learner and
-- course pairs, it now counts learners. An item marked as read comes back
-- once, because its key holds the count. On a database with no journey
-- enrolment the journey arm adds nothing.
--
-- The Learner feedback figures change at the paste:
-- course_feedback_summary(uuid) answers the Individual product only, and a
-- learner's newest answer is counted once per product context. Feedback
-- given inside a learning path or a journey is read through the
-- three-argument form. A reader from before phase 7 lists the comments of
-- every product under the course with no label.
--
-- ORDER (ADR 0024 steps 73 and 74; ADR 0033 step 8):
--   Staging: after 0107, 0112, 0122 and 0108, and after the phase 7 reader code is
--   on the Workers staging (the only deployed test environment, ADR 0037)
--   and in every open pull-request branch: each branch's e2e job runs its
--   own code against the staging database. Code first, then this file. The
--   two question matviews are why the order is strict: a reader from before
--   phase 7 lists each question once per product kind and once more for the
--   roll-up. The feedback view is the second reason the order is strict.
--   Production: in the owner's sitting of step 74, this file last, after the
--   release tag and 0108. Planned list: 0105, 0107, 0112, 0122, the release
--   tag, 0108, this file; 0106 is pasted already. The order is the owner's
--   yes of 2026-12-30; every paste is owner-run and has its own yes on the
--   day.
--
-- REQUIRES 0107 whole, 0112, 0122, and 0108's end state (and 0106's feedback
-- view and function). The DO block of section 0 refuses without any of them.
-- 0122 changes no row: it is required for the time. Without it every read of
-- one learner's result in one context scores every attempt of the database,
-- and the journey SQL of this file makes two such reads per enrolment. So
-- ops/0122-reverse.sql refuses while this file is applied.
--
-- THE SQL EDITOR may warn before it runs the file that a new table is created
-- without row level security. It reads the text only: report_refresh_log and
-- product_metrics_daily are created here with row level security on, in the
-- same transaction, and the after-checks refuse the paste otherwise. Run the
-- file as it is; do not let the editor add a statement.
--
-- RE-PASTE. Idempotent: `create table if not exists`, `create index if not
-- exists`, `drop policy if exists` before `create policy`, `drop trigger if
-- exists` before `create trigger`, `create or replace view`, `create or
-- replace function`, and the revoke and grant repeat cleanly; a second paste
-- changes nothing and keeps every row of report_refresh_log and of
-- product_metrics_daily. The eleven matviews (the two path, the two question
-- and the three leaderboard matviews, the two journey matviews and the two
-- Overview matviews) are dropped and created again, so a second paste
-- rebuilds their rows (the same rows, a new refreshed_at) and changes
-- nothing else.
--
-- NEVER PASTE AGAIN after this file: 0031, 0035, 0049, 0053, 0056, 0059,
-- 0073, 0087, 0090, 0099, 0106, 0107 and 0112 (the lists of 0103 and 0107
-- stand). 0106 pasted after this file stops with an error and changes
-- nothing: a view cannot lose columns.
--
-- Row writes at paste: none in any table (no row is written to
-- product_metrics_daily); the eleven matviews are filled at the paste (derived
-- rows).
--
-- Locks: sections 1 and 2 create one table, its index and one view; creating the view takes ACCESS SHARE on the relations it reads
-- until commit, which conflicts only with an ACCESS EXCLUSIVE lock. Section
-- 2b takes ACCESS EXCLUSIVE on v_path_step_status until the commit and reads
-- it and v_path_progress twice: a launch inside a learning path, a result
-- that arrives and a change of a step's or a course's pass rule read this
-- view and wait until the paste ends. So paste it on production only with no
-- learner active. A second
-- paste also takes ACCESS EXCLUSIVE briefly on report_refresh_log (row level
-- security, the policy's drop and create) and on the view (create or replace
-- view), both covered by the 5 s lock_timeout. Section 3 drops and creates two
-- materialized views: ACCESS EXCLUSIVE on each until commit. Only the
-- refresh function reads them; a refresh that holds one makes the paste
-- wait up to 5 s and roll back. Creating them runs their queries once, with
-- ACCESS SHARE on the tables the path views read; on staging about the time
-- of the nightly refresh of these two views. Section 4 takes ACCESS EXCLUSIVE
-- on the two question matviews until commit, and creating them scans
-- public.xapi_statements twice inside the paste. Unlike the path matviews
-- these two have page readers (the course Reports page and the course lens
-- of Learner Analytics): a page read waits until the commit. Section 5 takes
-- ACCESS EXCLUSIVE on mv_leaderboard and mv_learner_metrics until commit.
-- Both have readers on learner pages: the leaderboard page, the Verticals
-- board and the dashboard strip (get_my_gamification reads mv_leaderboard
-- on every dashboard load); a read waits until the commit. The 15-minute
-- refresh holds a lock on each while it runs: the paste then waits up to
-- 5 s and rolls back. Paste between two refresh runs. Creating the three
-- matviews reads v_context_attempt_summary three times inside the paste.
-- Section 6 replaces one function in place and locks no table. A call that
-- began before the commit ends on the earlier body. Section 7 replaces one
-- view and one function in place and creates one function. It takes ACCESS
-- EXCLUSIVE on v_course_feedback_responses for the replace and reads no
-- row; a read of the Learner feedback section waits until the commit.
-- Section 8 creates two functions, one view and two materialized views.
-- Creating mv_journey_progress runs journey_enrollment_state once per
-- enrolment that is not reset; a database with no journey enrolment runs
-- none. The second matview reads the first. No page reads these objects.
-- Section 9 creates one table with its trigger, one view, two materialized
-- views and three functions. The table's foreign key takes SHARE ROW
-- EXCLUSIVE on public.organizations until the commit, under the 5 s
-- lock_timeout: a read of an organisation does not wait, a write to one
-- does. Creating mv_product_dashboard reads the Individual and the path view
-- once and the journeys from mv_journey_progress; the
-- aggregate reads the dashboard and public.organizations. No page reads
-- these objects.
-- Section 10 creates one function, replaces two in place and locks no table. A
-- run that began before the commit ends on the earlier body. From then on
-- the nightly run refreshes five matviews more and writes two tables.
-- Section 11 creates one function and locks no table.
-- Section 12 creates one function and one trigger. The trigger takes SHARE
-- ROW EXCLUSIVE on public.gamification_settings until the commit, under the
-- 5 s lock_timeout: a read of the settings does not wait, a write to them
-- does. It comes late in the file so that the lock is short.
-- Paste in the window with no nightly, no e2e job and no harness.
-- lock_timeout 5 s: if a lock is not granted the whole file rolls back and
-- can simply be pasted again.
--
-- Grants (literal, none relies on default privileges; scripts/check-migration-grants.mjs): report_refresh_log:
-- every privilege revoked from public, anon, authenticated and service_role,
-- then select granted to service_role. v_individual_enrollment_status:
-- every privilege revoked from public, anon, authenticated and service_role,
-- then select granted to authenticated and service_role (the form of 0107's
-- new views; authenticated reads it on the learner's session).
-- mv_path_enrollment_status and mv_path_performance: every privilege
-- revoked from public, anon, authenticated and service_role, then select
-- granted to service_role (nothing for anon or authenticated, as 0049
-- ordered). mv_course_interaction_breakdown and
-- mv_course_interaction_top_wrong: every privilege revoked from public,
-- anon, authenticated and service_role, then select granted to service_role
-- (0049's state). mv_leaderboard, mv_learner_metrics and
-- mv_product_leaderboard: every privilege revoked from public, anon,
-- authenticated and service_role, then select granted to service_role
-- (0073's state for the first two). attention_overdue_count(uuid): execute
-- revoked from public, anon and authenticated and granted to service_role,
-- 0087's two statements restated. v_course_feedback_responses: every
-- privilege revoked from public, anon, authenticated and service_role, then
-- select granted to service_role. Both forms of course_feedback_summary:
-- every privilege revoked from public, anon, authenticated and
-- service_role, then execute granted to service_role (0106's statements
-- restated). journey_enrollment_state(uuid) and
-- journey_day_funnel_svc(uuid, uuid): every privilege revoked from public,
-- anon, authenticated and service_role, then execute granted to
-- service_role. v_journey_progress, mv_journey_progress (a row per learner
-- and journey) and mv_journey_enrollment_status: every
-- privilege revoked from public, anon, authenticated and service_role, then
-- select granted to service_role. product_metrics_daily,
-- v_product_enrollments, mv_product_dashboard and mv_product_dashboard_agg:
-- every privilege revoked from public, anon, authenticated and service_role,
-- then select granted to service_role (no API role writes the table; only
-- snapshot_product_metrics() does, as security definer).
-- overview_unique_learners(uuid), snapshot_product_metrics() and
-- product_metrics_daily_append_only(): every privilege revoked from public,
-- anon, authenticated and service_role, then execute granted to
-- service_role. refresh_report_views_part(integer), refresh_report_views()
-- and refresh_gamification_views(): execute revoked from public, anon and authenticated and granted to
-- service_role, for the last two 0112's statements restated.
-- learning_path_complete_finished(uuid): every privilege revoked from public,
-- anon, authenticated and service_role, then execute granted to
-- service_role. gamification_settings_timezone_guard(): every privilege
-- revoked from public, anon, authenticated and service_role and nothing
-- granted (a trigger's function needs no privilege of the writer).
--
-- RETENTION: report_refresh_log grows by about 200 rows a day (two for each
-- 15-minute run, twelve for the nightly one). Its rows are kept 90 days. The
-- owner removes
-- older rows with one statement, in the SQL editor with the role selector on
-- postgres (monthly is enough):
--   delete from public.report_refresh_log where refreshed_at < now() - interval '90 days';
--
-- BEFORE the apply (read-only; record the answers with the paste):
--   select to_regclass('public.report_refresh_log') as has_log,
--          to_regclass('public.v_individual_enrollment_status') as has_view,
--          to_regclass('public.context_derive_log') as derive_log_still_there,
--          to_regprocedure('public.sweep_completion_side_effects_timed(integer,integer)') as has_0112;
--   (expected: null, null, null, not null)
--   select c.relname, c.relacl from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('mv_path_enrollment_status', 'mv_path_performance', 'mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong', 'mv_leaderboard', 'mv_learner_metrics');
--   select * from public.mv_path_enrollment_status order by path_id;
--   select * from public.mv_path_performance order by path_id;
--   (the numbers change at the paste: they move from Individual results to
--   the path's own; the reverse script gives back select for service_role
--   and nothing else)
--   select count(*) as rows, sum(total_responses) as answers from public.mv_course_interaction_breakdown;
--   select count(*) from public.mv_course_interaction_top_wrong;
--   select count(*) from public.xapi_statements where verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered');
--   (the answers drop at the paste: previews, revision visits and reset
--   attempts are no longer counted; and they split by product kind)
--   select organization_id, count(*) as rows, count(avg_score) as with_score, count(rank_highest_scorer) as ranked from public.mv_leaderboard group by 1 order by 1;
--   select organization_id, user_id, avg_score, rank_highest_scorer from public.mv_leaderboard where avg_score is not null order by 1, 2;
--   select organization_id, count(*) as members, sum(courses_assigned) as assigned, sum(courses_completed) as completed, count(avg_score) as with_score from public.mv_learner_metrics group by 1 order by 1;
--   select organization_id, user_id, courses_assigned, courses_completed, avg_score from public.mv_learner_metrics where courses_assigned > 0 order by 1, 2;
--   (download the two lists as CSV; the numbers move at the paste: averages
--   take path scores too; completed is counted in the product that enrols
--   the learner, by an official result; assigned does not move)
--   select o.id, o.slug, a.overdue_count, a.latest_due from public.organizations o cross join lateral public.attention_overdue_count(o.id) a where a.overdue_count > 0 order by o.slug;
--   (the earlier count: learner and course pairs)
--   select p.proacl from pg_proc p where p.oid = 'public.attention_overdue_count(uuid)'::regprocedure;
--   select c.relacl from pg_class c where c.oid = 'public.v_course_feedback_responses'::regclass;
--   select p.oid::regprocedure, p.proacl from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'course_feedback_summary';
--   (expected: one row)
--   select count(*) as rows, count(*) filter (where is_latest) as counted, count(distinct course_id) as courses from public.v_course_feedback_responses;
--   select ca.context_kind, count(*) as rows, count(distinct v.course_id) as courses from public.v_course_feedback_responses v join public.course_attempts ca on ca.id = v.attempt_id group by 1 order by 1;
--   (the path and journey rows leave the course's own figures at the paste)
--   select count(*) as enrolments, count(*) filter (where status <> 'reset') as counted from public.journey_enrollments;
--   select p.proacl from pg_proc p where p.oid = 'public.journey_day_funnel(uuid)'::regprocedure;
--   (the funnel's privileges do not change at the paste)
--   select 'individual summary' as arm, count(*) as duplicates from (select course_id, user_id from public.v_course_attempt_summary group by 1, 2 having count(*) > 1) d union all select 'individual terms', count(*) from (select course_id, user_id from public.v_course_enrollment_terms group by 1, 2 having count(*) > 1) d union all select 'path', count(*) from (select path_id, user_id from public.v_path_progress group by 1, 2 having count(*) > 1) d;
--   (expected: 0 on each of the three rows; a duplicate makes the paste fail
--   at the dashboard's unique index and changes nothing)
--   select gs.organization_id, gs.timezone from public.gamification_settings gs where not exists (select 1 from pg_catalog.pg_timezone_names n where lower(n.name) = lower(gs.timezone) and n.name !~* '^(posix|right)/' and lower(n.name) not in ('factory', 'localtime', 'posixrules')) order by 1;
--   (expected: no row; sections 0 and 12 refuse the paste while there is one,
--   with the count only. Correct the value first, for example to Asia/Kolkata,
--   with the organisation's agreement: it moves the organisation's day)
--   select count(*) from public.xapi_statements s where s.verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered') and s.raw->'result'->'success' is not null and jsonb_typeof(s.raw->'result'->'success') <> 'boolean';
--   (record the number with the paste; it does not refuse it. A text "true"
--   counted as correct before and counts as neither after)
--   select count(*) from public.journey_enrollments e join public.journey_programs p on p.id = e.program_id where p.organization_id <> e.organization_id;
--   (expected: 0; such an enrolment is in no report after the paste)
--
-- AFTER the apply: the after-checks of section 13 run inside this file. To read the result by hand:
--   select r.rol, p.priv, has_table_privilege(r.rol, 'public.report_refresh_log', p.priv) as on_log,
--          has_table_privilege(r.rol, 'public.v_individual_enrollment_status', p.priv) as on_view,
--          has_table_privilege(r.rol, 'public.mv_path_enrollment_status', p.priv) as on_path_status,
--          has_table_privilege(r.rol, 'public.mv_path_performance', p.priv) as on_path_performance,
--          has_table_privilege(r.rol, 'public.mv_course_interaction_breakdown', p.priv) as on_breakdown,
--          has_table_privilege(r.rol, 'public.mv_course_interaction_top_wrong', p.priv) as on_top_wrong,
--          has_table_privilege(r.rol, 'public.mv_leaderboard', p.priv) as on_leaderboard,
--          has_table_privilege(r.rol, 'public.mv_learner_metrics', p.priv) as on_learner_metrics,
--          has_table_privilege(r.rol, 'public.mv_product_leaderboard', p.priv) as on_product_leaderboard
--   from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
--   cross join (values ('select'), ('insert'), ('update'), ('delete')) as p(priv);
--   (on_log, on_path_status, on_path_performance, on_breakdown,
--   on_top_wrong, on_leaderboard, on_learner_metrics and
--   on_product_leaderboard true only for service_role select; on_view true
--   only for select by authenticated and service_role)
--   select status, count(*) from public.v_individual_enrollment_status group by 1 order by 1;
--   select pg_get_viewdef('public.v_path_step_status'::regclass) ~* 'offset 0' as steps_are_0109s, c.reloptions, c.relacl from pg_class c where c.oid = 'public.v_path_step_status'::regclass;
--   (true after this file, false before it and after its reverse; security_invoker=on;
--   select for authenticated and service_role)
--   select c.relname, c.relacl from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('mv_path_enrollment_status', 'mv_path_performance');
--   select * from public.mv_path_enrollment_status order by path_id;
--   select * from public.mv_path_performance order by path_id;
--   select m.path_id, m.total_enrolled, m.completed, v.enrolled, v.all_done
--     from public.mv_path_enrollment_status m
--     full join (select path_id, count(*) as enrolled, count(*) filter (where steps_done >= steps_total) as all_done
--                  from public.v_path_progress where steps_total > 0 group by path_id) v using (path_id)
--    where m.total_enrolled is distinct from v.enrolled or m.completed is distinct from v.all_done;
--   (expected: no row, right after the paste)
--   select context_kind, count(*) as rows, sum(total_responses) as answers from public.mv_course_interaction_breakdown group by 1 order by 1;
--   select count(*) from (
--     select course_id, interaction_id,
--            sum(total_responses)   filter (where context_kind <> 'all') as kinds_total,
--            max(total_responses)   filter (where context_kind = 'all')  as all_total,
--            sum(distinct_learners) filter (where context_kind <> 'all') as kinds_learners,
--            max(distinct_learners) filter (where context_kind <> 'all') as top_kind_learners,
--            max(distinct_learners) filter (where context_kind = 'all')  as all_learners
--       from public.mv_course_interaction_breakdown group by 1, 2) x
--    where all_total is distinct from kinds_total or all_learners > kinds_learners or all_learners < top_kind_learners;
--   (expected: 0)
--   select organization_id, count(*) as rows, count(avg_score) as with_score, count(rank_highest_scorer) as ranked from public.mv_leaderboard group by 1 order by 1;
--   select organization_id, user_id, avg_score, rank_highest_scorer from public.mv_leaderboard where avg_score is not null order by 1, 2;
--   select organization_id, count(*) as members, sum(courses_assigned) as assigned, sum(courses_completed) as completed, count(avg_score) as with_score from public.mv_learner_metrics group by 1 order by 1;
--   select organization_id, user_id, courses_assigned, courses_completed, avg_score from public.mv_learner_metrics where courses_assigned > 0 order by 1, 2;
--   select context_kind, (instance_id = '00000000-0000-0000-0000-000000000000') as roll_up, count(*) as rows, sum(completions) as completions from public.mv_product_leaderboard group by 1, 2 order by 1, 2;
--   select count(*) from public.mv_learner_metrics where courses_completed > courses_assigned;
--   (expected: 0)
--   the learners whose completed count moved (0073's count written inline):
--   select m.organization_id, m.user_id, m.courses_completed, b.completed_before
--     from public.mv_learner_metrics m
--     join (
--          with ent as (
--            select c.organization_id, e.course_id, e.user_id
--            from public.v_course_enrollments_expanded e
--            join public.courses c on c.id = e.course_id and c.is_active
--            union
--            select c.organization_id, lpc.course_id, pe.user_id
--            from public.v_path_enrollments_expanded pe
--            join public.learning_path_courses lpc on lpc.path_id = pe.path_id
--            join public.courses c on c.id = lpc.course_id and c.is_active
--          ),
--          done as (
--            select distinct cv.course_id, ca.user_id
--            from public.course_attempts ca
--            join public.course_versions cv on cv.id = ca.course_version_id
--            where ca.completion_status = 'completed' or ca.success_status = 'passed'
--          )
--          select om.organization_id, om.user_id,
--                 count(distinct ent.course_id) filter (where d.user_id is not null) as completed_before
--            from public.organization_members om
--            left join ent on ent.organization_id = om.organization_id and ent.user_id = om.user_id
--            left join done d on d.user_id = om.user_id and d.course_id = ent.course_id
--           group by om.organization_id, om.user_id) b
--       on b.organization_id = m.organization_id and b.user_id = m.user_id
--    where m.courses_completed is distinct from b.completed_before
--    order by 1, 2;
--   select o.id, o.slug, a.overdue_count, a.latest_due from public.organizations o cross join lateral public.attention_overdue_count(o.id) a where a.overdue_count > 0 order by o.slug;
--   (now learners)
--   select r.rol, has_function_privilege(r.rol, 'public.attention_overdue_count(uuid)', 'execute') as may_call from (values ('anon'), ('authenticated'), ('service_role')) as r(rol);
--   (true only for service_role)
--   select 'individual' as arm, s.organization_id, count(distinct s.user_id) as learners from public.v_individual_enrollment_status s join public.organization_members m on m.organization_id = s.organization_id and m.status = 'active' and m.user_id = s.user_id where s.overdue group by 2
--   union all
--   select 'path', p.organization_id, count(distinct p.user_id) from public.v_path_progress p join public.organization_members m on m.organization_id = p.organization_id and m.status = 'active' and m.user_id = p.user_id where p.overdue group by 2
--   order by 2, 1;
--   (per organisation the function's count is at least the larger of these
--   two arms and at most their sum plus the journey arm's learners)
--   select context_kind, count(*) as rows, count(*) filter (where is_latest) as counted, count(distinct course_id) as courses from public.v_course_feedback_responses group by 1 order by 1;
--   (rows in total equal the earlier rows; counted is at least the earlier
--   counted)
--   select count(*) from public.v_course_feedback_responses v where v.context_kind not in ('individual', 'path', 'journey') or (v.context_kind = 'path') <> (v.learning_path_id is not null) or (v.context_kind = 'journey') <> (v.journey_program_id is not null);
--   (expected: 0)
--   select r.rol, has_table_privilege(r.rol, 'public.v_course_feedback_responses', 'select') as on_view, has_function_privilege(r.rol, 'public.course_feedback_summary(uuid)', 'execute') as on_one, has_function_privilege(r.rol, 'public.course_feedback_summary(uuid, text, uuid)', 'execute') as on_three from (values ('anon'), ('authenticated'), ('service_role')) as r(rol);
--   (true only for service_role)
--   select count(*) from public.v_journey_progress;
--   (equals counted, before the apply, less the enrolments whose program is
--   another organisation's, the last read before the apply)
--   select status, count(*), count(*) filter (where overdue) as overdue from public.v_journey_progress group by 1 order by 1;
--   select * from public.mv_journey_enrollment_status order by program_id, version_id;
--   select coalesce(sum(total_enrolled), 0) from public.mv_journey_enrollment_status;
--   (equals the view's count)
--   select (select count(*) from public.mv_journey_progress) as kept, (select count(*) from (select * from public.mv_journey_progress except select * from public.v_journey_progress) x) as differ;
--   (kept equals the view's count and differ is 0, right after the paste)
--   select r.rol, has_table_privilege(r.rol, 'public.v_journey_progress', 'select') as on_view, has_table_privilege(r.rol, 'public.mv_journey_progress', 'select') as on_progress, has_table_privilege(r.rol, 'public.mv_journey_enrollment_status', 'select') as on_matview, has_function_privilege(r.rol, 'public.journey_enrollment_state(uuid)', 'execute') as on_state, has_function_privilege(r.rol, 'public.journey_day_funnel_svc(uuid, uuid)', 'execute') as on_funnel from (values ('anon'), ('authenticated'), ('service_role')) as r(rol);
--   (true only for service_role)
--   select (select count(*) from public.v_individual_enrollment_status) as individual, (select count(*) from public.v_path_progress) as path, (select count(*) from public.v_journey_progress) as journey, (select count(*) from public.mv_product_dashboard) as dashboard;
--   (dashboard equals the sum of the other three, right after the paste)
--   select product_kind, sum(enrolled) as enrolled, sum(overdue) as overdue, sum(not_active) as not_active from public.mv_product_dashboard_agg where instance_id = '00000000-0000-0000-0000-000000000000' group by 1 order by 1;
--   (enrolled plus not_active of the all row equals the dashboard's count; the
--   all row equals the sum of the other three kinds in each column)
--   select count(*) from public.product_metrics_daily;
--   (expected: 0 after the first paste; the paste writes no row)
--   select r.rol, has_function_privilege(r.rol, 'public.refresh_report_views()', 'execute') as on_nightly, has_function_privilege(r.rol, 'public.refresh_report_views_part(integer)', 'execute') as on_part, has_function_privilege(r.rol, 'public.refresh_gamification_views()', 'execute') as on_quarter_hour from (values ('anon'), ('authenticated'), ('service_role')) as r(rol);
--   (true only for service_role)
--   after the first nightly run (it refreshes; the paste does not):
--   select view_name, refreshed_at, duration_ms, rows, error from public.report_refresh_log order by refreshed_at desc, view_name limit 30;
--   (the nightly run writes twelve rows, product_metrics_snapshot among them,
--   the 15-minute run two; error null on each)
--   select snapshot_date, count(*) as rows, count(distinct organization_id) as organisations from public.product_metrics_daily group by 1 order by 1 desc limit 5;
--   (one new day per night, with the rows the run log gives for
--   product_metrics_snapshot)
--   select r.rol, has_table_privilege(r.rol, 'public.product_metrics_daily', 'select') as on_daily, has_table_privilege(r.rol, 'public.v_product_enrollments', 'select') as on_view, has_table_privilege(r.rol, 'public.mv_product_dashboard', 'select') as on_dashboard, has_table_privilege(r.rol, 'public.mv_product_dashboard_agg', 'select') as on_agg, has_function_privilege(r.rol, 'public.overview_unique_learners(uuid)', 'execute') as on_learners, has_function_privilege(r.rol, 'public.snapshot_product_metrics()', 'execute') as on_snapshot from (values ('anon'), ('authenticated'), ('service_role')) as r(rol);
--   (true only for service_role)
--   select r.rol, has_function_privilege(r.rol, 'public.learning_path_complete_finished(uuid)', 'execute') as may_call from (values ('anon'), ('authenticated'), ('service_role')) as r(rol);
--   (true only for service_role)
--   the learners the next step removal on each path would complete, besides
--   those whose last open step it takes away (no row is written):
--   select p.path_id, count(*) as learners from public.v_path_progress p where not p.completed and p.steps_total > 0 and p.steps_done = p.steps_total group by 1 order by 1;
--
--   the counts per product against the counts by context, right after a
--   refresh (a read and not a check of the paste, which a write in between
--   would refuse):
--   select what, kind, report, by_context from (
--     select 'answers' as what, context_kind as kind, sum(total_responses) as report from public.mv_course_interaction_breakdown where context_kind <> 'all' group by 2
--     union all
--     select 'results', context_kind, sum(completions) from public.mv_product_leaderboard where instance_id <> '00000000-0000-0000-0000-000000000000' group by 2) r
--     full join (
--     select 'answers' as what, ca.context_kind as kind, count(*) as by_context from public.xapi_statements s join public.course_attempts ca on ca.id = s.attempt_id
--      where s.verb in ('http://adlnet.gov/expapi/verbs/answered', 'answered') and s.raw->'object'->>'id' is not null and not ca.is_revision and ca.context_kind <> 'preview' and ca.status <> 'abandoned' group by 2
--     union all
--     select 'results', s.context_kind, count(*) from public.v_context_attempt_summary s join public.courses c on c.id = s.course_id
--       join public.organization_members om on om.organization_id = c.organization_id and om.user_id = s.user_id
--      where s.context_kind in ('individual', 'path') and s.official_attempt_id is not null group by 2) b using (what, kind)
--    where report is distinct from by_context;
--   (expected: no row)
--
--   select t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) from pg_trigger t where t.tgrelid = 'public.gamification_settings'::regclass and not t.tgisinternal;
--   (one row more than before: gamification_settings_timezone_guard, enabled)
--
-- REVERSE: ops/0109-reverse.sql, staging only. It
-- restores mv_path_enrollment_status (0099), mv_path_performance (0090),
-- mv_course_interaction_breakdown (0031), mv_course_interaction_top_wrong
-- (0035), mv_leaderboard and mv_learner_metrics (0073) statement for
-- statement, with select for service_role only, and
-- attention_overdue_count(uuid) (0087) statement for statement, with
-- execute for service_role only and its comment removed, and
-- v_path_step_status (0107), with its option, comment and grants. It also drops
-- v_course_feedback_responses and creates it from 0106 (a view cannot lose
-- columns), restores course_feedback_summary(uuid) from 0106 statement for
-- statement, with its comment and with execute for service_role only, and
-- drops course_feedback_summary(uuid, text, uuid). It restores
-- refresh_report_views() and refresh_gamification_views() from 0112, each
-- statement, comment and grant copied without a change, before the matviews
-- and the function they name are dropped, and drops
-- refresh_report_views_part(integer). It drops the time zone guard's
-- trigger and function (every stored value stays as it is),
-- learning_path_complete_finished(uuid) (the completions and claims it wrote
-- stay: a path completion is never undone), snapshot_product_metrics(), overview_unique_learners(uuid),
-- mv_product_dashboard_agg, mv_product_dashboard, v_product_enrollments,
-- product_metrics_daily and product_metrics_daily_append_only(), then
-- mv_journey_enrollment_status, mv_journey_progress, v_journey_progress,
-- journey_enrollment_state(uuid) and journey_day_funnel_svc(uuid, uuid), then
-- mv_product_leaderboard, v_individual_enrollment_status and
-- report_refresh_log; save the rows of report_refresh_log and of
-- product_metrics_daily first (its header). A code rollback never needs it.

begin;

-- A lock wait must never queue the app's reads and writes behind this file:
-- if a lock is not granted within 5 s the whole transaction rolls back
-- cleanly and can simply be applied again.
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 0. Prerequisites: 0107 whole, 0112, 0122, 0108's end state, 0106, and the
-- stored time zone names
-- ---------------------------------------------------------------------------
-- Every test but the last reads the catalog only, by to_regclass, to_regprocedure and
-- pg_attribute, pg_trigger and pg_proc rows, and is null-safe: a missing
-- object reads as missing, never as a null that passes. The last reads
-- gamification_settings and answers with a count only: section 8 fills
-- matviews that read each organisation's day, and one unknown name stops them
-- for every organisation. The rows are listed by the header's BEFORE read.
do $$
declare
  v_refused text[] := '{}';
  v_missing text[];
  v_name    text;
  v_count   bigint;
begin
  -- (a) 0107 whole
  v_missing := '{}';
  if not exists (select 1 from pg_attribute a
                  where a.attrelid = to_regclass('public.course_attempts') and a.attname = 'context_kind'
                    and a.attnotnull and not a.attisdropped) then
    v_missing := v_missing || 'course_attempts.context_kind (not null)'::text;
  end if;
  if to_regprocedure('public.launch_context(uuid,uuid,uuid,uuid,uuid,uuid,integer)') is null then
    v_missing := v_missing || 'launch_context(uuid, uuid, uuid, uuid, uuid, uuid, integer)'::text;
  end if;
  if to_regprocedure('public.record_learning_activity(uuid,boolean)') is null then
    v_missing := v_missing || 'record_learning_activity(uuid, boolean)'::text;
  end if;
  foreach v_name in array array['v_context_attempt_summary', 'v_path_step_status', 'v_path_progress',
                                'v_course_enrollment_terms', 'learning_path_completions'] loop
    if to_regclass('public.' || v_name) is null then
      v_missing := v_missing || v_name;
    end if;
  end loop;
  if cardinality(v_missing) > 0 then
    v_refused := v_refused || format('0107 is not applied whole (missing: %s)', array_to_string(v_missing, ', '));
  end if;

  -- (b) 0112: the timed sweep, and both refresh bodies call it with its box
  v_missing := '{}';
  if to_regprocedure('public.sweep_completion_side_effects_timed(integer,integer)') is null then
    v_missing := v_missing || 'sweep_completion_side_effects_timed(integer, integer)'::text;
  end if;
  foreach v_name in array array['public.refresh_report_views()', 'public.refresh_gamification_views()'] loop
    if coalesce((select position('sweep_completion_side_effects_timed(200, 1500)' in p.prosrc)
                   from pg_proc p where p.oid = to_regprocedure(v_name)), 0) = 0 then
      v_missing := v_missing || format('the 1500 ms box in %s', v_name);
    end if;
  end loop;
  if cardinality(v_missing) > 0 then
    v_refused := v_refused || format('0112 is not applied (missing: %s)', array_to_string(v_missing, ', '));
  end if;

  -- (c) 0122: both scoring views read the scored rows once (their official
  -- flag names it); a missing view reads as not applied
  v_missing := '{}';
  foreach v_name in array array['v_context_attempt_scoring', 'v_course_attempt_scoring'] loop
    if coalesce(position('is_official' in pg_get_viewdef(to_regclass('public.' || v_name))), 0) = 0 then
      v_missing := v_missing || v_name;
    end if;
  end loop;
  if cardinality(v_missing) > 0 then
    v_refused := v_refused || format('0122 is not applied (not in one pass: %s)', array_to_string(v_missing, ', '));
  end if;

  -- (d) 0108's end state: the paste window is closed
  v_missing := '{}';
  if to_regclass('public.context_derive_log') is not null then
    v_missing := v_missing || 'context_derive_log is still present'::text;
  end if;
  if exists (select 1 from pg_trigger t
              where t.tgrelid = to_regclass('public.course_attempts')
                and t.tgname = 'course_attempts_context_derive' and not t.tgisinternal) then
    v_missing := v_missing || 'the trigger course_attempts_context_derive is still present'::text;
  end if;
  if not exists (select 1 from pg_attribute a
                  where a.attrelid = to_regclass('public.journey_versions') and a.attname = 'day_ids'
                    and a.attnotnull and not a.attisdropped) then
    v_missing := v_missing || 'journey_versions.day_ids still allows null'::text;
  end if;
  if cardinality(v_missing) > 0 then
    v_refused := v_refused || format('0108 is not applied (%s)', array_to_string(v_missing, '; '));
  end if;

  -- (e) 0106: the feedback view and its summary function
  v_missing := '{}';
  if to_regclass('public.v_course_feedback_responses') is null then
    v_missing := v_missing || 'v_course_feedback_responses'::text;
  end if;
  if to_regprocedure('public.course_feedback_summary(uuid)') is null then
    v_missing := v_missing || 'course_feedback_summary(uuid)'::text;
  end if;
  if cardinality(v_missing) > 0 then
    v_refused := v_refused || format('0106 is not applied (missing: %s)', array_to_string(v_missing, ', '));
  end if;

  -- (f) every stored time zone is a name the database and the app know, by the
  -- test of section 12
  select count(*) into v_count
    from public.gamification_settings gs
   where not exists (select 1 from pg_catalog.pg_timezone_names n where lower(n.name) = lower(gs.timezone)
                       and n.name !~* '^(posix|right)/' and lower(n.name) not in ('factory', 'localtime', 'posixrules'));
  if v_count > 0 then
    v_refused := v_refused || format('%s row(s) of gamification_settings hold a time zone name the database or the app does not know', v_count);
  end if;

  if cardinality(v_refused) > 0 then
    raise exception '0109 refused: %. Nothing changed.', array_to_string(v_refused, '; ')
      using hint = 'ADR 0024 step 21: 0109 goes after 0107, 0112, 0122 and 0108.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 1. public.report_refresh_log (step 21): one row per refreshed view per run
-- ---------------------------------------------------------------------------
create table if not exists public.report_refresh_log (
  id           uuid primary key default gen_random_uuid(),
  view_name    text not null,
  refreshed_at timestamptz not null default now(),
  duration_ms  numeric not null,
  rows         bigint,
  error        text
);

create index if not exists report_refresh_log_view_time_idx
  on public.report_refresh_log (view_name, refreshed_at desc);

comment on table public.report_refresh_log is
  'One row per refreshed view per run of a refresh function (ADR 0024 step 21): the view''s name, the time, the duration in ms, the row count and the error, null when it refreshed. No learner data: of an error the refresh functions write its code and the start of its message up to the first double quote, where a stored value could follow, and never its detail. Written only by the refresh functions; service_role reads it.';

alter table public.report_refresh_log enable row level security;
drop policy if exists "no direct access to report_refresh_log" on public.report_refresh_log;
create policy "no direct access to report_refresh_log" on public.report_refresh_log
  for all
  using (false)
  with check (false);

-- service_role is named in the revoke (the 0103 form), so a project's default
-- privileges cannot leave it a write the record does not grant.
revoke all on public.report_refresh_log from public, anon, authenticated, service_role;
grant select on public.report_refresh_log to service_role;

-- ---------------------------------------------------------------------------
-- 2. public.v_individual_enrollment_status (step 52): the Individual status
-- ---------------------------------------------------------------------------
-- One row per (course, learner) of v_course_enrollments_expanded. The
-- enrolments are read from v_course_enrollment_terms, which has a row exactly
-- where that view has one (0107, section 4e) and carries the due date as well:
-- joining the two made the due dates again for every enrolment whenever the
-- planner expected few of them (TIME, in the header). organization_id
-- and pass_required are the course's (courses, by join; no view calls
-- instance_pass_required, whose execute a learner does not hold). The
-- official result is v_course_attempt_summary's, the Individual context of
-- 0107. status is one of four words, tested in this order (the four-way split
-- of step 52 on top of courseStatus() and officialDone()):
--   1. in_progress  an official attempt exists and a granted retake is live:
--                   the reading of v_path_step_status (0107, section 4f),
--                   with the Individual context's key
--   2. failed       an official attempt exists and its result is failed,
--                   whatever the course's pass rule
--   3. completed    an official attempt exists and it passed, or the course
--                   does not require a pass
--   4. in_progress  an official attempt exists (a pass is required and the
--                   package gave no pass or fail yet)
--   5. in_progress  some attempt of the context is live (the summary's
--                   live_attempt_count above 0, the 0099 meaning)
--   6. not_started  otherwise: no row, or only reset rows
-- passed keeps what completed does not say: the official result passed.
-- done is the Individual rule's "the official result is done" (step 52):
-- an official attempt exists and it passed, or the course does not require
-- a pass. It is the standing result's and does not follow status: while a
-- granted retake is live, status reads in_progress and done keeps the
-- standing result (ADR 0014 steps 7 and 10; the reading of v_path_progress,
-- 0107 section 4g, build note N11), and a failed result on a course that
-- requires no pass reads failed and is done.
-- started_at is the earliest started_at of the learner's Individual rows
-- that are not revision rows and not abandoned (the Individual key holds no
-- preview). completed_at is the standing official attempt's completed_at
-- when done, else null. due_at is v_course_enrollment_terms' (decision A9);
-- overdue is a past due date on an enrolment that is not done.
-- A reader that splits every enrolment once reads status; no reader takes
-- done from status.
-- The official result is read one learner and course at a time, by a lateral
-- subquery that ends in offset 0 (TIME, in the header). An enrolment with no
-- attempt keeps its row.
create or replace view public.v_individual_enrollment_status with (security_invoker = on) as
select
  e.course_id,
  e.user_id,
  c.organization_id,
  st.status,
  coalesce(s.official_status = 'passed', false) as passed,
  s.official_score,
  sa.started_at,
  case when d.done then oa.completed_at end as completed_at,
  e.due_at,
  (e.due_at is not null and e.due_at < now() and not d.done) as overdue
from public.v_course_enrollment_terms e
join public.courses c on c.id = e.course_id
left join lateral (
  select v.official_status, v.official_score, v.official_attempt_id, v.live_attempt_count
    from public.v_course_attempt_summary v
   where v.course_id = e.course_id and v.user_id = e.user_id
  offset 0
) s on true
left join public.course_attempts oa
  on oa.id = s.official_attempt_id
left join (
  select
    cv.course_id,
    ca.user_id,
    min(ca.started_at) as started_at
  from public.course_attempts ca
  join public.course_versions cv on cv.id = ca.course_version_id
  where ca.context_key = 'individual'
    and not ca.is_revision
    and ca.status <> 'abandoned'
  group by cv.course_id, ca.user_id
) sa
  on sa.course_id = e.course_id and sa.user_id = e.user_id
cross join lateral (
  select
    bool_or(ca.completion_status is distinct from 'completed'
            and ca.success_status is distinct from 'passed'
            and exists (
              select 1 from public.attempt_requests ar
               where ar.used_attempt_id = ca.id
                 and ar.status = 'approved'
            )) as retake_live
  from public.course_attempts ca
  join public.course_versions cv on cv.id = ca.course_version_id
  where ca.user_id = e.user_id
    and cv.course_id = e.course_id
    and ca.context_key = 'individual'
    and ca.status = 'in_progress'
    and not ca.is_revision
) a
cross join lateral (
  select (s.official_attempt_id is not null
          and (coalesce(s.official_status = 'passed', false) or not c.pass_required)) as done
) d
cross join lateral (
  select case
    when s.official_attempt_id is not null and coalesce(a.retake_live, false) then 'in_progress'
    when s.official_attempt_id is not null and s.official_status = 'failed' then 'failed'
    when d.done then 'completed'
    when s.official_attempt_id is not null then 'in_progress'
    when coalesce(s.live_attempt_count, 0) > 0 then 'in_progress'
    else 'not_started'
  end as status
) st;

alter view public.v_individual_enrollment_status set (security_invoker = on);

comment on view public.v_individual_enrollment_status is
  'One row per (course, learner) enrolled on the course as an Individual course (ADR 0024 step 52): the status in four words (not_started, in_progress, completed, failed) from the official attempt of the Individual context, passed, the official score, started_at, completed_at, due_at and overdue. completed_at and overdue read whether the standing official result is done, not status: a live granted retake changes neither (ADR 0014 steps 7 and 10).';

revoke all on public.v_individual_enrollment_status from public, anon, authenticated, service_role;
grant select on public.v_individual_enrollment_status to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2b. public.v_path_step_status (0107, section 4f): read one learner at a time
-- ---------------------------------------------------------------------------
-- The view of 0107 with one join changed: the summary of the path's context
-- is read through a lateral subquery that ends in offset 0, for the reason
-- given for section 2 (TIME, in the header). The columns, their order and
-- types and every row stay as they are; the option, the comment and the
-- grants are 0107's, restated. It stands before section 3 because the two
-- path matviews, and the Overview's later, are filled through this view.
--
-- The guard: the count and an md5 of every row of v_path_step_status and of
-- v_path_progress, which reads it, are taken before and after the replace,
-- and any difference raises and rolls the whole file back. Both blocks stand
-- in this transaction, so now() is the same in both. An attempt or an
-- enrolment that another session commits between the two readings is a
-- difference too, and so is a row the 15-minute job writes: nothing is wrong
-- then, and the file is pasted again at a quiet moment. Refused twice with no
-- learner and no job running, it is not that: stop and report.
do $$
begin
  perform set_config('lms_0109.path_steps', (select count(*) || ':' || md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.v_path_step_status x), true);
  perform set_config('lms_0109.path_progress', (select count(*) || ':' || md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.v_path_progress x), true);
end
$$;

create or replace view public.v_path_step_status with (security_invoker = on) as
select
  pe.path_id,
  pe.user_id,
  lpc.course_id,
  lp.organization_id,
  lpc.step_number,
  lpc.release_at,
  r.pass_required,
  (r.passed_by_rule or f.done_at is not null) as passed_ever,
  r.passed_by_rule,
  f.done_at as done_recorded_at,
  s.official_status as latest_result,
  s.official_score as latest_score,
  (r.passed_by_rule or f.done_at is not null) as done,
  s.official_attempt_id,
  coalesce(a.retake_live, false) as retake_live,
  (not (r.passed_by_rule or f.done_at is not null)
   and coalesce(s.official_status = 'failed', false)
   and not coalesce(a.retake_live, false)) as failed,
  coalesce(a.open_attempt, false) as open_attempt,
  coalesce(s.passed_in_window, false) as passed_in_window
from public.v_path_enrollments_expanded pe
join public.learning_paths lp on lp.id = pe.path_id
join public.learning_path_courses lpc on lpc.path_id = pe.path_id
join public.courses c on c.id = lpc.course_id
left join lateral (
  select v.official_status, v.official_score, v.official_attempt_id, v.passed_in_window, v.scored_attempts
    from public.v_context_attempt_summary v
   where v.course_id = lpc.course_id and v.user_id = pe.user_id
     and v.context_key = 'path:' || pe.path_id::text
  offset 0
) s on true
left join public.learning_path_step_completions f
  on f.path_id = pe.path_id
 and f.user_id = pe.user_id
 and f.course_id = lpc.course_id
cross join lateral (
  select
    coalesce(lpc.pass_required, c.pass_required) as pass_required,
    case when coalesce(lpc.pass_required, c.pass_required)
         then coalesce(s.passed_in_window, false)
         else coalesce(s.scored_attempts, 0) > 0
    end as passed_by_rule
) r
cross join lateral (
  select
    bool_or(ca.completion_status is distinct from 'completed'
            and ca.success_status is distinct from 'passed'
            and exists (
              select 1 from public.attempt_requests ar
               where ar.used_attempt_id = ca.id
                 and ar.status = 'approved'
            )) as retake_live,
    bool_or(true) as open_attempt
  from public.course_attempts ca
  join public.course_versions cv on cv.id = ca.course_version_id
  where ca.user_id = pe.user_id
    and cv.course_id = lpc.course_id
    and ca.context_key = 'path:' || pe.path_id::text
    and ca.status = 'in_progress'
    and not ca.is_revision
) a;

alter view public.v_path_step_status set (security_invoker = on);

comment on view public.v_path_step_status is
  'One row per (path, enrolled learner, step) (ADR 0024 steps 9 and 44; build notes N10, N12, O1-d): the step''s resolved pass rule and its done (passed_ever = passed_by_rule or a stored step fact), with the standing official result in path:P, a live granted retake, failed and an open attempt; passed_in_window last (note of 2026-11-14, O4-b): some row of the scored window passed, whatever the rule.';

revoke all on public.v_path_step_status from public, anon, authenticated, service_role;
grant select on public.v_path_step_status to authenticated, service_role;

do $$
declare
  v_changed text[] := '{}';
begin
  if (select count(*) || ':' || md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.v_path_step_status x)
     is distinct from current_setting('lms_0109.path_steps', true) then
    v_changed := v_changed || 'v_path_step_status'::text;
  end if;
  if (select count(*) || ':' || md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.v_path_progress x)
     is distinct from current_setting('lms_0109.path_progress', true) then
    v_changed := v_changed || 'v_path_progress'::text;
  end if;
  if cardinality(v_changed) > 0 then
    raise exception '0109 refused: the rows of % changed when v_path_step_status was replaced. Nothing changed.', array_to_string(v_changed, ' and ')
      using hint = 'A learner may have been active at that moment: paste the file again at a quiet moment. Refused twice with no learner and no job running: stop and report.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 3. The two path report matviews, on the path's own rule (step 21)
-- ---------------------------------------------------------------------------
-- mv_path_enrollment_status (last defined in 0099, section 3b) and
-- mv_path_performance (last defined in 0090, section 4) read
-- v_course_attempt_summary, which since 0107 is the Individual product's, so
-- they counted Individual results for path learners (step 59). Both are
-- recreated with the same names, columns, column order, types and unique
-- indexes, and every count is read in the path's own context,
-- 'path:' || path_id:
--   total_enrolled           the path's enrolled learners
--                            (v_path_step_status, which is driven by
--                            v_path_enrollments_expanded)
--   completed,               the learners whose every current step is done:
--   total_completed,         a step's done is v_path_step_status.done
--   completion_rate          (passed_ever, step 44)
--   in_progress              a live attempt of the path's key on a current
--                            step (v_context_attempt_summary.live_attempt_count
--                            above 0, the 0099 meaning) and not every step
--                            done
--   not_started              no live attempt of the path's key
--   total_passed             every step's standing result is passed (0090's
--                            meaning, on the path's key)
--   total_failed             some step is failed (v_path_step_status.failed,
--                            step 44) and not every step done
--   average_score            the mean over learners of the mean of their
--                            steps' standing scores (v_path_progress.path_score
--                            by its definition)
--   average_time_minutes     the time of the path's own attempts
--                            (v_context_attempt_summary.total_time_seconds on
--                            the path's key; 0090's expression)
--   overall_rating,          ratings given on the path, as before
--   rating_count
-- Both first make one row per path and learner of v_path_step_status with
-- the summary of its steps, and count those. Neither reads v_path_progress,
-- whose status and completed are other things (header) and which reads the
-- summary and the attempts a second time: the count of a night with many
-- path enrolments took most of its time there. Neither holds a pass rule of
-- its own. A path with no step has no
-- row, as before. A materialized view cannot be replaced in place, so each
-- is dropped and created again; nothing depends on either, and no
-- application code reads them (the refresh functions name them in dynamic
-- SQL, which needs only the name and the unique index for its concurrent
-- refresh). mv_course_enrollment_status (0099) and mv_course_performance
-- (0090) are not recreated: their bodies do not change, and since 0107 the
-- views they read are the Individual product's (step 59).
drop materialized view if exists public.mv_path_enrollment_status;
create materialized view public.mv_path_enrollment_status as
with path_user_summary as (
  select
    st.path_id,
    st.user_id,
    bool_or(coalesce(s.live_attempt_count, 0) > 0) as any_attempt,
    count(*) filter (where st.done) as completed_courses,
    count(*) as total_courses
  from public.v_path_step_status st
  left join public.v_context_attempt_summary s
    on s.course_id = st.course_id
   and s.user_id = st.user_id
   and s.context_key = 'path:' || st.path_id::text
  group by st.path_id, st.user_id
)
select
  pus.path_id,
  count(distinct pus.user_id) as total_enrolled,
  count(distinct pus.user_id) filter (where pus.completed_courses >= pus.total_courses) as completed,
  count(distinct pus.user_id) filter (
    where pus.any_attempt and pus.completed_courses < pus.total_courses
  ) as in_progress,
  count(distinct pus.user_id) filter (where not pus.any_attempt) as not_started,
  now() as refreshed_at
from path_user_summary pus
group by pus.path_id;
create unique index mv_path_enrollment_status_idx
  on public.mv_path_enrollment_status (path_id);
comment on materialized view public.mv_path_enrollment_status is
  'Per path with at least one step (ADR 0024 step 21): the enrolled learners, and how many have every current step done (completed), have a live attempt and not every step done (in_progress), or have no live attempt (not_started), all read in the path''s own context. A step''s done is v_path_step_status.done (passed_ever, step 44). completed is not v_path_progress.completed (a stored completion) and no count reads its status. Service role only.';
revoke all on public.mv_path_enrollment_status from public, anon, authenticated, service_role;
grant select on public.mv_path_enrollment_status to service_role;

drop materialized view if exists public.mv_path_performance;
create materialized view public.mv_path_performance as
with path_user_summary as (
  select
    st.path_id,
    st.user_id,
    avg(st.latest_score) as user_avg_score,
    sum(s.total_time_seconds) as user_total_time,
    bool_and(coalesce(st.latest_result = 'passed', false)) as all_passed,
    bool_or(st.failed) as any_failed,
    count(*) filter (where st.done) as completed_courses,
    count(*) as total_courses
  from public.v_path_step_status st
  left join public.v_context_attempt_summary s
    on s.course_id = st.course_id
   and s.user_id = st.user_id
   and s.context_key = 'path:' || st.path_id::text
  group by st.path_id, st.user_id
),
rating_agg as (
  select path_id, avg(rating)::numeric(3,2) as average_rating, count(*) as rating_count
  from public.course_ratings
  where path_id is not null
  group by path_id
)
select
  pus.path_id,
  count(distinct pus.user_id) as total_enrolled,
  count(distinct case when pus.completed_courses >= pus.total_courses then pus.user_id end) as total_completed,
  count(distinct case when pus.all_passed then pus.user_id end) as total_passed,
  count(distinct case when pus.any_failed and pus.completed_courses < pus.total_courses then pus.user_id end) as total_failed,
  case
    when count(distinct pus.user_id) > 0
    then (count(distinct case when pus.completed_courses >= pus.total_courses then pus.user_id end))::numeric
         / count(distinct pus.user_id)
    else 0
  end as completion_rate,
  avg(pus.user_avg_score)::numeric(5,4) as average_score,
  (avg(nullif(pus.user_total_time, 0)) / 60.0)::numeric(10,2) as average_time_minutes,
  coalesce(r.average_rating, null) as overall_rating,
  coalesce(r.rating_count, 0) as rating_count,
  now() as refreshed_at
from path_user_summary pus
left join rating_agg r on r.path_id = pus.path_id
group by pus.path_id, r.average_rating, r.rating_count;
create unique index mv_path_performance_idx
  on public.mv_path_performance (path_id);
comment on materialized view public.mv_path_performance is
  'Per path with at least one step (ADR 0024 step 21): enrolled learners; those with every current step done (total_completed); those whose every step''s standing result is passed (total_passed); those with a failed step (v_path_step_status.failed, step 44) and not every step done (total_failed); the mean of the learners'' path scores; time from the path''s own attempts; ratings given on the path. Service role only.';
revoke all on public.mv_path_performance from public, anon, authenticated, service_role;
grant select on public.mv_path_performance to service_role;

-- ---------------------------------------------------------------------------
-- 4. The two question matviews, per product kind (steps 21 and 49)
-- ---------------------------------------------------------------------------
-- mv_course_interaction_breakdown (last defined in 0031, section 6) and
-- mv_course_interaction_top_wrong (last defined in 0035) counted every
-- answered statement of every attempt, with no product kind. Both are
-- recreated per product kind: one row per course, product kind and question
-- (individual, path, journey), and one roll-up row per course and question
-- with context_kind 'all', built in the same statement by grouping sets.
-- The roll-up's distinct learners are counted once across products, never
-- summed (step 49), and its top three wrong responses are ranked over all
-- products' answers, never merged from the per-kind lists. A kind with no
-- answer has no row. Counted are the answered statements of attempts that
-- are not revision visits (ADR 0014 step 2), not previews and not reset
-- (abandoned); an open attempt's answers count. Neither body reads an
-- enrolment or a result of the attempt. The earlier columns keep their
-- names, types and order, and context_kind is appended as the last column;
-- the unique indexes keep their names and gain context_kind after
-- course_id. The privileges are those 0049 states: select for service_role
-- only. A materialized view cannot be replaced in place, so each is dropped
-- and created again; nothing depends on either. The refresh functions name
-- both in dynamic SQL, which needs only the name and the unique index for
-- its concurrent refresh. The attempt's kind is aliased "kind" so that each
-- group by names an input column only. result.success is stored as the course
-- sent it, so it is read only when it is a JSON boolean: any other value reads
-- as neither correct nor incorrect, and one such statement stops no refresh.
drop materialized view if exists public.mv_course_interaction_breakdown;
create materialized view public.mv_course_interaction_breakdown as
with answered as (
  select
    cv.course_id,
    ca.context_kind as kind,
    s.raw->'object'->>'id' as interaction_id,
    s.raw->'object'->'definition'->'name'->>'en-US' as interaction_label,
    ca.user_id,
    case when jsonb_typeof(s.raw->'result'->'success') = 'boolean'
         then (s.raw->'result'->>'success')::boolean end as success
  from public.xapi_statements s
  join public.course_attempts ca on ca.id = s.attempt_id
  join public.course_versions cv on cv.id = ca.course_version_id
  where s.verb in (
    'http://adlnet.gov/expapi/verbs/answered',
    'answered'
  )
    and s.raw->'object'->>'id' is not null
    and not ca.is_revision
    and ca.context_kind <> 'preview'
    and ca.status <> 'abandoned'
)
select
  course_id,
  interaction_id,
  max(interaction_label) as interaction_label,
  count(*) as total_responses,
  count(distinct user_id) as distinct_learners,
  count(*) filter (where success is true) as correct_count,
  count(*) filter (where success is false) as incorrect_count,
  case when count(*) > 0
    then (count(*) filter (where success is true))::numeric / count(*)
    else 0
  end as correct_rate,
  now() as refreshed_at,
  case when grouping(kind) = 1 then 'all' else kind end as context_kind
from answered
group by grouping sets ((course_id, kind, interaction_id), (course_id, interaction_id));
create unique index mv_course_interaction_breakdown_idx
  on public.mv_course_interaction_breakdown (course_id, context_kind, interaction_id);
comment on materialized view public.mv_course_interaction_breakdown is
  'Per course, product kind and question (ADR 0024 steps 21 and 49): the answered statements, distinct learners, correct and incorrect answers of the question in the Individual product (individual), in learning paths (path) and in journeys (journey), and one roll-up row per course and question (context_kind = ''all'') whose distinct learners are counted once across products, never summed. Counted: answered statements of attempts that are not revision visits, not previews and not reset; an open attempt''s answers count. The label is the en-US name only. Service role only.';
revoke all on public.mv_course_interaction_breakdown from public, anon, authenticated, service_role;
grant select on public.mv_course_interaction_breakdown to service_role;

drop materialized view if exists public.mv_course_interaction_top_wrong;
create materialized view public.mv_course_interaction_top_wrong as
with wrong_responses as (
  select
    cv.course_id,
    ca.context_kind as kind,
    s.raw->'object'->>'id'       as interaction_id,
    s.raw->'result'->>'response' as response
  from public.xapi_statements s
  join public.course_attempts ca on ca.id = s.attempt_id
  join public.course_versions cv on cv.id = ca.course_version_id
  where s.verb in (
    'http://adlnet.gov/expapi/verbs/answered',
    'answered'
  )
    and s.raw->'object'->>'id' is not null
    and (case when jsonb_typeof(s.raw->'result'->'success') = 'boolean'
              then (s.raw->'result'->>'success')::boolean end) is false
    and s.raw->'result'->>'response' is not null
    and length(s.raw->'result'->>'response') > 0
    and not ca.is_revision
    and ca.context_kind <> 'preview'
    and ca.status <> 'abandoned'
),
counted as (
  select
    course_id,
    case when grouping(kind) = 1 then 'all' else kind end as context_kind,
    interaction_id,
    response,
    count(*) as freq
  from wrong_responses
  group by grouping sets ((course_id, kind, interaction_id, response), (course_id, interaction_id, response))
),
ranked as (
  select
    course_id,
    context_kind,
    interaction_id,
    response,
    freq,
    row_number() over (
      partition by course_id, context_kind, interaction_id
      order by freq desc, response asc
    ) as rank
  from counted
)
select
  course_id,
  interaction_id,
  rank,
  response,
  freq,
  now() as refreshed_at,
  context_kind
from ranked
where rank <= 3;
create unique index mv_course_interaction_top_wrong_idx
  on public.mv_course_interaction_top_wrong (course_id, context_kind, interaction_id, rank);
comment on materialized view public.mv_course_interaction_top_wrong is
  'Per course, product kind and question (ADR 0024 steps 21 and 49): the three most frequent wrong responses (rank 1 to 3, by frequency, then by the response text), per product kind (individual, path, journey) and in one roll-up over the three (context_kind = ''all''), ranked over all products'' answers and not merged from the per-kind lists. The same attempts as mv_course_interaction_breakdown. Service role only.';
revoke all on public.mv_course_interaction_top_wrong from public, anon, authenticated, service_role;
grant select on public.mv_course_interaction_top_wrong to service_role;

-- ---------------------------------------------------------------------------
-- 5. The leaderboard matviews, per product (steps 21 and 35)
-- ---------------------------------------------------------------------------
-- mv_leaderboard and mv_learner_metrics (last defined in 0073, section 6)
-- read v_course_attempt_summary, which since 0107 is the Individual
-- product's, so they averaged Individual scores only (step 59). Both are
-- recreated with the same names, columns, column order, types and unique
-- indexes, and mv_product_leaderboard is new:
--   mv_leaderboard.avg_score       the mean of the official scores of the
--                                  learner's Individual and path contexts on
--                                  the organisation's courses, one per course
--                                  and context, as the monthly highest scorer
--                                  reads them since 0107 (step 35); journeys
--                                  and previews are not read
--   mv_leaderboard, the rest       as in 0073; courses_completed is the
--                                  points engine's counter (user_gamification)
--                                  and the five ranks are 0073's
--   mv_learner_metrics             courses_assigned: the distinct active
--                                  courses the member is enrolled on as an
--                                  Individual course or as a step of a path,
--                                  as before; courses_completed: those with an
--                                  official result in the context that enrols
--                                  the member (the Individual context, or
--                                  that path's); avg_score: the mean of the
--                                  official scores of those contexts
--   mv_product_leaderboard         per organisation, product kind (individual
--                                  or path), instance (the course, or the
--                                  path) and member: completions, the
--                                  member's official results, and their mean
--                                  score; one roll-up row per member and kind
--                                  whose instance_id is the zero uuid; rows
--                                  only where an official result exists, and
--                                  only for members of the course's
--                                  organisation
-- Done is the official attempt of the summary row (official_attempt_id is
-- not null): no body reads a status, a completion column or a pass rule, so
-- a fail on a course that requires a pass still counts as completed, as
-- before, and a reset attempt, a revision visit, a journey and a preview
-- count nowhere. mv_learner_metrics no longer reads course_attempts.
-- mv_leaderboard differs from 0073 in its scores CTE only. ADR 0020
-- (decision 5) left mv_learner_metrics alone; step 21 orders this recreate,
-- and its path arm still counts the steps that are not released yet. A
-- materialized view cannot be replaced in place, so each is dropped and
-- created again; nothing depends on either (get_my_gamification names
-- mv_leaderboard inside a function body). The refresh functions name the two
-- in dynamic SQL, which needs only the name and the unique index for its
-- concurrent refresh. mv_product_leaderboard is refreshed by the nightly run
-- (section 10), mv_leaderboard and mv_learner_metrics every 15 minutes.
-- The instance and the kind are aliased "instance" and "kind" so that the
-- grouping sets name input columns only.
drop materialized view if exists public.mv_leaderboard;
create materialized view public.mv_leaderboard as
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
  select c.organization_id, s.user_id,
    avg(s.official_score) filter (where s.official_attempt_id is not null) as avg_score
  from public.v_context_attempt_summary s
  join public.courses c on c.id = s.course_id
  where s.context_kind in ('individual', 'path')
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
create unique index mv_leaderboard_idx on public.mv_leaderboard (organization_id, user_id);
comment on materialized view public.mv_leaderboard is
  'Per learner with a points row (ADR 0024 steps 21 and 35): points, streaks, badges and the five ranks as before. avg_score is the mean of the official scores of the learner''s Individual and path contexts on the organisation''s courses, one per course and context; journeys and previews are not read. courses_completed is the points engine''s counter. Service role only.';
revoke all on public.mv_leaderboard from public, anon, authenticated, service_role;
grant select on public.mv_leaderboard to service_role;

drop materialized view if exists public.mv_learner_metrics;
create materialized view public.mv_learner_metrics as
with ent as (
  select c.organization_id, e.course_id, e.user_id, 'individual'::text as context_key
  from public.v_course_enrollments_expanded e
  join public.courses c on c.id = e.course_id and c.is_active
  union
  select c.organization_id, lpc.course_id, pe.user_id, 'path:' || pe.path_id::text
  from public.v_path_enrollments_expanded pe
  join public.learning_path_courses lpc on lpc.path_id = pe.path_id
  join public.courses c on c.id = lpc.course_id and c.is_active
)
select
  om.organization_id,
  om.user_id,
  count(distinct ent.course_id)::int as courses_assigned,
  count(distinct ent.course_id) filter (where s.official_attempt_id is not null)::int as courses_completed,
  avg(s.official_score) filter (where s.official_score is not null)::numeric(6, 4) as avg_score,
  now() as refreshed_at
from public.organization_members om
left join ent
  on ent.organization_id = om.organization_id and ent.user_id = om.user_id
left join public.v_context_attempt_summary s
  on s.user_id = om.user_id and s.course_id = ent.course_id and s.context_key = ent.context_key
group by om.organization_id, om.user_id;
create unique index mv_learner_metrics_idx
  on public.mv_learner_metrics (organization_id, user_id);
comment on materialized view public.mv_learner_metrics is
  'Per member (ADR 0024 step 21): courses_assigned, the distinct active courses the member is enrolled on as an Individual course or as a step of a path; courses_completed, those with an official result in the context that enrols them (the Individual context, or that path''s); avg_score, the mean of the official scores of those contexts. A result in another product, a journey, a preview, a revision visit or a reset attempt does not count. Service role only.';
revoke all on public.mv_learner_metrics from public, anon, authenticated, service_role;
grant select on public.mv_learner_metrics to service_role;

drop materialized view if exists public.mv_product_leaderboard;
create materialized view public.mv_product_leaderboard as
with results as (
  select
    c.organization_id,
    s.context_kind as kind,
    case when s.context_kind = 'path' then s.learning_path_id else s.course_id end as instance,
    s.user_id,
    s.official_score
  from public.v_context_attempt_summary s
  join public.courses c on c.id = s.course_id
  join public.organization_members om
    on om.organization_id = c.organization_id and om.user_id = s.user_id
  where s.context_kind in ('individual', 'path')
    and s.official_attempt_id is not null
)
select
  organization_id,
  kind as context_kind,
  case when grouping(instance) = 1 then '00000000-0000-0000-0000-000000000000'::uuid else instance end as instance_id,
  user_id,
  count(*)::int as completions,
  avg(official_score)::numeric(6, 4) as avg_score,
  now() as refreshed_at
from results
group by grouping sets ((organization_id, kind, instance, user_id), (organization_id, kind, user_id));
create unique index mv_product_leaderboard_idx
  on public.mv_product_leaderboard (organization_id, context_kind, instance_id, user_id);
comment on materialized view public.mv_product_leaderboard is
  'Per organisation, product kind (individual or path), instance and member (ADR 0024 step 21): completions, the member''s official results in that instance, and avg_score, the mean of their official scores. The instance is the course for the Individual product and the path for a learning path; the row whose instance_id is the zero uuid is the member''s roll-up over the kind. Rows exist only where an official result exists. It holds no name and no opt-out: a reader reads both live. Service role only.';
revoke all on public.mv_product_leaderboard from public, anon, authenticated, service_role;
grant select on public.mv_product_leaderboard to service_role;

-- ---------------------------------------------------------------------------
-- 6. The Attention Center's overdue count, per product (steps 21 and 49)
-- ---------------------------------------------------------------------------
-- public.attention_overdue_count(uuid) was last defined in 0087. It counted
-- (learner, course) pairs past the earliest due date with no completed or
-- passed attempt in any context, over user, team and org-wide assignment
-- rows. It now answers one row per call, as before, and counts the
-- organisation's active members who are overdue in at least one product,
-- each once (count(distinct user_id) over the three arms; the arms are never
-- summed):
--   Individual  v_individual_enrollment_status.overdue
--   path        v_path_progress.overdue
--   journey     an enrolment with status 'active' whose program has a
--               deadline_days, read live (decision D17): the deadline day is
--               the deadline_days-th counted day from start_date (a Sunday
--               counts only when the pinned version counts Sundays; the day
--               series of 0107's late test, bounded at start_date + 999 as
--               the TypeScript twin dateOfDay is), and the enrolment is
--               overdue once that day lies before today in the
--               organisation's timezone (gamification_settings.timezone,
--               default Asia/Kolkata); the deadline day itself is not overdue
-- The function holds no done rule, no due-date rule and no assignment arm of
-- its own: the two views bring the Custom Group arm, the release gate and
-- the one due-date rule (decision A9), and done is each product's own. No
-- arm tests whether the course, path or program is active (note O5-c: admin
-- reports keep every record of inactive content). latest_due is the latest
-- due moment among the counted rows: the due date of a course or a path,
-- and for a journey the end of its deadline day in the organisation's
-- timezone. The membership test is 0087's (the same organisation, status
-- 'active'). The function reads no attempt row itself. Its signature and
-- grants are 0087's, and so are its attributes but for `set jit = off`
-- (TIME, in the header); it is replaced in place, so its oid and
-- privileges stay. It comes after section 2, because a SQL function's body
-- is checked when it is created. The body holds no comment (the catalog
-- keeps the body's text).
create or replace function public.attention_overdue_count(p_org uuid)
returns table (overdue_count integer, latest_due timestamptz)
language sql
stable
security definer
set search_path = public
set jit = off
as $$
  with z as (
    select coalesce((select gs.timezone
                       from public.gamification_settings gs
                      where gs.organization_id = p_org), 'Asia/Kolkata') as tz
  ),
  overdue as materialized (
    select s.organization_id, s.user_id, s.due_at
      from public.v_individual_enrollment_status s
     where s.organization_id = p_org
       and s.overdue
    union all
    select p.organization_id, p.user_id, p.due_at
      from public.v_path_progress p
     where p.organization_id = p_org
       and p.overdue
    union all
    select e.organization_id, e.user_id,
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
  )
  select count(distinct o.user_id)::int as overdue_count, max(o.due_at) as latest_due
    from overdue o
    join public.organization_members m
      on m.organization_id = o.organization_id
     and m.status = 'active'
     and m.user_id = o.user_id;
$$;

comment on function public.attention_overdue_count(uuid) is
  'The Attention Center''s overdue count for one organisation (ADR 0024 steps 21 and 49): overdue_count is the number of active members overdue in at least one product, each counted once: an Individual course enrolment (v_individual_enrollment_status.overdue), a learning path enrolment (v_path_progress.overdue), or an active journey enrolment past its program''s live deadline, read in the organisation''s timezone. latest_due is the latest due moment among them: the due date, or for a journey the end of its deadline day. Done is each product''s own; the function reads no attempt row itself. Service role only.';

revoke all on function public.attention_overdue_count(uuid) from public, anon, authenticated;
grant execute on function public.attention_overdue_count(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Learner feedback, per product (steps 21 and 50, decision D12)
-- ---------------------------------------------------------------------------
-- public.v_course_feedback_responses and public.course_feedback_summary(uuid)
-- were last defined in 0106 (ADR 0021). There a learner's newest response
-- was decided per course, learner and question, so feedback given in a
-- learning path replaced the same learner's Individual feedback on the
-- course. Now is_latest is decided per course, learner, question and
-- context_key, and four columns name the product: context_kind,
-- context_key, learning_path_id (the attempt's) and journey_program_id (the
-- program of the attempt's journey enrolment); the last two are null
-- outside their kind. The eligibility rule is 0106's, unchanged, and lives
-- only in the view: no staff preview, no revision visit, no reset attempt,
-- and the verb filter of 0106's partial index. The view is replaced in
-- place: its 25 earlier columns keep their names, types and order, and the
-- four are appended.
-- course_feedback_summary(uuid, text, uuid) is 0106's body with only its
-- filter extended: it holds no rule of its own and counts the view's
-- is_latest rows. p_context_kind is individual, path or journey. For
-- individual p_instance_id is not read; for path it is the learning path;
-- for journey it is the journey program. Any other kind (a null one
-- included), or a path or journey with a null instance, answers no row and
-- raises nothing: there is no figure across products. In a journey learners
-- counts once per enrolment and day, because a journey's context_key is
-- one per enrolment and day.
-- course_feedback_summary(uuid) keeps its signature and result and answers
-- the Individual product: its body is the three-argument form called with
-- individual. No argument has a default, so the one-argument call stays
-- unambiguous. Nothing here reads a result or whether an enrolment is
-- active: an open attempt's feedback counts (ADR 0021). The three-argument
-- form is created before the one-argument form, because a SQL function's
-- body is checked when it is created. The bodies hold no comment.
create or replace view public.v_course_feedback_responses with (security_invoker = on) as
select
  s.id                                                   as statement_row_id,
  s.statement_id,
  s.attempt_id,
  ca.user_id,
  ca.organization_id,
  cv.course_id,
  ca.course_version_id,
  cv.package_id,
  cp.language                                            as slot_language,
  cp.display_name                                        as slot_display_name,
  p.email,
  p.first_name,
  p.last_name,
  m.employee_id,
  s.stored,
  nullif(s.raw->>'timestamp', '')                        as responded_at,
  s.raw->'object'->>'id'                                 as interaction_id,
  s.raw->'object'->'definition'->>'interactionType'      as interaction_type,
  s.raw->'object'->'definition'->'description'           as question,
  s.raw->'object'->'definition'->'name'                  as question_name,
  s.raw->'object'->'definition'->'scale'                 as scale,
  s.raw->'object'->'definition'->'choices'               as choices,
  s.raw->'result'->>'response'                           as response,
  coalesce(
    s.raw->'result'->'extensions'->'https://ambak.com/xapi/ext/question/unanswered' = to_jsonb(true),
    false)                                               as unanswered,
  row_number() over (
    partition by cv.course_id, ca.user_id, s.raw->'object'->>'id', ca.context_key
    order by s.stored desc, s.id desc
  ) = 1                                                  as is_latest,
  ca.context_kind,
  ca.context_key,
  ca.learning_path_id,
  je.program_id                                          as journey_program_id
from public.xapi_statements s
join public.course_attempts ca on ca.id = s.attempt_id
join public.course_versions cv on cv.id = ca.course_version_id
left join public.course_packages cp on cp.id = cv.package_id
left join public.profiles p on p.id = ca.user_id
left join public.organization_members m
  on m.organization_id = ca.organization_id and m.user_id = ca.user_id
left join public.journey_enrollments je on je.id = ca.journey_enrollment_id
where s.verb in ('http://adlnet.gov/expapi/verbs/responded', 'responded')
  and s.raw->'object'->>'id' is not null
  and ca.is_revision = false
  and ca.is_preview = false
  and ca.status is distinct from 'abandoned';

alter view public.v_course_feedback_responses set (security_invoker = on);

comment on view public.v_course_feedback_responses is
  'Eligible learner feedback statements with the learner''s profile (ADR 0021), per product context (ADR 0024 step 21, decision D12): is_latest marks the learner''s newest response to a question on the course within one context (context_key); context_kind, context_key, learning_path_id and journey_program_id name the product. Read by the service role only, behind canManage; never written.';

revoke all on public.v_course_feedback_responses from public, anon, authenticated, service_role;
grant select on public.v_course_feedback_responses to service_role;

create or replace function public.course_feedback_summary(p_course_id uuid, p_context_kind text, p_instance_id uuid)
returns table (
  interaction_id   text,
  interaction_type text,
  response         text,
  learners         bigint,
  responses        bigint,
  first_at         timestamptz,
  last_at          timestamptz,
  question         jsonb,
  question_name    jsonb,
  scale            jsonb,
  choices          jsonb,
  slot_languages   text[]
)
language sql
stable
security invoker
set search_path = public
as $$
  with eligible as (
    select v.*
    from public.v_course_feedback_responses v
    where v.course_id = p_course_id
      and v.context_kind = p_context_kind
      and (p_context_kind = 'individual'
           or (p_context_kind = 'path' and v.learning_path_id = p_instance_id)
           or (p_context_kind = 'journey' and v.journey_program_id = p_instance_id))
  ),
  totals as (
    select e.interaction_id, count(*) as responses
    from eligible e
    group by e.interaction_id
  ),
  newest as (
    select distinct on (e.interaction_id)
      e.interaction_id, e.question, e.question_name, e.scale, e.choices
    from eligible e
    order by e.interaction_id, e.stored desc, e.statement_row_id desc
  ),
  latest as (
    select
      e.interaction_id,
      coalesce(e.interaction_type, 'other') as interaction_type,
      case
        when e.response is null then null
        when e.interaction_type in ('long-fill-in', 'fill-in') then '__text__'
        else e.response
      end as bucket,
      e.user_id,
      e.stored,
      e.slot_language
    from eligible e
    where e.is_latest
  )
  select
    l.interaction_id,
    l.interaction_type,
    l.bucket                                    as response,
    count(*)::bigint                            as learners,
    t.responses::bigint                         as responses,
    min(l.stored)                               as first_at,
    max(l.stored)                               as last_at,
    n.question,
    n.question_name,
    n.scale,
    n.choices,
    coalesce(
      array_agg(distinct l.slot_language) filter (where l.slot_language is not null),
      '{}'::text[])                             as slot_languages
  from latest l
  join totals t on t.interaction_id = l.interaction_id
  join newest n on n.interaction_id = l.interaction_id
  group by l.interaction_id, l.interaction_type, l.bucket, t.responses,
           n.question, n.question_name, n.scale, n.choices
  order by l.interaction_id, l.bucket;
$$;

comment on function public.course_feedback_summary(uuid, text, uuid) is
  'Learner feedback figures per question and bucket for one course in one product (ADR 0024 step 21, decision D12; the figures of ADR 0021). p_context_kind is individual, path or journey; p_instance_id is the learning path or the journey program and is not read for individual. Any other kind, or a path or journey with no instance, answers no row. learners counts the rows the view marks is_latest in the bucket: one per learner in the Individual product and in a path, and one per learner, enrolment and day in a journey. Service role only, behind canManage.';

revoke all on function public.course_feedback_summary(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.course_feedback_summary(uuid, text, uuid) to service_role;

create or replace function public.course_feedback_summary(p_course_id uuid)
returns table (
  interaction_id   text,
  interaction_type text,
  response         text,
  learners         bigint,
  responses        bigint,
  first_at         timestamptz,
  last_at          timestamptz,
  question         jsonb,
  question_name    jsonb,
  scale            jsonb,
  choices          jsonb,
  slot_languages   text[]
)
language sql
stable
security invoker
set search_path = public
as $$
  select f.interaction_id, f.interaction_type, f.response, f.learners, f.responses, f.first_at, f.last_at,
         f.question, f.question_name, f.scale, f.choices, f.slot_languages
  from public.course_feedback_summary(p_course_id, 'individual', null::uuid) f
  order by f.interaction_id, f.response;
$$;

comment on function public.course_feedback_summary(uuid) is
  'Learner feedback figures per question and bucket for one course in the Individual product (ADR 0021; ADR 0024 step 21): the three-argument form called with individual. Service role only, behind canManage; KIVO comments (long-fill-in, fill-in) are bucketed as __text__, never carried as text.';

revoke all on function public.course_feedback_summary(uuid) from public, anon, authenticated, service_role;
grant execute on function public.course_feedback_summary(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 8. The journey SQL (steps 13, 21, 45 and 52; decision D17)
-- ---------------------------------------------------------------------------
-- public.journey_enrollment_state(uuid), new: the SQL twin of
-- computeJourneyState (lib/journey/journey.ts). Language sql, stable,
-- security invoker, with a pinned search_path (0107's form for its sql
-- functions). One row for an enrolment that exists, whatever its status; no
-- row for an unknown id.
--   required_days, credited_days, next_day, next_day_id, finished and
--   resumable_day_ids are journey_credit_state's (step 13). The pinned
--   version's days are parsed here only to list the released course days
--   (pending_days, behind_days) and to find the open day's course and rule.
--   allowed_day, current_day, today_unlocked, openable_day, pending_days,
--   behind_days, days_remaining and pct copy the twin's arithmetic, pct in
--   float8 as floor(x + 0.5); a version in progress mode releases no day
--   behind the calendar.
--   The open day's pass rule is read by join: the day's own boolean in the
--   pinned version, else the course's. Whether a result satisfies it is
--   journey_attempt_satisfies's, the lenient rule of step 13, called and not
--   written twice.
--   blocked_failed (step 45): the open day's course, in the day's own
--   context, has an official result that failed and does not satisfy the
--   rule, with no live granted retake (the reading of v_path_step_status)
--   and no approved, unused, unexpired grant of that context. The summary is
--   read in a lateral subquery that ends in offset 0, so the three keys of
--   this one read reach the attempts (0122) and the database's other
--   attempts are not scored; as a plain join the summary was built whole for
--   every enrolment.
--   late_days: the credited required days whose credit row reads late.
--   journey_score: the mean of the scores of the attempts on the credit rows
--   of the credited required days, where the credit row names a journey
--   attempt of this enrolment that has a score; unrounded; null when there
--   is none. A legacy credit adds none.
--   status is one of four words, tested in this order: completed (the
--   enrolment's status), failed (blocked_failed), in_progress (a credited
--   day, or a journey attempt of the enrolment that is not a revision row
--   and not abandoned), not_started.
--   deadline_date is the program's deadline_days-th counted day from
--   start_date, read live (decision D17): a Sunday counts only when the
--   pinned version counts Sundays, and the series is bounded at start_date +
--   999 as the twin's dateOfDay is. deadline_at is the end of that day in
--   the organisation's timezone (gamification_settings.timezone, default
--   Asia/Kolkata). overdue: the enrolment is active, the program has a
--   deadline, and the deadline day lies before today in that timezone; the
--   deadline day itself is not overdue. No test of journey_programs.is_active
--   (note O5-c). The overdue count of section 6 keeps its own journey arm, the
--   same rule, which the rehearsal compares with this function enrolment by
--   enrolment.
-- public.v_journey_progress, new, security_invoker: one row per journey
-- enrolment that is not reset, with organization_id, program_id, version_id
-- and user_id, then the columns of journey_enrollment_state. A plain
-- projection: it holds no rule of its own.
-- public.mv_journey_progress, new: every row and column of that view as of its
-- refresh. The state function runs once per enrolment when it is read, and
-- two matviews need its answer each night, so the nightly run makes it once,
-- here, and refreshes the two after it. It has no refreshed_at: the run log
-- holds the time. It holds rows per learner, for service_role only.
-- public.mv_journey_enrollment_status, new: one row per program and pinned
-- version, with organization_id. It counts enrolments, not learners: the
-- enrolments of mv_journey_progress split once by its four words, the
-- overdue ones, the active unfinished ones behind the calendar, the sum of
-- late days, the legacy_cross_context credit rows in their own count (step
-- 45) and the mean journey score.
-- public.journey_day_funnel_svc(uuid, uuid), new: the service role's sibling
-- of journey_day_funnel. No row when the program is not in p_org; else one
-- row per day of the program's current version that holds a credit, by day
-- id and labelled with its number there, and always one last row (day_id and
-- day_number null) for the credits on days not in that version.
-- legacy_learners is step 45's separate count; reset enrolments are left
-- out.
-- All five are for service_role only. journey_day_funnel(uuid) of 0059 is not
-- touched. A sql body is checked when it is created, so the state function
-- comes first, then the view, the matview and the funnel. The bodies hold no
-- comment (the catalog keeps the body's text). The program is joined on its id
-- and on the enrolment's organisation, here and in section 6: no constraint
-- ties the two, and one mismatched row would file a program under another
-- organisation or give the matview's key two rows.
create or replace function public.journey_enrollment_state(p_enrollment_id uuid)
returns table (
  enrollment_id uuid, status text, started_at timestamptz, days_total integer, required_days integer,
  credited_days integer, allowed_day integer, current_day integer, next_day integer, next_day_id uuid,
  today_unlocked boolean, openable_day integer, pending_days integer, behind_days integer,
  days_remaining integer, pct integer, finished boolean, resumable_day_ids uuid[], blocked_failed boolean,
  late_days integer, journey_score numeric, deadline_date date, deadline_at timestamptz, overdue boolean
)
language sql
stable
security invoker
set search_path = pg_catalog, public
set jit = off
as $$
  with e as (
    select en.id, en.user_id, en.status, en.start_date,
           jv.days, jv.day_ids, jv.days_total, jv.count_sundays,
           (jv.unlock_mode = 'progress') as progress,
           jp.deadline_days,
           coalesce(gs.timezone, 'Asia/Kolkata') as tz
      from public.journey_enrollments en
      join public.journey_versions jv on jv.id = en.version_id
      join public.journey_programs jp on jp.id = en.program_id and jp.organization_id = en.organization_id
      left join public.gamification_settings gs on gs.organization_id = en.organization_id
     where en.id = p_enrollment_id
  ),
  cs as (
    select s.* from e cross join lateral public.journey_credit_state(array[e.id]) s
  ),
  cal as (
    select (now() at time zone e.tz)::date as today from e
  ),
  al as (
    select least(e.days_total,
                 (select count(*)
                    from generate_series(e.start_date::timestamp,
                                         least(cal.today, e.start_date + 999)::timestamp,
                                         interval '1 day') as g(x)
                   where e.count_sundays or extract(dow from g.x) <> 0)::integer) as allowed_day
      from e cross join cal
  ),
  req as (
    select distinct on (x.day_number)
           x.day_number,
           (e.day_ids ->> x.day_number::text)::uuid as day_id,
           case when x.course_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                then x.course_id::uuid end as course_id,
           x.pass_required
      from e
      cross join lateral (
        select case when d.entry ->> 'day' ~ '^[0-9]{1,6}$' then (d.entry ->> 'day')::int end as day_number,
               nullif(d.entry ->> 'course_id', '') as course_id,
               case when jsonb_typeof(d.entry -> 'pass_required') = 'boolean'
                    then (d.entry ->> 'pass_required')::boolean end as pass_required,
               d.ord
          from jsonb_array_elements(
                 case when jsonb_typeof(e.days) = 'array' then e.days else '[]'::jsonb end)
               with ordinality as d(entry, ord)
      ) x
     where x.course_id is not null
       and x.day_number between 1 and e.days_total
     order by x.day_number, x.ord
  ),
  pd as (
    select count(*)::integer as pending_days
      from req r cross join al cross join cs cross join e
     where not e.progress
       and r.day_number <= al.allowed_day
       and r.day_number <> all (cs.credited)
  ),
  od as (
    select r.course_id,
           coalesce(r.pass_required, c.pass_required, false) as pass_required,
           'journey:' || e.id::text || ':' || r.day_id::text as context_key
      from e
      cross join cs
      join req r on r.day_number = cs.next_day
      left join public.courses c on c.id = r.course_id
  ),
  blk as (
    select exists (
      select 1
        from od
        cross join e
        cross join lateral (
          select v.official_attempt_id, v.official_status
            from public.v_context_attempt_summary v
           where v.course_id = od.course_id
             and v.user_id = e.user_id
             and v.context_key = od.context_key
          offset 0
        ) s
       where s.official_attempt_id is not null
         and s.official_status = 'failed'
         and not public.journey_attempt_satisfies(s.official_attempt_id, od.pass_required)
         and not exists (
               select 1
                 from public.course_attempts ca
                 join public.course_versions cv on cv.id = ca.course_version_id
                where ca.user_id = e.user_id
                  and cv.course_id = od.course_id
                  and ca.context_key = od.context_key
                  and ca.status = 'in_progress'
                  and not ca.is_revision
                  and ca.completion_status is distinct from 'completed'
                  and ca.success_status is distinct from 'passed'
                  and exists (select 1 from public.attempt_requests ar
                               where ar.used_attempt_id = ca.id and ar.status = 'approved'))
         and not exists (
               select 1 from public.attempt_requests ar
                where ar.user_id = e.user_id
                  and ar.course_id = od.course_id
                  and ar.context_key = od.context_key
                  and ar.status = 'approved'
                  and ar.used_at is null
                  and (ar.expires_at is null or ar.expires_at > now()))
    ) as blocked_failed
  ),
  cr as (
    select (count(*) filter (where p.late))::integer as late_days,
           (avg(a.score) filter (where a.score is not null))::numeric as journey_score
      from e
      cross join cs
      join public.journey_day_progress p
        on p.enrollment_id = e.id
       and p.day_id = any (cs.credited_day_ids)
      left join public.course_attempts a
        on a.id = p.attempt_id
       and a.context_kind = 'journey'
       and a.journey_enrollment_id = e.id
  ),
  sa as (
    select min(ca.started_at) as started_at
      from e
      join public.course_attempts ca
        on ca.journey_enrollment_id = e.id
       and ca.context_kind = 'journey'
     where not ca.is_revision
       and ca.status <> 'abandoned'
  ),
  dl as (
    select case when e.deadline_days is not null then (
             select g.x::date
               from generate_series(e.start_date::timestamp, (e.start_date + 999)::timestamp,
                                    interval '1 day') as g(x)
              where e.count_sundays or extract(dow from g.x) <> 0
              order by g.x
             offset greatest(e.deadline_days, 1) - 1
              limit 1) end as deadline_date
      from e
  )
  select
    e.id,
    case
      when e.status = 'completed' then 'completed'
      when blk.blocked_failed then 'failed'
      when sa.started_at is not null or cs.credited_days > 0 then 'in_progress'
      else 'not_started'
    end,
    sa.started_at,
    e.days_total,
    cs.required_days,
    cs.credited_days,
    al.allowed_day,
    coalesce(cs.next_day, e.days_total),
    cs.next_day,
    cs.next_day_id,
    t.today_unlocked,
    case when t.today_unlocked then coalesce(cs.next_day, e.days_total) else 0 end,
    pd.pending_days,
    case when e.progress then 0 else greatest(0, pd.pending_days - 1) end,
    greatest(0, cs.required_days - cs.credited_days),
    case when cs.required_days > 0
         then floor((cs.credited_days::float8 / cs.required_days::float8) * 100::float8 + 0.5::float8)::integer
         else 0 end,
    (cs.required_days > 0 and cs.next_day is null),
    cs.resumable_day_ids,
    blk.blocked_failed,
    cr.late_days,
    cr.journey_score,
    dl.deadline_date,
    ((dl.deadline_date + 1)::timestamp at time zone e.tz),
    (e.status = 'active' and dl.deadline_date is not null and dl.deadline_date < cal.today)
  from e
  cross join cs
  cross join cal
  cross join al
  cross join pd
  cross join blk
  cross join cr
  cross join sa
  cross join dl
  cross join lateral (
    select (cs.next_day is not null
            and case when e.progress then al.allowed_day >= 1 else cs.next_day <= al.allowed_day end) as today_unlocked
  ) t;
$$;

comment on function public.journey_enrollment_state(uuid) is
  'The SQL twin of computeJourneyState for one journey enrolment (ADR 0024 steps 21 and 45). Its counts, open day, finished and resumable day ids are journey_credit_state''s. blocked_failed: the open day''s official result in its own context failed and does not satisfy the day''s rule, with no live granted retake and no unused grant; late_days: the credited required days whose credit reads late; journey_score: the unrounded mean score of the journey attempts on those credits, null when there is none. The deadline is read live from the program (decision D17), and overdue is an active enrolment past its deadline day in the organisation''s timezone. status is one of not_started, in_progress, completed and failed. Service role only.';

revoke all on function public.journey_enrollment_state(uuid) from public, anon, authenticated, service_role;
grant execute on function public.journey_enrollment_state(uuid) to service_role;

create or replace view public.v_journey_progress with (security_invoker = on) as
select
  e.id as enrollment_id, e.organization_id, e.program_id, e.version_id, e.user_id,
  e.status as enrollment_status, e.start_date, e.completed_at,
  s.status, s.started_at, s.days_total, s.required_days, s.credited_days, s.allowed_day, s.current_day,
  s.next_day, s.next_day_id, s.today_unlocked, s.openable_day, s.pending_days, s.behind_days,
  s.days_remaining, s.pct, s.finished, s.resumable_day_ids, s.blocked_failed, s.late_days, s.journey_score,
  s.deadline_date, s.deadline_at, s.overdue
from public.journey_enrollments e
cross join lateral public.journey_enrollment_state(e.id) s
where e.status <> 'reset';

alter view public.v_journey_progress set (security_invoker = on);

comment on view public.v_journey_progress is
  'One row per journey enrolment that is not reset (ADR 0024 step 21), with organization_id, program_id, version_id and user_id, then the columns of journey_enrollment_state; it holds no rule of its own. Service role only, because an enrolment id must not open another member''s state.';

revoke all on public.v_journey_progress from public, anon, authenticated, service_role;
grant select on public.v_journey_progress to service_role;

-- on a second paste the matview after this one and the two of section 9 are
-- there and depend on it, so they go first
drop materialized view if exists public.mv_product_dashboard_agg;
drop materialized view if exists public.mv_product_dashboard;
drop materialized view if exists public.mv_journey_enrollment_status;
drop materialized view if exists public.mv_journey_progress;
create materialized view public.mv_journey_progress as
select * from public.v_journey_progress;
create unique index mv_journey_progress_idx
  on public.mv_journey_progress (enrollment_id);
comment on materialized view public.mv_journey_progress is
  'v_journey_progress as of its last refresh (ADR 0024 step 21): one row per journey enrolment that is not reset, with the same columns. The nightly run makes it once, before mv_journey_enrollment_status and mv_product_dashboard, which read it. Rows per learner: service role only, and every reader names organization_id.';
revoke all on public.mv_journey_progress from public, anon, authenticated, service_role;
grant select on public.mv_journey_progress to service_role;

create materialized view public.mv_journey_enrollment_status as
with legacy as (
  select p.enrollment_id, count(*) as legacy_credits
    from public.journey_day_progress p
   where p.credit_kind = 'legacy_cross_context'
   group by p.enrollment_id
)
select
  jp.organization_id,
  jp.program_id,
  jp.version_id,
  count(*) as total_enrolled,
  count(*) filter (where jp.status = 'not_started') as not_started,
  count(*) filter (where jp.status = 'in_progress') as in_progress,
  count(*) filter (where jp.status = 'completed') as completed,
  count(*) filter (where jp.status = 'failed') as failed,
  count(*) filter (where jp.overdue) as overdue,
  count(*) filter (where jp.enrollment_status = 'active' and not jp.finished and jp.behind_days > 0) as behind,
  coalesce(sum(jp.late_days), 0)::bigint as late_days,
  coalesce(sum(l.legacy_credits), 0)::bigint as legacy_credits,
  avg(jp.journey_score)::numeric(5,4) as average_score,
  now() as refreshed_at
from public.mv_journey_progress jp
left join legacy l on l.enrollment_id = jp.enrollment_id
group by jp.organization_id, jp.program_id, jp.version_id;
create unique index mv_journey_enrollment_status_idx
  on public.mv_journey_enrollment_status (program_id, version_id);
comment on materialized view public.mv_journey_enrollment_status is
  'Per journey program and pinned version (ADR 0024 steps 21, 45 and 52), with organization_id: the enrolments that are not reset, split once by the four words of mv_journey_progress (not_started, in_progress, completed, failed), with overdue, behind, the sum of late days, legacy_cross_context credits in their own count and the mean journey score. It counts enrolments, not learners. Service role only.';
revoke all on public.mv_journey_enrollment_status from public, anon, authenticated, service_role;
grant select on public.mv_journey_enrollment_status to service_role;

create or replace function public.journey_day_funnel_svc(p_program_id uuid, p_org uuid)
returns table (day_id uuid, day_number integer, learners integer, legacy_learners integer)
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  with prog as (
    select jp.id, jv.day_ids
      from public.journey_programs jp
      left join public.journey_versions jv on jv.id = jp.current_version_id
     where jp.id = p_program_id
       and jp.organization_id = p_org
  ),
  cur as (
    select j.value::uuid as day_id, j.key::integer as day_number
      from prog
      cross join lateral jsonb_each_text(
             case when jsonb_typeof(prog.day_ids) = 'object' then prog.day_ids else '{}'::jsonb end) as j(key, value)
     where j.key ~ '^[0-9]{1,6}$'
  ),
  credits as (
    select p.day_id, p.user_id, p.credit_kind
      from prog
      join public.journey_enrollments en
        on en.program_id = prog.id
       and en.organization_id = p_org
      join public.journey_day_progress p on p.enrollment_id = en.id
     where en.status <> 'reset'
  )
  select x.day_id, x.day_number, x.learners, x.legacy_learners
    from (
      select c.day_id, c.day_number,
             count(distinct k.user_id)::integer as learners,
             (count(distinct k.user_id) filter (where k.credit_kind = 'legacy_cross_context'))::integer as legacy_learners
        from cur c
        join credits k on k.day_id = c.day_id
       group by c.day_id, c.day_number
      union all
      select null::uuid, null::integer,
             count(distinct k.user_id)::integer,
             (count(distinct k.user_id) filter (where k.credit_kind = 'legacy_cross_context'))::integer
        from prog
        left join credits k on not exists (select 1 from cur c where c.day_id = k.day_id)
       group by prog.id
    ) x
   order by x.day_number nulls last, x.day_id;
$$;

comment on function public.journey_day_funnel_svc(uuid, uuid) is
  'The service role''s sibling of journey_day_funnel (ADR 0024 step 21): the learners credited on each day of a journey program, by day id and labelled with the day''s number in the program''s current version; the last row, with no day, counts the learners credited on days no longer in that version. legacy_learners counts the legacy_cross_context credits apart (step 45); reset enrolments are left out. No row when the program is not in p_org: the caller asserts the organisation. Service role only.';

revoke all on function public.journey_day_funnel_svc(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.journey_day_funnel_svc(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 9. The Overview objects (steps 21, 49 and 52)
-- ---------------------------------------------------------------------------
-- public.v_product_enrollments: one row per enrolment of the three products,
-- the union of v_individual_enrollment_status (a course enrolment of the
-- Individual product), v_path_progress (a learning path enrolment) and
-- v_journey_progress (a journey enrolment that is not reset). The union
-- drops no row and holds one rule of its own, member_active: an active
-- membership row of that learner in that organisation. For the rest, status, overdue, due_at, started_at and
-- completed_at are each view's; behind is the journey matview's test (an
-- active, unfinished enrolment behind the calendar) and false for the other
-- two products; a journey's due_at is its live deadline. instance_id is the
-- course, the path or the journey program; enrollment_id is the journey
-- enrolment (a learner can hold a completed and an active enrolment on one
-- program) and the zero uuid for the other two.
-- public.mv_product_dashboard: the rows of the view as of its refresh, one per
-- enrolment. Its Individual and path rows are the view's. Its journey rows are
-- the view's third arm over mv_journey_progress, which the nightly run
-- refreshed just before, so no journey is worked out a second time (the view
-- itself stays live). public.mv_product_dashboard_agg: built from the dashboard, so
-- the product views run once per refresh; the dashboard is refreshed before
-- the aggregate, whose refreshed_at is the dashboard's fill time (now() when
-- the dashboard is empty). Every count is of enrolments; unique_learners
-- counts each learner once within its row and is never a sum of rows. The
-- counts and unique_learners read active members only, by the one predicate
-- (d.member_active); not_active counts the enrolments of everyone else, so a
-- course whose learners all left keeps its row, with enrolled 0. Every
-- organisation has its four roll-up rows (the zero uuid as instance_id),
-- zeros when empty, so a day with no enrolment differs from a missing day.
-- public.overview_unique_learners(uuid): the active members of one
-- organisation with an enrolment in any product, from the dashboard and by
-- the same predicate, so it agrees with the aggregate's all row.
-- public.product_metrics_daily: the aggregate's counts per day, counts only,
-- append-only (a trigger refuses every update and delete, except one made by
-- a cascade, such as the delete of an organisation), with a check that the
-- four statuses sum to enrolled. public.snapshot_product_metrics(), security
-- definer because no API role writes the table: it copies the aggregate's
-- rows once per organisation and day, the day being the UTC date of the
-- aggregate's refreshed_at (never the time of the call), so an aggregate that
-- was not refreshed adds nothing; an organisation that already has that day
-- gets no row, and one that no longer exists is skipped. The paste writes no
-- row to the table: the snapshot is called by the nightly run
-- (section 10). Both functions are language sql, so a wrong column fails the
-- paste. Their bodies hold no comment.
create or replace function public.product_metrics_daily_append_only()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if pg_trigger_depth() > 1 then
    return case tg_op when 'DELETE' then old else new end;
  end if;
  raise exception 'product_metrics_daily is append-only: a daily row is never changed or removed (ADR 0024)'
    using errcode = 'P0001';
end
$$;
revoke all on function public.product_metrics_daily_append_only() from public, anon, authenticated, service_role;
grant execute on function public.product_metrics_daily_append_only() to service_role;

create table if not exists public.product_metrics_daily (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  snapshot_date   date not null,
  product_kind    text not null
    constraint product_metrics_daily_product_kind_check
    check (product_kind in ('individual', 'path', 'journey', 'all')),
  instance_id     uuid not null default '00000000-0000-0000-0000-000000000000',
  enrolled        bigint not null,
  not_started     bigint not null,
  in_progress     bigint not null,
  completed       bigint not null,
  failed          bigint not null,
  overdue         bigint not null,
  behind          bigint not null,
  unique_learners bigint not null,
  not_active      bigint not null,
  refreshed_at    timestamptz not null,
  created_at      timestamptz not null default now(),
  constraint product_metrics_daily_pkey
    primary key (organization_id, snapshot_date, product_kind, instance_id),
  constraint product_metrics_daily_split_check
    check (not_started + in_progress + completed + failed = enrolled)
);
comment on table public.product_metrics_daily is
  'One row per organisation, day, product kind and instance (ADR 0024 steps 21 and 52): the counts of mv_product_dashboard_agg as they stood at that day''s refresh, kept for the Overview''s trends. snapshot_date is the UTC date of refreshed_at. An organisation''s four roll-up rows carry the zero uuid as instance_id; a journey instance is the program. not_active counts the enrolments of people who were not active members that day; they are in no other count. Counts only, no learner. Append-only; written only by snapshot_product_metrics(). Service role reads it.';
drop trigger if exists product_metrics_daily_no_mutation on public.product_metrics_daily;
create trigger product_metrics_daily_no_mutation
  before update or delete on public.product_metrics_daily
  for each row execute function public.product_metrics_daily_append_only();
alter table public.product_metrics_daily enable row level security;
drop policy if exists "no direct access to product_metrics_daily" on public.product_metrics_daily;
create policy "no direct access to product_metrics_daily" on public.product_metrics_daily
  for all using (false) with check (false);
revoke all on public.product_metrics_daily from public, anon, authenticated, service_role;
grant select on public.product_metrics_daily to service_role;

create or replace view public.v_product_enrollments with (security_invoker = on) as
select
  x.organization_id, x.product_kind, x.instance_id, x.user_id, x.enrollment_id,
  x.status, x.overdue, x.behind, x.due_at, x.started_at, x.completed_at,
  exists (select 1
            from public.organization_members m
           where m.organization_id = x.organization_id
             and m.user_id = x.user_id
             and m.status = 'active') as member_active
from (
  select
    s.organization_id,
    'individual'::text as product_kind,
    s.course_id as instance_id,
    s.user_id,
    '00000000-0000-0000-0000-000000000000'::uuid as enrollment_id,
    s.status,
    s.overdue,
    false as behind,
    s.due_at,
    s.started_at,
    s.completed_at
  from public.v_individual_enrollment_status s
  union all
  select
    p.organization_id, 'path'::text, p.path_id, p.user_id,
    '00000000-0000-0000-0000-000000000000'::uuid,
    p.status, p.overdue, false, p.due_at, p.started_at, p.completed_at
  from public.v_path_progress p
  union all
  select
    j.organization_id, 'journey'::text, j.program_id, j.user_id, j.enrollment_id,
    j.status, j.overdue,
    (j.enrollment_status = 'active' and not j.finished and j.behind_days > 0),
    j.deadline_at, j.started_at, j.completed_at
  from public.v_journey_progress j
) x;
alter view public.v_product_enrollments set (security_invoker = on);
comment on view public.v_product_enrollments is
  'One row per enrolment of the three products (ADR 0024 steps 21 and 52): an Individual course enrolment (v_individual_enrollment_status), a learning path enrolment (v_path_progress) and a journey enrolment that is not reset (v_journey_progress), with product_kind, instance_id (the course, the path or the journey program), status in four words, overdue, behind (journeys only), due_at, started_at and completed_at. enrollment_id is the journey enrolment and the zero uuid for the other two. member_active says whether the learner has an active membership of the organisation; the enrolment of a person who left stays, with false. It holds no other rule of its own. Service role only.';
revoke all on public.v_product_enrollments from public, anon, authenticated, service_role;
grant select on public.v_product_enrollments to service_role;

-- both matviews were dropped in section 8
create materialized view public.mv_product_dashboard as
select
  e.organization_id, e.product_kind, e.instance_id, e.user_id, e.enrollment_id,
  e.status, e.overdue, e.behind, e.due_at, e.started_at, e.completed_at,
  e.member_active, now() as refreshed_at
from public.v_product_enrollments e
where e.product_kind <> 'journey'
union all
select
  j.organization_id, 'journey'::text, j.program_id, j.user_id, j.enrollment_id,
  j.status, j.overdue,
  (j.enrollment_status = 'active' and not j.finished and j.behind_days > 0),
  j.deadline_at, j.started_at, j.completed_at,
  exists (select 1
            from public.organization_members m
           where m.organization_id = j.organization_id
             and m.user_id = j.user_id
             and m.status = 'active'),
  now()
from public.mv_journey_progress j;
create unique index mv_product_dashboard_idx
  on public.mv_product_dashboard (organization_id, product_kind, instance_id, user_id, enrollment_id);
comment on materialized view public.mv_product_dashboard is
  'v_product_enrollments as of refreshed_at (ADR 0024 step 21), its journeys read from mv_journey_progress: one row per enrolment, for the Overview''s counts and its paged drill-down. A reader that lists or counts learners tests member_active as mv_product_dashboard_agg does. Service role only; every reader names organization_id.';
revoke all on public.mv_product_dashboard from public, anon, authenticated, service_role;
grant select on public.mv_product_dashboard to service_role;

create materialized view public.mv_product_dashboard_agg as
with stamp as (
  select coalesce((select max(d.refreshed_at) from public.mv_product_dashboard d), now()) as refreshed_at
),
counted as (
  select
    d.organization_id,
    case when grouping(d.product_kind) = 1 then 'all' else d.product_kind end as product_kind,
    case when grouping(d.instance_id) = 1 then '00000000-0000-0000-0000-000000000000'::uuid else d.instance_id end as instance_id,
    count(*) filter (where d.is_counted) as enrolled,
    count(*) filter (where d.is_counted and d.status = 'not_started') as not_started,
    count(*) filter (where d.is_counted and d.status = 'in_progress') as in_progress,
    count(*) filter (where d.is_counted and d.status = 'completed') as completed,
    count(*) filter (where d.is_counted and d.status = 'failed') as failed,
    count(*) filter (where d.is_counted and d.overdue) as overdue,
    count(*) filter (where d.is_counted and d.behind) as behind,
    count(distinct d.user_id) filter (where d.is_counted) as unique_learners,
    count(*) filter (where not d.member_active) as not_active
  from (select d.*, (d.member_active) as is_counted from public.mv_product_dashboard d) d
  group by grouping sets (
    (d.organization_id, d.product_kind, d.instance_id),
    (d.organization_id, d.product_kind),
    (d.organization_id))
),
frame as (
  select o.id as organization_id, k.product_kind,
         '00000000-0000-0000-0000-000000000000'::uuid as instance_id
  from public.organizations o
  cross join (values ('individual'), ('path'), ('journey'), ('all')) as k(product_kind)
)
select
  coalesce(c.organization_id, f.organization_id) as organization_id,
  coalesce(c.product_kind, f.product_kind) as product_kind,
  coalesce(c.instance_id, f.instance_id) as instance_id,
  coalesce(c.enrolled, 0)::bigint as enrolled,
  coalesce(c.not_started, 0)::bigint as not_started,
  coalesce(c.in_progress, 0)::bigint as in_progress,
  coalesce(c.completed, 0)::bigint as completed,
  coalesce(c.failed, 0)::bigint as failed,
  coalesce(c.overdue, 0)::bigint as overdue,
  coalesce(c.behind, 0)::bigint as behind,
  coalesce(c.unique_learners, 0)::bigint as unique_learners,
  coalesce(c.not_active, 0)::bigint as not_active,
  s.refreshed_at
from counted c
full join frame f
  on f.organization_id = c.organization_id
 and f.product_kind = c.product_kind
 and f.instance_id = c.instance_id
cross join stamp s;
create unique index mv_product_dashboard_agg_idx
  on public.mv_product_dashboard_agg (organization_id, product_kind, instance_id);
comment on materialized view public.mv_product_dashboard_agg is
  'Per organisation, product kind and instance (ADR 0024 steps 21, 49 and 52): the enrolments of active members in mv_product_dashboard split once by status, with overdue, behind and unique_learners; not_active counts the enrolments of people who are not active members, which are in no other count. Each organisation also has one roll-up row per product kind and one row with product_kind ''all'', all four with the zero uuid as instance_id and present even when empty. Every count is of enrolments except unique_learners, which counts each learner once within its row and is never a sum of other rows. refreshed_at is the time mv_product_dashboard was filled. Service role only.';
revoke all on public.mv_product_dashboard_agg from public, anon, authenticated, service_role;
grant select on public.mv_product_dashboard_agg to service_role;

create or replace function public.overview_unique_learners(p_org uuid)
returns integer
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  select count(distinct d.user_id)::integer
    from public.mv_product_dashboard d
   where d.organization_id = p_org
     and (d.member_active);
$$;
comment on function public.overview_unique_learners(uuid) is
  'The organisation''s active members with at least one enrolment in any of the three products, each counted once (ADR 0024 steps 21 and 49), read from mv_product_dashboard. 0 for an organisation with none. Service role only.';
revoke all on function public.overview_unique_learners(uuid) from public, anon, authenticated, service_role;
grant execute on function public.overview_unique_learners(uuid) to service_role;

create or replace function public.snapshot_product_metrics()
returns integer
language sql
volatile
security definer
set search_path = pg_catalog, public
as $$
  with ins as (
    insert into public.product_metrics_daily (
      organization_id, snapshot_date, product_kind, instance_id,
      enrolled, not_started, in_progress, completed, failed, overdue, behind, unique_learners, not_active,
      refreshed_at)
    select
      a.organization_id, (a.refreshed_at at time zone 'UTC')::date, a.product_kind, a.instance_id,
      a.enrolled, a.not_started, a.in_progress, a.completed, a.failed, a.overdue, a.behind, a.unique_learners,
      a.not_active, a.refreshed_at
    from public.mv_product_dashboard_agg a
    join public.organizations o on o.id = a.organization_id
    where not exists (
      select 1 from public.product_metrics_daily p
       where p.organization_id = a.organization_id
         and p.snapshot_date = (a.refreshed_at at time zone 'UTC')::date)
    on conflict (organization_id, snapshot_date, product_kind, instance_id) do nothing
    returning 1
  )
  select count(*)::integer from ins;
$$;
comment on function public.snapshot_product_metrics() is
  'Copies mv_product_dashboard_agg into product_metrics_daily once per organisation and day (ADR 0024 step 21) and returns the rows it inserted. The day is the UTC date of the aggregate''s refreshed_at, so an aggregate that was not refreshed adds nothing; an organisation that already has that day is left as it is. Service role only.';
revoke all on function public.snapshot_product_metrics() from public, anon, authenticated, service_role;
grant execute on function public.snapshot_product_metrics() to service_role;

-- ---------------------------------------------------------------------------
-- 10. The refresh functions (steps 21 and 71)
-- ---------------------------------------------------------------------------
-- The nightly work stands once, in refresh_report_views_part(p_part): four
-- parts, each called as one statement of its own by the nightly route, because
-- the Data API cancels a statement at 8 s and the whole takes more than that
-- at 60,000 attempts. Each matview is refreshed concurrently in its own
-- exception block, so one that fails leaves the others refreshed and its entry
-- carries the error. Parts 1 to 3 read no other matview. Every rule that links
-- two views is inside part 4:
-- mv_product_dashboard comes before mv_product_dashboard_agg, which reads it.
-- mv_journey_progress comes before the two that read it,
-- mv_journey_enrollment_status and mv_product_dashboard. When its own refresh
-- fails the two are not refreshed: they would put a new time on the journeys
-- of the run before. Each keeps its rows and its refreshed_at whole, and its
-- entry reads "not run". The aggregate then repeats the dashboard's old time,
-- and the snapshot is not run, so that day has no row: the same as when the
-- dashboard itself fails.
-- Each part writes one row per entry to report_refresh_log before it answers.
-- A part that is cancelled (57014, which "when others" does not catch) rolls
-- back whole: its views keep the rows and the refreshed_at of the night
-- before and no log row is written. That is intended; its caller reads the
-- error.
-- refresh_report_views() is recreated from 0112: the completion sweep still
-- runs first, with its 1500 ms box, then the four parts in order inside the
-- one statement, and the sweep's answer stays the last entry,
-- completion_sweep. The database's own scheduler and the route of before call
-- it. No part runs the sweep.
-- What is new against 0112: the five matviews of parts 3 and 4; the daily
-- snapshot; the run log; the durations, which are
-- whole elapsed times (extract(milliseconds ...) reads the seconds field only,
-- so 75 seconds read as 15). An error is kept as its code and the first 120
-- characters of its message up to the first double quote, one expression in
-- every handler: Postgres quotes a stored value there, and the log and the
-- answer hold no learner data. The detail is never read. For the whole text,
-- run that one refresh by hand in the SQL editor.
create or replace function public.refresh_report_views_part(p_part integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set jit = off
as $$
declare
  result jsonb := '[]'::jsonb;
  views text[];
  view_name text;
  t0 timestamptz;
  rowcount bigint;
  ms numeric;
  err text;
  journeys_failed boolean := false;
begin
  -- the one list of the nightly matviews. The order matters in part 4: the
  -- journey matview and the dashboard read mv_journey_progress, and the
  -- aggregate reads the dashboard
  views := case p_part
    when 1 then array['mv_course_enrollment_status', 'mv_course_performance']
    when 2 then array['mv_path_enrollment_status', 'mv_path_performance']
    when 3 then array['mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong', 'mv_product_leaderboard']
    when 4 then array['mv_journey_progress', 'mv_journey_enrollment_status', 'mv_product_dashboard', 'mv_product_dashboard_agg']
  end;
  if views is null then
    raise exception 'refresh_report_views_part: p_part must be 1, 2, 3 or 4 (ADR 0024)'
      using errcode = '22023';
  end if;

  foreach view_name in array views
  loop
    t0 := clock_timestamp();
    err := null;
    rowcount := null;
    if journeys_failed and view_name in ('mv_journey_enrollment_status', 'mv_product_dashboard') then
      err := 'not run: mv_journey_progress did not refresh';
    else
      begin
        execute format('refresh materialized view concurrently public.%I', view_name);
        execute format('select count(*) from public.%I', view_name) into rowcount;
      exception when others then
        err := sqlstate || ' ' || left(btrim(split_part(sqlerrm, '"', 1)), 120);
        journeys_failed := journeys_failed or view_name = 'mv_journey_progress';
      end;
    end if;
    ms := round(extract(epoch from (clock_timestamp() - t0)) * 1000, 3);
    result := result || jsonb_build_object(
      'view', view_name,
      'ms', ms,
      'rows', rowcount,
      'error', err
    );
  end loop;

  -- the day's snapshot, from an aggregate this call refreshed over a dashboard
  -- this call refreshed, or not at all: a day is stored once and never changed
  if p_part = 4 then
    t0 := clock_timestamp();
    err := null;
    rowcount := null;
    if (select count(*) from jsonb_array_elements(result) e
         where e ->> 'view' in ('mv_product_dashboard', 'mv_product_dashboard_agg')
           and e ->> 'error' is null) = 2 then
      begin
        rowcount := public.snapshot_product_metrics();
      exception when others then
        err := sqlstate || ' ' || left(btrim(split_part(sqlerrm, '"', 1)), 120);
      end;
    else
      err := 'not run: mv_product_dashboard or mv_product_dashboard_agg did not refresh';
    end if;
    ms := round(extract(epoch from (clock_timestamp() - t0)) * 1000, 3);
    result := result || jsonb_build_object(
      'view', 'product_metrics_snapshot',
      'ms', ms,
      'rows', rowcount,
      'error', err
    );
  end if;

  -- the run log: one row per entry so far, the snapshot's among them
  t0 := clock_timestamp();
  begin
    insert into public.report_refresh_log (view_name, duration_ms, rows, error)
    select e ->> 'view', (e ->> 'ms')::numeric, (e ->> 'rows')::bigint, e ->> 'error'
      from jsonb_array_elements(result) e;
  exception when others then
    result := result || jsonb_build_object(
      'view', 'report_refresh_log',
      'ms', round(extract(epoch from (clock_timestamp() - t0)) * 1000, 3),
      'rows', null,
      'error', sqlstate || ' ' || left(btrim(split_part(sqlerrm, '"', 1)), 120)
    );
  end;

  return result;
end;
$$;

comment on function public.refresh_report_views_part(integer) is
  'One part of the nightly refresh, called as a statement of its own (ADR 0024 steps 21 and 71). Part 1: the two course matviews; part 2: the two path matviews; part 3: the two question matviews and mv_product_leaderboard; part 4: mv_journey_progress, mv_journey_enrollment_status, mv_product_dashboard, mv_product_dashboard_agg, then snapshot_product_metrics(). Any other number raises 22023. Each matview has its own exception block. In part 4 the two that read mv_journey_progress are not run when that one did not refresh, and the snapshot runs only when the dashboard and the aggregate refreshed in this call; its entry is product_metrics_snapshot with the rows it inserted. Then one row per entry goes to report_refresh_log. Returns a jsonb array of {view, ms, rows, error}; a log that could not be written adds the entry report_refresh_log. It does not run the completion sweep. Service role only.';

revoke execute on function public.refresh_report_views_part(integer) from public, anon, authenticated;
grant execute on function public.refresh_report_views_part(integer) to service_role;

create or replace function public.refresh_report_views()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
set jit = off
as $$
declare
  result jsonb := '[]'::jsonb;
  t0 timestamptz;
  sweep jsonb;
  sweep_ms numeric;
  sweep_err text;
begin
  -- the completion sweep first (step 16)
  t0 := clock_timestamp();
  begin
    sweep := public.sweep_completion_side_effects_timed(200, 1500);
  exception when others then
    sweep_err := sqlstate || ' ' || left(btrim(split_part(sqlerrm, '"', 1)), 120);
  end;
  sweep_ms := round(extract(epoch from (clock_timestamp() - t0)) * 1000, 3);

  -- the four parts, in order: the list of views stands in the part function
  for p in 1 .. 4 loop
    result := result || public.refresh_report_views_part(p);
  end loop;

  -- the sweep's entry, last
  result := result || jsonb_build_object(
    'view', 'completion_sweep',
    'ms', sweep_ms,
    'rows', (sweep ->> 'handled')::bigint,
    'error', sweep_err,
    'sweep', sweep
  );
  return result;
end;
$$;

comment on function public.refresh_report_views() is
  'The nightly refresh in one call (ADR 0024 steps 16, 21 and 71). After one run of the completion sweep with a 1500 ms box it calls refresh_report_views_part() for parts 1 to 4 in order, inside this one statement, and answers their entries one after another: a jsonb array of {view, ms, rows, error}, the sweep''s answer last, completion_sweep. The nightly route calls the four parts as statements of their own instead, because one statement holds the whole work under one cancel. Service role only.';

revoke execute on function public.refresh_report_views() from public, anon, authenticated;
grant execute on function public.refresh_report_views() to service_role;

create or replace function public.refresh_gamification_views()
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public set jit = off as $$
declare
  view_name text;
  t0 timestamptz;
  ms numeric;
  rowcount bigint;
  err text;
  result jsonb := '[]'::jsonb;
  sweep jsonb;
  sweep_ms numeric;
  sweep_err text;
begin
  -- the completion sweep first (step 16)
  t0 := clock_timestamp();
  begin
    sweep := public.sweep_completion_side_effects_timed(200, 1500);
  exception when others then
    sweep_err := sqlstate || ' ' || left(btrim(split_part(sqlerrm, '"', 1)), 120);
  end;
  sweep_ms := round(extract(epoch from (clock_timestamp() - t0)) * 1000, 3);

  foreach view_name in array array['mv_leaderboard', 'mv_learner_metrics']
  loop
    t0 := clock_timestamp(); err := null; rowcount := null;
    begin
      execute format('refresh materialized view concurrently public.%I', view_name);
      execute format('select count(*) from public.%I', view_name) into rowcount;
    exception when others then
      err := sqlstate || ' ' || left(btrim(split_part(sqlerrm, '"', 1)), 120);
    end;
    ms := round(extract(epoch from (clock_timestamp() - t0)) * 1000, 3);
    result := result || jsonb_build_object('view', view_name, 'ms', ms, 'rows', rowcount, 'error', err);
  end loop;

  -- the run log: one row per entry so far
  t0 := clock_timestamp();
  begin
    insert into public.report_refresh_log (view_name, duration_ms, rows, error)
    select e ->> 'view', (e ->> 'ms')::numeric, (e ->> 'rows')::bigint, e ->> 'error'
      from jsonb_array_elements(result) e;
  exception when others then
    result := result || jsonb_build_object(
      'view', 'report_refresh_log',
      'ms', round(extract(epoch from (clock_timestamp() - t0)) * 1000, 3),
      'rows', null,
      'error', sqlstate || ' ' || left(btrim(split_part(sqlerrm, '"', 1)), 120)
    );
  end;

  -- the sweep's entry, last
  result := result || jsonb_build_object('view', 'completion_sweep', 'ms', sweep_ms,
                                         'rows', (sweep ->> 'handled')::bigint, 'error', sweep_err,
                                         'sweep', sweep);
  return result;
end;
$$;

comment on function public.refresh_gamification_views() is
  'The 15-minute refresh (ADR 0024 steps 16, 21 and 71). After one run of the completion sweep with a 1500 ms box it refreshes mv_leaderboard and mv_learner_metrics, each in its own exception block, then writes one row per entry to report_refresh_log. Returns a jsonb array of {view, ms, rows, error}; a log that could not be written adds the entry report_refresh_log; the sweep''s answer is the last entry, completion_sweep. Service role only.';

revoke execute on function public.refresh_gamification_views() from public, anon, authenticated;
grant execute on function public.refresh_gamification_views() to service_role;

-- ---------------------------------------------------------------------------
-- 11. Complete a path whose last open step was removed (step 14; P2-Q3)
-- ---------------------------------------------------------------------------
-- The completion writer (0107, section 6j) completes a path on a learner's
-- own official completion. When an admin removes the last step a learner had
-- open, no such completion can follow, so the step editor's delete route
-- calls this function after the delete. Done is v_path_step_status's done and
-- nothing else is judged here: no attempt, status or pass rule is read. A
-- path with no step left has no row in that view, so it completes for nobody.
-- The count of the steps and the score are the ones v_path_progress makes of
-- the same rows; that view is not read, because it scores the database a
-- second time for its status. steps is built as the writer builds it, from
-- the same view and in the same order. A claim is made only
-- for a completion this call inserted and for an active member: a person who
-- left the organisation is completed when still enrolled and gets no mail.
-- Where a claim exists already the
-- completion is stored and no notice is returned, so no second mail follows.
create or replace function public.learning_path_complete_finished(p_path_id uuid)
returns table (
  notice_id       uuid,
  organization_id uuid,
  user_id         uuid,
  path_score      numeric
)
language sql
volatile
security definer
set search_path = pg_catalog, public
set jit = off
as $$
  with done as (
    select st.organization_id, st.path_id, st.user_id,
           avg(st.latest_score) filter (where st.latest_score is not null) as path_score,
           coalesce(jsonb_agg(jsonb_build_object('step_number', st.step_number, 'course_id', st.course_id,
                                                 'attempt_id', st.official_attempt_id, 'score', st.latest_score)
                              order by st.step_number, st.course_id), '[]'::jsonb) as steps
      from public.v_path_step_status st
     where st.path_id = p_path_id
       and not exists (select 1 from public.learning_path_completions lc
                        where lc.path_id = st.path_id and lc.user_id = st.user_id)
     group by st.organization_id, st.path_id, st.user_id
    having count(*) filter (where st.done) = count(*)
  ),
  ins as (
    insert into public.learning_path_completions (organization_id, path_id, user_id, path_score, steps)
    select d.organization_id, d.path_id, d.user_id, d.path_score, d.steps
      from done d
    on conflict (path_id, user_id) do nothing
    returning organization_id, path_id, user_id, path_score
  ),
  cl as (
    insert into public.completion_notices
      (organization_id, user_id, product_kind, instance_id, attempt_id, event_type, origin)
    select i.organization_id, i.user_id, 'path', i.path_id, null, 'path_completion', 'learner'
      from ins i
     where exists (select 1 from public.organization_members om
                    where om.organization_id = i.organization_id and om.user_id = i.user_id and om.status = 'active')
    on conflict (user_id, product_kind, instance_id) do nothing
    returning id, user_id
  )
  select cl.id, i.organization_id, i.user_id, i.path_score
    from cl
    join ins i on i.user_id = cl.user_id
   order by i.user_id
$$;

comment on function public.learning_path_complete_finished(uuid) is
  'Completes a learning path for every enrolled learner with no stored completion whose steps, at least one, all read done (ADR 0024 step 14; the owner''s answer to P2-Q3): one learning_path_completions row each and, for an active member only, one completion_notices claim, on conflict do nothing; returns the claims this call made. Called by the step editor''s delete route after a step was removed. Service role only.';

revoke all on function public.learning_path_complete_finished(uuid) from public, anon, authenticated, service_role;
grant execute on function public.learning_path_complete_finished(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 12. The time zone names of public.gamification_settings (0053)
-- ---------------------------------------------------------------------------
-- The journey SQL and the overdue count read an organisation's day in its
-- stored time zone, and the app's journey code throws on a name it does not
-- know. The column takes any text and an admin's own session may write it. The
-- trigger runs before an insert and before an update that names timezone, not
-- before an update of the other columns, and refuses a value that is not in
-- the database's list of full zone names, compared without regard to the case
-- of the letters. A database may list names the app's date code refuses
-- (Factory, localtime, posixrules, and those under posix/ and right/): they
-- are refused too. The function reads as the writer: every role may read that
-- list.
create or replace function public.gamification_settings_timezone_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names n where lower(n.name) = lower(new.timezone)
                  and n.name !~* '^(posix|right)/' and lower(n.name) not in ('factory', 'localtime', 'posixrules')) then
    raise exception 'gamification_settings.timezone is not a time zone name the database and the app know'
      using errcode = '22023';
  end if;
  return new;
end
$$;
comment on function public.gamification_settings_timezone_guard() is
  'Refuses (22023) a gamification_settings row whose timezone is not a full zone name of pg_timezone_names, in any case of letters, or is Factory, localtime, posixrules or a name under posix/ or right/ (ADR 0024 step 21). Called by its trigger only; no API role may call it.';
revoke all on function public.gamification_settings_timezone_guard() from public, anon, authenticated, service_role;
drop trigger if exists gamification_settings_timezone_guard on public.gamification_settings;
create trigger gamification_settings_timezone_guard
  before insert or update of timezone on public.gamification_settings
  for each row execute function public.gamification_settings_timezone_guard();
-- The count of section 0 (f) once more: a name written between that count and
-- the trigger. Creating the trigger waited for such a write to commit, and the
-- next one meets the trigger.
do $$
declare
  v_count integer;
begin
  select count(*) into v_count
    from public.gamification_settings gs
   where not exists (select 1 from pg_catalog.pg_timezone_names n where lower(n.name) = lower(gs.timezone)
                       and n.name !~* '^(posix|right)/' and lower(n.name) not in ('factory', 'localtime', 'posixrules'));
  if v_count > 0 then
    raise exception '0109 refused: % row(s) of gamification_settings hold a time zone name the database or the app does not know. Nothing changed.', v_count;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 13. After-checks (from the catalog; the paste handles no row)
-- ---------------------------------------------------------------------------
do $$
declare
  bad   text[] := '{}';
  m     record;
  v     text;
  n     bigint;
  reads text[];
  q     record;
begin
  -- both objects exist once, of their kind
  select count(*) into n from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname = 'report_refresh_log' and c.relkind = 'r';
  if n <> 1 then
    bad := bad || format('public.report_refresh_log: %s table(s) of that name, not 1', n);
  end if;
  select count(*) into n from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname = 'v_individual_enrollment_status' and c.relkind = 'v';
  if n <> 1 then
    bad := bad || format('public.v_individual_enrollment_status: %s view(s) of that name, not 1', n);
  end if;

  -- row level security on public.report_refresh_log, and exactly its one
  -- policy: for all commands, permissive, its two conditions false
  if not coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.report_refresh_log')), false) then
    bad := bad || 'public.report_refresh_log: row level security is off'::text;
  end if;
  select string_agg(format('%s|%s|%s|%s|%s', p.polname, p.polcmd, p.polpermissive::text,
                           coalesce(pg_get_expr(p.polqual, p.polrelid), ''),
                           coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')), '; ' order by p.polname)
    into v
    from pg_policy p where p.polrelid = to_regclass('public.report_refresh_log');
  if v is distinct from 'no direct access to report_refresh_log|*|true|false|false' then
    bad := bad || format('public.report_refresh_log: its policy rows read %s, not the one deny-all policy', coalesce(v, 'none'));
  end if;

  -- the privilege matrix, each privilege tested: on the two tables and
  -- v_product_enrollments service_role holds select only; on
  -- v_individual_enrollment_status authenticated and service_role hold select
  -- only; anon holds nothing on any of them
  for m in
    select o.obj, r.rol, p.priv
    from (values ('public.report_refresh_log'), ('public.v_individual_enrollment_status'),
                 ('public.product_metrics_daily'), ('public.v_product_enrollments')) as o(obj)
    cross join (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(priv)
    where to_regclass(o.obj) is not null
      and has_table_privilege(r.rol, o.obj, p.priv)
          is distinct from (p.priv = 'select'
                            and (r.rol = 'service_role'
                                 or (r.rol = 'authenticated' and o.obj = 'public.v_individual_enrollment_status')))
  loop
    bad := bad || format('%s: %s %s differs from the expectation', m.obj, m.rol, m.priv);
  end loop;
  for m in
    select o.obj
    from (values ('public.report_refresh_log'), ('public.v_individual_enrollment_status'),
                 ('public.product_metrics_daily'), ('public.v_product_enrollments')) as o(obj)
    join pg_class c on c.oid = to_regclass(o.obj)
    where exists (select 1 from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x where x.grantee = 0)
  loop
    bad := bad || format('%s: PUBLIC holds a privilege', m.obj);
  end loop;

  -- the view is security_invoker, and its columns are exactly the ten, in order
  if not exists (select 1 from pg_class c, unnest(c.reloptions) o
                  where c.oid = to_regclass('public.v_individual_enrollment_status')
                    and o in ('security_invoker=on', 'security_invoker=true')) then
    bad := bad || 'public.v_individual_enrollment_status is not security_invoker'::text;
  end if;
  select string_agg(a.attname, ',' order by a.attnum) into v
    from pg_attribute a
   where a.attrelid = to_regclass('public.v_individual_enrollment_status') and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'course_id,user_id,organization_id,status,passed,official_score,started_at,completed_at,due_at,overdue' then
    bad := bad || format('public.v_individual_enrollment_status has the columns %s', coalesce(v, 'none'));
  end if;

  -- the two path report matviews (section 3): one of each name, a filled
  -- materialized view; its columns and types; exactly one index, unique,
  -- valid, on path_id alone; it reads the path view and the context summary
  -- and none of the earlier sources; it reads no column named status or
  -- pass_required. No row is compared: a write between the create and this
  -- check must never refuse the paste.
  for m in
    select * from (values
      ('mv_path_enrollment_status', 'v_path_step_status',
       'path_id uuid, total_enrolled bigint, completed bigint, in_progress bigint, not_started bigint, '
       || 'refreshed_at timestamp with time zone'),
      ('mv_path_performance', 'v_path_step_status',
       'path_id uuid, total_enrolled bigint, total_completed bigint, total_passed bigint, total_failed bigint, '
       || 'completion_rate numeric, average_score numeric(5,4), average_time_minutes numeric(10,2), '
       || 'overall_rating numeric, rating_count bigint, refreshed_at timestamp with time zone')
    ) as t(name, path_view, cols)
  loop
    select count(*) into n from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relname = m.name;
    if n <> 1 or not exists (select 1 from pg_class c
                              where c.oid = to_regclass('public.' || m.name) and c.relkind = 'm' and c.relispopulated) then
      bad := bad || format('public.%s: %s relation(s) of that name, not one filled materialized view', m.name, n);
      continue;
    end if;

    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.' || m.name) and a.attnum > 0 and not a.attisdropped;
    if v is distinct from m.cols then
      bad := bad || format('public.%s has the columns %s', m.name, coalesce(v, 'none'));
    end if;

    select string_agg(format('%s|%s|%s|%s|%s|%s', ic.relname, i.indisunique::text, i.indisvalid::text,
                             i.indnatts, coalesce(a.attname::text, '?'),
                             (i.indexprs is null and i.indpred is null)::text), '; ')
      into v
      from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
      left join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
     where i.indrelid = to_regclass('public.' || m.name);
    if v is distinct from format('%s_idx|true|true|1|path_id|true', m.name) then
      bad := bad || format('public.%s: its indexes read %s, not the one unique index on path_id', m.name, coalesce(v, 'none'));
    end if;

    select coalesce(array_agg(distinct rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.' || m.name);
    if not (reads @> array[m.path_view, 'v_context_attempt_summary']) then
      bad := bad || format('public.%s does not read %s and v_context_attempt_summary', m.name, m.path_view);
    end if;
    if reads && array['v_course_attempt_summary', 'v_course_attempt_scoring', 'v_path_enrollments_expanded', 'v_path_progress', 'courses'] then
      bad := bad || format('public.%s still reads an earlier source (it reads %s)', m.name, array_to_string(reads, ', '));
    end if;

    if exists (select 1 from pg_rewrite w
                 join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                 and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
                 join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
                where w.ev_class = to_regclass('public.' || m.name) and a.attname in ('status', 'pass_required')) then
      bad := bad || format('public.%s reads a column named status or pass_required', m.name);
    end if;
  end loop;

  -- the two question matviews (section 4): one of each name, a filled
  -- materialized view; its columns and types, context_kind last; exactly one
  -- index, unique, valid, on plain columns, whose key columns are course_id,
  -- context_kind and interaction_id (and rank); it reads course_attempts,
  -- course_versions and xapi_statements and nothing else; it reads the three
  -- columns of the attempt rule (is_revision, context_kind and status of
  -- course_attempts) and no column that says a result is done. No row is
  -- compared.
  for m in
    select * from (values
      ('mv_course_interaction_breakdown',
       'course_id uuid, interaction_id text, interaction_label text, total_responses bigint, '
       || 'distinct_learners bigint, correct_count bigint, incorrect_count bigint, correct_rate numeric, '
       || 'refreshed_at timestamp with time zone, context_kind text',
       'course_id,context_kind,interaction_id'),
      ('mv_course_interaction_top_wrong',
       'course_id uuid, interaction_id text, rank bigint, response text, freq bigint, '
       || 'refreshed_at timestamp with time zone, context_kind text',
       'course_id,context_kind,interaction_id,rank')
    ) as t(name, cols, key)
  loop
    select count(*) into n from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relname = m.name;
    if n <> 1 or not exists (select 1 from pg_class c
                              where c.oid = to_regclass('public.' || m.name) and c.relkind = 'm' and c.relispopulated) then
      bad := bad || format('public.%s: %s relation(s) of that name, not one filled materialized view', m.name, n);
      continue;
    end if;

    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.' || m.name) and a.attnum > 0 and not a.attisdropped;
    if v is distinct from m.cols then
      bad := bad || format('public.%s has the columns %s', m.name, coalesce(v, 'none'));
    end if;

    select string_agg(format('%s|%s|%s|%s|%s', ic.relname, i.indisunique::text, i.indisvalid::text,
                             (i.indexprs is null and i.indpred is null)::text,
                             (select string_agg(pg_get_indexdef(i.indexrelid, g.k, false), ',' order by g.k)
                                from generate_series(1, i.indnkeyatts) as g(k))), '; ')
      into v
      from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
     where i.indrelid = to_regclass('public.' || m.name);
    if v is distinct from format('%s_idx|true|true|true|%s', m.name, m.key) then
      bad := bad || format('public.%s: its indexes read %s, not the one unique index on %s', m.name, coalesce(v, 'none'), m.key);
    end if;

    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.' || m.name);
    if reads is distinct from array['course_attempts', 'course_versions', 'xapi_statements'] then
      bad := bad || format('public.%s reads %s, not exactly course_attempts, course_versions and xapi_statements',
                           m.name, array_to_string(reads, ', '));
    end if;

    select count(distinct a.attname) into n
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
      join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
     where w.ev_class = to_regclass('public.' || m.name)
       and d.refobjid = to_regclass('public.course_attempts')
       and a.attname in ('is_revision', 'context_kind', 'status');
    if n <> 3 then
      bad := bad || format('public.%s reads %s of the three columns of the attempt rule (is_revision, context_kind, status)', m.name, n);
    end if;

    if exists (select 1 from pg_rewrite w
                 join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                 and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
                 join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
                where w.ev_class = to_regclass('public.' || m.name)
                  and d.refobjid = to_regclass('public.course_attempts')
                  and a.attname in ('completion_status', 'success_status', 'completed_at', 'score')) then
      bad := bad || format('public.%s reads a column that says a result is done', m.name);
    end if;
  end loop;

  -- the three leaderboard matviews (section 5): one of each name, a filled
  -- materialized view; its columns and types; exactly one index, unique,
  -- valid, on plain columns, whose key columns are the ones listed; it reads
  -- at least the relations listed and none of the earlier sources; it reads
  -- official_attempt_id of v_context_attempt_summary; and it reads no column,
  -- of any relation, that holds a status, a completion or a pass rule. No row
  -- is compared.
  for m in
    select * from (values
      ('mv_leaderboard',
       'organization_id uuid, user_id uuid, first_name text, last_name text, email text, avatar_url text, '
       || 'total_xp integer, current_level integer, current_streak_days integer, longest_streak_days integer, '
       || 'courses_completed integer, badges_count bigint, xp_30d bigint, xp_prev_30d bigint, active_days_30d bigint, '
       || 'avg_score numeric, last_event_at timestamp with time zone, hidden boolean, rank_overall bigint, '
       || 'rank_most_active bigint, rank_highest_scorer bigint, rank_most_improved bigint, rank_longest_streak bigint, '
       || 'refreshed_at timestamp with time zone',
       'organization_id,user_id',
       array['v_context_attempt_summary', 'user_gamification']),
      ('mv_learner_metrics',
       'organization_id uuid, user_id uuid, courses_assigned integer, courses_completed integer, avg_score numeric(6,4), '
       || 'refreshed_at timestamp with time zone',
       'organization_id,user_id',
       array['v_context_attempt_summary', 'v_course_enrollments_expanded', 'v_path_enrollments_expanded',
             'organization_members']),
      ('mv_product_leaderboard',
       'organization_id uuid, context_kind text, instance_id uuid, user_id uuid, completions integer, '
       || 'avg_score numeric(6,4), refreshed_at timestamp with time zone',
       'organization_id,context_kind,instance_id,user_id',
       array['v_context_attempt_summary', 'organization_members', 'courses'])
    ) as t(name, cols, key, reads_at_least)
  loop
    select count(*) into n from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relname = m.name;
    if n <> 1 or not exists (select 1 from pg_class c
                              where c.oid = to_regclass('public.' || m.name) and c.relkind = 'm' and c.relispopulated) then
      bad := bad || format('public.%s: %s relation(s) of that name, not one filled materialized view', m.name, n);
      continue;
    end if;

    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.' || m.name) and a.attnum > 0 and not a.attisdropped;
    if v is distinct from m.cols then
      bad := bad || format('public.%s has the columns %s', m.name, coalesce(v, 'none'));
    end if;

    select string_agg(format('%s|%s|%s|%s|%s', ic.relname, i.indisunique::text, i.indisvalid::text,
                             (i.indexprs is null and i.indpred is null)::text,
                             (select string_agg(pg_get_indexdef(i.indexrelid, g.k, false), ',' order by g.k)
                                from generate_series(1, i.indnkeyatts) as g(k))), '; ')
      into v
      from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
     where i.indrelid = to_regclass('public.' || m.name);
    if v is distinct from format('%s_idx|true|true|true|%s', m.name, m.key) then
      bad := bad || format('public.%s: its indexes read %s, not the one unique index on %s', m.name, coalesce(v, 'none'), m.key);
    end if;

    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.' || m.name);
    if not (reads @> m.reads_at_least) then
      bad := bad || format('public.%s reads %s, not at least %s', m.name, array_to_string(reads, ', '),
                           array_to_string(m.reads_at_least, ', '));
    end if;
    if reads && array['v_course_attempt_summary', 'v_course_attempt_scoring', 'course_attempts', 'course_versions'] then
      bad := bad || format('public.%s still reads an earlier source (it reads %s)', m.name, array_to_string(reads, ', '));
    end if;

    if not exists (select 1 from pg_rewrite w
                     join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                     and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
                     join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
                    where w.ev_class = to_regclass('public.' || m.name)
                      and d.refobjid = to_regclass('public.v_context_attempt_summary')
                      and a.attname = 'official_attempt_id') then
      bad := bad || format('public.%s does not read official_attempt_id of v_context_attempt_summary', m.name);
    end if;

    if exists (select 1 from pg_rewrite w
                 join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                 and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
                 join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
                where w.ev_class = to_regclass('public.' || m.name)
                  and a.attname in ('status', 'completion_status', 'success_status', 'latest_completion',
                                    'latest_success', 'latest_live_completion', 'latest_live_success',
                                    'ever_completed', 'ever_passed', 'official_status', 'pass_required')) then
      bad := bad || format('public.%s reads a status or a pass rule, not the summary''s official attempt', m.name);
    end if;
  end loop;

  -- the privileges of the eleven matviews: the matrix, each privilege
  -- tested, true only for service_role select; and from the ACL, by grantee
  -- (privilege names as text): nothing for PUBLIC, anon or authenticated,
  -- and exactly SELECT for service_role. Only these four grantees are judged.
  for m in
    select o.obj, r.rol, p.priv
    from (values ('public.mv_path_enrollment_status'), ('public.mv_path_performance'),
                 ('public.mv_course_interaction_breakdown'), ('public.mv_course_interaction_top_wrong'),
                 ('public.mv_leaderboard'), ('public.mv_learner_metrics'), ('public.mv_product_leaderboard'),
                 ('public.mv_journey_progress'), ('public.mv_journey_enrollment_status'),
                 ('public.mv_product_dashboard'),
                 ('public.mv_product_dashboard_agg')) as o(obj)
    cross join (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
    cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(priv)
    where to_regclass(o.obj) is not null
      and has_table_privilege(r.rol, o.obj, p.priv) is distinct from (p.priv = 'select' and r.rol = 'service_role')
  loop
    bad := bad || format('%s: %s %s differs from the expectation', m.obj, m.rol, m.priv);
  end loop;
  for m in
    select o.obj, g.who,
           (select coalesce(string_agg(x.privilege_type, ',' order by x.privilege_type), '')
              from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
             where c.oid = to_regclass(o.obj)
               and x.grantee = case when g.who = 'PUBLIC' then 0::oid
                                    else (select ro.oid from pg_roles ro where ro.rolname = g.who) end) as privs
    from (values ('public.mv_path_enrollment_status'), ('public.mv_path_performance'),
                 ('public.mv_course_interaction_breakdown'), ('public.mv_course_interaction_top_wrong'),
                 ('public.mv_leaderboard'), ('public.mv_learner_metrics'), ('public.mv_product_leaderboard'),
                 ('public.mv_journey_progress'), ('public.mv_journey_enrollment_status'),
                 ('public.mv_product_dashboard'),
                 ('public.mv_product_dashboard_agg')) as o(obj)
    cross join (values ('PUBLIC'), ('anon'), ('authenticated'), ('service_role')) as g(who)
    where to_regclass(o.obj) is not null
  loop
    if m.privs is distinct from (case when m.who = 'service_role' then 'SELECT' else '' end) then
      bad := bad || format('%s: the ACL gives %s %s', m.obj, m.who, coalesce(nullif(m.privs, ''), 'nothing'));
    end if;
  end loop;

  -- the overdue count (section 6): one function of that name, with the
  -- argument uuid; its argument, result, language, volatility, security
  -- definer, set-returning and pinned search_path are 0087's; its body
  -- (comments dropped) reads the two product views, the journey enrolments
  -- and the active membership, and no attempt or assignment row of its own;
  -- execute for service_role only, from the matrix and from the ACL (only
  -- PUBLIC, anon, authenticated and service_role are judged). No call.
  select count(*) into n from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'attention_overdue_count';
  if n <> 1 or to_regprocedure('public.attention_overdue_count(uuid)') is null then
    bad := bad || format('public.attention_overdue_count: %s function(s) of that name, not one taking uuid', n);
  else
    select concat_ws('|', pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid), l.lanname,
                     p.provolatile, p.prosecdef::text, p.proretset::text, array_to_string(p.proconfig, ','))
      into v
      from pg_proc p
      join pg_language l on l.oid = p.prolang
     where p.oid = to_regprocedure('public.attention_overdue_count(uuid)');
    if v is distinct from 'p_org uuid|TABLE(overdue_count integer, latest_due timestamp with time zone)|sql|s|true|true|search_path=public,jit=off' then
      bad := bad || format('public.attention_overdue_count reads %s, not the signature and attributes of 0087 with jit off', coalesce(v, 'none'));
    end if;
    select regexp_replace(regexp_replace(p.prosrc, '/\*.*?\*/', ' ', 'g'), '-{2}.*$', ' ', 'gn') into v
      from pg_proc p where p.oid = to_regprocedure('public.attention_overdue_count(uuid)');
    if not (v ~ '\mv_individual_enrollment_status\M' and v ~ '\mv_path_progress\M' and v ~ '\mjourney_enrollments\M'
            and v ~ '\morganization_members\M' and v ~* 'status\s*=\s*''active''') then
      bad := bad || 'public.attention_overdue_count does not read v_individual_enrollment_status, v_path_progress, journey_enrollments and the active membership'::text;
    end if;
    if v ~ '\m(course_attempts|course_assignments|learning_path_assignments|completion_status|success_status)\M' then
      bad := bad || 'public.attention_overdue_count reads an attempt or an assignment itself, not the product views'::text;
    end if;
    for m in
      select r.rol from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
       where has_function_privilege(r.rol, 'public.attention_overdue_count(uuid)', 'execute')
             is distinct from (r.rol = 'service_role')
    loop
      bad := bad || format('public.attention_overdue_count: execute for %s differs from the expectation', m.rol);
    end loop;
    for m in
      select g.who,
             (select coalesce(string_agg(x.privilege_type, ',' order by x.privilege_type), '')
                from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
               where p.oid = to_regprocedure('public.attention_overdue_count(uuid)')
                 and x.grantee = case when g.who = 'PUBLIC' then 0::oid
                                      else (select ro.oid from pg_roles ro where ro.rolname = g.who) end) as privs
        from (values ('PUBLIC'), ('anon'), ('authenticated'), ('service_role')) as g(who)
    loop
      if m.privs is distinct from (case when m.who = 'service_role' then 'EXECUTE' else '' end) then
        bad := bad || format('public.attention_overdue_count: the ACL gives %s %s', m.who, coalesce(nullif(m.privs, ''), 'nothing'));
      end if;
    end loop;
  end if;

  -- the Learner feedback view (section 7): one relation of that name, a
  -- view, security_invoker; its columns are 0106's 25 in their order, then
  -- context_kind, context_key, learning_path_id and journey_program_id with
  -- their types; it reads exactly course_attempts, course_packages,
  -- course_versions, journey_enrollments, organization_members, profiles
  -- and xapi_statements; of course_attempts it reads context_key,
  -- context_kind, learning_path_id, is_revision, is_preview and status (0106's
  -- rule and the product context) and no column that says a result is done;
  -- select for service_role only, from the matrix and from the ACL (only
  -- PUBLIC, anon, authenticated and service_role are judged). No row is read.
  select count(*) into n from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname = 'v_course_feedback_responses';
  if n <> 1 or not exists (select 1 from pg_class c
                            where c.oid = to_regclass('public.v_course_feedback_responses') and c.relkind = 'v') then
    bad := bad || format('public.v_course_feedback_responses: %s relation(s) of that name, not one view', n);
  else
    if not exists (select 1 from pg_class c, unnest(c.reloptions) o
                    where c.oid = to_regclass('public.v_course_feedback_responses')
                      and o in ('security_invoker=on', 'security_invoker=true')) then
      bad := bad || 'public.v_course_feedback_responses is not security_invoker'::text;
    end if;
    select string_agg(a.attname, ',' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.v_course_feedback_responses') and a.attnum > 0 and not a.attisdropped;
    if v is distinct from 'statement_row_id,statement_id,attempt_id,user_id,organization_id,course_id,course_version_id,'
                          || 'package_id,slot_language,slot_display_name,email,first_name,last_name,employee_id,stored,'
                          || 'responded_at,interaction_id,interaction_type,question,question_name,scale,choices,response,'
                          || 'unanswered,is_latest,context_kind,context_key,learning_path_id,journey_program_id' then
      bad := bad || format('public.v_course_feedback_responses has the columns %s', coalesce(v, 'none'));
    end if;
    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.v_course_feedback_responses') and not a.attisdropped
       and a.attname in ('context_kind', 'context_key', 'learning_path_id', 'journey_program_id');
    if v is distinct from 'context_kind text, context_key text, learning_path_id uuid, journey_program_id uuid' then
      bad := bad || format('public.v_course_feedback_responses: its product columns read %s', coalesce(v, 'none'));
    end if;

    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.v_course_feedback_responses');
    if reads is distinct from array['course_attempts', 'course_packages', 'course_versions', 'journey_enrollments',
                                    'organization_members', 'profiles', 'xapi_statements'] then
      bad := bad || format('public.v_course_feedback_responses reads %s, not exactly the seven relations',
                           array_to_string(reads, ', '));
    end if;

    select count(distinct a.attname) into n
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
      join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
     where w.ev_class = to_regclass('public.v_course_feedback_responses')
       and d.refobjid = to_regclass('public.course_attempts')
       and a.attname in ('context_key', 'context_kind', 'learning_path_id', 'is_revision', 'is_preview', 'status');
    if n <> 6 then
      bad := bad || format('public.v_course_feedback_responses reads %s of context_key, context_kind, learning_path_id, is_revision, is_preview and status of course_attempts', n);
    end if;
    if exists (select 1 from pg_rewrite w
                 join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                 and d.refclassid = 'pg_class'::regclass and d.refobjsubid > 0
                 join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
                where w.ev_class = to_regclass('public.v_course_feedback_responses')
                  and d.refobjid = to_regclass('public.course_attempts')
                  and a.attname in ('completion_status', 'success_status', 'completed_at', 'score')) then
      bad := bad || 'public.v_course_feedback_responses reads a column that says a result is done'::text;
    end if;

    for m in
      select r.rol, p.priv
      from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
      cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(priv)
      where has_table_privilege(r.rol, 'public.v_course_feedback_responses', p.priv)
            is distinct from (p.priv = 'select' and r.rol = 'service_role')
    loop
      bad := bad || format('public.v_course_feedback_responses: %s %s differs from the expectation', m.rol, m.priv);
    end loop;
    for m in
      select g.who,
             (select coalesce(string_agg(x.privilege_type, ',' order by x.privilege_type), '')
                from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
               where c.oid = to_regclass('public.v_course_feedback_responses')
                 and x.grantee = case when g.who = 'PUBLIC' then 0::oid
                                      else (select ro.oid from pg_roles ro where ro.rolname = g.who) end) as privs
        from (values ('PUBLIC'), ('anon'), ('authenticated'), ('service_role')) as g(who)
    loop
      if m.privs is distinct from (case when m.who = 'service_role' then 'SELECT' else '' end) then
        bad := bad || format('public.v_course_feedback_responses: the ACL gives %s %s', m.who, coalesce(nullif(m.privs, ''), 'nothing'));
      end if;
    end loop;
  end if;

  -- the two forms of the feedback summary (section 7): exactly two
  -- functions of that name, one taking uuid and one taking uuid, text and
  -- uuid; each with 0106's result, language, volatility, security invoker,
  -- set-returning and pinned search_path, and no argument default; the
  -- one-argument body (comments dropped) calls the three-argument form with
  -- individual and does not read the view; the three-argument body reads the
  -- view's is_latest rows by product and holds no rule of its own (no
  -- attempt, no statement, no row_number, no completion or success column);
  -- execute for service_role only on both, from the matrix and from the ACL.
  -- No call.
  select count(*) into n from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'course_feedback_summary';
  if n <> 2 or to_regprocedure('public.course_feedback_summary(uuid)') is null
     or to_regprocedure('public.course_feedback_summary(uuid,text,uuid)') is null then
    bad := bad || format('public.course_feedback_summary: %s function(s) of that name, not the two forms (uuid) and (uuid, text, uuid)', n);
  else
    for m in
      select * from (values
        ('public.course_feedback_summary(uuid)', 'p_course_id uuid'),
        ('public.course_feedback_summary(uuid,text,uuid)', 'p_course_id uuid, p_context_kind text, p_instance_id uuid')
      ) as t(sig, args)
    loop
      select concat_ws('|', pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid), l.lanname,
                       p.provolatile, p.prosecdef::text, p.proretset::text, array_to_string(p.proconfig, ','),
                       p.pronargdefaults)
        into v
        from pg_proc p
        join pg_language l on l.oid = p.prolang
       where p.oid = to_regprocedure(m.sig);
      if v is distinct from m.args || '|TABLE(interaction_id text, interaction_type text, response text, learners bigint, '
                            || 'responses bigint, first_at timestamp with time zone, last_at timestamp with time zone, '
                            || 'question jsonb, question_name jsonb, scale jsonb, choices jsonb, slot_languages text[])'
                            || '|sql|s|false|true|search_path=public|0' then
        bad := bad || format('%s reads %s, not the signature and attributes of 0106 with no argument default', m.sig, coalesce(v, 'none'));
      end if;
      select string_agg(r.rol, ', ' order by r.rol) into v
        from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
       where has_function_privilege(r.rol, m.sig, 'execute') is distinct from (r.rol = 'service_role');
      if v is not null then
        bad := bad || format('%s: execute for %s differs from the expectation', m.sig, v);
      end if;
    end loop;

    select regexp_replace(regexp_replace(p.prosrc, '/\*.*?\*/', ' ', 'g'), '-{2}.*$', ' ', 'gn') into v
      from pg_proc p where p.oid = to_regprocedure('public.course_feedback_summary(uuid)');
    if v !~ 'course_feedback_summary\s*\(\s*p_course_id\s*,\s*''individual''' or v ~ '\mv_course_feedback_responses\M' then
      bad := bad || 'public.course_feedback_summary(uuid) does not call the three-argument form with individual, or reads the view itself'::text;
    end if;
    select regexp_replace(regexp_replace(p.prosrc, '/\*.*?\*/', ' ', 'g'), '-{2}.*$', ' ', 'gn') into v
      from pg_proc p where p.oid = to_regprocedure('public.course_feedback_summary(uuid,text,uuid)');
    if not (v ~ '\mv_course_feedback_responses\M' and v ~ '\mis_latest\M' and v ~ '\mcontext_kind\M'
            and v ~ '\mlearning_path_id\M' and v ~ '\mjourney_program_id\M') then
      bad := bad || 'public.course_feedback_summary(uuid, text, uuid) does not read the view''s is_latest rows by product'::text;
    end if;
    if v ~ '\m(course_attempts|xapi_statements|row_number|completion_status|success_status)\M' then
      bad := bad || 'public.course_feedback_summary(uuid, text, uuid) holds a rule of its own, not the view''s'::text;
    end if;

    for m in
      select s.sig, g.who,
             (select coalesce(string_agg(x.privilege_type, ',' order by x.privilege_type), '')
                from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
               where p.oid = to_regprocedure(s.sig)
                 and x.grantee = case when g.who = 'PUBLIC' then 0::oid
                                      else (select ro.oid from pg_roles ro where ro.rolname = g.who) end) as privs
        from (values ('public.course_feedback_summary(uuid)'), ('public.course_feedback_summary(uuid,text,uuid)')) as s(sig)
        cross join (values ('PUBLIC'), ('anon'), ('authenticated'), ('service_role')) as g(who)
    loop
      if m.privs is distinct from (case when m.who = 'service_role' then 'EXECUTE' else '' end) then
        bad := bad || format('%s: the ACL gives %s %s', m.sig, m.who, coalesce(nullif(m.privs, ''), 'nothing'));
      end if;
    end loop;
  end if;

  -- the journey SQL (section 8): journey_enrollment_state(uuid) and
  -- journey_day_funnel_svc(uuid, uuid), one function of each name, each with
  -- its result, language sql, stable, security invoker, set-returning, a
  -- search_path entry in its settings and no argument default; the state
  -- body (comments dropped) calls journey_credit_state and
  -- journey_attempt_satisfies and reads v_context_attempt_summary, the funnel
  -- body reads the credits, the current version and the legacy kind and
  -- leaves reset enrolments out, and neither names a session or admin check
  -- or the pass rule helper; execute for service_role only, from the matrix
  -- and from the ACL. No call.
  for m in
    select * from (values
      ('journey_enrollment_state', 'public.journey_enrollment_state(uuid)',
       'TABLE(enrollment_id uuid, status text, started_at timestamp with time zone, days_total integer, '
       || 'required_days integer, credited_days integer, allowed_day integer, current_day integer, next_day integer, '
       || 'next_day_id uuid, today_unlocked boolean, openable_day integer, pending_days integer, behind_days integer, '
       || 'days_remaining integer, pct integer, finished boolean, resumable_day_ids uuid[], blocked_failed boolean, '
       || 'late_days integer, journey_score numeric, deadline_date date, deadline_at timestamp with time zone, '
       || 'overdue boolean)'),
      ('journey_day_funnel_svc', 'public.journey_day_funnel_svc(uuid,uuid)',
       'TABLE(day_id uuid, day_number integer, learners integer, legacy_learners integer)')
    ) as t(name, sig, result)
  loop
    select count(*) into n from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = m.name;
    if n <> 1 or to_regprocedure(m.sig) is null then
      bad := bad || format('public.%s: %s function(s) of that name, not the one %s', m.name, n, m.sig);
      continue;
    end if;
    select concat_ws('|', pg_get_function_result(p.oid), l.lanname, p.provolatile, p.prosecdef::text,
                     p.proretset::text, p.pronargdefaults,
                     exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')::text)
      into v
      from pg_proc p
      join pg_language l on l.oid = p.prolang
     where p.oid = to_regprocedure(m.sig);
    if v is distinct from m.result || '|sql|s|false|true|0|true' then
      bad := bad || format('%s reads %s, not its result, sql, stable, security invoker, set-returning, no argument default and a pinned search_path', m.sig, coalesce(v, 'none'));
    end if;
    select regexp_replace(regexp_replace(p.prosrc, '/\*.*?\*/', ' ', 'g'), '-{2}.*$', ' ', 'gn') into v
      from pg_proc p where p.oid = to_regprocedure(m.sig);
    if v ~ '\m(auth\.uid|is_org_admin|instance_pass_required)\M' then
      bad := bad || format('%s names a session or admin check, or the pass rule helper', m.sig);
    end if;
    if m.name = 'journey_enrollment_state'
       and not (v ~ '\mjourney_credit_state\M' and v ~ '\mv_context_attempt_summary\M'
                and v ~ '\mjourney_attempt_satisfies\M') then
      bad := bad || 'public.journey_enrollment_state does not read journey_credit_state, v_context_attempt_summary and journey_attempt_satisfies'::text;
    end if;
    if m.name = 'journey_day_funnel_svc'
       and not (v ~ '\mjourney_day_progress\M' and v ~ '\mcurrent_version_id\M'
                and v ~ '\mlegacy_cross_context\M' and v ~ '''reset''') then
      bad := bad || 'public.journey_day_funnel_svc does not read the credits, the current version and the legacy kind, or does not leave reset enrolments out'::text;
    end if;
    for q in
      select ro.rol from (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
       where has_function_privilege(ro.rol, m.sig, 'execute') is distinct from (ro.rol = 'service_role')
    loop
      bad := bad || format('%s: execute for %s differs from the expectation', m.sig, q.rol);
    end loop;
    for q in
      select g.who,
             (select coalesce(string_agg(x.privilege_type, ',' order by x.privilege_type), '')
                from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
               where p.oid = to_regprocedure(m.sig)
                 and x.grantee = case when g.who = 'PUBLIC' then 0::oid
                                      else (select ro.oid from pg_roles ro where ro.rolname = g.who) end) as privs
        from (values ('PUBLIC'), ('anon'), ('authenticated'), ('service_role')) as g(who)
    loop
      if q.privs is distinct from (case when q.who = 'service_role' then 'EXECUTE' else '' end) then
        bad := bad || format('%s: the ACL gives %s %s', m.sig, q.who, coalesce(nullif(q.privs, ''), 'nothing'));
      end if;
    end loop;
  end loop;

  -- the journey view (section 8): one relation of that name, a view,
  -- security_invoker; its 31 columns in order; of the relations it reads
  -- exactly journey_enrollments, and it depends on journey_enrollment_state;
  -- select for service_role only, from the matrix and from the ACL. No row
  -- is read.
  select count(*) into n from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname = 'v_journey_progress';
  if n <> 1 or not exists (select 1 from pg_class c
                            where c.oid = to_regclass('public.v_journey_progress') and c.relkind = 'v') then
    bad := bad || format('public.v_journey_progress: %s relation(s) of that name, not one view', n);
  else
    if not exists (select 1 from pg_class c, unnest(c.reloptions) o
                    where c.oid = to_regclass('public.v_journey_progress')
                      and o in ('security_invoker=on', 'security_invoker=true')) then
      bad := bad || 'public.v_journey_progress is not security_invoker'::text;
    end if;
    select string_agg(a.attname, ',' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.v_journey_progress') and a.attnum > 0 and not a.attisdropped;
    if v is distinct from 'enrollment_id,organization_id,program_id,version_id,user_id,enrollment_status,start_date,'
                          || 'completed_at,status,started_at,days_total,required_days,credited_days,allowed_day,'
                          || 'current_day,next_day,next_day_id,today_unlocked,openable_day,pending_days,behind_days,'
                          || 'days_remaining,pct,finished,resumable_day_ids,blocked_failed,late_days,journey_score,'
                          || 'deadline_date,deadline_at,overdue' then
      bad := bad || format('public.v_journey_progress has the columns %s', coalesce(v, 'none'));
    end if;
    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.v_journey_progress');
    if reads is distinct from array['journey_enrollments'] then
      bad := bad || format('public.v_journey_progress reads %s, not exactly journey_enrollments', array_to_string(reads, ', '));
    end if;
    if not exists (select 1 from pg_rewrite w
                     join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                                     and d.refclassid = 'pg_proc'::regclass
                    where w.ev_class = to_regclass('public.v_journey_progress')
                      and d.refobjid = to_regprocedure('public.journey_enrollment_state(uuid)')) then
      bad := bad || 'public.v_journey_progress does not depend on journey_enrollment_state'::text;
    end if;
    for m in
      select r.rol, p.priv
      from (values ('anon'), ('authenticated'), ('service_role')) as r(rol)
      cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('references'), ('trigger')) as p(priv)
      where has_table_privilege(r.rol, 'public.v_journey_progress', p.priv)
            is distinct from (p.priv = 'select' and r.rol = 'service_role')
    loop
      bad := bad || format('public.v_journey_progress: %s %s differs from the expectation', m.rol, m.priv);
    end loop;
    for m in
      select g.who,
             (select coalesce(string_agg(x.privilege_type, ',' order by x.privilege_type), '')
                from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x
               where c.oid = to_regclass('public.v_journey_progress')
                 and x.grantee = case when g.who = 'PUBLIC' then 0::oid
                                      else (select ro.oid from pg_roles ro where ro.rolname = g.who) end) as privs
        from (values ('PUBLIC'), ('anon'), ('authenticated'), ('service_role')) as g(who)
    loop
      if m.privs is distinct from (case when m.who = 'service_role' then 'SELECT' else '' end) then
        bad := bad || format('public.v_journey_progress: the ACL gives %s %s', m.who, coalesce(nullif(m.privs, ''), 'nothing'));
      end if;
    end loop;
  end if;

  -- the journey rows kept each night (section 8): one relation of that name,
  -- a filled materialized view; the view's columns with their types, in
  -- order; exactly one index, unique, valid, on enrollment_id alone; it reads
  -- exactly v_journey_progress. Its privileges are judged with the other
  -- matviews above. No row is compared.
  select count(*) into n from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname = 'mv_journey_progress';
  if n <> 1 or not exists (select 1 from pg_class c
                            where c.oid = to_regclass('public.mv_journey_progress')
                              and c.relkind = 'm' and c.relispopulated) then
    bad := bad || format('public.mv_journey_progress: %s relation(s) of that name, not one filled materialized view', n);
  else
    select (string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum)
              filter (where a.attrelid = to_regclass('public.mv_journey_progress'))
            is distinct from
            string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum)
              filter (where a.attrelid = to_regclass('public.v_journey_progress')))::text
      into v
      from pg_attribute a
     where a.attrelid in (to_regclass('public.mv_journey_progress'), to_regclass('public.v_journey_progress'))
       and a.attnum > 0 and not a.attisdropped;
    if v <> 'false' then
      bad := bad || 'public.mv_journey_progress does not have the columns of v_journey_progress'::text;
    end if;
    select string_agg(pg_get_indexdef(i.indexrelid) || ' ' || i.indisvalid::text, '; ') into v
      from pg_index i where i.indrelid = to_regclass('public.mv_journey_progress');
    if v is distinct from 'CREATE UNIQUE INDEX mv_journey_progress_idx ON public.mv_journey_progress USING btree (enrollment_id) true' then
      bad := bad || format('public.mv_journey_progress: its indexes read %s, not the one unique index on enrollment_id', coalesce(v, 'none'));
    end if;
    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.mv_journey_progress');
    if reads is distinct from array['v_journey_progress'] then
      bad := bad || format('public.mv_journey_progress reads %s, not exactly v_journey_progress', array_to_string(reads, ', '));
    end if;
  end if;

  -- the journey matview (section 8): one relation of that name, a filled
  -- materialized view; its columns and types; exactly one index, unique,
  -- valid, on plain columns, keyed program_id and version_id; of the
  -- relations it reads exactly journey_day_progress and mv_journey_progress.
  -- Its privileges are judged with the other matviews above. No row is
  -- compared.
  select count(*) into n from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname = 'mv_journey_enrollment_status';
  if n <> 1 or not exists (select 1 from pg_class c
                            where c.oid = to_regclass('public.mv_journey_enrollment_status')
                              and c.relkind = 'm' and c.relispopulated) then
    bad := bad || format('public.mv_journey_enrollment_status: %s relation(s) of that name, not one filled materialized view', n);
  else
    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.mv_journey_enrollment_status') and a.attnum > 0 and not a.attisdropped;
    if v is distinct from 'organization_id uuid, program_id uuid, version_id uuid, total_enrolled bigint, '
                          || 'not_started bigint, in_progress bigint, completed bigint, failed bigint, overdue bigint, '
                          || 'behind bigint, late_days bigint, legacy_credits bigint, average_score numeric(5,4), '
                          || 'refreshed_at timestamp with time zone' then
      bad := bad || format('public.mv_journey_enrollment_status has the columns %s', coalesce(v, 'none'));
    end if;
    select string_agg(format('%s|%s|%s|%s|%s', ic.relname, i.indisunique::text, i.indisvalid::text,
                             (i.indexprs is null and i.indpred is null)::text,
                             (select string_agg(pg_get_indexdef(i.indexrelid, g.k, false), ',' order by g.k)
                                from generate_series(1, i.indnkeyatts) as g(k))), '; ')
      into v
      from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
     where i.indrelid = to_regclass('public.mv_journey_enrollment_status');
    if v is distinct from 'mv_journey_enrollment_status_idx|true|true|true|program_id,version_id' then
      bad := bad || format('public.mv_journey_enrollment_status: its indexes read %s, not the one unique index on program_id,version_id', coalesce(v, 'none'));
    end if;
    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.mv_journey_enrollment_status');
    if reads is distinct from array['journey_day_progress', 'mv_journey_progress'] then
      bad := bad || format('public.mv_journey_enrollment_status reads %s, not exactly journey_day_progress and mv_journey_progress',
                           array_to_string(reads, ', '));
    end if;
  end if;

  -- the Overview's daily table (section 9): one relation of that name, an
  -- ordinary table; its fifteen columns with their types, not null and
  -- defaults (instance_id the zero uuid); its primary key on
  -- (organization_id, snapshot_date, product_kind, instance_id), its two
  -- checks and its foreign key to organizations with delete cascade, and no
  -- other key or check; row level security on and not forced, with exactly
  -- its one deny-all rule; exactly one user trigger,
  -- product_metrics_daily_no_mutation, before update or delete, for each
  -- row, enabled, calling product_metrics_daily_append_only(). Its
  -- privileges are judged with the relations above. No row is read.
  select count(*) into n from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname = 'product_metrics_daily';
  if n <> 1 or not exists (select 1 from pg_class c
                            where c.oid = to_regclass('public.product_metrics_daily') and c.relkind = 'r') then
    bad := bad || format('public.product_metrics_daily: %s relation(s) of that name, not one table', n);
  else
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
      bad := bad || format('public.product_metrics_daily has the columns %s', coalesce(v, 'none'));
    end if;
    select string_agg(format('%s|%s|%s', co.conname, co.contype,
                             (select string_agg(a.attname, ',' order by k.ord)
                                from unnest(co.conkey) with ordinality as k(attnum, ord)
                                join pg_attribute a on a.attrelid = co.conrelid and a.attnum = k.attnum)),
                      '; ' order by co.conname)
      into v
      from pg_constraint co
     where co.conrelid = to_regclass('public.product_metrics_daily') and co.contype in ('p', 'u', 'c', 'f', 'x');
    if v is distinct from 'product_metrics_daily_organization_id_fkey|f|organization_id; '
                          || 'product_metrics_daily_pkey|p|organization_id,snapshot_date,product_kind,instance_id; '
                          || 'product_metrics_daily_product_kind_check|c|product_kind; '
                          || 'product_metrics_daily_split_check|c|not_started,in_progress,completed,failed,enrolled' then
      bad := bad || format('public.product_metrics_daily: its keys and checks read %s', coalesce(v, 'none'));
    end if;
    if not exists (select 1 from pg_constraint co
                    where co.conrelid = to_regclass('public.product_metrics_daily')
                      and co.conname = 'product_metrics_daily_organization_id_fkey' and co.contype = 'f'
                      and co.confrelid = to_regclass('public.organizations') and co.confdeltype = 'c') then
      bad := bad || 'public.product_metrics_daily: its foreign key is not to organizations with delete cascade'::text;
    end if;
    select pg_get_constraintdef(co.oid) into v from pg_constraint co
     where co.conrelid = to_regclass('public.product_metrics_daily') and co.conname = 'product_metrics_daily_product_kind_check';
    if not (coalesce(v, '') ~ '''individual''' and v ~ '''path''' and v ~ '''journey''' and v ~ '''all''') then
      bad := bad || format('public.product_metrics_daily: its product kind check reads %s', coalesce(v, 'none'));
    end if;
    select pg_get_constraintdef(co.oid) into v from pg_constraint co
     where co.conrelid = to_regclass('public.product_metrics_daily') and co.conname = 'product_metrics_daily_split_check';
    if coalesce(v, '') !~ 'not_started.*in_progress.*completed.*failed.*=\s*enrolled' then
      bad := bad || format('public.product_metrics_daily: its split check reads %s', coalesce(v, 'none'));
    end if;
    if not coalesce((select c.relrowsecurity and not c.relforcerowsecurity from pg_class c
                      where c.oid = to_regclass('public.product_metrics_daily')), false) then
      bad := bad || 'public.product_metrics_daily: row level security is off, or forced'::text;
    end if;
    select string_agg(format('%s|%s|%s|%s|%s', p.polname, p.polcmd, p.polpermissive::text,
                             coalesce(pg_get_expr(p.polqual, p.polrelid), ''),
                             coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')), '; ' order by p.polname)
      into v
      from pg_policy p where p.polrelid = to_regclass('public.product_metrics_daily');
    if v is distinct from 'no direct access to product_metrics_daily|*|true|false|false' then
      bad := bad || format('public.product_metrics_daily: its access rules read %s, not the one deny-all rule', coalesce(v, 'none'));
    end if;
    select string_agg(format('%s|%s|%s|%s', t.tgname, t.tgtype, t.tgenabled,
                             (t.tgfoid = to_regprocedure('public.product_metrics_daily_append_only()'))::text),
                      '; ' order by t.tgname)
      into v
      from pg_trigger t
     where t.tgrelid = to_regclass('public.product_metrics_daily') and not t.tgisinternal;
    if v is distinct from 'product_metrics_daily_no_mutation|27|O|true' then
      bad := bad || format('public.product_metrics_daily: its user triggers read %s, not the one append-only trigger (before update or delete, for each row, enabled)', coalesce(v, 'none'));
    end if;
  end if;

  -- the Overview's view (section 9): one relation of that name, a view,
  -- security_invoker; its twelve columns in order with their types; of the
  -- relations it reads exactly the three product views and
  -- organization_members (for member_active). Its privileges are
  -- judged with the relations above. No row is read.
  select count(*) into n from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relname = 'v_product_enrollments';
  if n <> 1 or not exists (select 1 from pg_class c
                            where c.oid = to_regclass('public.v_product_enrollments') and c.relkind = 'v') then
    bad := bad || format('public.v_product_enrollments: %s relation(s) of that name, not one view', n);
  else
    if not exists (select 1 from pg_class c, unnest(c.reloptions) o
                    where c.oid = to_regclass('public.v_product_enrollments')
                      and o in ('security_invoker=on', 'security_invoker=true')) then
      bad := bad || 'public.v_product_enrollments is not security_invoker'::text;
    end if;
    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.v_product_enrollments') and a.attnum > 0 and not a.attisdropped;
    if v is distinct from 'organization_id uuid, product_kind text, instance_id uuid, user_id uuid, enrollment_id uuid, '
                          || 'status text, overdue boolean, behind boolean, due_at timestamp with time zone, '
                          || 'started_at timestamp with time zone, completed_at timestamp with time zone, '
                          || 'member_active boolean' then
      bad := bad || format('public.v_product_enrollments has the columns %s', coalesce(v, 'none'));
    end if;
    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.v_product_enrollments');
    if reads is distinct from array['organization_members', 'v_individual_enrollment_status', 'v_journey_progress', 'v_path_progress'] then
      bad := bad || format('public.v_product_enrollments reads %s, not exactly the three product views and organization_members', array_to_string(reads, ', '));
    end if;
  end if;

  -- the two Overview matviews (section 9): one of each name, a filled
  -- materialized view; its thirteen columns and types; exactly one index,
  -- unique, valid, on plain columns, whose key columns are the ones listed;
  -- of the relations it reads exactly the ones listed (the dashboard the
  -- view, the kept journey rows and the memberships; the aggregate the
  -- dashboard and organizations). Their privileges
  -- are judged with the other matviews above. No row is compared.
  for m in
    select * from (values
      ('mv_product_dashboard',
       'organization_id uuid, product_kind text, instance_id uuid, user_id uuid, enrollment_id uuid, status text, '
       || 'overdue boolean, behind boolean, due_at timestamp with time zone, started_at timestamp with time zone, '
       || 'completed_at timestamp with time zone, member_active boolean, refreshed_at timestamp with time zone',
       'organization_id,product_kind,instance_id,user_id,enrollment_id',
       array['mv_journey_progress', 'organization_members', 'v_product_enrollments']),
      ('mv_product_dashboard_agg',
       'organization_id uuid, product_kind text, instance_id uuid, enrolled bigint, not_started bigint, '
       || 'in_progress bigint, completed bigint, failed bigint, overdue bigint, behind bigint, unique_learners bigint, '
       || 'not_active bigint, refreshed_at timestamp with time zone',
       'organization_id,product_kind,instance_id',
       array['mv_product_dashboard', 'organizations'])
    ) as t(name, cols, key, reads_exactly)
  loop
    select count(*) into n from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relname = m.name;
    if n <> 1 or not exists (select 1 from pg_class c
                              where c.oid = to_regclass('public.' || m.name) and c.relkind = 'm' and c.relispopulated) then
      bad := bad || format('public.%s: %s relation(s) of that name, not one filled materialized view', m.name, n);
      continue;
    end if;
    select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum) into v
      from pg_attribute a
     where a.attrelid = to_regclass('public.' || m.name) and a.attnum > 0 and not a.attisdropped;
    if v is distinct from m.cols then
      bad := bad || format('public.%s has the columns %s', m.name, coalesce(v, 'none'));
    end if;
    select string_agg(format('%s|%s|%s|%s|%s', ic.relname, i.indisunique::text, i.indisvalid::text,
                             (i.indexprs is null and i.indpred is null)::text,
                             (select string_agg(pg_get_indexdef(i.indexrelid, g.k, false), ',' order by g.k)
                                from generate_series(1, i.indnkeyatts) as g(k))), '; ')
      into v
      from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
     where i.indrelid = to_regclass('public.' || m.name);
    if v is distinct from format('%s_idx|true|true|true|%s', m.name, m.key) then
      bad := bad || format('public.%s: its indexes read %s, not the one unique index on %s', m.name, coalesce(v, 'none'), m.key);
    end if;
    select coalesce(array_agg(distinct rc.relname::text order by rc.relname::text), '{}') into reads
      from pg_rewrite w
      join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
                      and d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
      join pg_class rc on rc.oid = d.refobjid
     where w.ev_class = to_regclass('public.' || m.name);
    if reads is distinct from m.reads_exactly then
      bad := bad || format('public.%s reads %s, not exactly %s', m.name, array_to_string(reads, ', '),
                           array_to_string(m.reads_exactly, ', '));
    end if;
  end loop;

  -- the three Overview functions (section 9): one function of each name,
  -- each with its arguments, result, language, volatility, security definer
  -- on the snapshot only, not set-returning, no argument default and a
  -- search_path entry in its settings; execute for service_role only, from
  -- the matrix and from the ACL. No call.
  for m in
    select * from (values
      ('product_metrics_daily_append_only', 'public.product_metrics_daily_append_only()',
       '|trigger|plpgsql|v|false|false|0|true'),
      ('overview_unique_learners', 'public.overview_unique_learners(uuid)',
       'p_org uuid|integer|sql|s|false|false|0|true'),
      ('snapshot_product_metrics', 'public.snapshot_product_metrics()',
       '|integer|sql|v|true|false|0|true')
    ) as t(name, sig, attrs)
  loop
    select count(*) into n from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = m.name;
    if n <> 1 or to_regprocedure(m.sig) is null then
      bad := bad || format('public.%s: %s function(s) of that name, not the one %s', m.name, n, m.sig);
      continue;
    end if;
    select concat_ws('|', pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid), l.lanname,
                     p.provolatile, p.prosecdef::text, p.proretset::text, p.pronargdefaults,
                     exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')::text)
      into v
      from pg_proc p
      join pg_language l on l.oid = p.prolang
     where p.oid = to_regprocedure(m.sig);
    if v is distinct from m.attrs then
      bad := bad || format('%s reads %s, not %s', m.sig, coalesce(v, 'none'), m.attrs);
    end if;
    for q in
      select ro.rol from (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
       where has_function_privilege(ro.rol, m.sig, 'execute') is distinct from (ro.rol = 'service_role')
    loop
      bad := bad || format('%s: execute for %s differs from the expectation', m.sig, q.rol);
    end loop;
    for q in
      select g.who,
             (select coalesce(string_agg(x.privilege_type, ',' order by x.privilege_type), '')
                from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
               where p.oid = to_regprocedure(m.sig)
                 and x.grantee = case when g.who = 'PUBLIC' then 0::oid
                                      else (select ro.oid from pg_roles ro where ro.rolname = g.who) end) as privs
        from (values ('PUBLIC'), ('anon'), ('authenticated'), ('service_role')) as g(who)
    loop
      if q.privs is distinct from (case when q.who = 'service_role' then 'EXECUTE' else '' end) then
        bad := bad || format('%s: the ACL gives %s %s', m.sig, q.who, coalesce(nullif(q.privs, ''), 'nothing'));
      end if;
    end loop;
  end loop;

  -- the refresh functions (section 10): one function of each name, with
  -- its result, language, volatility, security definer and search_path;
  -- execute for service_role only; the two of 0112 call the timed sweep with
  -- its 1500 ms box and not the unboxed one, and the part function calls
  -- none; the matviews each refreshes, in order, each of the eleven nightly
  -- ones in one part; the single nightly call refreshes nothing itself and
  -- calls the four parts; the snapshot is called by part 4 only; the part
  -- function and the 15-minute one write the run log. No call: a call would
  -- refresh and write rows.
  for m in
    select * from (values
      ('refresh_report_views_part', 'public.refresh_report_views_part(integer)',
       'when1thenarray[mv_course_enrollment_status,mv_course_performance]'
       || 'when2thenarray[mv_path_enrollment_status,mv_path_performance]'
       || 'when3thenarray[mv_course_interaction_breakdown,mv_course_interaction_top_wrong,mv_product_leaderboard]'
       || 'when4thenarray[mv_journey_progress,mv_journey_enrollment_status,mv_product_dashboard,mv_product_dashboard_agg]',
       false, true, true),
      ('refresh_report_views', 'public.refresh_report_views()', '', true, false, false),
      ('refresh_gamification_views', 'public.refresh_gamification_views()',
       'mv_leaderboard,mv_learner_metrics', true, false, true)
    ) as t(name, sig, views, sweeps, snapshots, logs)
  loop
    select count(*) into n from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname = m.name;
    if n <> 1 or to_regprocedure(m.sig) is null then
      bad := bad || format('public.%s: %s function(s) of that name, not the one %s', m.name, n, m.sig);
      continue;
    end if;
    select concat_ws('|', pg_get_function_result(p.oid), l.lanname, p.provolatile, p.prosecdef::text, p.proretset::text,
                     ('search_path=pg_catalog, public' = any(coalesce(p.proconfig, '{}')))::text)
      into v
      from pg_proc p
      join pg_language l on l.oid = p.prolang
     where p.oid = to_regprocedure(m.sig);
    if v is distinct from 'jsonb|plpgsql|v|true|false|true' then
      bad := bad || format('%s reads %s, not a jsonb security definer function with its search_path', m.sig, coalesce(v, 'none'));
    end if;
    for q in
      select ro.rol from (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
       where has_function_privilege(ro.rol, m.sig, 'execute') is distinct from (ro.rol = 'service_role')
    loop
      bad := bad || format('%s: execute for %s differs from the expectation', m.sig, q.rol);
    end loop;
    if exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                where p.oid = to_regprocedure(m.sig) and x.grantee = 0) then
      bad := bad || format('%s: PUBLIC holds a privilege', m.sig);
    end if;
    select p.prosrc into v from pg_proc p where p.oid = to_regprocedure(m.sig);
    if (position('sweep_completion_side_effects_timed(200, 1500)' in v) > 0) is distinct from m.sweeps
       or position('sweep_completion_side_effects(' in v) > 0
       or (not m.sweeps and position('sweep_completion_side_effects' in v) > 0) then
      bad := bad || case when m.sweeps then format('%s does not call sweep_completion_side_effects_timed(200, 1500) alone', m.sig)
                         else format('%s runs the completion sweep', m.sig) end;
    end if;
    if regexp_replace(coalesce(substring(v from 'views := case p_part(.*?)\mend;'),
                               substring(v from 'foreach view_name in array array\[([^]]*)\]'), ''), '[''[:space:]]', '', 'g')
       is distinct from m.views then
      bad := bad || format('%s does not refresh exactly %s, in that order', m.sig, coalesce(nullif(m.views, ''), 'nothing'));
    end if;
    if m.name = 'refresh_report_views'
       and (v ~ 'refresh materialized view' or v ~ '\mmv_'
            or v !~ 'for p in 1 \.\. 4 loop\s+result := result \|\| public\.refresh_report_views_part\(p\);\s+end loop;') then
      bad := bad || format('%s refreshes a matview itself or does not call the four parts in order', m.sig);
    end if;
    if (position('public.snapshot_product_metrics()' in v) > 0) is distinct from m.snapshots then
      bad := bad || format('%s: the call of snapshot_product_metrics() differs from the expectation', m.sig);
    end if;
    if (position('insert into public.report_refresh_log' in v) > 0) is distinct from m.logs then
      bad := bad || format('%s: the write of report_refresh_log differs from the expectation', m.sig);
    end if;
  end loop;

  -- the path completion (section 11): one function of that name, with its
  -- argument, result, language, volatility, security definer, set-returning,
  -- no argument default and its search_path; its body reads the step view,
  -- writes the two tables on conflict do nothing, claims a notice for an
  -- active member only and names no attempt row, no other status and no pass
  -- rule; execute for service_role only, from the matrix and from the ACL. No call: a call would write rows.
  select count(*) into n from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'learning_path_complete_finished';
  if n <> 1 or to_regprocedure('public.learning_path_complete_finished(uuid)') is null then
    bad := bad || format('public.learning_path_complete_finished: %s function(s) of that name, not the one (uuid)', n);
  else
    select concat_ws('|', pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid), l.lanname,
                     p.provolatile, p.prosecdef::text, p.proretset::text, p.pronargdefaults,
                     ('search_path=pg_catalog, public' = any(coalesce(p.proconfig, '{}')))::text)
      into v
      from pg_proc p
      join pg_language l on l.oid = p.prolang
     where p.oid = to_regprocedure('public.learning_path_complete_finished(uuid)');
    if v is distinct from 'p_path_id uuid|TABLE(notice_id uuid, organization_id uuid, user_id uuid, path_score numeric)'
                          || '|sql|v|true|true|0|true' then
      bad := bad || format('public.learning_path_complete_finished(uuid) reads %s', coalesce(v, 'none'));
    end if;
    select p.prosrc into v from pg_proc p
     where p.oid = to_regprocedure('public.learning_path_complete_finished(uuid)');
    if not (v ~ '\mfrom public\.v_path_step_status\M' and v ~ '\mnot exists \(select 1 from public\.learning_path_completions\M'
            and v ~ 'insert into public\.learning_path_completions\M' and v ~ 'insert into public\.completion_notices\M'
            and v ~ 'having count\(\*\) filter \(where st\.done\) = count\(\*\)'
            and v ~ 'on conflict \(path_id, user_id\) do nothing'
            and v ~ 'on conflict \(user_id, product_kind, instance_id\) do nothing'
            and position('and om.status = ''active'')' in v) > 0)
       or replace(v, 'and om.status = ''active'')', '') ~ '\m(course_attempts|pass_required|success_status|completion_status|status|do update|delete)\M' then
      bad := bad || 'public.learning_path_complete_finished(uuid) does not read the step view and write the two tables once, or reads a rule of its own'::text;
    end if;
    for q in
      select ro.rol from (values ('anon'), ('authenticated'), ('service_role')) as ro(rol)
       where has_function_privilege(ro.rol, 'public.learning_path_complete_finished(uuid)', 'execute')
             is distinct from (ro.rol = 'service_role')
    loop
      bad := bad || format('public.learning_path_complete_finished(uuid): execute for %s differs from the expectation', q.rol);
    end loop;
    if exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                where p.oid = to_regprocedure('public.learning_path_complete_finished(uuid)') and x.grantee = 0) then
      bad := bad || 'public.learning_path_complete_finished(uuid): PUBLIC holds a privilege'::text;
    end if;
  end if;

  -- the functions that read a scoring or progress view or refresh a matview
  -- run without just-in-time compilation (TIME, in the header)
  select string_agg(f.sig, ', ') into v
    from unnest(array['public.attention_overdue_count(uuid)', 'public.journey_enrollment_state(uuid)',
                      'public.refresh_report_views_part(integer)', 'public.refresh_report_views()',
                      'public.refresh_gamification_views()', 'public.learning_path_complete_finished(uuid)']) as f(sig)
   where not exists (select 1 from pg_proc p
                      where p.oid = to_regprocedure(f.sig) and 'jit=off' = any(p.proconfig));
  if v is not null then
    bad := bad || format('without set jit = off: %s', v);
  end if;

  -- the time zone guard (section 12): one function of that name with its
  -- form, and one trigger that calls it: before insert or update, for each
  -- row, enabled, on the one column timezone. No row is read.
  select string_agg(concat_ws('|', pg_get_function_identity_arguments(p.oid), pg_get_function_result(p.oid), l.lanname,
                              p.prosecdef::text,
                              ('search_path=pg_catalog, public' = any(coalesce(p.proconfig, '{}')))::text), '; ')
    into v
    from pg_proc p
    join pg_language l on l.oid = p.prolang
   where p.pronamespace = 'public'::regnamespace and p.proname = 'gamification_settings_timezone_guard';
  if v is distinct from '|trigger|plpgsql|false|true' then
    bad := bad || format('public.gamification_settings_timezone_guard reads %s', coalesce(v, 'none'));
  end if;
  select string_agg(concat_ws('|', t.tgname, t.tgtype, t.tgenabled,
                              (select string_agg(a.attname, ',') from pg_attribute a
                                where a.attrelid = t.tgrelid and a.attnum = any(t.tgattr::int2[]))), '; ')
    into v
    from pg_trigger t
   where t.tgrelid = to_regclass('public.gamification_settings') and not t.tgisinternal
     and t.tgfoid = to_regprocedure('public.gamification_settings_timezone_guard()');
  if v is distinct from 'gamification_settings_timezone_guard|23|O|timezone' then
    bad := bad || format('public.gamification_settings: the time zone guard''s trigger reads %s', coalesce(v, 'none'));
  end if;

  -- the whole of the file in one matrix, from the ACL alone (every privilege
  -- of the server's version, maintain included): each of the seventeen
  -- relations gives SELECT to service_role, v_individual_enrollment_status to
  -- authenticated as well, each of thirteen functions EXECUTE to service_role
  -- but the time zone guard, which nobody holds, and PUBLIC and anon hold
  -- nothing. The two refresh functions of 0112,
  -- the overdue count and the one-argument feedback summary are judged as 0112,
  -- 0087 and 0106 left them. A missing object is a fault of its own
  for m in
    with o(obj, kind) as (
      select 'public.' || x, 'r' from unnest(array[
        'report_refresh_log', 'v_individual_enrollment_status', 'mv_path_enrollment_status', 'mv_path_performance',
        'mv_course_interaction_breakdown', 'mv_course_interaction_top_wrong', 'mv_leaderboard', 'mv_learner_metrics',
        'mv_product_leaderboard', 'v_course_feedback_responses', 'v_journey_progress', 'mv_journey_progress',
        'mv_journey_enrollment_status', 'product_metrics_daily', 'v_product_enrollments', 'mv_product_dashboard', 'mv_product_dashboard_agg']) x
      union all
      select 'public.' || x, 'f' from unnest(array[
        'attention_overdue_count(uuid)', 'course_feedback_summary(uuid,text,uuid)', 'course_feedback_summary(uuid)',
        'journey_enrollment_state(uuid)', 'journey_day_funnel_svc(uuid,uuid)', 'product_metrics_daily_append_only()',
        'overview_unique_learners(uuid)', 'snapshot_product_metrics()', 'refresh_report_views_part(integer)',
        'refresh_report_views()', 'refresh_gamification_views()', 'learning_path_complete_finished(uuid)',
        'gamification_settings_timezone_guard()']) x
    ),
    a as (
      select o.obj, o.kind,
             case when o.kind = 'r'
                  then (select coalesce(c.relacl, acldefault('r', c.relowner)) from pg_class c where c.oid = to_regclass(o.obj))
                  else (select coalesce(p.proacl, acldefault('f', p.proowner)) from pg_proc p where p.oid = to_regprocedure(o.obj))
             end as acl
        from o
    )
    select a.obj,
           case when a.acl is null then 'absent' else coalesce(
             (select string_agg(g.who || ' ' || g.priv, ', ' order by g.who, g.priv)
                from (select case when x.grantee = 0 then 'PUBLIC' else ro.rolname::text end as who, x.privilege_type as priv
                        from aclexplode(a.acl) x left join pg_roles ro on ro.oid = x.grantee) g
               where g.who in ('PUBLIC', 'anon', 'authenticated', 'service_role')), 'nothing') end as got,
           case when a.obj = 'public.v_individual_enrollment_status' then 'authenticated SELECT, service_role SELECT'
                when a.kind = 'r' then 'service_role SELECT'
                when a.obj = 'public.gamification_settings_timezone_guard()' then 'nothing'
                else 'service_role EXECUTE' end as want
      from a
  loop
    if m.got is distinct from m.want then
      bad := bad || format('the privileges of %s read %s, not %s', m.obj, m.got, m.want);
    end if;
  end loop;

  -- journey_day_funnel(uuid) of 0059 is still there: 0109 does not touch it
  if to_regprocedure('public.journey_day_funnel(uuid)') is null then
    bad := bad || 'public.journey_day_funnel(uuid) of 0059 is missing'::text;
  end if;

  if cardinality(bad) > 0 then
    raise exception '0109 after-check failed: %. Nothing changed.', array_to_string(bad, '; ')
      using hint = 'ADR 0024 step 21. The file rolled back whole; correct the cause and paste it again.';
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
