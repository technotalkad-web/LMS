/**
 * Text rules for 0109_product_reporting.sql and ops/0109-reverse.sql (ADR
 * 0024 phase 7, step 21), read from the files, not from a database:
 *
 *   (a) the header's NEVER PASTE AGAIN paragraph names exactly the thirteen
 *       files 0031, 0035, 0049, 0053, 0056, 0059, 0073, 0087, 0090, 0099,
 *       0106, 0107 and 0112;
 *   (b) the draft lock: while the header's second line says DRAFT, the code
 *       (comments dropped) reads the session setting adr0024.rehearsal_0109
 *       in section 0, and the other way round, so the last slice must drop
 *       both together;
 *   (c) neither file holds (raw text, comments included, any case) the name
 *       of the preview delete function, `delete from public.course_attempts`,
 *       `delete from public.preview_runs` or `pg_policies`;
 *   (d) every statement of the migration that holds the word "policy" names
 *       a table the migration itself creates, and no statement of the
 *       reverse script holds the word;
 *   (e) every `create ... public.X` of a table, view or materialized view in
 *       the migration is followed by a literal `grant ... on public.X to`
 *       (the two path, the two question and the three leaderboard matviews
 *       of ADR 0024 step 21 among them);
 *   (f) the migration's drop and create materialized view statements name
 *       exactly mv_path_enrollment_status, mv_path_performance,
 *       mv_course_interaction_breakdown, mv_course_interaction_top_wrong,
 *       mv_leaderboard, mv_learner_metrics and mv_product_leaderboard, once
 *       each, and no drop, create, create index, revoke, grant or comment
 *       statement names mv_course_enrollment_status or mv_course_performance
 *       (the two course matviews are left alone);
 *   (g) each created matview (seven) is followed by one create unique index
 *       on it, `revoke all on public.X from public, anon, authenticated,
 *       service_role` and `grant select on public.X to service_role`, and
 *       by no other grant on it;
 *   (h) neither create materialized view statement of a path matview holds
 *       the word status, the word pass_required, `v_course_attempt_summary`,
 *       `v_path_enrollments_expanded`, `public.courses` or `.completed`: a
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
 *       statement and no drop of the function; its raw text up to `as $$`
 *       and its grant and revoke statements on the function equal 0087's,
 *       character for character; its raw body holds no `--`, and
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
 *       end of each of those days in Asia/Kolkata, `'<day> 18:30:00+00'`.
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
import { dateOfDay } from "../../lib/journey/journey";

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
const LOCK_READ = "current_setting('adr0024.rehearsal_0109', true)";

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

/** (b): the header's second line says DRAFT exactly when the code reads the lock. */
const draftState = (sql: string) => ({
  draft: /^-- STATUS: DRAFT, slice \d+ of 12, NOT PASTEABLE\.$/.test(sql.split("\n")[1] ?? ""),
  lock: statements(sql).some((s) => s.includes(LOCK_READ)),
});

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

console.log("\n(b) the draft lock");
{
  const st = draftState(mig);
  eq("the header's second line says DRAFT and the code reads the lock (slice by slice, together)", st, { draft: true, lock: true });
  eq("the lock is read in section 0, the first DO block",
    migStmts.find((s) => /^do\s/i.test(s))?.includes(LOCK_READ) ?? false, true);
  const unlocked = mig.split("\n").filter((l) => !l.includes(LOCK_READ)).join("\n");
  const st2 = draftState(unlocked);
  eq("control: the lock removed while the header says DRAFT is a mismatch", st2.draft === st2.lock, false);
  const undrafted = mig.replace(/^(-- )STATUS: DRAFT[^\n]*$/m, "$1STATUS: WHOLE.");
  const st3 = draftState(undrafted);
  eq("control: DRAFT removed while the lock stays is a mismatch", st3.draft === st3.lock, false);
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
  eq("the migration creates exactly report_refresh_log", tables, ["report_refresh_log"]);
  eq("it holds at least its drop and its create of the policy",
    migStmts.filter((s) => /^(drop|create)\s+policy\b/i.test(s)).length, 2);
  eq("every statement holding the word names a table the file creates", strayPolicy(migStmts, tables), []);
  eq("the reverse holds no statement with the word", revStmts.filter((s) => /\bpolicy\b/i.test(s)).length, 0);
  const planted = statements(mig + "\ncreate policy \"x\" on public.courses for select using (true);");
  eq("control: a policy on a table the file does not create is caught",
    strayPolicy(planted, createdTables(planted)).length, 1);
}

console.log("\n(e) literal grants");
{
  eq("every created table or view has a grant after it", ungranted(migStmts), []);
  eq("both relations are seen",
    migStmts.filter((s) => /^create\s+(or\s+replace\s+)?(table|view)\b/i.test(s)).length, 2);
  const planted = statements(mig.replace(/^grant select on public\.v_individual_enrollment_status to [^;]*;$/m, ""));
  eq("control: the view without its grant is caught", ungranted(planted), ["v_individual_enrollment_status"]);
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
const COURSE_MV = /\bmv_course_(?:enrollment_status|performance)\b/i;

/** (f): "drop X" and "create X" for each drop and create materialized view statement. */
const matviewDdl = (stmts: string[]) =>
  stmts.flatMap((s) => {
    const m = /^(drop|create)\s+materialized\s+view\s+(?:if\s+(?:not\s+)?exists\s+)?public\.(\w+)/i.exec(s);
    return m ? [`${m[1].toLowerCase()} ${m[2].toLowerCase()}`] : [];
  }).sort();

/** (f): the drop, create, revoke, grant or comment statements that name a course matview. */
const courseTouched = (stmts: string[]) =>
  stmts.filter((s) => /^(drop|create|revoke|grant|comment)\b/i.test(s) && COURSE_MV.test(s)).map(short);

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

/** (h): what a path matview's create materialized view statement holds that it must not. */
const matviewRuleProblems = (stmts: string[]) =>
  stmts.filter((s) => PATH_MV_CREATE.test(s)).flatMap((s) => {
    const name = /public\.(\w+)/i.exec(s)?.[1] ?? "?";
    const hits: string[] = [];
    if (/\bstatus\b/i.test(s)) hits.push("the word status");
    if (/\bpass_required\b/i.test(s)) hits.push("the word pass_required");
    for (const t of ["v_course_attempt_summary", "v_path_enrollments_expanded"]) {
      if (new RegExp(`\\b${t}\\b`, "i").test(s)) hits.push(t);
    }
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
  eq("drop and create materialized view name exactly the two path, the two question and the three leaderboard matviews, once each",
    matviewDdl(migStmts),
    ["create mv_course_interaction_breakdown", "create mv_course_interaction_top_wrong",
      "create mv_leaderboard", "create mv_learner_metrics",
      "create mv_path_enrollment_status", "create mv_path_performance", "create mv_product_leaderboard",
      "drop mv_course_interaction_breakdown", "drop mv_course_interaction_top_wrong",
      "drop mv_leaderboard", "drop mv_learner_metrics",
      "drop mv_path_enrollment_status", "drop mv_path_performance", "drop mv_product_leaderboard"]);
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
  eq("seven created matviews are judged",
    migStmts.filter((s) => /^create\s+materialized\s+view\s/i.test(s)).length, 7);
  const planted3 = statements(mig + "\ngrant select on public.mv_product_leaderboard to authenticated;");
  eq("control: a planted grant on mv_product_leaderboard to authenticated is caught",
    matviewGrantProblems(planted3), [
      `mv_product_leaderboard: its grants read ${JSON.stringify([
        "grant select on public.mv_product_leaderboard to service_role",
        "grant select on public.mv_product_leaderboard to authenticated",
      ])}`,
    ]);
}

console.log("\n(h) no rule of their own in the path matviews");
{
  eq("exactly the two path matviews' create statements are judged", migStmts.filter((s) => PATH_MV_CREATE.test(s)).length, 2);
  eq("neither path matview's create statement holds status, pass_required, an earlier source or .completed",
    matviewRuleProblems(migStmts), []);
  const planted = statements(mig.replace("p.steps_done >= p.steps_total", "p.status = 'completed'"));
  eq("control: completed read from the path's status is caught",
    matviewRuleProblems(planted), ["mv_path_enrollment_status: the word status"]);
  eq("control: the planted text was found", planted.join("\n") !== migStmts.join("\n"), true);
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
  if (fnHead(st) !== fnHead(STMT_0087)) out.push("its text up to as $$ differs from 0087's");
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

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
