/**
 * Source scan of the six sites that add an existing account to an
 * organisation or start a session for one (ADR 0038, decision 2):
 *
 *   P1  app/api/users/route.ts                      POST
 *   P2  app/api/users/bulk/route.ts                 POST
 *   P3  app/api/integrations/employees/route.ts     PUT (create branch)
 *   P4  app/api/invitations/accept/route.ts         POST
 *   P5  app/api/super/tenants/[id]/admins/route.ts  POST
 *   P6  app/api/integrations/sso-link/route.ts      POST
 *
 * Each calls lib/users/attach-guard.ts before its first write for that
 * account (or, for P6, before it reads the account and makes a link). The
 * check is an order of string indexes inside the handler's own text.
 *
 * The account lookup: P1 to P5 find the account through the helper's paged
 * lookup (findAccountByEmail or readAccounts), never a listUsers( call of
 * their own, and P1 to P4 read an "already registered" answer of
 * createUser( or generateLink( with isAlreadyRegistered(.
 *
 * The closed list: exactly five files under app/, lib/ and
 * supabase/functions/ insert or upsert organization_members (P1 to P5). A
 * sixth writer fails this scan until it is reviewed. Planted cases at the
 * end prove that both parts fire.
 *
 * Text only: no TypeScript program, no database, no network.
 *
 * Run:  npx tsx tests/unit/attach-guard-sites.test.ts   (or npm run test:unit)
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

const P1 = "app/api/users/route.ts";
const P2 = "app/api/users/bulk/route.ts";
const P3 = "app/api/integrations/employees/route.ts";
const P4 = "app/api/invitations/accept/route.ts";
const P5 = "app/api/super/tenants/[id]/admins/route.ts";
const P6 = "app/api/integrations/sso-link/route.ts";
const SITES = [P1, P2, P3, P4, P5, P6];
/** The five files that write organization_members (P1 to P5). */
const WRITERS = [P1, P2, P3, P4, P5].sort();

/** The text of one exported handler: from its declaration to the next exported function. */
function handler(src: string, name: string): string {
  const start = src.search(new RegExp(`export\\s+async\\s+function\\s+${name}\\s*\\(`));
  if (start < 0) return "";
  const rest = src.slice(start + 1);
  const next = rest.search(/\nexport\s+(async\s+)?function\s/);
  return next < 0 ? src.slice(start) : src.slice(start, start + 1 + next);
}

/** The first index of a marker (a plain string or a pattern), or -1. */
const at = (text: string, marker: string | RegExp, from = 0): number => {
  if (typeof marker === "string") return text.indexOf(marker, from);
  const m = new RegExp(marker.source, marker.flags.replace("g", "") + "g");
  m.lastIndex = from;
  const hit = m.exec(text);
  return hit ? hit.index : -1;
};

const write = (table: string, ops = "insert|upsert|update|delete") =>
  new RegExp(`\\.from\\(\\s*["']${table}["']\\s*\\)\\s*\\.(?:${ops})\\(`);
const PROFILES_WRITE = write("profiles", "insert|upsert|update");
const MEMBERS_WRITE = write("organization_members");

/**
 * Every marker in `before` is present and comes before every marker in
 * `after`, which are present too. Answers the list of what does not hold.
 */
function order(text: string, before: Array<string | RegExp>, after: Array<string | RegExp>, from = 0): string[] {
  const problems: string[] = [];
  const name = (m: string | RegExp) => (typeof m === "string" ? m : `/${m.source}/`);
  for (const b of before) {
    const i = at(text, b, from);
    if (i < 0) { problems.push(`missing ${name(b)}`); continue; }
    for (const a of after) {
      const j = at(text, a, from);
      if (j < 0) problems.push(`missing ${name(a)}`);
      else if (i > j) problems.push(`${name(b)} after ${name(a)}`);
    }
  }
  return [...new Set(problems)];
}

/** P1's rule, as a function of the handler's text, so a planted text can be scanned too. */
function p1Problems(post: string): string[] {
  return order(post, ["readMemberships(", "attachRefused("], ["createUser(", "generateLink(", PROFILES_WRITE, MEMBERS_WRITE]);
}

/**
 * The files that insert or upsert organization_members: a `.from(...)` with
 * the table's name followed by .insert( or .upsert(, or a variable bound to
 * the name and used that way. A name held anywhere else (outside .from( and
 * the read helpers fetchByIds and fetchAll) cannot be followed by this scan,
 * so it is reported too.
 */
function membershipWriters(files: Array<{ rel: string; text: string }>): { writers: string[]; unfollowed: string[] } {
  const writers = new Set<string>();
  const unfollowed = new Set<string>();
  const direct = /\.from\(\s*["']organization_members["']\s*\)\s*\.(?:insert|upsert)\(/;
  for (const { rel, text } of files) {
    if (direct.test(text)) writers.add(rel);
    for (const m of text.matchAll(/(?:const|let|var)\s+(\w+)\s*(?::[^=]+)?=\s*["']organization_members["']/g)) {
      if (new RegExp(`\\.from\\(\\s*${m[1]}\\s*\\)\\s*\\.(?:insert|upsert)\\(`).test(text)) writers.add(rel);
    }
    for (const m of text.matchAll(/["']organization_members["']/g)) {
      const before = text.slice(Math.max(0, m.index! - 200), m.index!);
      const inFrom = /\.from\(\s*$/.test(before);
      const inReader = /\b(?:fetchByIds|fetchAll)(?:<[^>]*>)?\(\s*\w+\s*,\s*$/.test(before);
      if (!inFrom && !inReader) unfollowed.add(rel);
    }
  }
  return { writers: [...writers].sort(), unfollowed: [...unfollowed].sort() };
}

function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

console.log("\nthe six sites");
const src = Object.fromEntries(SITES.map((f) => [f, read(f)]));
eq("each of the six route files imports from @/lib/users/attach-guard",
  SITES.filter((f) => !/from\s+["']@\/lib\/users\/attach-guard["']/.test(src[f])), []);

{
  const post = handler(src[P1], "POST");
  eq("P1: the account check comes before the first profiles write and the organization_members write", p1Problems(post), []);
  eq("P1: the employee ID check comes before createUser( and generateLink(",
    order(post, ["EMPLOYEE_ID_TAKEN_MESSAGE"], ["createUser(", "generateLink(", PROFILES_WRITE, MEMBERS_WRITE]), []);
}
{
  const post = handler(src[P2], "POST");
  const mapBuilt = at(post, "for (const u of listed.accounts)");
  const loop = at(post, "for (const i of order)");
  const ties = at(post, "readMemberships(");
  eq("P2: the memberships read comes before the first row's account, profile and member writes",
    [mapBuilt >= 0 && ties > mapBuilt, loop > ties, order(post, ["readMemberships("], ["createUser(", "generateLink(", PROFILES_WRITE, MEMBERS_WRITE])],
    [true, true, []]);
  eq("…inside the row loop, the account check comes before the row's account, profile and member writes",
    [at(post, "attachRefused(", loop) > loop, order(post, ["attachRefused("], ["createUser(", "generateLink(", PROFILES_WRITE, MEMBERS_WRITE], loop)],
    [true, []]);
  eq("P2: the employee ID check comes before createUser( and generateLink(",
    [at(post, "EMPLOYEE_ID_TAKEN_MESSAGE", loop) > loop, order(post, ["EMPLOYEE_ID_TAKEN_MESSAGE"], ["createUser(", "generateLink(", PROFILES_WRITE, MEMBERS_WRITE], loop)],
    [true, []]);
}
{
  const put = handler(src[P3], "PUT");
  const lookup = at(put, "findAccountByEmail(");
  const profilesUpsert = write("profiles", "upsert");
  const membersUpsert = write("organization_members", "upsert");
  eq("P3: the account checks come before the profiles upsert and the organization_members upsert",
    [lookup >= 0 && at(put, "readMemberships(") > lookup,
      order(put, ["readMemberships(", "readPlatformOwnerIds(", "employeeSyncDecision("], ["createUser(", profilesUpsert, membersUpsert], lookup)],
    [true, []]);
  const u = at(put, membersUpsert);
  const upsertObject = u < 0 ? "" : put.slice(u, at(put, "onConflict", u));
  eq("P3: the create branch's organization_members upsert takes its role from the check",
    [upsertObject.length > 0, /\brole:\s*["']/.test(upsertObject), /\brole:\s*keepRole\b/.test(upsertObject), /\bkeepRole\s*=\s*\w+\.keepRole\b/.test(put)],
    [true, false, true, true]);
}
{
  const post = handler(src[P4], "POST");
  eq("P4: the account check comes before updateUserById( and the organization_members upsert",
    order(post, ["readMemberships(", "attachRefused("], ["updateUserById(", write("organization_members", "upsert"), write("invitations", "update"), "signInWithPassword("]), []);
}
{
  const post = handler(src[P5], "POST");
  const priorRead = at(post, '.select("status")');
  eq("P5: the memberships read comes after the read of the person's row and before the profiles write",
    [priorRead >= 0 && at(post, "readMemberships(") > priorRead, order(post, ["readMemberships("], [PROFILES_WRITE, MEMBERS_WRITE])],
    [true, []]);
  const p = at(post, PROFILES_WRITE);
  const profileCall = p < 0 ? "" : post.slice(p, at(post, MEMBERS_WRITE, p + 1));
  eq("P5: a found account's profile is upserted with ignoreDuplicates: true", /ignoreDuplicates:\s*true/.test(profileCall), true);
}
{
  const post = handler(src[P6], "POST");
  eq("P6: the role test, both reads and crmSignInRefused( come before getUserById( and generateLink(",
    order(post, ["isLearnerRole(", "readMemberships(", "readPlatformOwnerIds(", "crmSignInRefused("], ["getUserById(", "generateLink("]), []);
}

console.log("\nthe account lookup");
/** The createUser( and generateLink( calls of a text not followed, within their error branch, by isAlreadyRegistered(. */
function unreadRefusals(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(createUser|generateLink)\(/g)) {
    if (!/isAlreadyRegistered\(/.test(text.slice(m.index!, m.index! + 700))) out.push(m[1]);
  }
  return out;
}
{
  const handlers: Array<[string, string]> = [[P1, "POST"], [P2, "POST"], [P3, "PUT"], [P4, "POST"], [P5, "POST"]];
  eq("P1 to P5 look the account up through findAccountByEmail( or readAccounts(, and no route file of theirs calls listUsers( itself",
    [
      handlers.filter(([f, h]) => !/\b(?:findAccountByEmail|readAccounts)\(/.test(handler(src[f], h))).map(([f]) => f),
      handlers.filter(([f]) => /\.listUsers\(/.test(src[f])).map(([f]) => f),
    ],
    [[], []]);
  eq("P1 to P4 read an already-registered answer of createUser( and generateLink( with isAlreadyRegistered(",
    handlers.slice(0, 4).map(([f, h]) => [f, unreadRefusals(handler(src[f], h))]),
    handlers.slice(0, 4).map(([f]) => [f, []]));
  eq("…a planted call without it fails the scan",
    unreadRefusals('const { error } = await svc.auth.admin.createUser({ email });\nif (error) return NextResponse.json({ error: error.message }, { status: 400 });'),
    ["createUser"]);
}

console.log("\nthe closed list of membership writers");
const files = ["app", "lib", "supabase/functions"]
  .flatMap((d) => walk(path.join(root, d)))
  .map((p) => ({ rel: path.relative(root, p).split(path.sep).join("/"), text: fs.readFileSync(p, "utf8") }));
{
  const found = membershipWriters(files);
  eq("no other file under app/, lib/ or supabase/functions/ inserts or upserts organization_members",
    [found.writers, found.unfollowed], [WRITERS, []]);
}

console.log("\nplanted cases");
{
  const planted = `export async function POST(request: Request) {
  const found = list.find((u) => u.email === email);
  await svc.from("profiles").upsert({ id: found.id, email }, { onConflict: "id" });
  const m = await readMemberships(svc, [found.id]);
  if (attachRefused(m.byUser.get(found.id) ?? [], org.id)) return refused();
  const { data } = await svc.auth.admin.createUser({ email, password });
  await svc.auth.admin.generateLink({ type: "invite", email });
  await svc.from("organization_members").insert({ organization_id: org.id, user_id: found.id });
}`;
  eq("a planted route whose check follows its profile write fails the scan", p1Problems(handler(planted, "POST")).length > 0, true);
}
{
  const sixth = { rel: "lib/planted/sixth.ts", text: 'export async function add(svc) {\n  await svc\n    .from("organization_members")\n    .insert({ organization_id: "o", user_id: "u" });\n}\n' };
  const held = { rel: "lib/planted/held.ts", text: 'const T = "organization_members";\nexport async function add(svc) {\n  await svc.from(T).upsert({ organization_id: "o", user_id: "u" });\n}\n' };
  const found = membershipWriters([...files, sixth, held]);
  eq("a planted sixth membership writer fails the scan", found.writers, [...WRITERS, held.rel, sixth.rel].sort());
  eq("…and a table name held outside .from( is reported", found.unfollowed, [held.rel]);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
