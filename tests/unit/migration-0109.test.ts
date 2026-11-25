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
 *       the migration is followed by a literal `grant ... on public.X to`.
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
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
