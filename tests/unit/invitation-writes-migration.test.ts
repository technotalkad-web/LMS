/**
 * The write rule of public.invitations (ADR 0039, migration 0121), held on
 * the text of the migration, its three ops files, docs/MIGRATIONS.md and
 * every write to the table under app/ and lib/:
 *
 *   - 0121 is one transaction with a 5 s lock timeout that ends with the
 *     schema reload;
 *   - its policy statements are exactly five: the 0005 write policy dropped,
 *     then "admins create own invitations" (insert, to authenticated, five
 *     tests joined by and: is_org_admin, invited_by = auth.uid(), a role of
 *     user, data_analyst or admin, and both accepted columns empty) and
 *     "admins delete invitations" (delete, to authenticated, is_org_admin),
 *     each dropped if present and created; the read policy of 0005 is kept
 *     and not restated;
 *   - its privilege statements are exactly four (everything taken from
 *     public, anon and authenticated; select and delete for authenticated;
 *     insert on four named columns for authenticated; everything for
 *     service_role), and it creates no relation, column, index or function
 *     and writes no row;
 *   - every session insert under app/ and lib/ names exactly the granted
 *     columns, and only the listed files write the table, each with the
 *     listed client;
 *   - only 0005 and 0121 hold a policy or a privilege statement on the table;
 *   - the after-check block of 0121 and ops/0121-after-checks.sql are the
 *     same text between their two marker lines; the before-check only reads;
 *     the reverse holds exactly its listed statements;
 *   - docs/MIGRATIONS.md and 0121's header carry the same re-paste sentence;
 *   - planted cases prove each rule fires.
 *
 * Comments are dropped before any rule reads the SQL, and string literals
 * are emptied where a rule looks for keywords, so a word inside a message or
 * a privilege name is never read as a statement.
 *
 * No database.
 *
 * Run:  npx tsx tests/unit/invitation-writes-migration.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const root = path.resolve(__dirname, "../..");
const exists = (rel: string) => fs.existsSync(path.join(root, rel));
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const readIf = (rel: string) => (exists(rel) ? read(rel) : "");

const MIG_DIR = "supabase/migrations";
const RULE_FILE = "0121_invitation_writes.sql";
const BEFORE_CHECKS = "ops/0121-before-checks.sql";
const AFTER_CHECKS = "ops/0121-after-checks.sql";
const REVERSE = "ops/0121-reverse.sql";
const DOC = "docs/MIGRATIONS.md";
const REPASTE = "After 0121, 0005 is not pasted again on that database.";
const AFTER_BEGIN = "-- 0121 after-checks: begin";
const AFTER_END = "-- 0121 after-checks: end";
const SELECT_BEGIN = "-- before-check select: begin";
const SELECT_END = "-- before-check select: end";

/** The policies 0121 writes, in the order of the file, by the head of each statement. */
const POLICY_HEADS = [
  'drop policy if exists "admins write invitations" on public.invitations',
  'drop policy if exists "admins create own invitations" on public.invitations',
  'create policy "admins create own invitations" on public.invitations',
  'drop policy if exists "admins delete invitations" on public.invitations',
  'create policy "admins delete invitations" on public.invitations',
];
/** The five tests of the create policy, joined by and, in the order of the file. */
const CREATE_TESTS = [
  "public.is_org_admin(organization_id)",
  "invited_by = auth.uid()",
  "role in ('user', 'data_analyst', 'admin')",
  "accepted_at is null",
  "accepted_by is null",
];
/** The privilege statements of 0121, in the order of the file. */
const PRIVILEGES = [
  "revoke all on public.invitations from public, anon, authenticated",
  "grant select, delete on public.invitations to authenticated",
  "grant insert (organization_id, email, role, invited_by) on public.invitations to authenticated",
  "grant all on public.invitations to service_role",
];
/** The statements of ops/0121-reverse.sql; the after-check block is matched by its message. */
const REVERSE_STATEMENTS = [
  "begin",
  "set local lock_timeout = '5s'",
  'drop policy if exists "admins create own invitations" on public.invitations',
  'drop policy if exists "admins delete invitations" on public.invitations',
  'drop policy if exists "admins write invitations" on public.invitations',
  'create policy "admins write invitations" on public.invitations for all using (public.is_org_admin(organization_id)) with check (public.is_org_admin(organization_id))',
  "revoke all on public.invitations from public, anon, authenticated",
  "grant select, insert, delete on public.invitations to authenticated",
  "grant all on public.invitations to service_role",
  "do: 0121 reverse after-check",
  "notify pgrst, 'reload schema'",
  "commit",
];
/** Every write to the table under app/ and lib/: the verb and the client, per file. */
const WRITE_SITES: Record<string, string[]> = {
  "app/api/invitations/route.ts": ["insert supabase"],
  "app/api/invitations/bulk/route.ts": ["insert supabase"],
  "app/api/invitations/[id]/route.ts": ["delete supabase"],
  "app/api/invitations/accept/route.ts": ["update svc"],
  "app/api/super/tenants/route.ts": ["insert svc"],
};
/** How each client of the allow-list is made in its file. */
const CLIENT_DEFS: Record<string, RegExp[]> = {
  supabase: [
    /import\s*\{[^}]*?(?<![\w$])createClient(?![\w$])(?!\s+as\b)[^}]*\}\s*from\s*["']@\/lib\/supabase\/server["']/,
    /const\s+supabase\s*=\s*await\s+createClient\(\s*\)/,
  ],
  svc: [
    /import\s*\{[^}]*?(?<![\w$])createClient\s+as\s+createServiceClient(?![\w$])[^}]*\}\s*from\s*["']@supabase\/supabase-js["']/,
    /const\s+svc\s*=\s*createServiceClient\(\s*process\.env\.NEXT_PUBLIC_SUPABASE_URL!\s*,\s*process\.env\.SUPABASE_SERVICE_ROLE_KEY!/,
  ],
};
/** The migrations allowed a policy or a privilege statement on the table. */
const TABLE_RULE_FILES = ["0005_invitations_assignments.sql", RULE_FILE];

/**
 * Comments dropped in one left-to-right pass; string literals and quoted
 * identifiers kept as they are, so a `--` inside a string stays and a quote
 * inside a comment cannot shift what counts as code.
 */
const stripComments = (sql: string) =>
  sql.replace(/\/\*[\s\S]*?\*\/|--[^\n]*|'(?:[^']|'')*'|"(?:[^"]|"")*"/g, (t) =>
    t.startsWith("/*") || t.startsWith("--") ? " " : t,
  );
/** String literals emptied (comments already dropped); quoted identifiers kept. */
const blankStrings = (code: string) => code.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, (t) => (t.startsWith("'") ? "''" : t));
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Top-level statements, split at `;` outside quotes and dollar-quoted bodies. */
function statements(code: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === "'" || ch === '"') {
      const close = code.indexOf(ch, i + 1);
      i = close < 0 ? code.length : close + 1;
      continue;
    }
    if (ch === "$") {
      const m = /^\$[A-Za-z_0-9]*\$/.exec(code.slice(i));
      if (m) {
        const close = code.indexOf(m[0], i + m[0].length);
        i = close < 0 ? code.length : close + m[0].length;
        continue;
      }
    }
    if (ch === ";") {
      out.push(code.slice(start, i).trim());
      start = i + 1;
    }
    i++;
  }
  const last = code.slice(start).trim();
  if (last) out.push(last);
  return out.filter(Boolean);
}

const isDo = (s: string) => /^do\s+\$/i.test(s);
const ON_TABLE = " on public.invitations";
const head = (s: string) => (s.includes(ON_TABLE) ? s.slice(0, s.indexOf(ON_TABLE) + ON_TABLE.length) : s);

/** Cases 1 to 7 on 0121's text; each answers the lines that break it. */
function migrationRules(sql: string) {
  const code = stripComments(sql);
  const blank = blankStrings(code);
  const stmts = statements(code).map(norm);
  const top = stmts.filter((s) => !isDo(s));
  const out: Record<string, string[]> = {};

  // 1: one transaction, the lock timeout, the reload last
  const shape: string[] = [];
  if (stmts[0] !== "begin") shape.push(`first statement is ${JSON.stringify(stmts[0] ?? null)}`);
  if (stmts[1] !== "set local lock_timeout = '5s'") shape.push(`second statement is ${JSON.stringify(stmts[1] ?? null)}`);
  if (stmts.at(-2) !== "notify pgrst, 'reload schema'") shape.push(`second to last statement is ${JSON.stringify(stmts.at(-2) ?? null)}`);
  if (stmts.at(-1) !== "commit") shape.push(`last statement is ${JSON.stringify(stmts.at(-1) ?? null)}`);
  if (stmts.filter((s) => s === "begin" || s === "commit").length !== 2) shape.push("more than one begin or commit");
  out.transaction = shape;

  // 2: exactly five policy statements, anywhere in the code
  const pol = top.filter((s) => /^(?:create|alter|drop)\s+policy\b/.test(s));
  const polProblems: string[] = [];
  if (JSON.stringify(pol.map(head)) !== JSON.stringify(POLICY_HEADS)) polProblems.push(`policy statements ${JSON.stringify(pol.map(head))}`);
  const anywhere = (blank.match(/\b(?:create|alter|drop)\s+policy\b/gi) ?? []).length;
  if (anywhere !== POLICY_HEADS.length) polProblems.push(`${anywhere} policy statements in the code, the blocks included`);
  if (/\balter\s+policy\b/i.test(blank)) polProblems.push("an alter policy");
  out.policies = polProblems;

  // 3: the create policy
  const create = top.find((s) => s.startsWith('create policy "admins create own invitations"'));
  const createProblems: string[] = [];
  if (!create) createProblems.push("no create policy \"admins create own invitations\"");
  else {
    const rest = create.slice(head(create).length).trim();
    const m = /^for insert to authenticated with check \((.*)\)$/.exec(rest);
    if (!m) createProblems.push(`reads ${JSON.stringify(rest)}`);
    else {
      const body = m[1].trim();
      const tests = body.split(/\s+and\s+/).map((t) => t.trim());
      if (JSON.stringify(tests) !== JSON.stringify(CREATE_TESTS)) createProblems.push(`tests ${JSON.stringify(tests)}`);
      if (/\bor\b/.test(body)) createProblems.push("an or in the with check");
      if (/'super_owner'|'owner'/.test(body)) createProblems.push("a role above admin in the with check");
    }
    if (/\busing\b/.test(rest)) createProblems.push("a using clause");
  }
  out.create = createProblems;

  // 4: the delete policy
  const del = top.find((s) => s.startsWith('create policy "admins delete invitations"'));
  const delRest = del ? del.slice(head(del).length).trim() : null;
  out.delete = delRest === "for delete to authenticated using (public.is_org_admin(organization_id))" ? [] : [`reads ${JSON.stringify(delRest)}`];

  // 5: the read policy is kept and not restated
  out.read = top.filter((s) => s.includes("admins read invitations")).map((s) => `names the read policy: ${s.slice(0, 80)}`);

  // 6: exactly four privilege statements, anywhere in the code
  const priv = top.filter((s) => /^(?:grant|revoke)\b/.test(s));
  const privProblems: string[] = [];
  if (JSON.stringify(priv) !== JSON.stringify(PRIVILEGES)) privProblems.push(`privilege statements ${JSON.stringify(priv)}`);
  const privAnywhere = (blank.match(/\b(?:grant|revoke)\s/gi) ?? []).length;
  if (privAnywhere !== PRIVILEGES.length) privProblems.push(`${privAnywhere} privilege statements in the code, the blocks included`);
  out.privileges = privProblems;

  // 7: no relation, column, index or function, and no row written
  const forbidden: Array<[string, RegExp]> = [
    ["create table", /\bcreate\s+(?:or\s+replace\s+)?(?:(?:temp|temporary|unlogged)\s+)?table\b/i],
    ["create view", /\bcreate\s+(?:or\s+replace\s+)?(?:(?:temp|temporary|recursive)\s+)?(?:materialized\s+)?view\b/i],
    ["create index", /\bcreate\s+(?:unique\s+)?index\b/i],
    ["create function", /\bcreate\s+(?:or\s+replace\s+)?(?:function|procedure)\b/i],
    ["create trigger", /\bcreate\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\b/i],
    ["create sequence or type", /\bcreate\s+(?:sequence|type)\b/i],
    ["add column", /\badd\s+column\b/i],
    ["insert into", /\binsert\s+into\b/i],
    ["delete from", /\bdelete\s+from\b/i],
    ["update public.", /\bupdate\s+(?:only\s+)?public\./i],
    ["truncate", /\btruncate\b/i],
    ["execute", /\bexecute\b/i],
    ["security definer", /\bsecurity\s+definer\b/i],
  ];
  out.creates = forbidden.filter(([, re]) => re.test(blank)).map(([w]) => w);
  return out;
}
const allMigrationProblems = (sql: string) => Object.values(migrationRules(sql)).flat();

/** The columns of 0121's column grant to authenticated (empty when there is none). */
function grantedColumns(sql: string): string[] {
  for (const s of statements(stripComments(sql)).map(norm)) {
    const m = /^grant insert \(([^)]*)\) on public\.invitations to authenticated$/.exec(s);
    if (m) return m[1].split(",").map((c) => c.trim());
  }
  return [];
}

/* ---------------------------------------------------------------------------
 * The write sites: every `.from("invitations")` under app/ and lib/.
 * ------------------------------------------------------------------------- */

/** JS/TS comments dropped; strings and template literals kept. */
const stripJsComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, (t) =>
    t.startsWith("/*") || t.startsWith("//") ? " " : t,
  );

/** The top-level keys of the object literal that opens at `src[open]` (a spread reads "..."). */
function objectKeys(src: string, open: number): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== ch) j += src[j] === "\\" ? 2 : 1;
      i = j;
      continue;
    }
    if (ch === "{" || ch === "[" || ch === "(") depth++;
    else if (ch === "}" || ch === "]" || ch === ")") {
      depth--;
      if (depth === 0) {
        parts.push(src.slice(start, i));
        break;
      }
    } else if (ch === "," && depth === 1) {
      parts.push(src.slice(start, i));
      start = i + 1;
    }
  }
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      if (p.startsWith("...")) return "...";
      const m = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][\w$]*))\s*(?::|$)/.exec(p);
      return m ? (m[1] ?? m[2] ?? m[3]) : `? ${p.slice(0, 30)}`;
    });
}

type Write = { verb: string; receiver: string; keys: string[][] | null };

/** Every call on the table in one file: its verb, its receiver and, for an insert, the keys of each row. */
function tableCalls(src: string): Write[] {
  const code = stripJsComments(src);
  const out: Write[] = [];
  for (const m of code.matchAll(/\.\s*from\(\s*["'`]invitations["'`]\s*\)/g)) {
    const before = code.slice(0, m.index).trimEnd();
    const receiver = /([A-Za-z_$][\w$]*(?:\(\s*\))?)$/.exec(before)?.[1]?.replace(/\s+/g, "") ?? "?";
    const after = code.slice(m.index + m[0].length);
    const call = /^\s*\.\s*(\w+)\s*\(\s*/.exec(after);
    const verb = call?.[1] ?? "?";
    let keys: string[][] | null = null;
    if (verb === "insert" || verb === "upsert") {
      const at = m.index + m[0].length + (call?.[0].length ?? 0);
      const first = code[at];
      if (first === "{") keys = [objectKeys(code, at)];
      else if (first === "[") {
        keys = [];
        let depth = 0;
        for (let i = at; i < code.length; i++) {
          if (code[i] === "[") depth++;
          else if (code[i] === "]") {
            depth--;
            if (depth === 0) break;
          } else if (code[i] === "{" && depth === 1) {
            keys.push(objectKeys(code, i));
            let d = 0;
            for (; i < code.length; i++) {
              if (code[i] === "{") d++;
              else if (code[i] === "}" && --d === 0) break;
            }
          }
        }
      } else keys = [["? not an object literal"]];
    }
    out.push({ verb, receiver, keys });
  }
  return out;
}

const WRITE_VERBS = new Set(["insert", "update", "delete", "upsert"]);
const sourceFiles = (dir: string): string[] => {
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((d) =>
    d.name === "node_modules" ? [] : d.isDirectory() ? sourceFiles(path.posix.join(dir, d.name)) : /\.(?:[cm]?[jt]sx?)$/.test(d.name) ? [path.posix.join(dir, d.name)] : [],
  );
};

/** Cases 8 and 9 on a set of source files: each answers the lines that break it. */
function writeSiteRules(sources: Map<string, string>, columns: string[]) {
  const inserts: string[] = [];
  const sites: string[] = [];
  const defs: string[] = [];
  const want = [...columns].sort();
  const seen: Record<string, string[]> = {};
  for (const [file, src] of sources) {
    const calls = tableCalls(src);
    for (const c of calls) {
      if (c.verb === "insert" && c.receiver === "supabase") {
        for (const k of c.keys ?? [["? no keys"]]) {
          if (JSON.stringify([...k].sort()) !== JSON.stringify(want)) inserts.push(`${file}: a session insert names ${JSON.stringify(k)}`);
        }
      }
      if (c.verb === "upsert") sites.push(`${file}: an upsert`);
    }
    const writes = calls.filter((c) => WRITE_VERBS.has(c.verb) || c.verb === "?").map((c) => `${c.verb} ${c.receiver}`);
    if (writes.length) seen[file] = writes;
  }
  for (const file of [...new Set([...Object.keys(seen), ...Object.keys(WRITE_SITES)])].sort()) {
    const got = [...(seen[file] ?? [])].sort();
    const listed = [...(WRITE_SITES[file] ?? [])].sort();
    if (JSON.stringify(got) !== JSON.stringify(listed)) sites.push(`${file}: writes ${JSON.stringify(got)}, listed ${JSON.stringify(listed)}`);
    const src = sources.get(file);
    if (src === undefined) continue;
    for (const receiver of new Set(listed.map((w) => w.split(" ")[1]))) {
      for (const re of CLIENT_DEFS[receiver] ?? [/(?!)/]) {
        if (!re.test(src)) defs.push(`${file}: ${receiver} is not made by ${re.source.slice(0, 60)}`);
      }
    }
  }
  return { inserts, sites: [...sites, ...defs] };
}

/** Case 10: the migrations holding a policy, privilege or row security statement on the table. */
function tableRuleFiles(migrations: Map<string, string>): string[] {
  const TABLE = String.raw`(?:"?public"?\s*\.\s*)?"?invitations"?(?![\w$])`;
  const res = [
    new RegExp(String.raw`\b(?:create|alter|drop)\s+policy\s+(?:if\s+exists\s+)?(?:"(?:[^"]|"")+"|[\w$]+)\s+on\s+${TABLE}`, "i"),
    new RegExp(String.raw`\b(?:grant|revoke)\b[^;]*\bon\s+(?:table\s+)?${TABLE}`, "i"),
    /\b(?:grant|revoke)\b[^;]*\bon\s+all\s+tables\s+in\s+schema\s+"?public"?/i,
    /\balter\s+default\s+privileges\b/i,
    new RegExp(String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${TABLE}`, "i"),
  ];
  return [...migrations]
    .filter(([, sql]) => {
      const blank = blankStrings(stripComments(sql));
      return res.some((re) => re.test(blank));
    })
    .map(([f]) => f)
    .sort();
}

/** The text from a marker line to the end marker line, both included; null unless each appears exactly once. */
function markedBlock(text: string, begin: string, end: string): string | null {
  const count = (t: string) => text.split(t).length - 1;
  if (count(begin) !== 1 || count(end) !== 1) return null;
  const b = text.indexOf(begin);
  const e = text.indexOf(end);
  return e > b ? text.slice(b, e + end.length) : null;
}

/** A header as prose: the comment lines before `begin;`, their markers dropped, joined by spaces. */
function headerProse(sql: string): string {
  const at = /^begin;[ \t]*$/m.exec(sql);
  const top = at ? sql.slice(0, at.index) : "";
  return top.replace(/^--[ \t]?/gm, "").replace(/\s+/g, " ").trim();
}

/* ---------------------------------------------------------------------------
 * The cases
 * ------------------------------------------------------------------------- */

const migrations = new Map(
  fs.readdirSync(path.join(root, MIG_DIR)).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort().map((f) => [f, read(`${MIG_DIR}/${f}`)] as const),
);
const rule = migrations.get(RULE_FILE) ?? "";
const sources = new Map([...sourceFiles("app"), ...sourceFiles("lib")].map((f) => [f, read(f)] as const));
const columns = grantedColumns(rule);

console.log("migration 0121");
if (migrations.has(RULE_FILE)) {
  pass++;
  console.log(`  ✓ ${RULE_FILE} is written`);
} else {
  fail++;
  console.log(`  ✗ ${RULE_FILE} is not written yet`);
}
const r = migrationRules(rule);
/** A case that reads 0121's text fails while the file is absent, also where an empty text breaks nothing. */
const absent = migrations.has(RULE_FILE) ? [] : [`${RULE_FILE} is absent`];
eq("0121 is one transaction with a 5 s lock timeout and ends with the schema reload", r.transaction, []);
eq("its policy statements are exactly five", r.policies, []);
eq("the create policy is for insert, to authenticated, with five tests joined by and", r.create, []);
eq("the delete policy is for delete, to authenticated, on is_org_admin(organization_id)", r.delete, []);
eq("the read policy is kept and not restated", [...absent, ...r.read], []);
eq("its privilege statements are exactly four", r.privileges, []);
eq("it creates no relation, column, index or function and writes no row", [...absent, ...r.creates], []);

console.log("\nthe write sites under app/ and lib/");
const w = writeSiteRules(sources, columns);
eq("every session insert under app/ and lib/ names exactly the granted columns", columns.length === 4 ? w.inserts : [`the grant names ${JSON.stringify(columns)}`, ...w.inserts], []);
eq("only the listed files write the table", w.sites, []);

console.log("\nthe other migrations");
eq("only 0005 and 0121 hold a policy or a privilege statement on public.invitations", tableRuleFiles(migrations), TABLE_RULE_FILES);

console.log("\nthe ops files and docs/MIGRATIONS.md");
const afterOps = readIf(AFTER_CHECKS);
const inFile = markedBlock(rule, AFTER_BEGIN, AFTER_END);
const alone = markedBlock(afterOps, AFTER_BEGIN, AFTER_END);
const afterStmts = statements(stripComments(afterOps)).map(norm);
eq(
  "the after-checks run alone are the after-checks of 0121",
  {
    same: inFile !== null && inFile === alone,
    shape: [afterStmts[0], afterStmts.length, afterStmts.at(-1), afterStmts.slice(1, -1).every(isDo)],
    commit: /\bcommit\s*;/i.test(stripComments(afterOps)),
  },
  { same: true, shape: ["begin", 3, "rollback", true], commit: false },
);

const beforeOps = readIf(BEFORE_CHECKS);
const selectBlock = markedBlock(beforeOps, SELECT_BEGIN, SELECT_END);
const beforeStmts = statements(stripComments(beforeOps)).map(norm);
const beforeBlank = blankStrings(stripComments(beforeOps));
const WRITE_WORDS =
  /\b(?:insert|update|delete|merge|truncate|create|alter|drop|grant|revoke|comment\s+on|copy|call|do|execute|perform|set|reset|lock|vacuum|analyze|refresh|notify|listen|begin|commit|rollback|savepoint|cluster|reindex|discard|import)\b/gi;
eq(
  "the before-check only reads",
  {
    marked: selectBlock !== null,
    statements: beforeStmts.length,
    select: /^(?:with|select)\b/.test(beforeStmts[0] ?? ""),
    insideMarkers: selectBlock !== null && statements(stripComments(selectBlock)).length === 1,
    writes: [...new Set((beforeBlank.match(WRITE_WORDS) ?? []).map((x) => x.toLowerCase()))],
  },
  { marked: true, statements: 1, select: true, insideMarkers: true, writes: [] },
);

const reverse = readIf(REVERSE);
const reverseStmts = statements(stripComments(reverse)).map((s) => (isDo(s) ? (/0121 reverse after-check/.test(s) ? "do: 0121 reverse after-check" : "do: another block") : norm(s)));
eq("the reverse restores 0005's write policy and the privileges the routes use", reverseStmts, REVERSE_STATEMENTS);
eq(
  "the reverse grants nothing to anon and no update",
  [...(exists(REVERSE) ? [] : [`${REVERSE} is absent`]), ...reverseStmts.filter((s) => /^grant\b/.test(s) && (/\banon\b/.test(s) || /\bupdate\b/.test(s)))],
  [],
);

const doc = readIf(DOC);
const docProse = doc.replace(/\s+/g, " ");
eq(
  "docs/MIGRATIONS.md and 0121's header carry the same re-paste sentence",
  {
    header: headerProse(rule).includes(REPASTE),
    doc: docProse.includes(REPASTE),
    named: [RULE_FILE, BEFORE_CHECKS, AFTER_CHECKS, REVERSE].filter((f) => !doc.includes(f)),
  },
  { header: true, doc: true, named: [] },
);

console.log("\nplanted cases: each rule fires");
/** The text with its last occurrence of `from` replaced: in 0121 that is the statement, after the header's prose. */
const plant = (name: string, base: string, from: string, to: string) => {
  const at = base.lastIndexOf(from);
  if (at < 0) {
    eq(`${name} (the text to plant in is there)`, false, true);
    return null;
  }
  return base.slice(0, at) + to + base.slice(at + from.length);
};
/** A planted text breaks the rule, and the same text unplanted does not: the rule fires because of the plant. */
const fires = (name: string, base: string, planted: string | null, problems: (text: string) => string[]) => {
  if (planted === null) return;
  eq(`each rule fires: ${name}`, { unplanted: problems(base), planted: problems(planted).length > 0 }, { unplanted: [], planted: true });
};
const ruleProblems = (sql: string) => [...allMigrationProblems(sql), ...writeSiteRules(sources, grantedColumns(sql)).inserts];
fires("the role list gains 'super_owner'", rule, plant("super_owner", rule, "role in ('user', 'data_analyst', 'admin')", "role in ('user', 'data_analyst', 'admin', 'super_owner')"), ruleProblems);
fires("for insert becomes for all", rule, plant("for all", rule, "on public.invitations for insert to authenticated", "on public.invitations for all to authenticated"), ruleProblems);
fires("an added grant update", rule, plant("grant update", rule, "grant all on public.invitations to service_role;", "grant all on public.invitations to service_role;\ngrant update (role) on public.invitations to authenticated;"), ruleProblems);
fires("a fifth column in the grant", rule, plant("fifth column", rule, "grant insert (organization_id, email, role, invited_by)", "grant insert (organization_id, email, role, invited_by, expires_at)"), ruleProblems);
fires("to authenticated removed", rule, plant("to authenticated", rule, "on public.invitations for insert to authenticated", "on public.invitations for insert"), ruleProblems);
fires("an or added to the with check", rule, plant("or", rule, "and accepted_by is null", "or accepted_by is null"), ruleProblems);
const routeFile = "app/api/invitations/route.ts";
const routeSrc = sources.get(routeFile) ?? "";
const insertsWith = (file: string) => (src: string) => writeSiteRules(new Map([...sources, [file, src]]), columns).inserts;
fires("a route insert with a fifth key expires_at", routeSrc, plant("expires_at", routeSrc, "invited_by: user.id,", "invited_by: user.id,\n      expires_at: new Date().toISOString(),"), insertsWith(routeFile));
const cancelFile = "app/api/invitations/[id]/route.ts";
const cancelSrc = sources.get(cancelFile) ?? "";
const sitesWith = (file: string) => (src: string) => writeSiteRules(new Map([...sources, [file, src]]), columns).sites;
fires("a session update on the table", cancelSrc, plant("update", cancelSrc, '.from("invitations").delete()', '.from("invitations").update({ role: "admin" })'), sitesWith(cancelFile));
const laterFiles = (sql: string) =>
  tableRuleFiles(sql ? new Map([...migrations, ["0122_planted.sql", sql]]) : migrations).filter((f) => !TABLE_RULE_FILES.includes(f));
fires("a later migration 0122_planted.sql with a policy on the table", "", 'create policy "planted" on public.invitations for select to authenticated using (true);\n', laterFiles);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
