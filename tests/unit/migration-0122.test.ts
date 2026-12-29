/**
 * Text rules for 0122_scoring_one_pass.sql and ops/0122-reverse.sql (ADR 0024
 * step 9), read from the files, not from a database. That the rows are the
 * same is proven by the migration rehearsal (the `oracle` step); these rules
 * hold what a later edit could break without a row changing on a small seed:
 *
 *   (a) in both views the CTEs completed, ranked, policy and scored are
 *       0107's text, character for character;
 *   (b) the flag is 0107's rule: the candidate test is the where clause of
 *       0107's official CTE and the numbering ends with its order by (words
 *       only, comments dropped);
 *   (c) the select list is 0107's but for the three official columns, which
 *       read the flagged row;
 *   (d) the CTE scored is read once (0107 reads it twice), and no CTE is
 *       materialized by name: a CTE read twice is computed for the whole
 *       table, whatever the reader asks for;
 *   (e) every partition by names all the keys of its view: a filter on a key
 *       passes a window only when the key is in it;
 *   (f) the option, the comment and the grants are 0107's lines;
 *   (g) the reverse holds 0107's two statements and the same lines,
 *       character for character;
 *   (h) 0107's header, 0122's header and docs/MIGRATIONS.md carry the
 *       re-paste rule: 0107, then 0112, then 0122;
 *   (i) the reverse refuses, before it writes anything, while 0109 is applied.
 * Rules (d), (e) and (i) have a control: 0107's text, or a planted fault, fails.
 *
 * Run: npx tsx tests/unit/migration-0122.test.ts
 */
import fs from "node:fs";
import path from "node:path";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const root = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const old = read("supabase/migrations/0107_learning_contexts.sql");
const now = read("supabase/migrations/0122_scoring_one_pass.sql");
const reverse = read("ops/0122-reverse.sql");

/** The create statement of a view, to the first `;` outside comments and strings; "" when it does not occur exactly once. */
const statement = (sql: string, view: string) => {
  const head = `create or replace view public.${view} with`;
  const parts = sql.split(head);
  if (parts.length !== 2) return "";
  const code = parts[1].replace(/--[^\n]*|'(?:[^']|'')*'/g, (t) => " ".repeat(t.length));
  return head + parts[1].slice(0, code.indexOf(";") + 1);
};
/** Between two texts, each of which must occur; "" otherwise. */
const between = (s: string, a: string, b: string) => {
  const i = s.indexOf(a);
  const j = i < 0 ? -1 : s.indexOf(b, i + a.length);
  return j < 0 ? "" : s.slice(i + a.length, j);
};
const words = (s: string) => s.replace(/--[^\n]*/g, " ").replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").trim();
const readsOfScored = (s: string) => (words(s).match(/\bfrom scored\b|\bjoin scored\b/g) ?? []).length;
/** The partition lists that lack one of the keys. */
const shortPartitions = (s: string, keys: string[]) =>
  [...words(s).matchAll(/partition by ([^()]*?)(?= order by|\))/g)].map((m) => m[1]).filter((l) => keys.some((k) => !new RegExp(`\\.${k}\\b`).test(l)));

const VIEWS = [
  { view: "v_context_attempt_scoring", keys: ["course_id", "user_id", "context_key"], windows: 6 },
  { view: "v_course_attempt_scoring", keys: ["course_id", "user_id"], windows: 6 },
];
for (const { view, keys, windows } of VIEWS) {
  console.log(`\n${view}`);
  const was = statement(old, view);
  const is = statement(now, view);
  const ctes = between(was, "", "official as (");
  eq("(a) completed, ranked, policy and scored are 0107's text", [ctes.length > 500, between(is, "", "eligible as (") === ctes], [true, true]);

  const rule = words(between(was, "from scored s\n  where ", "\n  order by"));
  const order = words(between(was, "\n  order by s.course_id", "\n)\nselect"));
  eq("(b) the candidate test is 0107's where clause", [rule.length > 200, words(between(is, "coalesce(\n", "false) as is_candidate"))], [true, `${rule},`]);
  const tail = order.slice(order.indexOf("(case when"));
  eq("(b) …and the numbering ends with 0107's order by",
    [tail.length > 50, words(between(is, "order by (not e.is_candidate),", ") = 1) as is_official"))], [true, tail.replace(/\bs\./g, "e.")]);

  const list = (s: string, from: string) => words(between(s.slice(s.lastIndexOf("\nselect\n")), "\nselect\n", `\nfrom ${from}`));
  const flagged = (c: string) => `max(x.${c}) filter (where x.is_official)`;
  const mapped = list(was, "scored x")
    .replace("max(o.attempt_id::text)::uuid as", `(${flagged("attempt_id::text")})::uuid as`)
    .replace("max(o.attempt_id::text) is null", `${flagged("attempt_id::text")} is null`)
    .replace(/max\(o\.(score|success_status)\)/g, (_m, c: string) => flagged(c));
  eq("(c) the select list is 0107's but for the three official columns", [/\bo\./.test(mapped), list(is, "picked x") === mapped], [false, true]);
  eq("(c) …and so is the group by", between(is, "\ngroup by ", ";"), between(was, "\ngroup by ", ";"));

  eq("(d) scored is read once", readsOfScored(is), 1);
  eq("(d) control: 0107 reads it twice", readsOfScored(was), 2);
  eq("(d) no CTE is materialized by name", /\bmaterialized\b/.test(words(is)), false);

  eq(`(e) all ${windows} windows partition by every key`, [(words(is).match(/partition by/g) ?? []).length, shortPartitions(is, keys)], [windows, []]);
  const planted = is.replace(new RegExp(`(partition by e\\.course_id), e\\.user_id`), "$1");
  eq("(e) control: a window that leaves the learner out is seen", [planted !== is, shortPartitions(planted, keys).length], [true, 1]);

  const lines = (s: string) => s.split("\n").filter((l) => new RegExp(`^(alter view|revoke all on|grant select on) public\\.${view} `).test(l) || (l.startsWith("  'The official attempt per (course, learner, context_key)") && view === "v_context_attempt_scoring"));
  eq("(f) the option, the comment and the grants are 0107's lines", [lines(old).length, lines(now)], [view === "v_context_attempt_scoring" ? 4 : 2, lines(old)]);
  eq("(g) the reverse holds 0107's statement, character for character", [was.length > 500, statement(reverse, view) === was], [true, true]);
  eq("(g) …and the same lines", lines(reverse), lines(old));
}

console.log("\nthe two files");
const creates = (s: string) => [...words(s).matchAll(/\bcreate (?:or replace )?(?:temporary )?(?:\w+ )?(?:view|table|function|index|policy|trigger) ([\w.]+)/g)].map((m) => m[1]).sort();
const OBJECTS = ["public.v_context_attempt_scoring", "public.v_course_attempt_scoring", "scoring_context_before", "scoring_course_before"];
eq("0122 creates the two views and its two temporary tables, nothing else", creates(now), OBJECTS);
eq("…and so does the reverse", creates(reverse), OBJECTS);
for (const [name, sql] of [["0122", now], ["the reverse", reverse]]) {
  const code = words(sql);
  eq(`${name}: one transaction, with a lock timeout`, [(code.match(/(?:^|; )begin;/g) ?? []).length, (code.match(/; commit;$/g) ?? []).length, code.includes("set local lock_timeout = '5s';")], [1, 1, true]);
  eq(`${name}: compares both views both ways`, (code.match(/except all/g) ?? []).length, 4);
}

console.log("\n(h) the re-paste rule");
const header = (sql: string) => between(sql, "", "\nbegin;").replace(/\n-- ?/g, " ").replace(/\s+/g, " ");
eq("0107's header", header(old).split("After 0122, any paste of this file is followed by 0112 and then by 0122.").length, 2);
eq("0122's header", header(now).includes("After ANY later paste of 0107 (possible on staging until 0109), paste 0112 and then this file"), true);
eq("docs/MIGRATIONS.md", read("docs/MIGRATIONS.md").replace(/\s+/g, " ").includes("After 0122, every later paste of 0107 is followed by 0112 and then by 0122"), true);

console.log("\n(i) the reverse after 0109");
const refuses = (sql: string) => {
  const code = words(sql);
  const at = code.indexOf("if to_regclass('public.report_refresh_log') is not null then v_refused := v_refused || "
    + "'public.report_refresh_log is present, so 0109 is applied: paste ops/0109-reverse.sql first'::text;");
  const raised = code.indexOf("raise exception '0122 reverse refused: %. Nothing changed.'");
  return at > 0 && raised > at && raised < code.indexOf("create temporary table");
};
eq("it refuses before it writes anything", refuses(reverse), true);
eq("control: without the test it is seen", refuses(reverse.replace("if to_regclass('public.report_refresh_log') is not null", "if false")), false);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
