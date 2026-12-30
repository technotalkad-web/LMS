/**
 * Text rules for 0109_product_reporting.sql and ops/0109-reverse.sql (ADR
 * 0024 phase 7, step 21), read from the files, not from a database:
 *
 *   (a) the header's NEVER PASTE AGAIN paragraph names exactly the thirteen
 *       files 0031, 0035, 0049, 0053, 0056, 0059, 0073, 0087, 0090, 0099,
 *       0106, 0107 and 0112;
 *   (b) the file is whole: neither it nor its reverse holds a draft word (DRAFT,
 *       slice, "grows with") or a rehearsal-only setting, its
 *       second line says it is complete, and the header still says that the
 *       timed run comes before the paste;
 *   (c) neither file holds (raw text, comments included, any case) the name
 *       of the preview delete function, `delete from public.course_attempts`,
 *       `delete from public.preview_runs` or `pg_policies`;
 *   (d) every statement of the migration that holds the word "policy" names
 *       a table the migration itself creates (report_refresh_log and
 *       product_metrics_daily), and no statement of the reverse script holds
 *       the word;
 *   (e) every `create ... public.X` of a table, view or materialized view in
 *       the migration is followed by a literal `grant ... on public.X to`
 *       (the two path, the two question, the three leaderboard, the journey
 *       and the two Overview matviews of ADR 0024 step 21 among them, the
 *       Learner feedback view, v_journey_progress, product_metrics_daily and
 *       v_product_enrollments);
 *   (f) the migration's drop and create materialized view statements name
 *       exactly mv_path_enrollment_status, mv_path_performance,
 *       mv_course_interaction_breakdown, mv_course_interaction_top_wrong,
 *       mv_leaderboard, mv_learner_metrics, mv_product_leaderboard,
 *       mv_journey_progress, mv_journey_enrollment_status,
 *       mv_product_dashboard and mv_product_dashboard_agg, once each, and no drop, create, create
 *       index, revoke, grant or comment statement names
 *       mv_course_enrollment_status or mv_course_performance (the two course
 *       matviews are left alone; the nightly part function, which
 *       refreshes them, is judged by rule (s));
 *   (g) each created matview (ten) is followed by one create unique index
 *       on it, `revoke all on public.X from public, anon, authenticated,
 *       service_role` and `grant select on public.X to service_role`, and
 *       by no other grant on it;
 *   (h) neither create materialized view statement of a path matview holds
 *       the word status, the word pass_required, `v_course_attempt_summary`,
 *       `v_path_enrollments_expanded`, `v_path_progress`, `public.courses` or
 *       `.completed`, and both hold the same join of the step view and the
 *       summary, grouped by path and learner: a
 *       step's done is the path view's, never the path's status or its
 *       stored completion, and no path matview holds a pass rule of its own
 *       (exactly the two path statements are judged; the question matviews
 *       read the attempt's status, rule (j));
 *   (i) the reverse restores the earlier statements without a change: its
 *       create materialized view and create unique index statements of
 *       mv_path_enrollment_status equal 0099_postgrest_write_guards.sql's,
 *       those of mv_path_performance equal
 *       0090_official_status_everywhere.sql's, those of
 *       mv_course_interaction_breakdown equal 0031_reports_foundation.sql's,
 *       those of mv_course_interaction_top_wrong equal
 *       0035_interaction_top_wrong.sql's and those of mv_leaderboard and
 *       mv_learner_metrics equal 0073_attempt_scoring_rules.sql's
 *       (whitespace collapsed, `if not exists` included where the source has
 *       it), and its grants on each are the wide revoke and select for
 *       service_role only;
 *   (j) the question matviews count by the official rule and read no
 *       result (ADR 0024 steps 21 and 49; ADR 0014 step 2): each create
 *       statement's verb filter is exactly ANSWERED_VERBS; it holds `not
 *       ca.is_revision`, `ca.context_kind <> 'preview'` and `ca.status <>
 *       'abandoned'`, and the word status only there; it builds the roll-up
 *       row by grouping sets; it holds no completion_status,
 *       success_status, completed_at, official_attempt_id, pass_required,
 *       summary or enrolment view, and no `.done`; the breakdown's label is
 *       the en-US name, and both select lists end with context_kind after
 *       refreshed_at;
 *   (k) the leaderboard matviews read done from the summary (ADR 0024
 *       steps 21 and 35): each of the three create statements (comments
 *       dropped, whitespace collapsed, lower case) holds
 *       `public.v_context_attempt_summary` and `s.official_attempt_id is not
 *       null`, and none of the word status, completion_status,
 *       success_status, ever_completed, ever_passed, latest_completion,
 *       pass_required, v_course_attempt_summary, `public.course_attempts`,
 *       `public.course_versions`, the word journey or the word preview;
 *       mv_leaderboard and mv_product_leaderboard keep the Individual and
 *       path kinds only; mv_leaderboard with its scores CTE cut out equals
 *       0073's statement with the same cut; mv_learner_metrics joins the
 *       summary on the context that enrols the member and keeps its select
 *       list; mv_product_leaderboard builds its roll-up rows by grouping sets
 *       and its select list ends with completions, avg_score and
 *       refreshed_at;
 *   (l) the overdue count keeps 0087's signature and grants and reads the
 *       product views (ADR 0024 steps 21 and 49): the migration holds one
 *       `create or replace function public.attention_overdue_count(`
 *       statement and no drop of the function; its raw text up to `as $$`,
 *       without `set jit = off`, and its grant and revoke statements on the
 *       function equal 0087's, character for character; its raw body holds no `--`, and
 *       collapsed and lower case it reads the overdue column of
 *       v_individual_enrollment_status and of v_path_progress, the active
 *       journey enrolments whose program has a deadline, and the active
 *       membership once, counts distinct learners and takes the latest due
 *       moment, reads the timezone Asia/Kolkata when the organisation holds
 *       no settings row, holds `union all` twice and the word status twice,
 *       and names no attempt, version, assignment, team, group, summary,
 *       completion, success, official result, pass rule, is_active,
 *       auth.uid or count(*); the reverse's statement of the function
 *       equals 0087's exactly (raw text), with 0087's two grants and a null
 *       comment, all before it drops v_individual_enrollment_status; and the
 *       inline copy of 0087's body in assert-0109.sql
 *       (pg_temp.old_0109_attention, its control) is 0087's body, whitespace
 *       collapsed;
 *   (m) the journey deadlines the rehearsal pins are the TypeScript twin's:
 *       dateOfDay (lib/journey/journey.ts) gives the six deadline days the
 *       overdue count's journey arm must give, and assert-0109.sql holds the
 *       end of each of those days in Asia/Kolkata, `'<day> 18:30:00+00'`;
 *   (n) the Learner feedback view and its summary keep 0106's form and
 *       count per product context (ADR 0024 steps 21 and 50; ADR 0021): the
 *       migration holds one `create or replace view
 *       public.v_course_feedback_responses` statement and no drop of it,
 *       equal to 0106's (whitespace collapsed) once its three changes are
 *       cut (context_key at the end of the partition, the four appended
 *       columns, the join to journey_enrollments); its verb filter is
 *       exactly RESPONDED_VERBS, the word status occurs once, and it names
 *       no completion, success, official result, pass rule, summary view or
 *       `.done`; its grant and revoke statements equal 0106's. It holds two
 *       `create or replace function public.course_feedback_summary(`
 *       statements, the three-argument one first with no default, and no
 *       drop of the function; the three-argument form's text from `returns
 *       table (` to `as $$` equals 0106's, and its body equals 0106's once
 *       the product filter is cut; the one-argument form's text up to `as
 *       $$` equals 0106's, and its body is one call of the three-argument
 *       form with individual, with no view and no `--`; the grants of both
 *       forms are 0106's two. The reverse's create view statement equals
 *       0106's and follows the drop of the view, its create function
 *       statement equals 0106's raw text exactly and follows the view, its
 *       comments and grants equal 0106's, and it drops the three-argument
 *       form;
 *   (o) the journey SQL keeps one rule (ADR 0024 steps 13, 21 and 45): the
 *       create statement of journey_enrollment_state (its raw text) reads
 *       its counts from `public.journey_credit_state(array[e.id])`, calls
 *       `public.journey_attempt_satisfies(`, holds the twin's pct
 *       (`floor((cs.credited_days::float8 / cs.required_days::float8) *
 *       100::float8 + 0.5::float8)`), its behind (`greatest(0,
 *       pd.pending_days - 1)`) and its overdue test, is security invoker,
 *       its body holds no `--`, and it names none of the pass rule helper's
 *       call, a count of credit rows, auth.uid and is_active; the view's
 *       statement keeps `where e.status <> 'reset'` and holds no case and no
 *       count; mv_journey_progress is the view and
 *       nothing else; the status matview reads `from
 *       public.mv_journey_progress jp` and no attempt, completion or success column; no create, drop, grant,
 *       revoke or comment statement names journey_day_funnel(uuid) of 0059;
 *       the grants of the two functions are exactly the wide revoke and
 *       execute for service_role; the reverse drops the five in the order
 *       mv_journey_enrollment_status, mv_journey_progress,
 *       v_journey_progress, journey_enrollment_state, journey_day_funnel_svc, and creates none
 *       of them;
 *   (p) the journey rows the rehearsal pins are the TypeScript twin's: the
 *       inputs of the eleven fixture rows of assert-0109.sql (11) (start,
 *       today, days_total, course days, credited days, Sundays, mode and
 *       blocked_failed's two inputs; the four rows around today with any
 *       fixed today) run through computeJourneyState and dateOfDay, and the
 *       literal of each row holds the twin's fields and deadline day as
 *       (11) renders them (the control: one more credited day changes the
 *       line);
 *   (q) assert-0109.sql's copy of the overdue count's journey arm,
 *       pg_temp.arm_0109, with its "e.id as enrollment_id, " cut, holds the
 *       migration's arm from "select e.organization_id, e.user_id," to "and
 *       jp.deadline_days is not null" (whitespace collapsed; the control:
 *       least( removed from the copy is reported);
 *   (r) the Overview objects count enrolments with one rule of their own,
 *       who is an active member (ADR 0024 steps 21, 49 and 52): the create
 *       statement of v_product_enrollments holds the one membership test, as
 *       member_active, once; the rest of it reads exactly the three product
 *       views, holds "union all" twice, no join and no where, and names no
 *       attempt, no completion or success column, no official result, no pass
 *       rule, no membership and no is_active; mv_product_dashboard is
 *       the view's rows but the journeys', and those are the view's third
 *       arm and its membership test, word for word, over
 *       mv_journey_progress; the aggregate and overview_unique_learners hold the same
 *       predicate, OV_COUNTED (the one line to change here if the rule in the
 *       two readers changes), each count of the aggregate is under it, and
 *       not_active is not; mv_product_dashboard_agg reads only mv_product_dashboard and
 *       organizations, counts `count(distinct d.user_id)` under the predicate and holds no sum;
 *       overview_unique_learners counts distinct learners of `p_org`, is
 *       stable, not security definer, and holds no sum;
 *       snapshot_product_metrics is security definer with a pinned
 *       search_path, holds the literal `on conflict (organization_id,
 *       snapshot_date, product_kind, instance_id) do nothing`, joins
 *       organizations, reads no clock (now(, current_date,
 *       current_timestamp, clock_timestamp) and holds no `do update`; it and
 *       the two refresh functions (rule (s)) and the path completion (rule
 *       (t)) are the file's only statements that insert into a public table;
 *       neither
 *       function body holds `--`; product_metrics_daily has no generated
 *       column, organization_id cascades on delete, the split check is
 *       there, and its one trigger is before update or delete for each row;
 *       the three functions and four relations carry exactly the literal
 *       revoke and grant lines; no other statement of the section names the
 *       membership table, and none auth.uid; the reverse drops the seven in the
 *       order their dependants require, before the drops of
 *       mv_journey_enrollment_status, v_journey_progress and
 *       v_individual_enrollment_status, and creates none of them;
 *   (s) the three refresh functions (ADR 0024 steps 16, 21 and 71): each is a
 *       plpgsql security definer function with a pinned search_path and
 *       0112's form of the two grant lines; refresh_report_views_part holds
 *       the eleven nightly matviews, each in exactly one of its four parts,
 *       and in part 4, in this order, the journey rows, their two readers
 *       (not run when those rows did not refresh), the aggregate after the
 *       dashboard and the snapshot; no other statement of the file but the
 *       after-checks names the parts' list; refresh_report_views names no
 *       matview, refreshes none and calls parts 1 to 4 in order;
 *       refresh_gamification_views refreshes its two; the two of 0112 call
 *       the timed sweep once with its 1500 ms box, before the refreshes, and
 *       never the unboxed one, and answer completion_sweep last, and the
 *       part function runs no sweep; the part body calls the
 *       snapshot once, after the loop, in part 4 only, in an exception block of its own,
 *       only when both Overview matviews refreshed, and answers its count;
 *       the part body and the 15-minute one write report_refresh_log once, in a block of its own, before
 *       the answer ends; no body reads the seconds field of an
 *       interval (extract(milliseconds), a message kept whole (sqlerrm stands
 *       only in the one expression that cuts it), an error's detail
 *       (pg_exception_detail), or deletes or updates a row; the 15-minute
 *       body names no snapshot. The reverse holds 0112's two statements,
 *       comments and grants byte for byte, before its first drop of part 3;
 *   (t) the path completion after a removed step (ADR 0024 step 14; the
 *       owner's answer to P2-Q3): learning_path_complete_finished is
 *       security definer with a pinned search_path and the literal revoke
 *       and grant lines; its steps expression is 0107's writer's
 *       (whitespace collapsed) and its two inserts have the writer's column
 *       lists and conflict targets; it reads the step view, the stored
 *       completions and, for the claim alone, the active membership, asks for no stored completion and every step done,
 *       takes the score as v_path_progress does, and names no attempt table, no other status, no pass rule and no clock; its
 *       body holds no `--`; no statement of the file calls it; the reverse
 *       drops it once and creates it nowhere;
 *   (u) journey_enrollment_state reads the scored attempts of the open day
 *       through a lateral subquery whose three keys stand inside it and that
 *       ends in `offset 0`, so the planner cannot join the whole summary
 *       (ADR 0024 step 9); v_individual_enrollment_status reads the course
 *       summary in that form, once, and keeps an enrolment without a result,
 *       and v_path_step_status the context summary, with its three keys;
 *       the Individual status reads its enrolments from
 *       v_course_enrollment_terms alone, which is right only while that view
 *       and v_course_enrollments_expanded hold the same rows: the last
 *       definition of each, over all migration files, is read, and both
 *       must have the same four arms and nothing beside them;
 *       and the overdue count makes its list of overdue enrolments once
 *       (materialized);
 *   (v) ops/0107-reverse.sql asks for exactly the relations and functions
 *       0109 creates and no earlier file does: the ones ops/0109-reverse.sql
 *       drops and does not create again; and 0107 refuses, before any other
 *       check, while v_individual_enrollment_status is present;
 *   (w) one test of a time zone name, the database's own list of full names
 *       without those the app's date code refuses, stands as one text in four
 *       places: the header's BEFORE read, section 0 (stored rows, count
 *       only), the same count again right after the trigger is made, and the
 *       guard's trigger function, which refuses with 22023, changes no value, names
 *       none and is granted to nobody; the trigger runs on an insert and on
 *       an update of timezone only; the reverse drops both;
 *   (x) the journey state and the overdue count join an enrolment's program on
 *       its id and on the enrolment's organisation;
 *   (y) the two question matviews read result.success only when it is a JSON
 *       boolean;
 *   (z) v_path_step_status is 0107's statement with one join changed, its
 *       option, comment, revoke and grant 0107's word for word; a guard
 *       compares every row of it and of v_path_progress before and after the
 *       replace, before the first matview is made, and raises on a
 *       difference, with a hint that names the learner and the job; the
 *       reverse holds 0107's five statements without a
 *       change;
 *  (aa) every function 0109 creates whose body names a scoring or progress
 *       view, or refreshes a matview, itself or by calling the part
 *       function, carries `set jit = off` beside its
 *       search_path (TIME, in the header): the six the after-checks name,
 *       and no other function has the setting.
 * Statements are read with comments dropped (also inside a dollar-quoted
 * body), split at a semicolon outside string literals and dollar-quoted
 * bodies. Each rule has a control: a planted text that must fail it.
 *
 * No database.
 *
 * Run:  npx tsx tests/unit/migration-0109.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import { ANSWERED_VERBS } from "../../lib/interactions/labels";
import { RESPONDED_VERBS } from "../../lib/interactions/feedback";
import { computeJourneyState, dateOfDay } from "../../lib/journey/journey";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const root = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const MIGRATION = "supabase/migrations/0109_product_reporting.sql";
const REVERSE = "ops/0109-reverse.sql";
const NEVER_PASTE = ["0031", "0035", "0049", "0053", "0056", "0059", "0073", "0087", "0090", "0099", "0106", "0107", "0112"];
const PREVIEW_DELETE_FN = "purge_preview_data";
const FORBIDDEN = [PREVIEW_DELETE_FN, "delete from public.course_attempts", "delete from public.preview_runs", "pg_policies"];

/** The text before the file's own `begin;` line: its header. */
const header = (sql: string) => {
  const m = /^begin;[ \t]*$/m.exec(sql);
  return m ? sql.slice(0, m.index) : "";
};

/**
 * The statements of a SQL text: comments dropped everywhere outside string
 * literals (inside a dollar-quoted body too), split at a semicolon outside
 * string literals and dollar-quoted bodies; each trimmed, empty ones left
 * out. String literals are kept as they are.
 */
const statements = (sql: string): string[] => {
  const out: string[] = [];
  let cur = "";
  let tag: string | null = null;
  let i = 0;
  while (i < sql.length) {
    const rest = sql.slice(i);
    if (rest.startsWith("--")) {
      const nl = sql.indexOf("\n", i);
      i = nl < 0 ? sql.length : nl;
      continue;
    }
    if (rest.startsWith("/*")) {
      const e = sql.indexOf("*/", i + 2);
      i = e < 0 ? sql.length : e + 2;
      cur += " ";
      continue;
    }
    if (sql[i] === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") { j += 2; continue; }
          break;
        }
        j++;
      }
      cur += sql.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    const d = /^\$(?:[A-Za-z_]\w*)?\$/.exec(rest);
    if (d && (tag === null || d[0] === tag)) {
      tag = tag === null ? d[0] : null;
      cur += d[0];
      i += d[0].length;
      continue;
    }
    if (sql[i] === ";" && tag === null) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
      i++;
      continue;
    }
    cur += sql[i];
    i++;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};

/** The file numbers of the header's NEVER PASTE AGAIN paragraph. */
const neverPaste = (sql: string) => {
  const para = /^-- NEVER PASTE AGAIN after this file:[\s\S]*?(?=\n--\n|\n\n)/m.exec(header(sql))?.[0] ?? "";
  // the list ends at its first parenthesis, "(the lists of ... stand)"
  return [...para.split("(")[0].matchAll(/\b0\d{3}\b/g)].map((m) => m[0]);
};

/** (b): what a finished file no longer holds. */
const DRAFT_WORDS = /\bDRAFT\b|\bslices?\b|grows with|draft lock|adr0024\.rehearsal/i;
const draftLines = (sql: string) => sql.split("\n").filter((l) => DRAFT_WORDS.test(l)).map((l) => l.trim());

const createdTables = (stmts: string[]) =>
  stmts.flatMap((s) => {
    const m = /^create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/i.exec(s);
    return m ? [m[1].toLowerCase()] : [];
  });

/** (d): the statements holding the word "policy" that name no table the file creates. */
const strayPolicy = (stmts: string[], tables: string[]) =>
  stmts.filter((s) => /\bpolicy\b/i.test(s))
    .filter((s) => !tables.some((t) => new RegExp(`\\bpublic\\.${t}\\b`, "i").test(s)))
    .map((s) => s.replace(/\s+/g, " ").slice(0, 80));

/** (e): the relations created with no literal grant after them. */
const ungranted = (stmts: string[]) =>
  stmts.flatMap((s, k) => {
    const m = /^create\s+(?:or\s+replace\s+)?(?:materialized\s+view|view|table)\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/i.exec(s);
    if (!m) return [];
    const granted = stmts.slice(k + 1)
      .some((g) => new RegExp(`^grant\\s+[a-z, ]+\\s+on\\s+(?:table\\s+)?public\\.${m[1]}\\s+to\\s+`, "i").test(g));
    return granted ? [] : [m[1].toLowerCase()];
  });

const mig = read(MIGRATION);
const rev = read(REVERSE);
const migStmts = statements(mig);
const revStmts = statements(rev);

console.log("the statement reader");
{
  const s = statements("select 1; -- a; comment\ndo $$ begin raise notice 'a;b'; end $$;\nselect 'it''s; ok' /* x; */;");
  eq("splits outside strings, bodies and comments", s,
    ["select 1", "do $$ begin raise notice 'a;b'; end $$", "select 'it''s; ok'"]);
  eq("drops comments inside a dollar-quoted body",
    statements("do $$\nbegin\n  -- policy\n  null;\nend\n$$;").some((x) => /policy/.test(x)), false);
  eq("reads the migration as more than ten statements", migStmts.length > 10, true);
}

console.log("\n(a) the never-paste list");
eq("the header names exactly the thirteen files", neverPaste(mig), NEVER_PASTE);
eq("control: a list without 0112 differs",
  neverPaste(mig.replace(/, 0107 and 0112 \(/, ", and 0107 (")).join(",") === NEVER_PASTE.join(","), false);

console.log("\n(b) the file is whole");
{
  eq("no draft word in the migration", draftLines(mig), []);
  eq("no draft word in the reverse", draftLines(rev), []);
  eq("the second line says it is complete", /^-- STATUS: complete, /.test(mig.split("\n")[1]), true);
  eq("the header names the timed run", header(mig).includes("scripts/refresh-timing, --gate"), true);
  eq("control: a draft line is caught", draftLines(`-- STATUS: DRAFT, slice 10 of 12\n${mig}`).length, 1);
}

console.log("\n(c) forbidden text");
for (const [name, text] of [[MIGRATION, mig], [REVERSE, rev]] as const) {
  for (const token of FORBIDDEN) {
    eq(`${name} holds no "${token}"`, text.toLowerCase().includes(token.toLowerCase()), false);
  }
}
eq("control: the preview delete function exists under that name in 0107",
  new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${PREVIEW_DELETE_FN}\\s*\\(`, "i")
    .test(read("supabase/migrations/0107_learning_contexts.sql")), true);

console.log("\n(d) policy statements");
{
  const tables = createdTables(migStmts);
  eq("the migration creates exactly report_refresh_log and product_metrics_daily", tables,
    ["report_refresh_log", "product_metrics_daily"]);
  eq("it holds the drop and the create of each table's policy",
    migStmts.filter((s) => /^(drop|create)\s+policy\b/i.test(s)).length, 4);
  eq("every statement holding the word names a table the file creates", strayPolicy(migStmts, tables), []);
  eq("the reverse holds no statement with the word", revStmts.filter((s) => /\bpolicy\b/i.test(s)).length, 0);
  const planted = statements(mig + "\ncreate policy \"x\" on public.courses for select using (true);");
  eq("control: a policy on a table the file does not create is caught",
    strayPolicy(planted, createdTables(planted)).length, 1);
  // the daily table's two policy statements pass only because the file
  // creates the table: with its create statement naming another table, both
  // are caught
  const plantedT = statements(mig.replace("create table if not exists public.product_metrics_daily (",
    "create table if not exists public.product_metrics_daily_x ("));
  eq("control: the daily table's policy statements, the table not created, are caught",
    [plantedT.join("\n") !== migStmts.join("\n"), strayPolicy(plantedT, createdTables(plantedT)).length], [true, 2]);
}

console.log("\n(e) literal grants");
{
  eq("every created table or view has a grant after it", ungranted(migStmts), []);
  eq("the seven relations are seen (v_path_step_status among them, replaced in place)",
    migStmts.filter((s) => /^create\s+(or\s+replace\s+)?(table|view)\b/i.test(s)).length, 7);
  const plantedD = statements(mig.replace(/^grant select on public\.product_metrics_daily to [^;]*;$/m, ""));
  eq("control: product_metrics_daily without its grant is caught", ungranted(plantedD), ["product_metrics_daily"]);
  const plantedV = statements(mig.replace(/^grant select on public\.v_product_enrollments to [^;]*;$/m, ""));
  eq("control: v_product_enrollments without its grant is caught", ungranted(plantedV), ["v_product_enrollments"]);
  const planted = statements(mig.replace(/^grant select on public\.v_individual_enrollment_status to [^;]*;$/m, ""));
  eq("control: the view without its grant is caught", ungranted(planted), ["v_individual_enrollment_status"]);
  const plantedFb = statements(mig.replace(/^grant select on public\.v_course_feedback_responses to [^;]*;$/m, ""));
  eq("control: the feedback view without its grant is caught", ungranted(plantedFb), ["v_course_feedback_responses"]);
  const plantedJ = statements(mig.replace(/^grant select on public\.v_journey_progress to [^;]*;$/m, ""));
  eq("control: v_journey_progress without its grant is caught", ungranted(plantedJ), ["v_journey_progress"]);
  eq("the two path matviews are seen",
    migStmts.filter((s) => /^create\s+materialized\s+view\s+public\.mv_path_/i.test(s)).length, 2);
  const planted2 = statements(mig.replace(/^grant select on public\.mv_path_performance to [^;]*;$/m, ""));
  eq("control: mv_path_performance without its grant is caught", ungranted(planted2), ["mv_path_performance"]);
  eq("the two question matviews are seen",
    migStmts.filter((s) => /^create\s+materialized\s+view\s+public\.mv_course_interaction_/i.test(s)).length, 2);
  const planted3 = statements(mig.replace(/^grant select on public\.mv_course_interaction_top_wrong to [^;]*;$/m, ""));
  eq("control: mv_course_interaction_top_wrong without its grant is caught", ungranted(planted3),
    ["mv_course_interaction_top_wrong"]);
  eq("the three leaderboard matviews are seen",
    migStmts.filter((s) => /^create\s+materialized\s+view\s+public\.mv_(leaderboard|learner_metrics|product_leaderboard)\s/i.test(s)).length, 3);
  const planted4 = statements(mig.replace(/^grant select on public\.mv_product_leaderboard to [^;]*;$/m, ""));
  eq("control: mv_product_leaderboard without its grant is caught", ungranted(planted4), ["mv_product_leaderboard"]);
}

/** One line of a statement, for a message. */
const short = (s: string) => s.replace(/\s+/g, " ").slice(0, 90);
const collapse = (s: string) => s.replace(/\s+/g, " ").trim();
/** (f): the nightly part function names every matview it refreshes; rule (s) judges it. */
const REFRESH_FN = /^create\s+or\s+replace\s+function\s+public\.refresh_report_views_part\(/i;
const COURSE_MV = /\bmv_course_(?:enrollment_status|performance)\b/i;

/** (f): "drop X" and "create X" for each drop and create materialized view statement. */
const matviewDdl = (stmts: string[]) =>
  stmts.flatMap((s) => {
    const m = /^(drop|create)\s+materialized\s+view\s+(?:if\s+(?:not\s+)?exists\s+)?public\.(\w+)/i.exec(s);
    return m ? [`${m[1].toLowerCase()} ${m[2].toLowerCase()}`] : [];
  }).sort();

/** (f): the drop, create, revoke, grant or comment statements that name a course matview. */
const courseTouched = (stmts: string[]) =>
  stmts.filter((s) => /^(drop|create|revoke|grant|comment)\b/i.test(s) && COURSE_MV.test(s) && !REFRESH_FN.test(s)).map(short);

/** (g): what each created matview lacks or holds beyond its index, its revoke and its one grant. */
const matviewGrantProblems = (stmts: string[]) =>
  stmts.flatMap((s, k) => {
    const m = /^create\s+materialized\s+view\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/i.exec(s);
    if (!m) return [];
    const x = m[1].toLowerCase();
    const names = new RegExp(`\\bpublic\\.${x}\\b`, "i");
    const after = stmts.slice(k + 1).filter((t) => names.test(t)).map((t) => collapse(t).toLowerCase());
    const out: string[] = [];
    const indexes = after.filter((t) => /^create (unique )?index /.test(t));
    if (indexes.length !== 1 || !indexes[0].startsWith("create unique index ")) {
      out.push(`${x}: ${indexes.length} index statement(s), not one create unique index`);
    }
    if (!after.includes(`revoke all on public.${x} from public, anon, authenticated, service_role`)) {
      out.push(`${x}: no revoke of every privilege from public, anon, authenticated and service_role`);
    }
    const grants = after.filter((t) => /^grant /.test(t));
    if (JSON.stringify(grants) !== JSON.stringify([`grant select on public.${x} to service_role`])) {
      out.push(`${x}: its grants read ${JSON.stringify(grants)}`);
    }
    return out;
  });

/** (h): the create materialized view statements of the path matviews. */
const PATH_MV_CREATE = /^create\s+materialized\s+view\s+public\.mv_path_/i;

/** (h): one row per path and learner, as both path matviews make it. */
const PATH_LEARNERS = "from public.v_path_step_status st left join public.v_context_attempt_summary s on s.course_id = st.course_id and s.user_id = st.user_id and s.context_key = 'path:' || st.path_id::text group by st.path_id, st.user_id )";

/** (h): what a path matview's create materialized view statement holds that it must not. */
const matviewRuleProblems = (stmts: string[]) =>
  stmts.filter((s) => PATH_MV_CREATE.test(s)).flatMap((s) => {
    const name = /public\.(\w+)/i.exec(s)?.[1] ?? "?";
    const hits: string[] = [];
    if (/\bstatus\b/i.test(s)) hits.push("the word status");
    if (/\bpass_required\b/i.test(s)) hits.push("the word pass_required");
    for (const t of ["v_course_attempt_summary", "v_path_enrollments_expanded", "v_path_progress"]) {
      if (new RegExp(`\\b${t}\\b`, "i").test(s)) hits.push(t);
    }
    if (!collapse(s).includes(PATH_LEARNERS)) hits.push("not one row per path and learner of the step view");
    if (/\bpublic\.courses\b/i.test(s)) hits.push("public.courses");
    if (/\.completed\b/i.test(s)) hits.push(".completed");
    return hits.map((h) => `${name}: ${h}`);
  });

/** (i): where the reverse's restored statements differ from the files they come from. */
const SOURCES = [
  ["mv_path_enrollment_status", "supabase/migrations/0099_postgrest_write_guards.sql"],
  ["mv_path_performance", "supabase/migrations/0090_official_status_everywhere.sql"],
  ["mv_course_interaction_breakdown", "supabase/migrations/0031_reports_foundation.sql"],
  ["mv_course_interaction_top_wrong", "supabase/migrations/0035_interaction_top_wrong.sql"],
  ["mv_leaderboard", "supabase/migrations/0073_attempt_scoring_rules.sql"],
  ["mv_learner_metrics", "supabase/migrations/0073_attempt_scoring_rules.sql"],
] as const;
const sourceStmts = new Map(SOURCES.map(([, f]) => [f, statements(read(f))]));
const restoreProblems = (stmts: string[]) =>
  SOURCES.flatMap(([x, file]) => {
    const out: string[] = [];
    const src = sourceStmts.get(file) ?? [];
    for (const [what, re] of [
      ["create materialized view", new RegExp(`^create\\s+materialized\\s+view\\s+(?:if\\s+not\\s+exists\\s+)?public\\.${x}\\s`, "i")],
      ["create unique index", new RegExp(`^create\\s+unique\\s+index\\s+(?:if\\s+not\\s+exists\\s+)?\\w+\\s+on\\s+public\\.${x}\\s`, "i")],
    ] as const) {
      const want = src.filter((s) => re.test(s)).map(collapse);
      const got = stmts.filter((s) => re.test(s)).map(collapse);
      if (want.length !== 1) out.push(`${x}: ${path.basename(file)} holds ${want.length} ${what} statement(s)`);
      if (JSON.stringify(got) !== JSON.stringify(want)) out.push(`${x}: the reverse's ${what} statement differs from ${path.basename(file)}'s`);
    }
    const names = new RegExp(`\\bpublic\\.${x}\\b`, "i");
    const grants = stmts.filter((s) => /^(grant|revoke)\b/i.test(s) && names.test(s)).map((s) => collapse(s).toLowerCase());
    const want = [`revoke all on public.${x} from public, anon, authenticated, service_role`, `grant select on public.${x} to service_role`];
    if (JSON.stringify(grants) !== JSON.stringify(want)) out.push(`${x}: the reverse's grants read ${JSON.stringify(grants)}`);
    return out;
  });

/** (j): the create statements of the two question matviews, by name. */
const QUESTION_MV_CREATE = /^create\s+materialized\s+view\s+public\.(mv_course_interaction_(?:breakdown|top_wrong))\s/i;
const QUESTION_MVS = ["mv_course_interaction_breakdown", "mv_course_interaction_top_wrong"];
const RULE_TERMS = ["not ca.is_revision", "ca.context_kind <> 'preview'", "ca.status <> 'abandoned'",
  "grouping sets", "then 'all' else kind end as context_kind"];
const NO_RESULT_TERMS = ["completion_status", "success_status", "completed_at", "official_attempt_id", "pass_required",
  "v_course_attempt_summary", "v_context_attempt_summary", "v_course_enrollments_expanded", ".done"];
const BREAKDOWN_LIST_HEAD = "course_id, interaction_id, max(interaction_label) as interaction_label, count(*) as total_responses,";
const BREAKDOWN_LIST_TAIL = "now() as refreshed_at, case when grouping(kind) = 1 then 'all' else kind end as context_kind";
const TOP_WRONG_LIST = "course_id, interaction_id, rank, response, freq, now() as refreshed_at, context_kind";

/**
 * (j): where a question matview's create statement (comments dropped,
 * whitespace collapsed, lower case) leaves the official rule or reads a
 * result.
 */
const questionRuleProblems = (stmts: string[]) => {
  const found = stmts.flatMap((s) => {
    const m = QUESTION_MV_CREATE.exec(s);
    return m ? [[m[1].toLowerCase(), collapse(s).toLowerCase()] as const] : [];
  });
  const out: string[] = [];
  if (JSON.stringify(found.map(([n]) => n)) !== JSON.stringify(QUESTION_MVS)) {
    out.push(`the question matviews created: ${JSON.stringify(found.map(([n]) => n))}`);
  }
  for (const [name, s] of found) {
    // the verb filter, read as tests/unit/lrs-profile-verbs.test.ts reads 0031's and 0035's
    const verbs = (/where s\.verb in \(([^)]*)\)/.exec(s)?.[1] ?? "").split(",").map((v) => v.trim());
    if (JSON.stringify(verbs) !== JSON.stringify(ANSWERED_VERBS.map((v) => `'${v}'`))) {
      out.push(`${name}: the verb filter reads ${JSON.stringify(verbs)}`);
    }
    for (const t of RULE_TERMS) if (!s.includes(t)) out.push(`${name}: lacks "${t}"`);
    const nStatus = (s.match(/\bstatus\b/g) ?? []).length;
    if (nStatus !== 1) out.push(`${name}: the word status occurs ${nStatus} time(s)`);
    for (const t of NO_RESULT_TERMS) if (s.includes(t)) out.push(`${name}: holds "${t}"`);
    if (name === "mv_course_interaction_breakdown") {
      const nLabel = s.split("->'name'->>'en-us'").length - 1;
      if (nLabel !== 1) out.push(`${name}: the en-US name is read ${nLabel} time(s)`);
      const list = /\) select (.*) from answered group by /.exec(s)?.[1] ?? "";
      if (!list.startsWith(BREAKDOWN_LIST_HEAD) || !list.endsWith(BREAKDOWN_LIST_TAIL)) {
        out.push(`${name}: its select list reads ${list}`);
      }
    } else {
      const list = /\) select (.*) from ranked where rank <= 3$/.exec(s)?.[1] ?? "";
      if (list !== TOP_WRONG_LIST) out.push(`${name}: its select list reads ${list}`);
    }
  }
  return out;
};

/** (j): the migration's statements with one question matview's statement changed. */
const plantInQuestion = (stmts: string[], name: string, from: string, to: string) =>
  stmts.map((s) => (QUESTION_MV_CREATE.exec(s)?.[1].toLowerCase() === name ? s.replace(from, to) : s));

/** (k): the create statements of the three leaderboard matviews, by name. */
const LEADERBOARD_MV_CREATE = /^create\s+materialized\s+view\s+public\.(mv_(?:leaderboard|learner_metrics|product_leaderboard))\s/i;
const LEADERBOARD_MVS = ["mv_leaderboard", "mv_learner_metrics", "mv_product_leaderboard"];
const DONE_TERMS = ["public.v_context_attempt_summary", "s.official_attempt_id is not null"];
const NOT_DONE_WORDS = [["the word status", /\bstatus\b/], ["the word journey", /\bjourney\b/],
  ["the word preview", /\bpreview\b/]] as const;
const NOT_DONE_TERMS = ["completion_status", "success_status", "ever_completed", "ever_passed", "latest_completion",
  "pass_required", "v_course_attempt_summary", "public.course_attempts", "public.course_versions"];
const KIND_LIST = "s.context_kind in ('individual', 'path')";
const METRICS_TERMS = ["'individual'::text as context_key", "'path:' || pe.path_id::text", "s.context_key = ent.context_key"];
const METRICS_LIST = "om.organization_id, om.user_id, count(distinct ent.course_id)::int as courses_assigned, "
  + "count(distinct ent.course_id) filter (where s.official_attempt_id is not null)::int as courses_completed, "
  + "avg(s.official_score) filter (where s.official_score is not null)::numeric(6, 4) as avg_score, now() as refreshed_at";
const PRODUCT_LIST_TAIL = "count(*)::int as completions, avg(official_score)::numeric(6, 4) as avg_score, now() as refreshed_at";

/** (k): a statement (collapsed, lower case) with mv_leaderboard's scores CTE cut out; null without one. */
const withoutScores = (s: string) => {
  const a = s.indexOf("scores as (");
  const b = s.indexOf(", badge_counts as (");
  return a < 0 || b < a ? null : s.slice(0, a) + s.slice(b);
};
const LEADERBOARD_0073 = (sourceStmts.get("supabase/migrations/0073_attempt_scoring_rules.sql") ?? [])
  .filter((s) => /^create\s+materialized\s+view\s+public\.mv_leaderboard\s/i.test(s)).map((s) => collapse(s).toLowerCase());

/**
 * (k): where a leaderboard matview's create statement (comments dropped,
 * whitespace collapsed, lower case) reads done otherwise than from the
 * summary's official attempt, or leaves its form.
 */
const leaderboardRuleProblems = (stmts: string[]) => {
  const found = stmts.flatMap((s) => {
    const m = LEADERBOARD_MV_CREATE.exec(s);
    return m ? [[m[1].toLowerCase(), collapse(s).toLowerCase()] as const] : [];
  });
  const out: string[] = [];
  if (JSON.stringify(found.map(([n]) => n)) !== JSON.stringify(LEADERBOARD_MVS)) {
    out.push(`the leaderboard matviews created: ${JSON.stringify(found.map(([n]) => n))}`);
  }
  for (const [name, s] of found) {
    for (const t of DONE_TERMS) if (!s.includes(t)) out.push(`${name}: lacks "${t}"`);
    for (const [label, re] of NOT_DONE_WORDS) if (re.test(s)) out.push(`${name}: holds ${label}`);
    for (const t of NOT_DONE_TERMS) if (s.includes(t)) out.push(`${name}: holds "${t}"`);
    if (name !== "mv_learner_metrics" && !s.includes(KIND_LIST)) out.push(`${name}: lacks "${KIND_LIST}"`);
    if (name === "mv_leaderboard") {
      const want = LEADERBOARD_0073.length === 1 ? withoutScores(LEADERBOARD_0073[0]) : null;
      if (want === null || withoutScores(s) !== want) out.push(`${name}: outside its scores CTE it differs from 0073's statement`);
    } else if (name === "mv_learner_metrics") {
      for (const t of METRICS_TERMS) if (!s.includes(t)) out.push(`${name}: lacks "${t}"`);
      const list = /\) select (.*) from public\.organization_members om /.exec(s)?.[1] ?? "";
      if (list !== METRICS_LIST) out.push(`${name}: its select list reads ${list}`);
    } else {
      if (!s.includes("grouping sets")) out.push(`${name}: lacks "grouping sets"`);
      const list = /\) select (.*) from results group by /.exec(s)?.[1] ?? "";
      if (!list.endsWith(PRODUCT_LIST_TAIL)) out.push(`${name}: its select list reads ${list}`);
    }
  }
  return out;
};

/** (k): the migration's statements with one leaderboard matview's statement changed. */
const plantInLeaderboard = (stmts: string[], name: string, from: string, to: string) =>
  stmts.map((s) => (LEADERBOARD_MV_CREATE.exec(s)?.[1].toLowerCase() === name ? s.replace(from, to) : s));

console.log("\n(f) the matviews 0109 recreates");
{
  eq("drop and create materialized view name exactly the two path, the two question, the three leaderboard, the two journey and the two Overview matviews, once each",
    matviewDdl(migStmts),
    ["create mv_course_interaction_breakdown", "create mv_course_interaction_top_wrong",
      "create mv_journey_enrollment_status", "create mv_journey_progress",
      "create mv_leaderboard", "create mv_learner_metrics",
      "create mv_path_enrollment_status", "create mv_path_performance",
      "create mv_product_dashboard", "create mv_product_dashboard_agg", "create mv_product_leaderboard",
      "drop mv_course_interaction_breakdown", "drop mv_course_interaction_top_wrong",
      "drop mv_journey_enrollment_status", "drop mv_journey_progress",
      "drop mv_leaderboard", "drop mv_learner_metrics",
      "drop mv_path_enrollment_status", "drop mv_path_performance",
      "drop mv_product_dashboard", "drop mv_product_dashboard_agg", "drop mv_product_leaderboard"]);
  eq("no drop, create, create index, revoke, grant or comment statement names a course matview", courseTouched(migStmts), []);
  const planted = statements(mig + "\ndrop materialized view if exists public.mv_course_performance;");
  eq("control: a planted drop of mv_course_performance is caught",
    [courseTouched(planted).length, matviewDdl(planted).includes("drop mv_course_performance")], [1, true]);
}

console.log("\n(g) the matviews' index and grants");
{
  eq("each created matview has one unique index, the wide revoke and select for service_role only",
    matviewGrantProblems(migStmts), []);
  const planted = statements(mig + "\ngrant select on public.mv_path_performance to authenticated;");
  eq("control: a planted grant to authenticated is caught", matviewGrantProblems(planted).length, 1);
  const planted2 = statements(mig + "\ngrant select on public.mv_course_interaction_breakdown to authenticated;");
  eq("control: a planted grant on the question breakdown matview to authenticated is caught",
    matviewGrantProblems(planted2), [
      `mv_course_interaction_breakdown: its grants read ${JSON.stringify([
        "grant select on public.mv_course_interaction_breakdown to service_role",
        "grant select on public.mv_course_interaction_breakdown to authenticated",
      ])}`,
    ]);
  eq("eleven created matviews are judged",
    migStmts.filter((s) => /^create\s+materialized\s+view\s/i.test(s)).length, 11);
  eq("control: a grant of the journey rows, one per learner, to authenticated is caught",
    matviewGrantProblems(statements(mig + "\ngrant select on public.mv_journey_progress to authenticated;")).length, 1);
  const planted5 = statements(mig + "\ngrant select on public.mv_product_dashboard_agg to authenticated;");
  eq("control: a planted grant on mv_product_dashboard_agg to authenticated is caught",
    matviewGrantProblems(planted5), [
      `mv_product_dashboard_agg: its grants read ${JSON.stringify([
        "grant select on public.mv_product_dashboard_agg to service_role",
        "grant select on public.mv_product_dashboard_agg to authenticated",
      ])}`,
    ]);
  const planted3 = statements(mig + "\ngrant select on public.mv_product_leaderboard to authenticated;");
  eq("control: a planted grant on mv_product_leaderboard to authenticated is caught",
    matviewGrantProblems(planted3), [
      `mv_product_leaderboard: its grants read ${JSON.stringify([
        "grant select on public.mv_product_leaderboard to service_role",
        "grant select on public.mv_product_leaderboard to authenticated",
      ])}`,
    ]);
  const planted4 = statements(mig + "\ngrant select on public.mv_journey_enrollment_status to authenticated;");
  eq("control: a planted grant on mv_journey_enrollment_status to authenticated is caught",
    matviewGrantProblems(planted4), [
      `mv_journey_enrollment_status: its grants read ${JSON.stringify([
        "grant select on public.mv_journey_enrollment_status to service_role",
        "grant select on public.mv_journey_enrollment_status to authenticated",
      ])}`,
    ]);
}

console.log("\n(h) no rule of their own in the path matviews");
{
  eq("exactly the two path matviews' create statements are judged", migStmts.filter((s) => PATH_MV_CREATE.test(s)).length, 2);
  eq("neither path matview's create statement holds status, pass_required, an earlier source or .completed",
    matviewRuleProblems(migStmts), []);
  const planted = statements(mig.replace("where pus.completed_courses >= pus.total_courses) as completed", "where pus.status = 'completed') as completed"));
  eq("control: completed read from the path's status is caught",
    matviewRuleProblems(planted), ["mv_path_enrollment_status: the word status"]);
  eq("control: the planted text was found", planted.join("\n") !== migStmts.join("\n"), true);
  const planted2 = statements(mig.replace("group by st.path_id, st.user_id\n)", "group by st.path_id, st.user_id\n), progress as (select path_id from public.v_path_progress)"));
  eq("control: v_path_progress read beside the step view is caught", matviewRuleProblems(planted2), ["mv_path_enrollment_status: v_path_progress"]);
}

console.log("\n(i) the reverse restores the earlier statements");
{
  eq("the reverse's statements of the two path matviews equal 0099's and 0090's, of the two question matviews 0031's and 0035's, and of the two leaderboard matviews 0073's, with the wide revoke and select for service_role",
    restoreProblems(revStmts), []);
  const planted3 = statements(rev.replace("from public.v_course_attempt_summary s", "from public.v_context_attempt_summary s"));
  eq("control: the restored leaderboard reading v_context_attempt_summary is reported", restoreProblems(planted3),
    ["mv_leaderboard: the reverse's create materialized view statement differs from 0073_attempt_scoring_rules.sql's"]);
  const planted = statements(rev.replace(">=", ">"));
  eq("control: '>=' changed to '>' in the reverse is reported", restoreProblems(planted).length > 0, true);
  const planted2 = statements(rev.replace("group by course_id, interaction_id", "group by interaction_id, course_id"));
  eq("control: the breakdown's group by reordered in the reverse is reported", restoreProblems(planted2),
    ["mv_course_interaction_breakdown: the reverse's create materialized view statement differs from 0031_reports_foundation.sql's"]);
}

console.log("\n(j) the question matviews count by the official rule and read no result");
{
  eq("the two create statements keep the verb filter, the three rule terms, the roll-up, no result and the select lists",
    questionRuleProblems(migStmts), []);
  const planted = plantInQuestion(migStmts, "mv_course_interaction_breakdown", "and ca.status <> 'abandoned'",
    "and ca.status <> 'abandoned'\n    and ca.completion_status = 'completed'");
  eq("control: a completion test planted in the breakdown is caught", questionRuleProblems(planted),
    ['mv_course_interaction_breakdown: holds "completion_status"']);
  const planted2 = plantInQuestion(migStmts, "mv_course_interaction_top_wrong", "and not ca.is_revision", "");
  eq("control: the top wrong responses without the revision filter are caught", questionRuleProblems(planted2),
    ['mv_course_interaction_top_wrong: lacks "not ca.is_revision"']);
  const planted3 = plantInQuestion(migStmts, "mv_course_interaction_breakdown", "where s.verb in (",
    "where s.verb in (\n    'http://adlnet.gov/expapi/verbs/responded',");
  eq("control: a third verb planted in the breakdown's filter is caught",
    questionRuleProblems(planted3).map((p) => p.split(" reads ")[0]), ["mv_course_interaction_breakdown: the verb filter"]);
  eq("control: the three planted texts were found",
    [planted, planted2, planted3].map((p) => p.join("\n") !== migStmts.join("\n")), [true, true, true]);
}

console.log("\n(k) the leaderboard matviews read done from the summary");
{
  eq("0073 holds one create statement of mv_leaderboard, with a scores CTE",
    [LEADERBOARD_0073.length, LEADERBOARD_0073.length === 1 && withoutScores(LEADERBOARD_0073[0]) !== null], [1, true]);
  eq("the three create statements read done from the summary's official attempt and keep their form",
    leaderboardRuleProblems(migStmts), []);
  const planted = plantInLeaderboard(migStmts, "mv_leaderboard",
    "filter (where s.official_attempt_id is not null) as avg_score", "filter (where s.ever_completed) as avg_score");
  eq("control: a sticky completion planted in mv_leaderboard's scores CTE is caught", leaderboardRuleProblems(planted),
    ['mv_leaderboard: lacks "s.official_attempt_id is not null"', 'mv_leaderboard: holds "ever_completed"']);
  const planted2 = plantInLeaderboard(migStmts, "mv_product_leaderboard",
    "in ('individual', 'path')", "in ('individual', 'path', 'journey')");
  eq("control: journeys added to mv_product_leaderboard's kinds are caught", leaderboardRuleProblems(planted2),
    ["mv_product_leaderboard: holds the word journey", `mv_product_leaderboard: lacks "${KIND_LIST}"`]);
  const planted3 = plantInLeaderboard(migStmts, "mv_leaderboard", "end as rank_overall", "end as rank_total");
  eq("control: rank_overall renamed in mv_leaderboard is caught by the comparison with 0073",
    leaderboardRuleProblems(planted3), ["mv_leaderboard: outside its scores CTE it differs from 0073's statement"]);
  eq("control: the three planted texts were found",
    [planted, planted2, planted3].map((p) => p.join("\n") !== migStmts.join("\n")), [true, true, true]);
}

/** (l): the overdue count, read from the files. */
const OVERDUE_FN = "public.attention_overdue_count(";
const FN_CREATE = /^create\s+or\s+replace\s+function\s+public\.attention_overdue_count\(/i;
const FN_CREATE_RAW = /create\s+or\s+replace\s+function\s+public\.attention_overdue_count\(/i;
const raw0087 = read("supabase/migrations/0087_attention_overdue_count.sql");

/** (l): a file's raw create statement of the function, from its first word to its closing "$$"; null without one. */
const rawFnStatement = (sql: string) => {
  const a = sql.search(FN_CREATE_RAW);
  if (a < 0) return null;
  const head = sql.indexOf("as $$", a);
  const close = head < 0 ? -1 : sql.indexOf("$$", head + "as $$".length);
  return close < 0 ? null : sql.slice(a, close + 2);
};
const fnHead = (st: string) => st.slice(0, st.indexOf("as $$") + "as $$".length);
const fnBody = (st: string) => st.slice(st.indexOf("as $$") + "as $$".length, st.length - 2);
/** (l): the grant and revoke statements that name the function, as written. */
const fnGrants = (stmts: string[]) => stmts.filter((s) => /^(grant|revoke)\b/i.test(s) && s.includes(OVERDUE_FN));
const STMT_0087 = rawFnStatement(raw0087);
const GRANTS_0087 = fnGrants(statements(raw0087));
const OVERDUE_HAS = [
  "from public.v_individual_enrollment_status s where s.organization_id = p_org and s.overdue",
  "from public.v_path_progress p where p.organization_id = p_org and p.overdue",
  "from public.journey_enrollments e",
  "e.status = 'active'",
  "jp.deadline_days is not null",
  "count(distinct o.user_id)::int as overdue_count",
  "max(o.due_at) as latest_due",
  "join public.organization_members m on m.organization_id = o.organization_id and m.status = 'active' and m.user_id = o.user_id",
  "'asia/kolkata') as tz",
];
const OVERDUE_NOT = ["course_attempts", "course_versions", "course_assignments", "learning_path_assignments",
  "learning_path_completions", "team_members", "group_member_ids", "v_course_attempt_summary",
  "v_context_attempt_summary", "completion_status", "success_status", "official_status", "official_attempt_id",
  "pass_required", "is_active", "auth.uid", "count(*)"];

/** (l): where the migration's overdue count leaves 0087's form or reads more than the product views. */
const overdueProblems = (sql: string) => {
  const out: string[] = [];
  const stmts = statements(sql);
  const n = stmts.filter((s) => FN_CREATE.test(s)).length;
  if (n !== 1) out.push(`${n} create or replace function statement(s) of the overdue count`);
  if (stmts.some((s) => /^drop\s+function\b/i.test(s) && /\battention_overdue_count\b/i.test(s))) {
    out.push("a drop function statement names the overdue count");
  }
  const st = rawFnStatement(sql);
  if (st === null || STMT_0087 === null) return [...out, "no create statement read"];
  if (fnHead(st) !== fnHead(STMT_0087).replace(/\nas \$\$$/, () => "\nset jit = off\nas $$")) out.push("its text up to as $$ differs from 0087's with jit off");
  const grants = fnGrants(stmts);
  if (JSON.stringify(grants) !== JSON.stringify(GRANTS_0087)) out.push(`its grants read ${JSON.stringify(grants)}`);
  const raw = fnBody(st);
  if (raw.includes("--")) out.push('its body holds "--"');
  const body = collapse(raw).toLowerCase();
  for (const x of OVERDUE_HAS) if (!body.includes(x)) out.push(`lacks "${x}"`);
  const nUnion = body.split("union all").length - 1;
  if (nUnion !== 2) out.push(`"union all" occurs ${nUnion} time(s)`);
  const nStatus = (body.match(/\bstatus\b/g) ?? []).length;
  if (nStatus !== 2) out.push(`the word status occurs ${nStatus} time(s)`);
  for (const x of OVERDUE_NOT) if (body.includes(x)) out.push(`holds "${x}"`);
  return out;
};

const NULL_COMMENT = "comment on function public.attention_overdue_count(uuid) is null";
const DROP_VIEW = "drop view if exists public.v_individual_enrollment_status";
/** (l): where the reverse's restore of the overdue count leaves 0087's text or its place. */
const reverseOverdueProblems = (sql: string) => {
  const out: string[] = [];
  const st = rawFnStatement(sql);
  if (st === null || st !== STMT_0087) out.push("the reverse's create statement differs from 0087's");
  const stmts = statements(sql);
  const grants = fnGrants(stmts);
  if (JSON.stringify(grants) !== JSON.stringify(GRANTS_0087)) out.push(`the reverse's grants read ${JSON.stringify(grants)}`);
  const drop = stmts.indexOf(DROP_VIEW);
  const at = [stmts.findIndex((s) => FN_CREATE.test(s)), ...grants.map((g) => stmts.indexOf(g)), stmts.indexOf(NULL_COMMENT)];
  if (drop < 0) out.push("the reverse drops no v_individual_enrollment_status");
  if (at.some((k) => k < 0)) out.push("the reverse lacks the restore or the null comment");
  else if (drop >= 0 && at.some((k) => k > drop)) out.push("the restore comes after the drop of the view");
  return out;
};

/** (l): a SQL text with one change made inside the function's create statement only. */
const plantInFn = (sql: string, from: string, to: string) => {
  const st = rawFnStatement(sql);
  if (st === null || !st.includes(from)) return sql;
  const a = sql.indexOf(st);
  return sql.slice(0, a) + st.replace(from, () => to) + sql.slice(a + st.length);
};
/** (l): assert-0109.sql, whose section (9) holds the inline copy of 0087's body and the deadlines. */
const ASSERT = read("scripts/migration-rehearsal/assert-0109.sql");
/** (l): the body of the inline copy pg_temp.old_0109_attention, whitespace collapsed; null without one. */
const inlineOldBody = (sql: string) => {
  const a = sql.indexOf("create function pg_temp.old_0109_attention(");
  const head = a < 0 ? -1 : sql.indexOf("as $$", a);
  const close = head < 0 ? -1 : sql.indexOf("$$", head + "as $$".length);
  return close < 0 ? null : collapse(sql.slice(head + "as $$".length, close));
};
/** (l): the reverse's restore, from its create statement to its null comment. */
const restoreBlock = (sql: string) => {
  const a = sql.search(FN_CREATE_RAW);
  const b = a < 0 ? -1 : sql.indexOf(NULL_COMMENT + ";", a);
  return b < 0 ? null : sql.slice(a, b + NULL_COMMENT.length + 1);
};

console.log("\n(l) the overdue count keeps 0087's signature and grants and reads the product views");
{
  eq("0087 holds the statement and its two grants", [STMT_0087 !== null, GRANTS_0087.length], [true, 2]);
  eq("the migration's statement keeps 0087's text up to as $$ and its grants, and its body reads the product views",
    overdueProblems(mig), []);
  eq("the reverse restores 0087's statement exactly, with its two grants and a null comment, before the view is dropped",
    reverseOverdueProblems(rev), []);
  const p1 = plantInFn(mig, "and jp.deadline_days is not null",
    "and jp.deadline_days is not null\n       and a.completion_status = 'completed'");
  eq("control: a completion test planted in the body is caught", overdueProblems(p1), ['holds "completion_status"']);
  const p2 = plantInFn(mig, "\n     and m.status = 'active'", "");
  eq("control: the membership's status test removed is caught", overdueProblems(p2),
    [`lacks "${OVERDUE_HAS[7]}"`, "the word status occurs 1 time(s)"]);
  const p3 = mig.replace(/^grant execute on function public\.attention_overdue_count\(uuid\) to service_role;$/m, "");
  eq("control: the migration without its grant is caught", overdueProblems(p3),
    [`its grants read ${JSON.stringify(GRANTS_0087.slice(0, 1))}`]);
  const p4 = plantInFn(rev, "count(*)", "count(distinct e.user_id)");
  eq("control: count(*) changed in the reverse's restore is reported", reverseOverdueProblems(p4),
    ["the reverse's create statement differs from 0087's"]);
  const blk = restoreBlock(rev);
  // a replacer function, so the "$$" of the moved text stays as it is
  const p5 = blk === null ? rev : rev.replace(blk, "").replace(DROP_VIEW + ";", () => DROP_VIEW + ";\n" + blk);
  eq("control: the restore moved after the drop of the view is reported", reverseOverdueProblems(p5),
    ["the restore comes after the drop of the view"]);
  eq("control: the five planted texts were found",
    [p1 !== mig, p2 !== mig, p3 !== mig, p4 !== rev, p5 !== rev], [true, true, true, true, true]);
  // the default timezone (with no settings row) changed in the body
  const p6 = plantInFn(mig, "'Asia/Kolkata') as tz", "'UTC') as tz");
  eq("control: the default timezone changed in the body is caught", [p6 !== mig, overdueProblems(p6)],
    [true, [`lacks "${OVERDUE_HAS[8]}"`]]);
  const old0087 = STMT_0087 === null ? null : collapse(fnBody(STMT_0087));
  eq("assert-0109.sql's inline copy of 0087's body (pg_temp.old_0109_attention) is 0087's body",
    [inlineOldBody(ASSERT) !== null, inlineOldBody(ASSERT) === old0087], [true, true]);
  const a = ASSERT.indexOf("create function pg_temp.old_0109_attention(");
  const planted = a < 0 ? ASSERT : ASSERT.slice(0, a) + ASSERT.slice(a).replace("min(ca.due_at)", () => "max(ca.due_at)");
  eq("control: the inline copy with max(ca.due_at) for min(ca.due_at) differs",
    [planted !== ASSERT, inlineOldBody(planted) === old0087], [true, false]);
}

/** (m): the journey deadlines the rehearsal pins: (start, days, Sundays counted, deadline day). */
const DEADLINES: [string, number, boolean, string][] = [
  ["2000-01-03", 5, false, "2000-01-07"],
  ["2000-01-03", 2, false, "2000-01-04"],
  ["2000-01-01", 2, false, "2000-01-03"],
  ["2000-01-01", 2, true, "2000-01-02"],
  ["2000-01-01", 1, true, "2000-01-01"],
  ["2000-10-01", 1, true, "2000-10-01"],
];

console.log("\n(m) the journey deadlines the rehearsal pins are the TypeScript twin's");
{
  for (const [start, days, sundays, want] of DEADLINES) {
    eq(`dateOfDay("${start}", ${days}, ${sundays}) is ${want}`, dateOfDay(start, days, sundays), want);
  }
  eq("control: one more day gives another date in each case",
    DEADLINES.map(([start, days, sundays, want]) => dateOfDay(start, days + 1, sundays) !== want), DEADLINES.map(() => true));
  for (const [, , , want] of DEADLINES) {
    eq(`assert-0109.sql holds the end of ${want} in Asia/Kolkata, '${want} 18:30:00+00'`,
      ASSERT.includes(`'${want} 18:30:00+00'`), true);
  }
  const [s0, d0, k0] = DEADLINES[0];
  const later = dateOfDay(s0, d0 + 1, k0);
  eq(`control: the end of ${later}, a day later than JA's deadline, is in no literal of assert-0109.sql`,
    ASSERT.includes(`'${later} 18:30:00+00'`), false);
}

/** (n): the Learner feedback view and its summary, read from the files (0106 and 0109). */
const raw0106 = read("supabase/migrations/0106_learner_feedback.sql");
const stmts0106 = statements(raw0106);
const FB_VIEW = "public.v_course_feedback_responses";
const FB_VIEW_CREATE = /^create\s+or\s+replace\s+view\s+public\.v_course_feedback_responses\s/i;
const FB_VIEW_DROP = "drop view if exists public.v_course_feedback_responses";
const FB_FN_CREATE = /^create\s+or\s+replace\s+function\s+public\.course_feedback_summary\(/i;
const FB_FN_CREATE_RAW = /create\s+or\s+replace\s+function\s+public\.course_feedback_summary\(/gi;
const FB_THREE_ARGS = "(p_course_id uuid, p_context_kind text, p_instance_id uuid)";
const FB_PARTITION = "partition by cv.course_id, ca.user_id, s.raw->'object'->>'id', ca.context_key";
/** The three cuts that turn the migration's view statement (collapsed) back into 0106's. */
const FB_VIEW_CUTS: [string, string][] = [
  [", ca.context_kind, ca.context_key, ca.learning_path_id, je.program_id as journey_program_id", ""],
  [" left join public.journey_enrollments je on je.id = ca.journey_enrollment_id", ""],
  [FB_PARTITION + " order by", "partition by cv.course_id, ca.user_id, s.raw->'object'->>'id' order by"],
];
/** The filter the three-argument form adds to 0106's body, collapsed. */
const FB_FILTER = " and v.context_kind = p_context_kind and (p_context_kind = 'individual' or (p_context_kind = 'path' "
  + "and v.learning_path_id = p_instance_id) or (p_context_kind = 'journey' and v.journey_program_id = p_instance_id))";
const FB_WRAPPER_BODY = "select f.interaction_id, f.interaction_type, f.response, f.learners, f.responses, f.first_at, "
  + "f.last_at, f.question, f.question_name, f.scale, f.choices, f.slot_languages from "
  + "public.course_feedback_summary(p_course_id, 'individual', null::uuid) f order by f.interaction_id, f.response;";
const FB_NOT_IN_VIEW = ["completion_status", "success_status", "completed_at", "official_attempt_id", "pass_required",
  "v_course_attempt_summary", "v_context_attempt_summary", "v_individual_enrollment_status", ".done"];

/** (n): every raw create statement of the summary in a file, from its first word to its closing "$$", in order. */
const rawFbStatements = (sql: string) => {
  const out: string[] = [];
  for (const m of sql.matchAll(FB_FN_CREATE_RAW)) {
    const head = sql.indexOf("as $$", m.index);
    const close = head < 0 ? -1 : sql.indexOf("$$", head + "as $$".length);
    if (close >= 0) out.push(sql.slice(m.index, close + 2));
  }
  return out;
};
/** (n): the text from "returns table (" to "as $$". */
const fnSignatureTail = (st: string) => st.slice(st.indexOf("returns table ("), st.indexOf("as $$") + "as $$".length);
const FB_FN_PREFIX = "create or replace function public.course_feedback_summary";
const isThreeArg = (st: string) => st.startsWith(FB_FN_PREFIX + "(p_course_id uuid, p_context_kind ");
/** (n): the grant and revoke statements naming a target, collapsed and lower case. */
const grantsOn = (stmts: string[], re: RegExp) =>
  stmts.filter((s) => /^(grant|revoke)\b/i.test(s) && re.test(s)).map((s) => collapse(s).toLowerCase());
const VIEW_GRANT_RE = /\bpublic\.v_course_feedback_responses\b/i;
const ONE_ARG_GRANT_RE = /\bpublic\.course_feedback_summary\(uuid\)/i;
const THREE_ARG_GRANT_RE = /\bpublic\.course_feedback_summary\(uuid, text, uuid\)/i;
const VIEW_0106 = stmts0106.filter((s) => FB_VIEW_CREATE.test(s));
const FN_0106 = rawFbStatements(raw0106);
const VIEW_GRANTS_0106 = grantsOn(stmts0106, VIEW_GRANT_RE);
const FN_GRANTS_0106 = grantsOn(stmts0106, ONE_ARG_GRANT_RE);
const COMMENTS_0106 = stmts0106.filter((s) => /^comment\s+on\s+(view\s+public\.v_course_feedback_responses|function\s+public\.course_feedback_summary\(uuid\))\s/i.test(s));

/** (n): where the migration's feedback view or its two summary forms leave 0106's form or count otherwise than per product context. */
const feedbackProblems = (sql: string) => {
  const out: string[] = [];
  const stmts = statements(sql);
  const views = stmts.filter((s) => FB_VIEW_CREATE.test(s));
  if (views.length !== 1) out.push(`${views.length} create or replace view statement(s) of the feedback view`);
  if (stmts.some((s) => /^drop\s+view\b/i.test(s) && /\bv_course_feedback_responses\b/i.test(s))) {
    out.push("a drop view statement names the feedback view");
  }
  if (views.length === 1 && VIEW_0106.length === 1) {
    const s = collapse(views[0]);
    let cut = s;
    for (const [from, to] of FB_VIEW_CUTS) cut = cut.replace(from, to);
    if (cut !== collapse(VIEW_0106[0])) out.push("the view statement with its three changes cut differs from 0106's");
    const verbs = (/where s\.verb in \(([^)]*)\)/.exec(s)?.[1] ?? "").split(",").map((x) => x.trim());
    if (JSON.stringify(verbs) !== JSON.stringify(RESPONDED_VERBS.map((x) => `'${x}'`))) {
      out.push(`the view's verb filter reads ${JSON.stringify(verbs)}`);
    }
    if (!s.includes(FB_PARTITION)) out.push(`the view lacks "${FB_PARTITION}"`);
    const low = s.toLowerCase();
    const nStatus = (low.match(/\bstatus\b/g) ?? []).length;
    if (nStatus !== 1) out.push(`the word status occurs ${nStatus} time(s) in the view`);
    for (const t of FB_NOT_IN_VIEW) if (low.includes(t)) out.push(`the view holds "${t}"`);
  }
  const vg = grantsOn(stmts, VIEW_GRANT_RE);
  if (JSON.stringify(vg) !== JSON.stringify(VIEW_GRANTS_0106)) out.push(`the view's grants read ${JSON.stringify(vg)}`);

  const fns = stmts.filter((s) => FB_FN_CREATE.test(s));
  if (fns.length !== 2) out.push(`${fns.length} create or replace function statement(s) of the summary`);
  if (stmts.some((s) => /^drop\s+function\b/i.test(s) && /\bcourse_feedback_summary\b/i.test(s))) {
    out.push("a drop function statement names the summary");
  }
  const raws = rawFbStatements(sql);
  if (FN_0106.length !== 1) return [...out, `0106 holds ${FN_0106.length} create statement(s) of the summary`];
  const src = FN_0106[0];
  if (raws.length !== 2 || !isThreeArg(raws[0]) || isThreeArg(raws[1])) {
    out.push("the three-argument form does not come first, followed by the one-argument form");
  } else {
    const [three, one] = raws;
    if (!three.startsWith(FB_FN_PREFIX + FB_THREE_ARGS)) out.push(`the three-argument form's head does not name ${FB_THREE_ARGS}`);
    if (/\bdefault\b/i.test(fnHead(three))) out.push("the three-argument form's head holds a default");
    if (fnSignatureTail(three) !== fnSignatureTail(src)) out.push("the three-argument form's text from returns table to as $$ differs from 0106's");
    if (collapse(fnBody(three)).replace(FB_FILTER, "") !== collapse(fnBody(src))) {
      out.push("the three-argument body with its filter cut differs from 0106's body");
    }
    if (!collapse(fnBody(three)).includes(FB_FILTER)) out.push("the three-argument body lacks the product filter");
    if (fnHead(one) !== fnHead(src)) out.push("the one-argument form's text up to as $$ differs from 0106's");
    if (collapse(fnBody(one)) !== FB_WRAPPER_BODY) out.push("the one-argument body is not the call of the three-argument form with individual");
    if (fnBody(one).includes("v_course_feedback_responses")) out.push("the one-argument body reads the view");
    if (fnBody(one).includes("--")) out.push('the one-argument body holds "--"');
  }
  const g1 = grantsOn(stmts, ONE_ARG_GRANT_RE);
  if (JSON.stringify(g1) !== JSON.stringify(FN_GRANTS_0106)) out.push(`the one-argument grants read ${JSON.stringify(g1)}`);
  const g3 = grantsOn(stmts, THREE_ARG_GRANT_RE);
  const want3 = FN_GRANTS_0106.map((g) => g.replace("course_feedback_summary(uuid)", "course_feedback_summary(uuid, text, uuid)"));
  if (JSON.stringify(g3) !== JSON.stringify(want3)) out.push(`the three-argument grants read ${JSON.stringify(g3)}`);
  return out;
};

/** (n): where the reverse's restore of the feedback view and summary leaves 0106's text or its order. */
const reverseFeedbackProblems = (sql: string) => {
  const out: string[] = [];
  const stmts = statements(sql);
  const views = stmts.filter((s) => FB_VIEW_CREATE.test(s));
  if (views.length !== 1 || VIEW_0106.length !== 1 || collapse(views[0]) !== collapse(VIEW_0106[0])) {
    out.push("the reverse's create view statement differs from 0106's");
  }
  const raws = rawFbStatements(sql);
  if (raws.length !== 1 || FN_0106.length !== 1 || raws[0] !== FN_0106[0]) {
    out.push("the reverse's create function statement differs from 0106's");
  }
  const comments = stmts.filter((s) => /^comment\s+on\s+(view\s+public\.v_course_feedback_responses|function\s+public\.course_feedback_summary\()/i.test(s));
  if (JSON.stringify(comments) !== JSON.stringify(COMMENTS_0106)) out.push("the reverse's comment statements differ from 0106's");
  const vg = grantsOn(stmts, VIEW_GRANT_RE);
  if (JSON.stringify(vg) !== JSON.stringify(VIEW_GRANTS_0106)) out.push(`the reverse's view grants read ${JSON.stringify(vg)}`);
  const g1 = grantsOn(stmts, ONE_ARG_GRANT_RE);
  if (JSON.stringify(g1) !== JSON.stringify(FN_GRANTS_0106)) out.push(`the reverse's function grants read ${JSON.stringify(g1)}`);
  if (!stmts.includes("drop function if exists public.course_feedback_summary(uuid, text, uuid)")) {
    out.push("the reverse does not drop the three-argument form");
  }
  const drop = stmts.indexOf(FB_VIEW_DROP);
  const create = stmts.findIndex((s) => FB_VIEW_CREATE.test(s));
  const fn = stmts.findIndex((s) => FB_FN_CREATE.test(s));
  if (drop < 0 || create < 0 || fn < 0 || !(drop < create && create < fn)) {
    out.push("the order is not drop view, create view, create function");
  }
  return out;
};

console.log("\n(n) the feedback view and its summary keep 0106's form and count per product context");
{
  eq("0106 holds one create statement of the view and of the summary, two grants on each and two comments",
    [VIEW_0106.length, FN_0106.length, VIEW_GRANTS_0106.length, FN_GRANTS_0106.length, COMMENTS_0106.length], [1, 1, 2, 2, 2]);
  eq("the migration's view and both summary forms keep 0106's form, its rule and its grants, and count per product context",
    feedbackProblems(mig), []);
  eq("the reverse restores 0106's view, function, comments and grants, drops the three-argument form, in that order",
    reverseFeedbackProblems(rev), []);
  const p1 = mig.replace(FB_PARTITION, "partition by cv.course_id, ca.user_id, s.raw->'object'->>'id'");
  eq("control: ', ca.context_key' removed from the partition is caught", feedbackProblems(p1),
    [`the view lacks "${FB_PARTITION}"`]);
  const p2 = mig.replace("p_context_kind text, p_instance_id uuid)", "p_context_kind text, p_instance_id uuid default null)");
  eq("control: a default added to p_instance_id is caught", feedbackProblems(p2),
    [`the three-argument form's head does not name ${FB_THREE_ARGS}`, "the three-argument form's head holds a default"]);
  const p3 = mig.replace("from public.course_feedback_summary(p_course_id, 'individual', null::uuid) f",
    "from public.v_course_feedback_responses f");
  eq("control: the one-argument body reading the view directly is caught", feedbackProblems(p3),
    ["the one-argument body is not the call of the three-argument form with individual", "the one-argument body reads the view"]);
  const p4 = mig.replace("  and ca.status is distinct from 'abandoned';",
    "  and ca.status is distinct from 'abandoned'\n  and ca.completion_status = 'completed';");
  eq("control: a completion test planted in the view is caught", feedbackProblems(p4),
    ["the view statement with its three changes cut differs from 0106's", 'the view holds "completion_status"']);
  const p5 = mig + "\ngrant select on public.v_course_feedback_responses to authenticated;";
  eq("control: a planted grant of select on the view to authenticated is caught", feedbackProblems(p5),
    [`the view's grants read ${JSON.stringify([...VIEW_GRANTS_0106, "grant select on public.v_course_feedback_responses to authenticated"])}`]);
  const p6 = rev.replace("    from eligible e\n    where e.is_latest", "    from eligible e\n      where e.is_latest");
  eq("control: one line of the reverse's function body re-indented is caught", reverseFeedbackProblems(p6),
    ["the reverse's create function statement differs from 0106's"]);
  const fnRaw = rawFbStatements(rev)[0] ?? "";
  const p7 = fnRaw === "" ? rev : rev.replace(fnRaw + ";", "").replace(FB_VIEW_DROP + ";", () => fnRaw + ";\n" + FB_VIEW_DROP + ";");
  eq("control: the reverse with the function restore moved before the drop of the view is caught",
    reverseFeedbackProblems(p7), ["the order is not drop view, create view, create function"]);
  eq("control: the seven planted texts were found",
    [p1 !== mig, p2 !== mig, p3 !== mig, p4 !== mig, p5 !== mig, p6 !== rev, p7 !== rev], [true, true, true, true, true, true, true]);
}

/** (o): the statement that starts at the first match of `re` in a file; null without one. */
const rawStatementAt = (sql: string, re: RegExp) => {
  const a = sql.search(re);
  if (a < 0) return null;
  const st = statements(sql.slice(a))[0];
  if (st === undefined) return null;
  // a function's raw text runs to its body's closing "$$" (comments kept, so
  // a "--" in the body is seen); any other statement is read as statements()
  // reads it
  const head = sql.indexOf("as $$", a);
  if (/^create\s+or\s+replace\s+function\b/i.test(st) && head >= 0) {
    const close = sql.indexOf("$$", head + "as $$".length);
    return close < 0 ? null : sql.slice(a, close + 2);
  }
  return st;
};
const STATE_CREATE = /create\s+or\s+replace\s+function\s+public\.journey_enrollment_state\(/i;
const JVIEW_CREATE = /create\s+or\s+replace\s+view\s+public\.v_journey_progress\s/i;
const JMV_CREATE = /create\s+materialized\s+view\s+public\.mv_journey_enrollment_status\s/i;
const STATE_HAS = [
  "public.journey_credit_state(array[e.id])",
  "public.journey_attempt_satisfies(",
  "floor((cs.credited_days::float8 / cs.required_days::float8) * 100::float8 + 0.5::float8)",
  "greatest(0, pd.pending_days - 1)",
  "e.status = 'active' and dl.deadline_date is not null and dl.deadline_date < cal.today",
  "security invoker",
];
const STATE_NOT = ["instance_pass_required(", "count(*) from public.journey_day_progress", "auth.uid", "is_active"];
const MV_NOT = ["public.course_attempts", "completion_status", "success_status"];
const JOURNEY_GRANTS = {
  "public.journey_enrollment_state(uuid)": [
    "revoke all on function public.journey_enrollment_state(uuid) from public, anon, authenticated, service_role",
    "grant execute on function public.journey_enrollment_state(uuid) to service_role",
  ],
  "public.journey_day_funnel_svc(uuid, uuid)": [
    "revoke all on function public.journey_day_funnel_svc(uuid, uuid) from public, anon, authenticated, service_role",
    "grant execute on function public.journey_day_funnel_svc(uuid, uuid) to service_role",
  ],
};
const JOURNEY_DROPS = [
  "drop materialized view if exists public.mv_journey_enrollment_status",
  "drop materialized view if exists public.mv_journey_progress",
  "drop view if exists public.v_journey_progress",
  "drop function if exists public.journey_enrollment_state(uuid)",
  "drop function if exists public.journey_day_funnel_svc(uuid, uuid)",
];
const JOURNEY_NAMES = /\bpublic\.(journey_enrollment_state|v_journey_progress|mv_journey_progress|mv_journey_enrollment_status|journey_day_funnel_svc)\b/i;
const FUNNEL_0059 = /\bpublic\.journey_day_funnel\s*\(/i;

/** (o): where the migration's journey SQL leaves its one rule, or the 0059 funnel is touched. */
const journeyProblems = (sql: string) => {
  const out: string[] = [];
  const stmts = statements(sql);
  const st = rawStatementAt(sql, STATE_CREATE);
  if (st === null) out.push("no create statement of journey_enrollment_state");
  else {
    const body = collapse(st);
    for (const x of STATE_HAS) if (!body.includes(x)) out.push(`the state statement lacks "${x}"`);
    if (fnBody(st).includes("--")) out.push('the state body holds "--"');
    for (const x of STATE_NOT) if (body.includes(x)) out.push(`the state statement holds "${x}"`);
  }
  const vw = rawStatementAt(sql, JVIEW_CREATE);
  if (vw === null) out.push("no create statement of v_journey_progress");
  else {
    const s = collapse(vw);
    if (!s.includes("where e.status <> 'reset'")) out.push(`the view lacks "where e.status <> 'reset'"`);
    if (/\bcase\b/i.test(s)) out.push('the view holds "case"');
    if (s.includes("count(")) out.push('the view holds "count("');
  }
  const mv = rawStatementAt(sql, JMV_CREATE);
  if (mv === null) out.push("no create statement of mv_journey_enrollment_status");
  else {
    const s = collapse(mv);
    if (!s.includes("from public.mv_journey_progress jp")) out.push('the matview lacks "from public.mv_journey_progress jp"');
    if (s.includes("public.v_journey_progress")) out.push("the matview works the journeys out again");
    for (const x of MV_NOT) if (s.includes(x)) out.push(`the matview holds "${x}"`);
  }
  if (!stmts.some((x) => collapse(x) === "create materialized view public.mv_journey_progress as select * from public.v_journey_progress")) {
    out.push("mv_journey_progress is not the view as it is");
  }
  const touched = stmts.filter((s) => /^(create|drop|grant|revoke|comment)\b/i.test(s) && FUNNEL_0059.test(s)).map(short);
  for (const t of touched) out.push(`a statement names journey_day_funnel(uuid): ${t}`);
  for (const [sig, want] of Object.entries(JOURNEY_GRANTS)) {
    const got = stmts.filter((s) => /^(grant|revoke)\b/i.test(s) && collapse(s).includes(sig)).map(collapse);
    if (JSON.stringify(got) !== JSON.stringify(want)) out.push(`the grants on ${sig} read ${JSON.stringify(got)}`);
  }
  return out;
};

/** (o): where the reverse leaves the five drops' order or creates one of the five. */
const reverseJourneyProblems = (sql: string) => {
  const out: string[] = [];
  const stmts = statements(sql).map(collapse);
  const at = JOURNEY_DROPS.map((d) => stmts.indexOf(d));
  if (at.some((k) => k < 0)) out.push(`the reverse lacks a drop: ${JSON.stringify(JOURNEY_DROPS.filter((_, i) => at[i] < 0))}`);
  else if (at.some((k, i) => i > 0 && k <= at[i - 1])) out.push("the five drops are not in their order");
  const created = stmts.filter((s) => /^create\b/i.test(s) && JOURNEY_NAMES.test(s)).map(short);
  for (const c of created) out.push(`the reverse creates ${c}`);
  return out;
};

console.log("\n(o) the journey SQL keeps one rule");
{
  eq("the state function, the view and the matview keep their one rule, the funnel of 0059 is untouched, and the grants are the literal two lines",
    journeyProblems(mig), []);
  eq("the reverse drops the five in order and creates none of them", reverseJourneyProblems(rev), []);
  const p1 = mig.replace("     where en.id = p_enrollment_id\n", "     where en.id = p_enrollment_id\n       and jp.is_active\n");
  eq("control: a program activity test planted in the state body is caught", journeyProblems(p1),
    ['the state statement holds "is_active"']);
  const p2 = mig.replace("cross join lateral public.journey_enrollment_state(e.id) s\nwhere e.status <> 'reset';",
    "cross join lateral public.journey_enrollment_state(e.id) s;");
  eq("control: the view's where clause removed is caught", journeyProblems(p2),
    [`the view lacks "where e.status <> 'reset'"`]);
  const p3 = mig + "\ncreate or replace function public.journey_day_funnel(p_program_id uuid) returns void language sql as $$ select $$;";
  eq("control: a planted create of journey_day_funnel(uuid) is caught",
    journeyProblems(p3).map((p) => p.split(":")[0]), ["a statement names journey_day_funnel(uuid)"]);
  const p4 = rev.replace("drop view if exists public.v_journey_progress;\n", "")
    .replace("drop function if exists public.journey_enrollment_state(uuid);\n",
      "drop function if exists public.journey_enrollment_state(uuid);\ndrop view if exists public.v_journey_progress;\n");
  eq("control: the view dropped after the state function in the reverse is caught", reverseJourneyProblems(p4),
    ["the five drops are not in their order"]);
  eq("control: a status matview that works the journeys out again is caught",
    journeyProblems(mig.replace("from public.mv_journey_progress jp", "from public.v_journey_progress jp")).length, 2);
  eq("control: a filter on the journey rows is caught", journeyProblems(mig.replace("select * from public.v_journey_progress;",
    "select * from public.v_journey_progress where not finished;")), ["mv_journey_progress is not the view as it is"]);
  eq("control: the four planted texts were found", [p1 !== mig, p2 !== mig, p3 !== mig, p4 !== rev], [true, true, true, true]);
}

/** (p): the inputs of the eleven fixture rows of assert-0109.sql (11), as the twin takes them. */
type JourneyRow = {
  id: string; start: string; today: string; daysTotal: number; courseDays: number[]; credited: number[];
  sundays: boolean; mode: "calendar" | "progress"; failed: boolean; grant: boolean; deadlineDays: number | null;
};
const P_TODAY = "2026-06-01";
const F_TODAY = "2026-06-15";
const shiftDay = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const GV1 = { daysTotal: 5, courseDays: [1, 2, 4, 5], sundays: false, mode: "calendar" as const, deadlineDays: 3 };
const GV2 = { daysTotal: 5, courseDays: [1, 2, 4], sundays: true, mode: "progress" as const, deadlineDays: 3 };
const GV4 = { daysTotal: 5, courseDays: [1, 2, 3, 4, 5], sundays: true, mode: "calendar" as const, deadlineDays: 2 };
const JOURNEY_ROWS: JourneyRow[] = [
  { id: "710001", start: "2000-01-03", today: P_TODAY, ...GV1, credited: [1, 2], failed: true, grant: false },
  { id: "710002", start: "2000-01-03", today: P_TODAY, ...GV1, credited: [], failed: true, grant: true },
  { id: "710003", start: "2000-01-03", today: P_TODAY, ...GV1, credited: [], failed: false, grant: false },
  { id: "710004", start: "2999-01-01", today: P_TODAY, ...GV1, credited: [], failed: false, grant: false },
  { id: "710005", start: "2000-01-01", today: P_TODAY, ...GV2, credited: [1], failed: false, grant: false },
  { id: "710006", start: "2000-01-01", today: P_TODAY, ...GV2, credited: [1, 2, 4], failed: false, grant: false },
  { id: "710008", start: "2000-01-03", today: P_TODAY, daysTotal: 1, courseDays: [], credited: [], sundays: false,
    mode: "calendar", failed: false, grant: false, deadlineDays: null },
  ...[-2, -1, 0, 1].map((k, i) => ({
    id: `7100${9 + i < 10 ? "0" : ""}${9 + i}`, start: shiftDay(F_TODAY, k), today: F_TODAY, ...GV4, credited: [],
    failed: false, grant: false,
  })),
];
const yn = (b: boolean) => (b ? "t" : "f");
/** (p): the twin's fields of one row, rendered as assert-0109.sql (11) renders the view's. */
const twinLine = (r: JourneyRow) => {
  const s = computeJourneyState({
    startDate: r.start, today: r.today, creditedDays: r.credited, daysTotal: r.daysTotal, countSundays: r.sundays,
    unlockMode: r.mode, courseDays: r.courseDays, currentDayFailed: r.failed, unusedJourneyGrant: r.grant,
  });
  return `t=${s.daysTotal} r=${r.courseDays.length} c=${s.completedCount} a=${s.allowedDay} cur=${s.currentDay} `
    + `next=${s.nextDay ?? "-"} un=${yn(s.todayUnlocked)} open=${s.openableDay} pend=${s.pendingDays} `
    + `beh=${s.behindDays} rem=${s.daysRemaining} pct=${s.pct} fin=${yn(s.finished)} blk=${yn(s.blockedFailed)}`;
};
/** (p): the twin's deadline day of one row, as (11) renders it (days from today near today). */
const twinDeadline = (r: JourneyRow) => {
  if (r.deadlineDays === null) return "-";
  const dl = dateOfDay(r.start, r.deadlineDays, r.sundays);
  const k = Math.round((Date.parse(`${dl}T00:00:00Z`) - Date.parse(`${r.today}T00:00:00Z`)) / 86400000);
  return Math.abs(k) <= 30 ? `today${k >= 0 ? "+" : "-"}${Math.abs(k)}` : dl;
};
/** (p): the quoted literal of assert-0109.sql that renders one row of (11); null without one. */
const rowLiteral = (sql: string, id: string) => new RegExp(`'${id} [^']*'`).exec(sql)?.[0] ?? null;
/** (p): where the literals of assert-0109.sql leave the twin's answer for the rows given. */
const twinRowProblems = (sql: string, rows: JourneyRow[]) =>
  rows.flatMap((r) => {
    const lit = rowLiteral(sql, r.id);
    if (lit === null) return [`${r.id}: no literal`];
    const out: string[] = [];
    if (!lit.includes(` ${twinLine(r)} `)) out.push(`${r.id}: the literal ${lit} lacks the twin's ${twinLine(r)}`);
    if (!lit.includes(` dl=${twinDeadline(r)} `)) out.push(`${r.id}: the literal ${lit} lacks the twin's dl=${twinDeadline(r)}`);
    return out;
  });

console.log("\n(p) the journey rows the rehearsal pins are the TypeScript twin's");
{
  eq("eleven rows, each pinned by one literal of assert-0109.sql (11)",
    [JOURNEY_ROWS.length, JOURNEY_ROWS.every((r) => rowLiteral(ASSERT, r.id) !== null)], [11, true]);
  eq("computeJourneyState and dateOfDay give every pinned row's twin fields and deadline", twinRowProblems(ASSERT, JOURNEY_ROWS), []);
  const more = { ...JOURNEY_ROWS[0], credited: [1, 2, 4] };
  eq("control: one more credited day changes the line", twinRowProblems(ASSERT, [more]).length, 1);
}

/** (q): the body of a create function statement of a text, from "as $$" to its closing "$$"; null without one. */
const bodyAfter = (sql: string, head: string) => {
  const a = sql.indexOf(head);
  const h = a < 0 ? -1 : sql.indexOf("as $$", a);
  const close = h < 0 ? -1 : sql.indexOf("$$", h + "as $$".length);
  return close < 0 ? null : sql.slice(h + "as $$".length, close);
};
const ARM_FROM = "select e.organization_id, e.user_id,";
const ARM_TO = "and jp.deadline_days is not null";
/** (q): the journey arm of the migration's overdue count, from ARM_FROM to ARM_TO, collapsed; null without one. */
const migArm = (() => {
  const st = rawFnStatement(mig);
  const body = st === null ? null : collapse(fnBody(st));
  const a = body === null ? -1 : body.indexOf(ARM_FROM);
  const b = a < 0 || body === null ? -1 : body.indexOf(ARM_TO, a);
  return b < 0 || body === null ? null : body.slice(a, b + ARM_TO.length);
})();
/** (q): whether assert-0109.sql's pg_temp.arm_0109, with its enrolment id cut, holds the migration's arm. */
const armHeld = (sql: string) => {
  const body = bodyAfter(sql, "create function pg_temp.arm_0109(");
  return body !== null && migArm !== null && collapse(body).replace("e.id as enrollment_id, ", "").includes(migArm);
};

console.log("\n(q) the rehearsal's copy of the overdue count's journey arm is the migration's");
{
  eq("the migration's arm is read", migArm !== null && migArm.startsWith(ARM_FROM) && migArm.endsWith(ARM_TO), true);
  eq("assert-0109.sql's pg_temp.arm_0109, with its enrolment id cut, holds the migration's arm", armHeld(ASSERT), true);
  const a = ASSERT.indexOf("create function pg_temp.arm_0109(");
  const planted = a < 0 ? ASSERT : ASSERT.slice(0, a) + ASSERT.slice(a).replace("least((now()", () => "((now()");
  eq("control: least( removed from the copy is reported", [planted !== ASSERT, armHeld(planted)], [true, false]);
}

const OV_VIEW_CREATE = /create\s+or\s+replace\s+view\s+public\.v_product_enrollments\s/i;
const OV_DASH_CREATE = /create\s+materialized\s+view\s+public\.mv_product_dashboard\s/i;
const OV_AGG_CREATE = /create\s+materialized\s+view\s+public\.mv_product_dashboard_agg\s/i;
const OV_LEARNERS_CREATE = /create\s+or\s+replace\s+function\s+public\.overview_unique_learners\(/i;
const OV_SNAPSHOT_CREATE = /create\s+or\s+replace\s+function\s+public\.snapshot_product_metrics\(/i;
const OV_TABLE_CREATE = /create\s+table\s+if\s+not\s+exists\s+public\.product_metrics_daily\s/i;
const OV_VIEW_NOT = ["course_attempts", "completion_status", "success_status", "official_", "pass_required",
  "organization_members", "is_active"];
/** (r): the one membership test, in the view. */
const OV_MEMBER = "exists (select 1 from public.organization_members m where m.organization_id = x.organization_id "
  + "and m.user_id = x.user_id and m.status = 'active') as member_active";
/** (r): the same test, as the dashboard's journey arm holds it. */
const OV_JOURNEY_MEMBER = OV_MEMBER.replace(/ x\./g, " j.").replace(" as member_active", "");
const OV_COLUMNS = ["organization_id", "product_kind", "instance_id", "user_id", "enrollment_id", "status", "overdue", "behind",
  "due_at", "started_at", "completed_at", "member_active"];
/** (r): who the Overview counts: the one predicate of its two readers. */
const OV_COUNTED = "(d.member_active)";
const OV_COUNTS = ["count(*) filter (where d.is_counted) as enrolled",
  ...["not_started", "in_progress", "completed", "failed"].map((x) => `count(*) filter (where d.is_counted and d.status = '${x}') as ${x}`),
  "count(*) filter (where d.is_counted and d.overdue) as overdue", "count(*) filter (where d.is_counted and d.behind) as behind",
  "count(distinct d.user_id) filter (where d.is_counted) as unique_learners", "count(*) filter (where not d.member_active) as not_active"];
const OV_CLOCK = ["now(", "current_date", "current_timestamp", "clock_timestamp"];
/** (r) and (s): the only statements that insert into a public table, each with the tables it writes (the after-checks' DO block only names the text). */
const OV_INSERTS = ["snapshot_product_metrics > product_metrics_daily", "refresh_report_views_part > report_refresh_log",
  "refresh_gamification_views > report_refresh_log",
  "learning_path_complete_finished > learning_path_completions > completion_notices"];
const OV_CONFLICT = "on conflict (organization_id, snapshot_date, product_kind, instance_id) do nothing";
const OV_FUNCTIONS = ["public.overview_unique_learners(uuid)", "public.snapshot_product_metrics()",
  "public.product_metrics_daily_append_only()"];
const OV_RELATIONS = ["product_metrics_daily", "v_product_enrollments", "mv_product_dashboard", "mv_product_dashboard_agg"];
const OV_DROPS = [
  "drop function if exists public.snapshot_product_metrics()",
  "drop function if exists public.overview_unique_learners(uuid)",
  "drop materialized view if exists public.mv_product_dashboard_agg",
  "drop materialized view if exists public.mv_product_dashboard",
  "drop view if exists public.v_product_enrollments",
  "drop table if exists public.product_metrics_daily",
  "drop function if exists public.product_metrics_daily_append_only()",
];
const OV_LATER_DROPS = [
  "drop materialized view if exists public.mv_journey_enrollment_status",
  "drop materialized view if exists public.mv_journey_progress",
  "drop view if exists public.v_journey_progress",
  "drop view if exists public.v_individual_enrollment_status",
];
const OV_NAMES = /\bpublic\.(product_metrics_daily|v_product_enrollments|mv_product_dashboard|mv_product_dashboard_agg|overview_unique_learners|snapshot_product_metrics|product_metrics_daily_append_only)\b/i;
const OV_SECTION_FROM = "-- 9. The Overview objects";
const OV_SECTION_TO = "-- 10. The refresh functions";

/** (r): the relations a create statement names, the one it creates left out. */
const readsOf = (st: string, self: string) =>
  [...new Set([...st.matchAll(/\bpublic\.(\w+)/gi)].map((m) => m[1].toLowerCase()))].filter((x) => x !== self).sort();

/** (r): where the Overview objects of the migration leave counting the enrolments of active members, with no other rule of their own. */
const overviewProblems = (sql: string) => {
  const out: string[] = [];
  const stmts = statements(sql);
  const vw = rawStatementAt(sql, OV_VIEW_CREATE);
  if (vw === null) out.push("no create statement of v_product_enrollments");
  else {
    const parts = collapse(vw).split(OV_MEMBER);
    if (parts.length !== 2) out.push(`the view holds its membership test ${parts.length - 1} time(s)`);
    const s = parts.join("");
    const reads = readsOf(s, "v_product_enrollments");
    if (JSON.stringify(reads) !== JSON.stringify(["v_individual_enrollment_status", "v_journey_progress", "v_path_progress"])) {
      out.push(`the view reads ${JSON.stringify(reads)}`);
    }
    const unions = s.split(/\bunion all\b/i).length - 1;
    if (unions !== 2) out.push(`the view holds "union all" ${unions} time(s)`);
    if (/\bjoin\b/i.test(s)) out.push('the view holds "join"');
    if (/\bwhere\b/i.test(s)) out.push('the view holds "where"');
    for (const x of OV_VIEW_NOT) if (s.includes(x)) out.push(`the view holds "${x}"`);
  }
  const dash = rawStatementAt(sql, OV_DASH_CREATE);
  if (dash === null) out.push("no create statement of mv_product_dashboard");
  else {
    // the two first arms are the view's own; the third is the view's text over the kept journey rows
    const arm = /union all (select j\..*?) from public\.v_journey_progress j\b/.exec(collapse(vw ?? ""))?.[1] ?? "none";
    const want = `create materialized view public.mv_product_dashboard as select ${OV_COLUMNS.map((c) => `e.${c}`).join(", ")}, now() as refreshed_at `
      + `from public.v_product_enrollments e where e.product_kind <> 'journey' union all ${arm}, ${OV_JOURNEY_MEMBER}, now() from public.mv_journey_progress j`;
    if (collapse(dash).replace(/;$/, "") !== want) out.push("the dashboard is not the view with its journeys read from mv_journey_progress");
  }
  const agg = rawStatementAt(sql, OV_AGG_CREATE);
  if (agg === null) out.push("no create statement of mv_product_dashboard_agg");
  else {
    const s = collapse(agg);
    const reads = readsOf(s, "mv_product_dashboard_agg");
    if (JSON.stringify(reads) !== JSON.stringify(["mv_product_dashboard", "organizations"])) {
      out.push(`the aggregate reads ${JSON.stringify(reads)}`);
    }
    if (!s.includes("count(distinct d.user_id)")) out.push('the aggregate lacks "count(distinct d.user_id)"');
    if (s.includes("sum(")) out.push('the aggregate holds "sum("');
    const by = /\(select d\.\*, (\(.*?\)) as is_counted from public\.mv_product_dashboard d\) d /.exec(s)?.[1];
    if (by !== OV_COUNTED) out.push(`the aggregate counts by ${by}`);
    const counts = (/ as instance_id, (count\(.*?) from \(select d\.\*/.exec(s)?.[1] ?? "").split(/, (?=count\()/);
    if (JSON.stringify(counts) !== JSON.stringify(OV_COUNTS)) out.push(`the aggregate's counts read ${JSON.stringify(counts)}`);
  }
  const ul = rawStatementAt(sql, OV_LEARNERS_CREATE);
  if (ul === null) out.push("no create statement of overview_unique_learners");
  else {
    const s = collapse(ul);
    for (const x of ["count(distinct", "where d.organization_id = p_org", " stable "]) {
      if (!s.includes(x)) out.push(`overview_unique_learners lacks "${x.trim()}"`);
    }
    const by = /where d\.organization_id = p_org(?: and (\(.*?\)))?;/.exec(s)?.[1];
    if (by !== OV_COUNTED) out.push(`overview_unique_learners counts by ${by}`);
    if (s.includes("security definer")) out.push('overview_unique_learners holds "security definer"');
    if (s.includes("sum(")) out.push('overview_unique_learners holds "sum("');
    if (fnBody(ul).includes("--")) out.push('the body of overview_unique_learners holds "--"');
  }
  const sn = rawStatementAt(sql, OV_SNAPSHOT_CREATE);
  if (sn === null) out.push("no create statement of snapshot_product_metrics");
  else {
    const s = collapse(sn);
    for (const x of [" security definer ", "set search_path = pg_catalog, public", OV_CONFLICT, "join public.organizations o"]) {
      if (!s.includes(x)) out.push(`the snapshot lacks "${x.trim()}"`);
    }
    for (const x of [...OV_CLOCK, "do update"]) if (s.includes(x)) out.push(`the snapshot holds "${x}"`);
    if (fnBody(sn).includes("--")) out.push('the body of snapshot_product_metrics holds "--"');
  }
  const inserts = stmts.filter((s) => /\binsert\s+into\s+public\./i.test(s) && !/^do\b/i.test(s))
    .map((s) => [/\bfunction\s+public\.(\w+)/i.exec(s)?.[1] ?? short(s), ...[...s.matchAll(/\binsert\s+into\s+public\.(\w+)/gi)].map((m) => m[1])].join(" > "));
  if (JSON.stringify(inserts) !== JSON.stringify(OV_INSERTS)) out.push(`the statements inserting into public read ${JSON.stringify(inserts)}`);
  const tb = rawStatementAt(sql, OV_TABLE_CREATE);
  if (tb === null) out.push("no create statement of product_metrics_daily");
  else {
    const s = collapse(tb);
    if (/\bgenerated\b/i.test(s)) out.push('the table holds "generated"');
    if (!s.includes("organization_id uuid not null references public.organizations(id) on delete cascade")) {
      out.push("organization_id does not cascade on delete");
    }
    if (!s.includes("check (not_started + in_progress + completed + failed = enrolled)")) out.push("the table lacks its split check");
  }
  const triggers = stmts.filter((s) => /^create\s+trigger\b/i.test(s) && /\bon\s+public\.product_metrics_daily\b/i.test(s)).map(collapse);
  const TRIGGER = "create trigger product_metrics_daily_no_mutation before update or delete on public.product_metrics_daily "
    + "for each row execute function public.product_metrics_daily_append_only()";
  if (JSON.stringify(triggers) !== JSON.stringify([TRIGGER])) out.push(`the table's triggers read ${JSON.stringify(triggers)}`);
  const grantsOn = (re: RegExp) => stmts.filter((s) => /^(grant|revoke)\b/i.test(s) && re.test(s)).map(collapse);
  for (const f of OV_FUNCTIONS) {
    const got = grantsOn(new RegExp(f.replace(/[.()]/g, (c) => `\\${c}`), "i"));
    const want = [`revoke all on function ${f} from public, anon, authenticated, service_role`,
      `grant execute on function ${f} to service_role`];
    if (JSON.stringify(got) !== JSON.stringify(want)) out.push(`the grants on ${f} read ${JSON.stringify(got)}`);
  }
  for (const r of OV_RELATIONS) {
    const got = grantsOn(new RegExp(`\\bpublic\\.${r}\\b(?!\\()`, "i"));
    const want = [`revoke all on public.${r} from public, anon, authenticated, service_role`,
      `grant select on public.${r} to service_role`];
    if (JSON.stringify(got) !== JSON.stringify(want)) out.push(`the grants on public.${r} read ${JSON.stringify(got)}`);
  }
  const a = sql.indexOf(OV_SECTION_FROM);
  const b = a < 0 ? -1 : sql.indexOf(OV_SECTION_TO, a);
  if (b < 0) out.push("the section of the Overview objects is not found");
  else {
    for (const raw of statements(sql.slice(a, b))) {
      const st = collapse(raw).replace(OV_MEMBER, "").replace(OV_JOURNEY_MEMBER, "");
      for (const x of ["organization_members", "auth.uid"]) if (st.includes(x)) out.push(`a statement of the section holds "${x}": ${short(st)}`);
    }
  }
  return out;
};

/** (r): where the reverse leaves the seven drops' order or creates one of the seven. */
const reverseOverviewProblems = (sql: string) => {
  const out: string[] = [];
  const stmts = statements(sql).map(collapse);
  const at = OV_DROPS.map((d) => stmts.indexOf(d));
  const later = OV_LATER_DROPS.map((d) => stmts.indexOf(d));
  if (at.some((k) => k < 0)) out.push(`the reverse lacks a drop: ${JSON.stringify(OV_DROPS.filter((_, i) => at[i] < 0))}`);
  else if (at.some((k, i) => i > 0 && k <= at[i - 1])) out.push("the seven drops are not in their order");
  if (later.some((k) => k < 0)) out.push(`the reverse lacks a later drop: ${JSON.stringify(OV_LATER_DROPS.filter((_, i) => later[i] < 0))}`);
  else if (at.some((k) => k >= Math.min(...later))) out.push("a drop of the seven comes after a later drop");
  const created = stmts.filter((s) => /^create\b/i.test(s) && OV_NAMES.test(s)).map(short);
  for (const c of created) out.push(`the reverse creates ${c}`);
  return out;
};

console.log("\n(r) the Overview objects count the enrolments of active members, with no other rule of their own");
{
  eq("the view, the two matviews, the two functions and the table keep their form, and the grants are the literal two lines",
    overviewProblems(mig), []);
  eq("the reverse drops the seven in order, before the journey and Individual drops, and creates none of them",
    reverseOverviewProblems(rev), []);
  const p1 = mig.replace("  coalesce(c.unique_learners, 0)::bigint as unique_learners,",
    "  coalesce(sum(c.unique_learners) over (partition by c.organization_id), 0)::bigint as unique_learners,");
  eq("control: sum(unique_learners) planted in the aggregate is caught", overviewProblems(p1), ['the aggregate holds "sum("']);
  const p2 = mig.replace("(a.refreshed_at at time zone 'UTC')::date, a.product_kind", "(now() at time zone 'UTC')::date, a.product_kind");
  eq("control: now() planted in the snapshot is caught", overviewProblems(p2), ['the snapshot holds "now("']);
  eq("control: another behind test in the dashboard's journey arm is caught", overviewProblems(mig.replace(
    /(j\.behind_days) > 0(\),\n  j\.deadline_at)/, (_m, a: string, b: string) => `${a} > 1${b}`)).length, 1);
  eq("control: a dashboard that works the journeys out again is caught", overviewProblems(mig.replace(
    "from public.v_product_enrollments e\nwhere e.product_kind <> 'journey'", "from public.v_product_enrollments e\nwhere true")).length, 1);
  const p3 = mig.replace("from public.v_journey_progress j\n) x;",
    () => "from public.v_journey_progress j\n  join public.organization_members m on m.user_id = j.user_id\n) x;");
  eq("control: a membership join planted in the view is caught", overviewProblems(p3), [
    `the view reads ${JSON.stringify(["organization_members", "v_individual_enrollment_status", "v_journey_progress", "v_path_progress"])}`,
    'the view holds "join"', 'the view holds "organization_members"',
    'a statement of the section holds "organization_members": '
      + short("create or replace view public.v_product_enrollments with (security_invoker = on) as select s.organization_id,"),
  ]);
  const without = (from: string, to: string) => {
    const p = mig.replace(from, () => to);
    if (p === mig) throw new Error(`the planted text was not found: ${from}`);
    return overviewProblems(p);
  };
  eq("control: the predicate changed in the aggregate alone is caught",
    without("(d.member_active) as is_counted", "(true) as is_counted"), ["the aggregate counts by (true)"]);
  eq("control: the predicate cut from overview_unique_learners alone is caught",
    without("\n     and (d.member_active);", ";"), ["overview_unique_learners counts by undefined"]);
  eq("control: a count of the aggregate outside the predicate is caught",
    without("filter (where d.is_counted and d.overdue)", "filter (where d.overdue)").length, 1);
  eq("control: a membership test of any status in the view is caught",
    without("and m.status = 'active') as member_active", ") as member_active").includes("the view holds its membership test 0 time(s)"), true);
  const p4 = mig + "\ngrant select on public.product_metrics_daily to authenticated;";
  eq("control: a grant to authenticated planted on the table is caught", overviewProblems(p4), [
    `the grants on public.product_metrics_daily read ${JSON.stringify([
      "revoke all on public.product_metrics_daily from public, anon, authenticated, service_role",
      "grant select on public.product_metrics_daily to service_role",
      "grant select on public.product_metrics_daily to authenticated",
    ])}`,
  ]);
  const p5 = rev.replace("drop view if exists public.v_product_enrollments;\n", "")
    .replace("drop view if exists public.v_journey_progress;\n",
      "drop view if exists public.v_journey_progress;\ndrop view if exists public.v_product_enrollments;\n");
  eq("control: the view's drop moved after v_journey_progress in the reverse is caught", reverseOverviewProblems(p5),
    ["the seven drops are not in their order", "a drop of the seven comes after a later drop"]);
  eq("control: the five planted texts were found", [p1 !== mig, p2 !== mig, p3 !== mig, p4 !== mig, p5 !== rev],
    [true, true, true, true, true]);
}

const RF_CREATE = {
  part: /create\s+or\s+replace\s+function\s+public\.refresh_report_views_part\(/i,
  report: /create\s+or\s+replace\s+function\s+public\.refresh_report_views\(/i,
  gamification: /create\s+or\s+replace\s+function\s+public\.refresh_gamification_views\(/i,
};
/** The nightly matviews, by part. Part 4 holds every rule that links two of them, in this order, the snapshot after it. */
const RF_PARTS = [
  ["mv_course_enrollment_status", "mv_course_performance"],
  ["mv_path_enrollment_status", "mv_path_performance"],
  ["mv_course_interaction_breakdown", "mv_course_interaction_top_wrong", "mv_product_leaderboard"],
  ["mv_journey_progress", "mv_journey_enrollment_status", "mv_product_dashboard", "mv_product_dashboard_agg"],
];
const RF_QUARTER_HOUR = ["mv_leaderboard", "mv_learner_metrics"];
const RF_NAMES = { part: "refresh_report_views_part", report: "refresh_report_views", gamification: "refresh_gamification_views" };
const RF_ARGS = { part: "integer", report: "", gamification: "" };
const RF_KINDS = ["part", "report", "gamification"] as const;
const RF_CALLS = "for p in 1 .. 4 loop result := result || public.refresh_report_views_part(p); end loop;";
const quoted = (s: string) => [...s.matchAll(/'(\w+)'/g)].map((m) => m[1]);
/** (s): the parts a body of the part function holds, as [number, its matviews]. */
const partsOf = (s: string) => {
  const list = /views := case p_part (.*?) end;/.exec(s)?.[1] ?? "";
  return [...list.matchAll(/when (\d+) then array\[([^\]]*)\]/g)].map((m) => [Number(m[1]), quoted(m[2])] as const);
};
/** (s): what is wrong with the parts: a matview in none or in two, a number that is not 1 to 4, or another place than RF_PARTS gives. */
const partProblems = (s: string) => {
  const parts = partsOf(s);
  const out: string[] = [];
  if (parts.map((p) => p[0]).join() !== "1,2,3,4") out.push(`the parts are ${parts.map((p) => p[0]).join()}`);
  for (const v of RF_PARTS.flat()) {
    const at = parts.flatMap(([n, list]) => list.filter((x) => x === v).map(() => n));
    if (at.length !== 1) out.push(`${v} is in ${at.length} part(s)`);
  }
  if (!out.length && JSON.stringify(parts.map((p) => p[1])) !== JSON.stringify(RF_PARTS)) out.push(`the parts hold ${JSON.stringify(parts.map((p) => p[1]))}`);
  return out;
};
const RF_SWEEP = "sweep := public.sweep_completion_side_effects_timed(200, 1500);";
const RF_SNAPSHOT = "rowcount := public.snapshot_product_metrics();";
/** The one form in which an error is kept: its code and its message up to the first double quote. */
const RF_ERROR = "sqlstate || ' ' || left(btrim(split_part(sqlerrm, '\"', 1)), 120)";
const RF_CATCH = `exception when others then err := ${RF_ERROR}; end;`;
const RF_GUARD = "if (select count(*) from jsonb_array_elements(result) e where e ->> 'view' in "
  + "('mv_product_dashboard', 'mv_product_dashboard_agg') and e ->> 'error' is null) = 2 then begin " + RF_SNAPSHOT + " " + RF_CATCH
  + " else err := 'not run: mv_product_dashboard or mv_product_dashboard_agg did not refresh'; end if;";
/** The two readers of the journey rows are not run when those rows did not refresh. */
const RF_JOURNEYS = "if journeys_failed and view_name in ('mv_journey_enrollment_status', 'mv_product_dashboard') then "
  + "err := 'not run: mv_journey_progress did not refresh'; else begin execute format('refresh materialized view concurrently public.%I', view_name); "
  + "execute format('select count(*) from public.%I', view_name) into rowcount; "
  + `exception when others then err := ${RF_ERROR}; journeys_failed := journeys_failed or view_name = 'mv_journey_progress'; end; end if;`;
const RF_SNAPSHOT_ENTRY = "result := result || jsonb_build_object( 'view', 'product_metrics_snapshot', 'ms', ms, 'rows', rowcount, 'error', err );";
/** The snapshot stands in part 4 whole: its guard, its call and its entry. */
const RF_PART4 = `if p_part = 4 then t0 := clock_timestamp(); err := null; rowcount := null; ${RF_GUARD} `
  + `ms := round(extract(epoch from (clock_timestamp() - t0)) * 1000, 3); ${RF_SNAPSHOT_ENTRY} end if;`;
const RF_LOG = "begin insert into public.report_refresh_log (view_name, duration_ms, rows, error) "
  + "select e ->> 'view', (e ->> 'ms')::numeric, (e ->> 'rows')::bigint, e ->> 'error' from jsonb_array_elements(result) e; "
  + "exception when others then result := result || jsonb_build_object( 'view', 'report_refresh_log',";
const RF_NOT = ["extract(milliseconds", "pg_exception_detail", "delete from", "update public.", "sweep_completion_side_effects("];

/** One statement's text without its line comments, whitespace collapsed (no string literal of these bodies holds "--"). */
const uncommented = (s: string) => collapse(s.replace(/--[^\n]*/g, ""));

/** (s): where the migration's three refresh functions leave their form. */
const refreshProblems = (sql: string) => {
  const out: string[] = [];
  const stmts = statements(sql).map(collapse);
  for (const kind of RF_KINDS) {
    const name = RF_NAMES[kind];
    const st = rawStatementAt(sql, RF_CREATE[kind]);
    if (st === null) { out.push(`no create statement of ${name}`); continue; }
    const s = uncommented(st);
    for (const x of ["returns jsonb", "language plpgsql", "security definer", "set search_path = pg_catalog, public"]) {
      if (!s.includes(x)) out.push(`${name} lacks "${x}"`);
    }
    const bare = s.split(RF_ERROR).join("").toLowerCase().split("sqlerrm").length - 1;
    if (bare) out.push(`${name} keeps ${bare} error message(s) as Postgres wrote them`);
    for (const x of RF_NOT) if (s.toLowerCase().includes(x)) out.push(`${name} holds "${x}"`);
    const once = (what: string, text: string) => {
      const n = s.split(text).length - 1;
      if (n !== 1) out.push(`${name}: ${what} ${n} time(s)`);
      return s.indexOf(text);
    };
    const order: number[] = [];
    if (kind === "part") {
      if (s.includes("sweep")) out.push(`${name} runs the sweep`);
      out.push(...partProblems(s).map((x) => `${name}: ${x}`));
      once("the test of the journey rows", RF_JOURNEYS);
      once("the guarded snapshot in its own block", RF_GUARD);
      order.push(once("the refusal of any other number", "if views is null then raise exception"), once("the loop", "foreach view_name in array views loop"),
        once("the loop's end", "end loop;"), once("the snapshot in part 4 only", RF_PART4), once("the log insert in its own block", RF_LOG));
      if (!s.includes("using errcode = '22023'")) out.push(`${name} does not refuse with 22023`);
      if (s.split("snapshot_product_metrics").length !== 2) out.push(`${name} names the snapshot more than once`);
    } else {
      order.push(once("the timed sweep", RF_SWEEP));
      if (kind === "report") {
        order.push(once("the four calls, in order", RF_CALLS));
        if (/\bmv_\w+|refresh materialized view|snapshot|report_refresh_log/i.test(s)) out.push(`${name} names a matview, the snapshot or the run log`);
      } else {
        const list = quoted(/foreach view_name in array array\[([^\]]*)\]/.exec(s)?.[1] ?? "");
        if (JSON.stringify(list) !== JSON.stringify(RF_QUARTER_HOUR)) out.push(`${name} refreshes ${JSON.stringify(list)}`);
        order.push(once("the loop", "foreach view_name in array array["), once("the loop's end", "end loop;"), once("the log insert in its own block", RF_LOG));
        if (/snapshot|mv_product/.test(s)) out.push(`${name} names the snapshot or an Overview matview`);
      }
      order.push(once("the sweep's entry", "'view', 'completion_sweep'"));
    }
    if (order.some((k, i) => i > 0 && k <= order[i - 1])) out.push(`${name}: its steps are out of order`);
    const grants = stmts.filter((x) => /^(grant|revoke)\b/i.test(x) && x.includes(`public.${name}(`));
    const want = [`revoke execute on function public.${name}(${RF_ARGS[kind]}) from public, anon, authenticated`,
      `grant execute on function public.${name}(${RF_ARGS[kind]}) to service_role`];
    if (JSON.stringify(grants) !== JSON.stringify(want)) out.push(`the grants on ${name} read ${JSON.stringify(grants)}`);
  }
  return out;
};

/** (s): 0112's text from its first refresh function to the last grant of its second. */
const REFRESH_0112 = (() => {
  const sql = read("supabase/migrations/0112_sweep_time_box.sql");
  const end = "grant execute on function public.refresh_gamification_views() to service_role;";
  const a = sql.search(RF_CREATE.report);
  const b = sql.indexOf(end, a);
  return a < 0 || b < 0 ? "" : sql.slice(a, b + end.length);
})();

/** (s): where the reverse leaves 0112's refresh functions. */
const reverseRefreshProblems = (sql: string) => {
  const out: string[] = [];
  const at = sql.indexOf(REFRESH_0112);
  if (at < 0) out.push("the reverse does not hold 0112's two refresh functions unchanged");
  const n = sql.split(/create\s+or\s+replace\s+function\s+public\.refresh_/i).length - 1;
  if (n !== 2) out.push(`the reverse creates ${n} refresh function(s), not 2`);
  if (at >= 0 && at > sql.indexOf(OV_DROPS[0])) out.push("the reverse restores the refresh functions after its drops");
  return out;
};

console.log("\n(s) the three refresh functions");
{
  eq("the three functions keep their parts or lists, their order, their blocks and their grants", refreshProblems(mig), []);
  eq("0112's text of both functions was found", [REFRESH_0112.length > 3000, RF_CREATE.gamification.test(REFRESH_0112)], [true, true]);
  eq("the reverse restores 0112's two functions, comments and grants unchanged, before its drops", reverseRefreshProblems(rev), []);
  const plant = (sql: string, from: string, to: string) => {
    const p = sql.replace(from, () => to);
    if (p === sql) throw new Error(`the planted text was not found: ${from}`);
    return p;
  };
  const swapped = plant(mig, "'mv_product_dashboard', 'mv_product_dashboard_agg']\n", "'mv_product_dashboard_agg', 'mv_product_dashboard']\n");
  eq("control: the aggregate before the dashboard is caught", refreshProblems(swapped).length, 1);
  const PART3 = "'mv_course_interaction_top_wrong', 'mv_product_leaderboard']";
  eq("control: a matview in no part is caught", refreshProblems(plant(mig, PART3, "'mv_course_interaction_top_wrong']")),
    ["refresh_report_views_part: mv_product_leaderboard is in 0 part(s)"]);
  eq("control: a matview in two parts is caught",
    refreshProblems(plant(mig, "array['mv_path_enrollment_status', 'mv_path_performance']", "array['mv_path_enrollment_status', 'mv_path_performance', 'mv_product_leaderboard']")),
    ["refresh_report_views_part: mv_product_leaderboard is in 2 part(s)"]);
  const moved = plant(plant(mig, PART3, "'mv_course_interaction_top_wrong', 'mv_product_leaderboard', 'mv_product_dashboard']"),
    "'mv_journey_enrollment_status', 'mv_product_dashboard', 'mv_product_dashboard_agg']", "'mv_journey_enrollment_status', 'mv_product_dashboard_agg']");
  eq("control: the dashboard moved to part 3 is caught", refreshProblems(moved).map((x) => x.slice(0, 46)), ["refresh_report_views_part: the parts hold [[\"m"]);
  eq("control: the snapshot outside part 4 is caught", refreshProblems(plant(mig, "  if p_part = 4 then\n", "  if p_part >= 3 then\n")).includes(
    "refresh_report_views_part: the snapshot in part 4 only 0 time(s)"), true);
  eq("control: a part function that takes any number is caught", refreshProblems(plant(mig, "  if views is null then\n", "  if false then\n")).length > 0, true);
  eq("control: a single call that leaves a part out is caught", refreshProblems(plant(mig, "  for p in 1 .. 4 loop\n    result", "  for p in 1 .. 3 loop\n    result")),
    ["refresh_report_views: the four calls, in order 0 time(s)", "refresh_report_views: its steps are out of order"]);
  eq("control: a single call that refreshes a matview itself is caught", refreshProblems(plant(mig, "  -- the four parts, in order",
    "  refresh materialized view concurrently public.mv_course_performance;\n  -- the four parts, in order")), ["refresh_report_views names a matview, the snapshot or the run log"]);
  const passed = plant(mig, "    if journeys_failed and view_name in", "    if false and view_name in");
  eq("control: old journeys passed off as new are caught", refreshProblems(passed), ["refresh_report_views_part: the test of the journey rows 0 time(s)"]);
  const noGuard = plant(mig, "and e ->> 'error' is null) = 2 then", ") > 0 then");
  eq("control: the snapshot run after a failed refresh is caught", refreshProblems(noGuard).includes(
    "refresh_report_views_part: the guarded snapshot in its own block 0 time(s)"), true);
  const noBlock = plant(mig, `      begin\n        ${RF_SNAPSHOT}\n      exception when others then\n        err := ${RF_ERROR};\n      end;`, `      ${RF_SNAPSHOT}`);
  eq("control: the snapshot outside a block of its own is caught", refreshProblems(noBlock).includes(
    "refresh_report_views_part: the guarded snapshot in its own block 0 time(s)"), true);
  const unboxed = plant(mig, RF_SWEEP, "sweep := public.sweep_completion_side_effects(200);");
  eq("control: the unboxed sweep is caught", refreshProblems(unboxed).includes('refresh_report_views holds "sweep_completion_side_effects("'), true);
  const noLog = plant(mig, "    insert into public.report_refresh_log (view_name, duration_ms, rows, error)\n", "    perform 1;\n");
  eq("control: a missing log insert is caught", refreshProblems(noLog).includes(
    "refresh_report_views_part: the log insert in its own block 0 time(s)"), true);
  const field = plant(mig, "ms := round(extract(epoch from (clock_timestamp() - t0)) * 1000, 3);", "ms := extract(milliseconds from (clock_timestamp() - t0));");
  eq("control: the seconds field read as a duration is caught", refreshProblems(field).includes('refresh_report_views_part holds "extract(milliseconds"'), true);
  const bareError = plant(mig, `    sweep_err := ${RF_ERROR};`, "    sweep_err := sqlerrm;");
  eq("control: a message kept whole is caught", refreshProblems(bareError), ["refresh_report_views keeps 1 error message(s) as Postgres wrote them"]);
  const detail = plant(mig, `        err := ${RF_ERROR};\n        journeys_failed`, "        get stacked diagnostics err = pg_exception_detail;\n        journeys_failed");
  eq("control: an error's detail is caught", refreshProblems(detail).includes('refresh_report_views_part holds "pg_exception_detail"'), true);
  const removes = plant(mig, "  -- the sweep's entry, last\n", "  delete from public.learning_path_completions;\n");
  eq("control: a delete in the body is caught", refreshProblems(removes), ['refresh_report_views holds "delete from"']);
  const open = mig + "\ngrant execute on function public.refresh_report_views() to authenticated;";
  eq("control: a grant to authenticated is caught", refreshProblems(open).length, 1);
  const revChanged = plant(rev, "extract(milliseconds from (clock_timestamp() - t0))", "extract(epoch from (clock_timestamp() - t0))");
  eq("control: a changed 0112 body in the reverse is caught", reverseRefreshProblems(revChanged),
    ["the reverse does not hold 0112's two refresh functions unchanged"]);
}

const FN_DONE = "public.learning_path_complete_finished(uuid)";
const FN_DONE_CREATE = /create\s+or\s+replace\s+function\s+public\.learning_path_complete_finished\(/i;
/** (t): the writer's steps expression, from 0107's record_learning_activity, whitespace collapsed. */
const WRITER = collapse(read("supabase/migrations/0107_learning_contexts.sql"));
const STEPS_EXPR = (() => {
  const a = WRITER.indexOf("coalesce(jsonb_agg(jsonb_build_object('step_number', st.step_number,");
  const end = "order by st.step_number, st.course_id), '[]'::jsonb)";
  const b = WRITER.indexOf(end, a);
  return a < 0 || b < 0 ? "" : WRITER.slice(a, b + end.length);
})();
/** (t): the path score, as v_path_progress of 0107 makes it of the same rows. */
const SCORE_EXPR = "avg(st.latest_score) filter (where st.latest_score is not null) as path_score";
const DONE_HOLDS = [
  "insert into public.learning_path_completions (organization_id, path_id, user_id, path_score, steps)",
  "on conflict (path_id, user_id) do nothing",
  "(organization_id, user_id, product_kind, instance_id, attempt_id, event_type, origin)",
  "on conflict (user_id, product_kind, instance_id) do nothing",
];
const DONE_ASKS = ["from public.v_path_step_status st where st.path_id = p_path_id and not exists (select 1 from public.learning_path_completions lc where lc.path_id = st.path_id and lc.user_id = st.user_id)",
  "having count(*) filter (where st.done) = count(*)", SCORE_EXPR,
  `'path', i.path_id, null, 'path_completion', 'learner' from ins i where exists (select 1 from public.organization_members om `
  + "where om.organization_id = i.organization_id and om.user_id = i.user_id and om.status = 'active') on conflict"];
const DONE_NOT = /\b(course_attempts|status|passed_by_rule|passed_ever|pass_required|completion_status|success_status|now\(|clock_timestamp|update|delete)\b/;

/** (t): where the path completion leaves its form. */
const completeProblems = (sql: string) => {
  const out: string[] = [];
  const st = rawStatementAt(sql, FN_DONE_CREATE);
  if (st === null) return ["no create statement of the function"];
  const s = collapse(st);
  const body = collapse(fnBody(st));
  for (const x of [" security definer ", "set search_path = pg_catalog, public", " language sql ", " volatile "]) {
    if (!s.includes(x)) out.push(`the function lacks "${x.trim()}"`);
  }
  for (const x of [...DONE_HOLDS, ...DONE_ASKS, STEPS_EXPR]) if (!body.includes(x)) out.push(`the body lacks "${x.slice(0, 60)}"`);
  const views = [...new Set([...body.matchAll(/\b(?:from|join) public\.(\w+)/g)].map((m) => m[1]))].sort();
  if (JSON.stringify(views) !== JSON.stringify(["learning_path_completions", "organization_members", "v_path_step_status"])) out.push(`the body reads ${JSON.stringify(views)}`);
  const hit = DONE_NOT.exec(body.replace("and om.status = 'active')", ""));
  if (hit) out.push(`the body holds "${hit[1]}"`);
  if (fnBody(st).includes("--")) out.push('the body holds "--"');
  const grants = statements(sql).filter((x) => /^(grant|revoke)\b/i.test(x) && x.includes(FN_DONE)).map(collapse);
  if (JSON.stringify(grants) !== JSON.stringify([`revoke all on function ${FN_DONE} from public, anon, authenticated, service_role`,
    `grant execute on function ${FN_DONE} to service_role`])) out.push(`the grants read ${JSON.stringify(grants)}`);
  const calls = statements(sql).filter((x) => /learning_path_complete_finished/.test(x) && !/^(do|create|comment|grant|revoke)\b/i.test(x));
  if (calls.length) out.push(`called by ${short(calls[0])}`);
  return out;
};

console.log("\n(t) a path whose last open step was removed");
{
  eq("the writer's steps expression was found in 0107", STEPS_EXPR.length > 150, true);
  eq("the writer holds the same column lists and conflict targets", DONE_HOLDS.filter((x) => !WRITER.includes(x)), []);
  eq("v_path_progress makes the score and the count of done steps of the same rows",
    [SCORE_EXPR, "(count(*) filter (where st.done))::integer as steps_done", "(count(*))::integer as steps_total"].filter((x) => !WRITER.includes(x)), []);
  eq("the function keeps its form, its reads and its grants", completeProblems(mig), []);
  const drops = statements(rev).map(collapse).filter((s) => /learning_path_complete_finished/.test(s) && !/^do\b/i.test(s));
  eq("the reverse drops it once and nothing else", drops, [`drop function if exists ${FN_DONE}`]);
  const plant = (from: string, to: string) => {
    const p = mig.replace(from, () => to);
    if (p === mig) throw new Error(`the planted text was not found: ${from}`);
    return p;
  };
  eq("control: one done step taken for all is caught", completeProblems(plant("filter (where st.done) = count(*)", "filter (where st.done) > 0")).length, 1);
  eq("control: done read from the rule in force is caught", completeProblems(plant("filter (where st.done) = count(*)", "filter (where st.passed_by_rule) = count(*)")).length, 2);
  eq("control: another order of the steps is caught", completeProblems(plant("'score', st.latest_score)\n                              order by st.step_number, st.course_id",
    "'score', st.latest_score)\n                              order by st.course_id")).length, 1);
  eq("control: a grant to authenticated is caught", completeProblems(`${mig}\ngrant execute on function ${FN_DONE} to authenticated;`).length, 1);
}

/** (u): the keys of the lateral reads, inside the subquery. */
const LATERAL = "cross join lateral ( select v.official_attempt_id, v.official_status from public.v_context_attempt_summary v "
  + "where v.course_id = od.course_id and v.user_id = e.user_id and v.context_key = od.context_key offset 0 ) s";
const lateralProblems = (sql: string) => {
  const st = rawStatementAt(sql, /create\s+or\s+replace\s+function\s+public\.journey_enrollment_state\(/i);
  if (st === null) return ["no create statement of the function"];
  return collapse(fnBody(st)).includes(LATERAL) ? [] : ["the open day's result is not read through the lateral subquery"];
};
/** (u): a view that reads a summary for one learner: the lateral join, whole, and no other read of that summary. */
const VIEW_LATERALS: Record<string, { summary: string; join: string }> = {
  v_individual_enrollment_status: {
    summary: "v_course_attempt_summary",
    join: "left join lateral ( select v.official_status, v.official_score, v.official_attempt_id, v.live_attempt_count from public.v_course_attempt_summary v "
      + "where v.course_id = e.course_id and v.user_id = e.user_id offset 0 ) s on true",
  },
  v_path_step_status: {
    summary: "v_context_attempt_summary",
    join: "left join lateral ( select v.official_status, v.official_score, v.official_attempt_id, v.passed_in_window, v.scored_attempts from public.v_context_attempt_summary v "
      + "where v.course_id = lpc.course_id and v.user_id = pe.user_id and v.context_key = 'path:' || pe.path_id::text offset 0 ) s on true",
  },
};
const viewLateralProblems = (sql: string, view: string) => {
  const st = rawStatementAt(sql, new RegExp(`create\\s+or\\s+replace\\s+view\\s+public\\.${view}\\s`, "i"));
  if (st === null) return [`no create statement of ${view}`];
  const s = collapse(st);
  const { summary, join } = VIEW_LATERALS[view];
  const out = s.includes(join) ? [] : [`${view} does not read ${summary} through its lateral subquery`];
  if (s.split(`public.${summary}`).length !== 2) out.push(`${view} reads ${summary} ${s.split(`public.${summary}`).length - 1} times`);
  return out;
};
/** (u): the Individual status takes the enrolments and their due dates from one view, not from two joined. */
const enrolmentReads = (sql: string) => {
  const st = rawStatementAt(sql, /create\s+or\s+replace\s+view\s+public\.v_individual_enrollment_status\s/i);
  return st === null ? [] : [...collapse(st).matchAll(/\b(from|join) public\.(v_course_enrollment\w*)/g)].map((m) => `${m[1]} ${m[2]}`);
};
/** (u): every migration file, in order, as [name, text]. */
const MIGRATIONS = fs.readdirSync(path.join(root, "supabase/migrations")).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()
  .map((f): [string, string] => [f, read(`supabase/migrations/${f}`)]);
/** (u): the last definition of a view over the files: its file and its statement (null when the last word is a drop). */
const lastView = (files: [string, string][], view: string) => {
  const name = `(?:"?public"?\\s*\\.\\s*)?"?${view}"?(?![\\w"])`;
  let last: { file: string; sql: string | null } | null = null;
  for (const [file, text] of files) {
    if (!text.includes(view)) continue;
    for (const st of statements(text).map(collapse)) {
      if (new RegExp(`^create (?:or replace )?(?:recursive )?(?:materialized )?view (?:if not exists )?${name}`, "i").test(st)) last = { file, sql: st };
      else if (new RegExp(`^(?:drop (?:materialized )?view|alter view .* rename) .*?${name}`, "i").test(st)) last = { file, sql: null };
    }
  }
  return last;
};
/** (u): the arms (from to the release date, the last condition of each) of an enrolment view, and the text around them without the column lists. */
const ARM = /from public\.course_assignments ca .*?ca\.release_at <= now\(\)\)/g;
const ARMS_AROUND: Record<string, string> = {
  v_course_enrollments_expanded: "create or replace view public.v_course_enrollments_expanded with (security_invoker = on) as select e.course_id, e.user_id from ( "
    + "select ca.course_id, ca.user_id ARM union select ca.course_id, tm.user_id ARM union select ca.course_id, om.user_id ARM union select ca.course_id, x.user_id ARM ) as e",
  v_course_enrollment_terms: "create or replace view public.v_course_enrollment_terms with (security_invoker = on) as with reach as ( "
    + ["ca", "tm", "om", "x"].map((t) => `select ca.course_id, ${t}.user_id, ca.assignee_type, ca.due_at, ca.assigned_at ARM`).join(" union all ")
    + " ) select r.course_id, r.user_id, c.organization_id, case when bool_or(r.assignee_type = 'user') then max(r.due_at) filter (where r.assignee_type = 'user') "
    + "else min(r.due_at) end as due_at, min(r.assigned_at) as enrolled_at from reach r join public.courses c on c.id = r.course_id group by r.course_id, r.user_id, c.organization_id",
};
/** (u): why the last definitions of the two enrolment views may no longer hold the same rows. */
const enrolmentProblems = (files: [string, string][]) => {
  const out: string[] = [];
  const arms = Object.keys(ARMS_AROUND).map((view) => {
    const last = lastView(files, view);
    const s = last?.sql ?? "";
    if (s.replace(ARM, "ARM") !== ARMS_AROUND[view]) out.push(`${view}, last defined in ${last?.file}, is not four arms and nothing beside them`);
    return JSON.stringify(s.match(ARM));
  });
  if (arms[0] !== arms[1]) out.push("the arms of the two enrolment views differ");
  return out;
};
/** (u): the list of overdue enrolments is made once, not once per member. */
const overdueOnceProblems = (sql: string) => {
  const st = rawStatementAt(sql, /create\s+or\s+replace\s+function\s+public\.attention_overdue_count\(/i);
  if (st === null) return ["no create statement of the count"];
  return /\boverdue as materialized \(/.test(collapse(fnBody(st))) ? [] : ["the overdue list is not materialized"];
};
console.log("\n(u) the journey state and the status views read one learner's result, not the whole summary");
{
  eq("the three keys stand inside the lateral subquery, which ends in offset 0", lateralProblems(mig), []);
  eq("control: offset 0 removed is caught", lateralProblems(mig.replace("     offset 0\n", () => "")).length, 1);
  const at = (view: string, from: string, to: string) => {
    const i = mig.indexOf(`create or replace view public.${view} `);
    const j = mig.indexOf(from, i);
    if (i < 0 || j < 0) throw new Error(`the planted text was not found: ${from}`);
    return mig.slice(0, j) + to + mig.slice(j + from.length);
  };
  for (const [view, { summary }] of Object.entries(VIEW_LATERALS)) {
    eq(`${view}: the keys stand inside the lateral subquery, which ends in offset 0`, viewLateralProblems(mig, view), []);
    eq(`control: ${view} without offset 0 is caught`, viewLateralProblems(at(view, "  offset 0\n", ""), view).length, 1);
    eq(`control: ${view} without the learner's key is caught`, viewLateralProblems(at(view, " and v.user_id = ", " and v.user_id <> "), view).length, 1);
    eq(`control: ${view} that drops an enrolment without a result is caught`, viewLateralProblems(at(view, "left join lateral (", "cross join lateral ("), view).length, 1);
    eq(`control: ${view} with a second read of ${summary} is caught`,
      viewLateralProblems(at(view, ") s on true\n", `) s on true\nleft join public.${summary} s2 on s2.user_id = s.user_id\n`), view).length, 1);
  }
  eq("the enrolments and their due dates come from one view", enrolmentReads(mig), ["from v_course_enrollment_terms"]);
  eq("control: the due dates joined to the enrolments are caught", enrolmentReads(at("v_individual_enrollment_status", "from public.v_course_enrollment_terms e\n",
    "from public.v_course_enrollments_expanded e\nleft join public.v_course_enrollment_terms t on t.course_id = e.course_id and t.user_id = e.user_id\n")).length, 2);
  eq("the last definitions of the enrolment view and of its due dates view hold the same four arms", enrolmentProblems(MIGRATIONS), []);
  const later = (view: string, from: string, to: string): [string, string][] => {
    const st = lastView(MIGRATIONS, view)?.sql ?? "";
    if (!st.includes(from)) throw new Error(`the planted text was not found: ${from}`);
    return [...MIGRATIONS, ["9999_planted.sql", `-- a later file\n${st.replace(from, () => to)};\n`]];
  };
  eq("control: a later file that states a view again without a change passes", enrolmentProblems(later("v_course_enrollment_terms", "", "")), []);
  for (const view of Object.keys(ARMS_AROUND)) {
    eq(`control: a later file with one arm of ${view} changed is caught`,
      enrolmentProblems(later(view, "and ca.group_id is not null", "and ca.group_id is null")), ["the arms of the two enrolment views differ"]);
  }
  eq("control: a later file with an arm more is caught", enrolmentProblems(later("v_course_enrollments_expanded", " ) as e", " union select pe.path_id, pe.user_id from public.v_path_enrollments_expanded pe ) as e")).length, 1);
  eq("control: a later file with a filter after the arms is caught", enrolmentProblems(later("v_course_enrollment_terms", " group by r.course_id", " where c.is_active group by r.course_id")).length, 1);
  eq("control: a later file that drops one of the two is caught", enrolmentProblems([...MIGRATIONS, ["9999_planted.sql", "drop view if exists public.v_course_enrollment_terms cascade;"]]).length > 0, true);
  eq("the overdue list is made once", overdueOnceProblems(mig), []);
  eq("control: the list without materialized is caught", overdueOnceProblems(mig.replace("overdue as materialized (", () => "overdue as (")).length, 1);
}

/** (v): the objects the 0109 reverse drops for good, as "name" or "name(args)", sorted. */
const droppedForGood = (sql: string) => {
  const stmts = statements(sql).map(collapse);
  const created = new Set(stmts.map((s) => /^create (?:or replace )?(?:materialized view|view|table|function)(?: if not exists)? public\.(\w+)/i.exec(s)?.[1]).filter(Boolean));
  return stmts.map((s) => /^drop (?:materialized view|view|table|function) if exists public\.(\w+(?:\([^)]*\))?)$/i.exec(s)?.[1] ?? "")
    .filter((x) => x && (x.includes("(") ? !(x === "course_feedback_summary(uuid)") : !created.has(x)))
    .map((x) => x.replace(/, /g, ",")).sort();
};
/** (v): the objects ops/0107-reverse.sql takes as a sign of 0109, sorted. */
const probed = (sql: string) => {
  const a = sql.indexOf("-- 0109 (ADR 0024 step 21): any object it creates");
  const b = sql.indexOf("if v_names is not null then", a);
  return a < 0 || b < 0 ? [] : [...sql.slice(a, b).matchAll(/'public\.([^']+)'/g)].map((m) => m[1].replace(/, /g, ",")).sort();
};
console.log("\n(v) 0107 and its reverse know the whole of 0109");
{
  const rev107 = read("ops/0107-reverse.sql");
  eq("ops/0107-reverse.sql asks for every object 0109 adds, and for no other", probed(rev107), droppedForGood(rev));
  eq("they are ten relations and nine functions",
    [probed(rev107).filter((x) => !x.includes("(")).length, probed(rev107).filter((x) => x.includes("(")).length], [10, 9]);
  eq("control: a name left out is seen", JSON.stringify(probed(rev107.replace(", 'public.product_metrics_daily_append_only()'", () => "")))
    === JSON.stringify(droppedForGood(rev)), false);
  const sql107 = read("supabase/migrations/0107_learning_contexts.sql");
  const first = statements(sql107).find((s) => /^do\b/i.test(s)) ?? "";
  const body = collapse(first.slice(first.search(/\bbegin\b/i)));
  eq("0107's first check is 0109's absence", body.startsWith(
    "begin if to_regclass('public.v_individual_enrollment_status') is not null then raise exception '0107 refused: public.v_individual_enrollment_status is present"), true);
}

/** (w): the one test of a time zone name, in the BEFORE read, in section 0, in the guard and after the trigger. */
const zoneTest = (col: string) =>
  `not exists (select 1 from pg_catalog.pg_timezone_names n where lower(n.name) = lower(${col}) `
  + "and n.name !~* '^(posix|right)/' and lower(n.name) not in ('factory', 'localtime', 'posixrules'))";
const zoneProblems = (sql: string) => {
  const out: string[] = [];
  const stmts = statements(sql).map(collapse);
  const first = stmts.find((s) => /^do\b/i.test(s)) ?? "";
  const COUNT = `select count(*) into v_count from public.gamification_settings gs where ${zoneTest("gs.timezone")}; if v_count > 0 then`;
  if (!first.includes(COUNT)) out.push("section 0 does not test the stored names");
  const made = stmts.findIndex((s) => /^create trigger gamification_settings_timezone_guard\b/i.test(s));
  const again = stmts[made + 1] ?? "";
  if (made < 0 || !/^do\b/i.test(again) || !again.includes(`${COUNT} raise exception '0109 refused: % row(s) of gamification_settings hold a time zone name the database or the app does not know. Nothing changed.', v_count;`)) {
    out.push("the stored names are not counted again right after the trigger");
  }
  // the raw file, comment marks dropped: the four places, and no other text of the test
  const whole = collapse(sql.replace(/^--\s?/gm, ""));
  const same = [zoneTest("gs.timezone"), zoneTest("new.timezone")].map((t) => whole.split(t).length - 1);
  if (JSON.stringify([...same, whole.split("from pg_catalog.pg_timezone_names").length - 1]) !== "[3,1,4]") out.push("the four tests are not one text");
  const st = rawStatementAt(sql, /create\s+or\s+replace\s+function\s+public\.gamification_settings_timezone_guard\(/i);
  const fn = st === null ? "" : collapse(st);
  if (!fn.includes(`begin if ${zoneTest("new.timezone")} then raise exception`)) out.push("the guard does not test the new name");
  if (!fn.includes("using errcode = '22023'")) out.push("the guard's refusal is not 22023");
  if (/new\.timezone\s*:=|%/.test(fn)) out.push("the guard changes the value or names it in its message");
  if (fn.includes("security definer")) out.push("the guard is security definer");
  const triggers = stmts.filter((s) => /^create trigger\b/i.test(s) && s.includes("on public.gamification_settings"));
  if (JSON.stringify(triggers) !== JSON.stringify(["create trigger gamification_settings_timezone_guard before insert or update of timezone "
    + "on public.gamification_settings for each row execute function public.gamification_settings_timezone_guard()"])) {
    out.push(`the triggers on the settings read ${JSON.stringify(triggers)}`);
  }
  const grants = stmts.filter((s) => /^(grant|revoke)\b/i.test(s) && s.includes("gamification_settings_timezone_guard("));
  if (JSON.stringify(grants) !== JSON.stringify(["revoke all on function public.gamification_settings_timezone_guard() from public, anon, authenticated, service_role"])) {
    out.push(`the grants on the guard read ${JSON.stringify(grants)}`);
  }
  return out;
};
console.log("\n(w) a time zone name the database does not know is refused, never replaced");
{
  eq("the four places hold the one test, the count stands again after the trigger, and the guard's form and grants are as written", zoneProblems(mig), []);
  const plant = (from: string, to: string) => {
    const p = mig.replace(from, () => to);
    if (p === mig) throw new Error(`the planted text was not found: ${from}`);
    return p;
  };
  eq("control: a fallback in place of the refusal is caught", zoneProblems(plant(
    "    raise exception 'gamification_settings.timezone is not a time zone name the database and the app know'\n      using errcode = '22023';",
    "    new.timezone := 'Asia/Kolkata';")).length, 3);
  eq("control: a guard on every update is caught", zoneProblems(plant("insert or update of timezone on", "insert or update on")).length, 1);
  const FIRST = "n where lower(n.name) = lower(gs.timezone)\n                       and n.name !~*";
  eq("control: section 0 without its test is caught", zoneProblems(plant(FIRST, FIRST.replace(") = lower", ") <> lower"))),
    ["section 0 does not test the stored names", "the four tests are not one text"]);
  const from = mig.indexOf("-- The count of section 0 (f) once more"), end = mig.indexOf("$$;\n", mig.indexOf("do $$", from)) + 4;
  const block = mig.slice(from, end);
  if (from < 0 || !block.includes("v_count")) throw new Error("the second count was not found");
  eq("control: no second count is caught", zoneProblems(mig.replace(block, () => "")), ["the stored names are not counted again right after the trigger", "the four tests are not one text"]);
  const drop = "drop trigger if exists gamification_settings_timezone_guard on public.gamification_settings;\n";
  eq("control: a second count before the trigger is caught", zoneProblems(mig.replace(block, () => "").replace(drop, () => block + drop)), ["the stored names are not counted again right after the trigger"]);
  eq("control: one of the four that lets Factory through is caught", [
    zoneProblems(mig.replace("lower(new.timezone)\n                  and n.name !~* '^(posix|right)/' and lower(n.name) not in ('factory', ", () => "lower(new.timezone)\n                  and n.name !~* '^(posix|right)/' and lower(n.name) not in (")).length,
    zoneProblems(mig.replace("lower(gs.timezone) and n.name !~* '^(posix|right)/' and lower(n.name) not in ('factory', ", () => "lower(gs.timezone) and n.name !~* '^(posix|right)/' and lower(n.name) not in (")).length], [2, 1]);
  const drops = statements(rev).map(collapse);
  eq("the reverse drops the trigger, then its function", [
    drops.indexOf("drop trigger if exists gamification_settings_timezone_guard on public.gamification_settings") >= 0,
    drops.indexOf("drop trigger if exists gamification_settings_timezone_guard on public.gamification_settings")
      < drops.indexOf("drop function if exists public.gamification_settings_timezone_guard()")], [true, true]);
}

/** (x): the program joined on its id and on the enrolment's organisation. */
const PROGRAM_JOIN = /join public\.journey_programs jp on jp\.id = (en?)\.program_id and jp\.organization_id = \1\.organization_id /g;
const programJoins = (sql: string) => ["journey_enrollment_state", "attention_overdue_count"].filter((f) => {
  const st = rawStatementAt(sql, new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${f}\\(`, "i"));
  return st === null || (collapse(st).match(PROGRAM_JOIN) ?? []).length !== 1;
});
console.log("\n(x) an enrolment counts in its program's organisation only");
{
  eq("both journey reads join the program on the organisation too", programJoins(mig), []);
  const cut = (from: string) => mig.replace(from, () => "");
  eq("control: the key left out of either is caught", [
    programJoins(cut(" and jp.organization_id = en.organization_id")), programJoins(cut(" and jp.organization_id = e.organization_id"))],
    [["journey_enrollment_state"], ["attention_overdue_count"]]);
}

/** (y): result.success, read as a boolean only when it is one. */
const successReads = (sql: string) => {
  const guarded = "case when jsonb_typeof(s.raw->'result'->'success') = 'boolean' then (s.raw->'result'->>'success')::boolean end";
  return ["mv_course_interaction_breakdown", "mv_course_interaction_top_wrong"].filter((v) => {
    const st = collapse(rawStatementAt(sql, new RegExp(`create\\s+materialized\\s+view\\s+public\\.${v}\\b`, "i")) ?? "");
    return st.split(guarded).length !== 2 || st.split(guarded).join("").includes("'success'");
  });
};
console.log("\n(y) result.success is read only when it is a JSON boolean");
{
  eq("both question matviews test the type first", successReads(mig), []);
  const bare = mig.replace("case when jsonb_typeof(s.raw->'result'->'success') = 'boolean'\n         then (s.raw->'result'->>'success')::boolean end",
    () => "(s.raw->'result'->>'success')::boolean");
  eq("control: a bare cast is caught", successReads(bare), ["mv_course_interaction_breakdown"]);
}

/** (z): the five statements of v_path_step_status in a file: the create, the option, the comment, the revoke and the grant. */
const stepsStatements = (sql: string) => statements(sql).map(collapse).filter((s) =>
  /^(create or replace view|alter view|comment on view|revoke all on|grant select on) public\.v_path_step_status\b/i.test(s));
const JOIN_0107 = "left join public.v_context_attempt_summary s on s.course_id = lpc.course_id and s.user_id = pe.user_id and s.context_key = 'path:' || pe.path_id::text";
const STEPS_0107 = stepsStatements(read("supabase/migrations/0107_learning_contexts.sql"));
const stepsProblems = (sql: string) => {
  const want = STEPS_0107.map((s) => s.replace(JOIN_0107, () => VIEW_LATERALS.v_path_step_status.join));
  const out = JSON.stringify(stepsStatements(sql)) === JSON.stringify(want) ? [] : ["its statements are not 0107's with the one join changed"];
  // the guard: both views read, before and after, and all before the first matview
  const flat = statements(sql).map(collapse);
  const at = flat.findIndex((s) => /^create or replace view public\.v_path_step_status\b/i.test(s));
  const first = flat.findIndex((s) => /^create materialized view\b/i.test(s));
  const digest = (v: string) => `(select count(*) || ':' || md5(coalesce(string_agg(x::text, ',' order by x::text), '')) from public.${v} x)`;
  const reads = (s: string) => ["v_path_step_status", "v_path_progress"].every((v) => s.includes(digest(v)));
  if (!flat.slice(0, at).some((s) => /^do\b/i.test(s) && reads(s) && s.split("set_config('lms_0109.").length === 3)) out.push("the rows are not taken before the replace");
  if (!flat.slice(at, first).some((s) => /^do\b/i.test(s) && reads(s) && s.split("is distinct from current_setting('lms_0109.").length === 3
    && s.includes("raise exception '0109 refused: the rows of %"))) out.push("the rows are not compared after the replace and before the first matview");
  const hint = /changed when v_path_step_status was replaced\. Nothing changed\.', .*? using hint = '([^']*)'/.exec(flat.join("\n"))?.[1] ?? "";
  if (!/quiet moment\. Refused twice with no learner and no job running: stop and report\.$/.test(hint)) out.push("the hint does not say what to do after a second refusal");
  return out;
};
console.log("\n(z) the path steps view keeps 0107's rows, and its reverse gives 0107's text back");
{
  eq("0107 holds the five statements, and the join once", [STEPS_0107.length, STEPS_0107.filter((s) => s.includes(JOIN_0107)).length], [5, 1]);
  eq("0109 changes the one join and checks the rows", stepsProblems(mig), []);
  eq("the reverse holds 0107's five statements", stepsStatements(rev), STEPS_0107);
  const plant = (from: string, to: string) => {
    const p = mig.replace(from, () => to);
    if (p === mig) throw new Error(`the planted text was not found: ${from}`);
    return p;
  };
  eq("control: another column is caught", stepsProblems(plant("  coalesce(a.open_attempt, false) as open_attempt,\n", "  false as open_attempt,\n")).length, 1);
  eq("control: another grant is caught", stepsProblems(`${mig}\ngrant select on public.v_path_step_status to anon;`).length, 1);
  eq("control: a guard that reads one view only is caught", stepsProblems(plant("from public.v_path_progress x)\n     is distinct", "from public.v_path_step_status x)\n     is distinct")).length, 1);
  eq("control: a hint that forgets the job is caught", stepsProblems(plant("with no learner and no job running", "with no learner active")).length, 1);
  eq("control: a guard without its first reading is caught", stepsProblems(plant("  perform set_config('lms_0109.path_progress'", "  -- perform set_config('lms_0109.path_progress'")).length, 1);
  eq("control: a reverse with 0109's join is caught",
    JSON.stringify(stepsStatements(rev.replace("left join public.v_context_attempt_summary s\n  on s.course_id = lpc.course_id", () => "left join public.v_context_attempt_summary s\n  on s.course_id = c.id"))) === JSON.stringify(STEPS_0107), false);
}

/** (aa): the functions the file creates, each with its settings and whether its body is judged costly. */
const COSTLY = /\b(v_context_attempt_(scoring|summary)|v_course_attempt_(scoring|summary)|v_path_step_status|v_path_progress|v_journey_progress|v_individual_enrollment_status|v_product_enrollments|refresh_report_views_part)\b|\brefresh materialized view\b/i;
const jitProblems = (sql: string) => {
  const fns = [...sql.matchAll(/^create or replace function public\.(\w+)\(([\s\S]*?)\bas \$\$\n([\s\S]*?)\n\$\$;$/gm)]
    .map((m) => ({ name: m[1], off: /\bset search_path = [\w, ]+?\s+set jit = off\s*$/.test(m[2]), jit: /\bjit\b/.test(m[2]), costly: COSTLY.test(m[3].replace(/--.*$/gm, "")) }));
  const named = /unnest\(array\[([^\]]*)\]\) as f\(sig\)\n\s+where not exists[^;]*'jit=off' = any\(p\.proconfig\)/.exec(sql)?.[1] ?? "";
  const listed = [...named.matchAll(/'public\.(\w+)\(/g)].map((m) => m[1]).sort();
  const costly = fns.filter((f) => f.costly).map((f) => f.name).sort();
  return [
    ...fns.filter((f) => f.costly && !f.off).map((f) => `${f.name} lacks set jit = off`),
    ...fns.filter((f) => !f.costly && f.jit).map((f) => `${f.name} sets jit`),
    ...(costly.length === 6 && fns.length === 13 ? [] : [`${costly.length} of ${fns.length} functions are judged`]),
    ...(JSON.stringify(listed) === JSON.stringify(costly) ? [] : [`the after-check names ${listed.join(", ")}`]),
  ];
};
console.log("\n(aa) no function that reads a scoring or progress view is compiled at every call");
{
  eq("the six functions, and no other, carry the setting", jitProblems(mig), []);
  const names = ["attention_overdue_count", "journey_enrollment_state", "refresh_report_views_part", "refresh_report_views", "refresh_gamification_views", "learning_path_complete_finished"];
  const without = (n: string) => mig.replace(new RegExp(`(create or replace function public\\.${n}\\([\\s\\S]*?)\\s+set jit = off`), (_m, a: string) => a);
  eq("control: the setting taken off one of them is caught", names.map((n) => jitProblems(without(n))), names.map((n) => [`${n} lacks set jit = off`]));
  const more = mig.replace("  select count(distinct d.user_id)", () => "  select count(distinct d.user_id) + 0 * (select count(*) from public.v_path_progress)");
  eq("control: a seventh function that reads such a view is caught", more !== mig && jitProblems(more).length > 0, true);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
