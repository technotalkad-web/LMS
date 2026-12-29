/**
 * Where the release switches are read (ADR 0033 steps 2, 3 and 5): a source
 * scan of app/, lib/ and components/. This file holds the Journeys half. The
 * CRM half adds one entry to HALVES (its closed and inert lists) with the
 * build of ADR 0033 step 3; rules 4 and 5 cover both switches already.
 *
 *   1. Every route file under the half's folder is closed: each HTTP method
 *      it exports calls the switch (or another call the half accepts), or
 *      the file is a named exception.
 *   2. Every file whose code names one of the half's marks (a journey table
 *      or function, a journey route, page or mail event, the manager's
 *      reminder) is on exactly one list: closed, inert (with the reason
 *      nothing happens there while the switch is off) or core. A file on no
 *      list fails, and so does a listed file that names nothing. Comments
 *      and import paths are not code that names a mark.
 *   3. In a closed file the switch is read after the file's own access calls
 *      and before anything else is awaited or written ("answer"), or every
 *      mark in the function stands inside the arm the switch opens ("hide").
 *   4. No "use client" file imports a switch module, and neither name
 *      appears with NEXT_PUBLIC_.
 *   5. The core never imports either switch.
 *
 * It reads the source with TypeScript's parser: no type checker, no network.
 * It is a tripwire. The off answers themselves are held by
 * journeys-switch.test.ts, manager-remind-calls.test.ts and
 * journey-nudges-switch.test.ts. Planted sources at the end prove that each
 * rule fails.
 *
 * Run:  node scripts/run-unit-tests.mjs release-switch-sites   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

/* ---------------- the lists ---------------- */

type Site = {
  /** "methods": every HTTP method the file exports; else the file's own functions by name ("default" for a page). */
  fns: "methods" | string[];
  /** The access calls that come before the switch; none = the switch comes first. */
  after: string[];
  /** "answer": the function ends there when the switch is off. "hide": only the marked parts are left out. */
  how: "answer" | "hide";
  /** The rest of the condition, for a switch that closes one case of the function only. */
  only?: string;
};
type Half = {
  /** The function that reads the switch, and its module. */
  switch: string;
  module: string;
  folder: string;
  /** The calls that close a route file under the folder. */
  closedBy: string[];
  exceptions: string[];
  marks: RegExp;
  /** A mark that is a property and its value. */
  property?: [string, string];
  /** `heldBy`: the test that holds a file whose switch does not come first, with the reason. */
  closed: Record<string, Site | { heldBy: string; why: string }>;
  inert: Record<string, string>;
};

const LEARNER = "app/[org]/(learner)/", ADMIN = "app/[org]/(admin)/";
/**
 * The app makes a program only through the closed route. The database still
 * lets an administrator's own session insert one (0058's policies), which no
 * switch closes: the release's count of programs watches for it.
 */
const NEEDS_PROGRAM = "needs a program row, and the app makes one only through the closed program route";
const JOURNEYS: Half = {
  switch: "journeysEnabled",
  module: "lib/journey/flag",
  folder: "app/api/journey/",
  closedBy: ["journeysEnabled"],
  exceptions: [],
  marks: /\bjourney_(?:programs|days|enrollments|versions|day_progress|save_days|repin_enrollments|reminder_counts|record_completion|credit_state|nudge|escalation)\b|\/api\/journey\/|\bjourney-admin\b|\/journey(?=[/?#]|$)|\bsendReminders\b/,
  property: ["target", "journey"],
  closed: {
    [`${LEARNER}layout.tsx`]: { fns: ["default"], after: ["requireOrgAccess"], how: "hide" },
    [`${ADMIN}layout.tsx`]: { fns: ["default"], after: ["requireOrgAccess", "canManage"], how: "hide" },
    [`${LEARNER}journey/page.tsx`]: { fns: ["default"], after: ["requireOrgAccess"], how: "answer" },
    [`${LEARNER}journey/certificate/page.tsx`]: { fns: ["default"], after: ["requireOrgAccess"], how: "answer" },
    [`${ADMIN}journey-admin/page.tsx`]: { fns: ["default"], after: ["requireOrgAccess", "canManage"], how: "answer" },
    [`${LEARNER}dashboard/page.tsx`]: { fns: ["default"], after: ["requireOrgAccess"], how: "hide" },
    "app/api/journey/program/route.ts": { fns: "methods", after: ["ctx"], how: "answer" },
    "app/api/journey/enrollments/route.ts": { fns: "methods", after: ["ctx"], how: "answer" },
    "app/api/manager/remind/route.ts": { fns: "methods", after: ["authorizeManager"], how: "answer", only: 'body.target === "journey"' },
    "app/api/cron/journey-nudges/route.ts": { heldBy: "tests/unit/journey-nudges-switch.test.ts", why: "its alert step runs before the switch (ADR 0033, the note of 2026-12-02)" },
  },
  inert: {
    [`${ADMIN}journey-admin/journey-client.tsx`]: "drawn only by the closed admin page; the routes it calls are closed",
    [`${LEARNER}_components/learner-nav.tsx`]: "shows the item only when the layout says so",
    [`${ADMIN}analytics/page.tsx`]: `the journey section ${NEEDS_PROGRAM}`,
    [`${ADMIN}announcements/announcements-client.tsx`]: "an example address in a field's placeholder",
    [`${ADMIN}master-data/page.tsx`]: `counts the programs: ${NEEDS_PROGRAM}`,
    [`${ADMIN}master-data/content-mapping/page.tsx`]: `lists the programs: ${NEEDS_PROGRAM}`,
    [`${ADMIN}master-data/content-mapping/content-mapping-client.tsx`]: `a link on a program's row: ${NEEDS_PROGRAM}`,
    [`${ADMIN}settings/settings-client.tsx`]: "an admin can edit the two mail texts; nothing sends them",
    [`${ADMIN}tickets/page.tsx`]: `a link on a ticket about a program: ${NEEDS_PROGRAM}`,
    [`${LEARNER}team-performance/[userId]/page.tsx`]: "the reminder button needs an active enrolment; the route it calls is closed",
    "app/api/content-scopes/route.ts": `sets a program's scope: ${NEEDS_PROGRAM}`,
    "app/api/scoring-rules/route.ts": `sets a program's rule: ${NEEDS_PROGRAM}`,
    "app/api/integrations/catalog/route.ts": `a feed for a CRM key: ${NEEDS_PROGRAM}`,
    "app/api/integrations/learner-summary/route.ts": `a feed for a CRM key: ${NEEDS_PROGRAM}`,
    "app/api/integrations/progress/route.ts": `a feed for a CRM key: ${NEEDS_PROGRAM}`,
    "lib/integrations/progress.ts": `the feed's reader: ${NEEDS_PROGRAM}`,
    "lib/journey/credits-read.ts": "a reader, given enrolments by its caller",
    "lib/journey/draft-read.ts": "a reader, called by the closed admin page and program route",
    "lib/lrs/context.ts": "names the journey of an attempt that has one",
    "lib/lrs/profile.ts": "the analytics profile's own names",
    "lib/lrs/sweep.ts": `forwards journey completions: ${NEEDS_PROGRAM}`,
    "lib/manager/actions.ts": "the reminder's sender, called by the closed remind route only",
    "lib/manager/insights.ts": `the Report Card's journeys: ${NEEDS_PROGRAM}`,
    "lib/notifications/routing.ts": "the list of mail events",
    "lib/notifications/templates.ts": "the default mail texts",
    "lib/notifications/types.ts": "the names of the mail events",
    "lib/reference-codes.ts": `reads a program's code: ${NEEDS_PROGRAM}`,
    "lib/tickets/context.ts": `reads a program's name: ${NEEDS_PROGRAM}`,
  },
};
const HALVES: Half[] = [JOURNEYS];

/** Step 5: scoring, attempts, paths, the two completion routes, the launch and the course access never read a switch. */
const CORE = [
  "lib/scoring/",
  "lib/attempts/",
  "lib/paths/",
  "app/api/scorm/[attemptId]/commit/route.ts",
  "app/api/xapi/statements/route.ts",
  `${LEARNER}courses/[courseId]/launch/page.tsx`,
  "lib/auth/course-access.ts",
];
const inCore = (rel: string) => CORE.some((c) => (c.endsWith("/") ? rel.startsWith(c) : rel === c));

/** Both switches (step 1), for rules 4 and 5. */
const SWITCHES = [
  { name: "PRODUCT_JOURNEYS", module: "lib/journey/flag" },
  { name: "CRM_INTEGRATION", module: "lib/integrations/flag" },
];

/* ---------------- reading a source ---------------- */

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const WRITES = ["insert", "update", "upsert", "delete", "rpc"];
type Fn = { name: string; body: ts.Node; exported: boolean };

const parsed = new Map<string, ts.SourceFile>();
function parse(rel: string, src: string): ts.SourceFile {
  const key = `${rel}\0${src}`;
  let sf = parsed.get(key);
  if (!sf) parsed.set(key, (sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)));
  return sf;
}
/** The node and everything under it, in source order. */
function under(n: ts.Node): ts.Node[] {
  const out: ts.Node[] = [];
  const visit = (x: ts.Node) => { out.push(x); ts.forEachChild(x, visit); };
  visit(n);
  return out;
}
const calleeName = (c: ts.CallExpression) =>
  ts.isIdentifier(c.expression) ? c.expression.text : ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : "";
const callsOf = (n: ts.Node, names: string[]) =>
  under(n).filter((x): x is ts.CallExpression => ts.isCallExpression(x) && names.includes(calleeName(x)));

/** The functions at the top of a file by name; "default" for the default export. */
function functionsOf(sf: ts.SourceFile): Fn[] {
  const has = (n: ts.Node, k: ts.SyntaxKind) => ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === k);
  const out: Fn[] = [];
  for (const s of sf.statements) {
    if (ts.isExportDeclaration(s)) {
      // A re-export hides its body: named here with no body, so it reads as calling nothing.
      if (s.exportClause && ts.isNamedExports(s.exportClause)) for (const e of s.exportClause.elements) out.push({ name: e.name.text, body: e, exported: true });
      continue;
    }
    const exported = has(s, ts.SyntaxKind.ExportKeyword);
    if (ts.isFunctionDeclaration(s) && s.body) out.push({ name: has(s, ts.SyntaxKind.DefaultKeyword) ? "default" : s.name?.text ?? "", body: s.body, exported });
    if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        const f = d.initializer;
        out.push({ name: d.name.text, body: (ts.isArrowFunction(f) || ts.isFunctionExpression(f)) ? f.body : f, exported });
      }
    }
  }
  return out;
}

const methodsOf = (sf: ts.SourceFile) => functionsOf(sf).filter((f) => f.exported && METHODS.includes(f.name));

/** The nodes of a source that name one of the half's marks. */
function marksIn(root: ts.Node, half: Half): ts.Node[] {
  return under(root).filter((n) => {
    if (half.property && ts.isPropertyAssignment(n) && n.name.getText() === half.property[0]
      && ts.isStringLiteralLike(n.initializer) && n.initializer.text === half.property[1]) return true;
    if (ts.isStringLiteral(n) && (ts.isImportDeclaration(n.parent) || ts.isExportDeclaration(n.parent))) return false;
    const text = ts.isStringLiteralLike(n) || ts.isIdentifier(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) || ts.isJsxText(n) ? n.text : null;
    return text !== null && half.marks.test(text);
  });
}

/** The project modules a source imports (static, re-exported, dynamic or required), without an extension. */
function importsOf(rel: string, sf: ts.SourceFile): string[] {
  const out: string[] = [];
  const add = (spec: string) => {
    const s = spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? path.posix.join(path.posix.dirname(rel), spec) : spec;
    out.push(path.posix.normalize(s).replace(/\.(ts|tsx|js)$/, ""));
  };
  for (const n of under(sf)) {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) add(n.moduleSpecifier.text);
    if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require")) && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) add(n.arguments[0].text);
  }
  return out;
}
const isClient = (sf: ts.SourceFile) => {
  const first = sf.statements[0];
  return !!first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use client";
};

/* ---------------- rule 3 ---------------- */

const flat = (n: ts.Node) => n.getText().replace(/\s+/g, " ");
/** Whether a statement leaves the function: return, throw or notFound(). */
function leaves(s: ts.Statement): boolean {
  if (ts.isBlock(s)) return s.statements.length > 0 && leaves(s.statements[s.statements.length - 1]);
  return ts.isReturnStatement(s) || ts.isThrowStatement(s) || (ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) && calleeName(s.expression) === "notFound");
}
/** Whether a node stands in the arm that only an ON switch opens. */
function insideOnArm(node: ts.Node, stop: ts.Node, sw: string): boolean {
  const on = (cond: ts.Expression) => callsOf(cond, [sw]).length > 0 && !under(cond).some((x) => ts.isPrefixUnaryExpression(x) && callsOf(x, [sw]).length > 0)
    && !under(cond).some((x) => ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.BarBarToken);
  for (let n = node; n !== stop && n.parent; n = n.parent) {
    const p = n.parent;
    if (ts.isIfStatement(p) && p.thenStatement === n && on(p.expression)) return true;
    if (ts.isConditionalExpression(p) && p.whenTrue === n && on(p.condition)) return true;
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && p.right === n && on(p.left)) return true;
  }
  return false;
}
/** What is wrong with the switch in one function; [] when nothing is. */
function siteProblems(fn: Fn, site: Site, half: Half): string[] {
  const reads = callsOf(fn.body, [half.switch]);
  if (reads.length === 0) return ["does not read the switch"];
  const missing = site.after.filter((a) => callsOf(fn.body, [a]).length === 0);
  if (missing.length > 0) return missing.map((m) => `does not call ${m}`);
  const accessEnd = site.after.length === 0 ? fn.body.getStart() : Math.max(...site.after.map((a) => callsOf(fn.body, [a])[0].getEnd()));
  if (reads[0].getStart() < accessEnd) return ["reads the switch before the access check"];
  if (site.how === "hide") {
    return marksIn(fn.body, half).some((m) => !insideOnArm(m, fn.body, half.switch)) ? ["names a mark outside the switch's arm"] : [];
  }
  const out: string[] = [];
  const at = reads[0].getStart();
  const before = under(fn.body).filter((n) => n.getStart() < at);
  if (before.some((n) => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && WRITES.includes(n.expression.name.text))) out.push("writes before the switch");
  if (before.some((n) => ts.isAwaitExpression(n) && n.getStart() > accessEnd)) out.push("awaits something between the access check and the switch");
  const want = site.only ? `${site.only} && !${half.switch}()` : `!${half.switch}()`;
  const ends = ts.isBlock(fn.body) && fn.body.statements.some((s) => ts.isIfStatement(s) && flat(s.expression) === want && s.getStart() <= at && at < s.getEnd() && leaves(s.thenStatement));
  if (!ends) out.push(`does not end on if (${want})`);
  return out;
}

/* ---------------- the scan ---------------- */

type Tree = Map<string, string>;
/** What a source names and imports, kept for the planted trees, which change one file each. */
const known = new WeakMap<ts.SourceFile, { imports: string[]; names: Map<Half, boolean> }>();
function factsOf(rel: string, sf: ts.SourceFile) {
  let k = known.get(sf);
  if (!k) known.set(sf, (k = { imports: importsOf(rel, sf), names: new Map(HALVES.map((h) => [h, marksIn(sf, h).length > 0])) }));
  return k;
}
/** Everything wrong in a tree of sources, one line each. */
function problems(tree: Tree): string[] {
  const out: string[] = [];
  const sources = [...tree].map(([rel, src]) => ({ rel, src, sf: parse(rel, src) }));
  const moduleOf = new Map(sources.map((s) => [s.rel, factsOf(s.rel, s.sf).imports]));
  for (const half of HALVES) {
    // 1. the folder
    for (const { rel, sf } of sources) {
      if (!rel.startsWith(half.folder) || !rel.endsWith("/route.ts") || half.exceptions.includes(rel)) continue;
      const methods = methodsOf(sf);
      for (const m of methods) if (callsOf(m.body, half.closedBy).length === 0) out.push(`1 ${rel} ${m.name}: calls none of ${half.closedBy.join(", ")}`);
    }
    // 2. one list each
    for (const { rel, sf } of sources) {
      const lists = [rel in half.closed && "closed", rel in half.inert && "inert", inCore(rel) && "core"].filter(Boolean);
      const names = factsOf(rel, sf).names.get(half)!;
      if (names && lists.length === 0) out.push(`2 ${rel}: on no list`);
      if (lists.length > 1) out.push(`2 ${rel}: on ${lists.join(" and ")}`);
      if (!names && (rel in half.closed || rel in half.inert)) out.push(`2 ${rel}: listed, names nothing`);
      if (rel in half.inert && moduleOf.get(rel)!.includes(half.module)) out.push(`2 ${rel}: inert, imports the switch`);
    }
    for (const rel of [...Object.keys(half.closed), ...Object.keys(half.inert)]) if (!tree.has(rel)) out.push(`2 ${rel}: listed, no such file`);
    // 3. the closed files
    for (const [rel, site] of Object.entries(half.closed)) {
      if (!tree.has(rel)) continue;
      const sf = parse(rel, tree.get(rel)!);
      if (!moduleOf.get(rel)!.includes(half.module)) out.push(`3 ${rel}: does not import ${half.module}`);
      if ("heldBy" in site) {
        if (callsOf(sf, [half.switch]).length === 0) out.push(`3 ${rel}: does not read the switch`);
        continue;
      }
      const fns = site.fns === "methods" ? methodsOf(sf) : functionsOf(sf).filter((f) => site.fns.includes(f.name));
      if (fns.length < (site.fns === "methods" ? 1 : site.fns.length)) out.push(`3 ${rel}: a listed function is not there`);
      for (const f of fns) for (const p of siteProblems(f, site, half)) out.push(`3 ${rel} ${f.name}: ${p}`);
    }
  }
  // 4 and 5
  for (const { rel, src, sf } of sources) {
    for (const s of SWITCHES) {
      const reads = moduleOf.get(rel)!.includes(s.module);
      if (reads && isClient(sf)) out.push(`4 ${rel}: a client file imports ${s.module}`);
      if (src.includes(`NEXT_PUBLIC_${s.name}`)) out.push(`4 ${rel}: NEXT_PUBLIC_${s.name}`);
      if (reads && inCore(rel)) out.push(`5 ${rel}: the core imports ${s.module}`);
    }
  }
  return out;
}

const ROOT = path.resolve(__dirname, "..", "..");
function readTree(): Tree {
  const tree: Tree = new Map();
  const walk = (dir: string) => {
    for (const d of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${d.name}`;
      if (d.isDirectory()) walk(rel);
      else if (/\.(ts|tsx)$/.test(d.name)) tree.set(rel, fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n"));
    }
  };
  for (const d of ["app", "lib", "components"]) walk(d);
  return tree;
}

function main() {
  const tree = readTree();
  console.log("\nthe repository");
  eq(`non-vacuous: files read (${tree.size})`, tree.size > 300, true);
  eq("each core entry exists", CORE.filter((c) => ![...tree.keys()].some((rel) => (c.endsWith("/") ? rel.startsWith(c) : rel === c))), []);
  eq("nothing is wrong", problems(tree), []);
  for (const half of HALVES) {
    for (const [rel, site] of Object.entries(half.closed)) {
      if ("heldBy" in site) eq(`${rel}: ${site.heldBy} reads it (${site.why})`, fs.readFileSync(path.join(ROOT, site.heldBy), "utf8").includes(half.switch), true);
    }
  }
  for (const s of SWITCHES) {
    eq(`${s.name} has no NEXT_PUBLIC_ form in the settings either`, ["wrangler.toml", "next.config.ts", "scripts/e2e-in-runner.sh", "scripts/lifecycle-nightly.sh"].filter((f) => fs.readFileSync(path.join(ROOT, f), "utf8").includes(`NEXT_PUBLIC_${s.name}`)), []);
  }

  console.log("\nplanted: each rule fails");
  /** The repository's own problems with one file added or replaced. */
  const plant = (rel: string, change: string | ((src: string) => string)) => {
    const src = typeof change === "string" ? change : change(tree.get(rel) ?? "");
    if (tree.get(rel) === src) return ["the planted change changed nothing"];
    return problems(new Map(tree).set(rel, src));
  };
  const PROGRAM = "app/api/journey/program/route.ts", ENROL = "app/api/journey/enrollments/route.ts";
  const GATE = '  if (!journeysEnabled()) return NextResponse.json({ error: "journeys_off" }, { status: 404 });\n';
  const FLAG = 'import { journeysEnabled } from "@/lib/journey/flag";\n';

  eq("1 and 2: a new journey route that reads no switch", plant("app/api/journey/new/route.ts", 'export async function GET() { return db.from("journey_programs").select("id"); }'),
    ["1 app/api/journey/new/route.ts GET: calls none of journeysEnabled", "2 app/api/journey/new/route.ts: on no list"]);
  eq("1: …one of its methods only", plant("app/api/journey/new/route.ts", `${FLAG}export async function GET() { journeysEnabled(); }\nexport const POST = async () => null;`), ["1 app/api/journey/new/route.ts POST: calls none of journeysEnabled"]);
  eq("1: …a method re-exported from elsewhere", plant("app/api/journey/new/route.ts", 'export { GET } from "@/lib/x";'), ["1 app/api/journey/new/route.ts GET: calls none of journeysEnabled"]);
  eq("2: a new page that reads a journey table", plant("app/[org]/(learner)/new/page.tsx", 'export default async function P() { await db.from("journey_enrollments").select("id"); return null; }'), ["2 app/[org]/(learner)/new/page.tsx: on no list"]);
  eq("2: a new link to the journey page", plant("components/new.tsx", "export const L = ({ s }: { s: string }) => <a href={`/${s}/journey`}>x</a>;"), ["2 components/new.tsx: on no list"]);
  eq("2: a new caller of the manager's reminder", plant("lib/new.ts", 'import { sendReminders } from "@/lib/manager/actions";\nexport const go = (a: never) => sendReminders(a, {});'), ["2 lib/new.ts: on no list"]);
  eq("2: a new reminder button for a journey", plant("components/new.tsx", 'export const a = { kind: "remind", target: "journey" };'), ["2 components/new.tsx: on no list"]);
  eq("2: a comment and an import path name nothing", plant("lib/new.ts", '// journey_programs, /api/journey/\nimport { todayStr } from "@/lib/journey/journey";\nexport const t = todayStr;'), []);
  eq("2: a listed file that names nothing", plant("lib/reference-codes.ts", "export const a = 1;"), ["2 lib/reference-codes.ts: listed, names nothing"]);
  eq("2: an inert file that reads the switch", plant("lib/tickets/context.ts", (s) => FLAG + s), ["2 lib/tickets/context.ts: inert, imports the switch"]);
  {
    const without = new Map(tree);
    without.delete("lib/journey/draft-read.ts");
    eq("2: a listed file that is gone", problems(without), ["2 lib/journey/draft-read.ts: listed, no such file"]);
  }

  /** The first POST gate of a route moved to just before `anchor`. */
  const move = (anchor: string) => (s: string) => { const i = s.indexOf(GATE); const t = s.slice(0, i) + s.slice(i + GATE.length); const j = t.indexOf(anchor); return j < 0 ? s : t.slice(0, j) + GATE + t.slice(j); };
  const ENDS = "does not end on if (!journeysEnabled())";
  eq("3: the switch before the access check", plant(ENROL, move("  const c = await ctx(body.orgSlug);\n")), [`3 ${ENROL} POST: reads the switch before the access check`]);
  eq("3: the switch after a read", plant(ENROL, move("  const versionId = ")), [`3 ${ENROL} POST: awaits something between the access check and the switch`]);
  eq("3: the switch after a write", plant(ENROL, move("  return NextResponse.json({\n    ok: true,\n    enrolled")), [`3 ${ENROL} POST: writes before the switch`, `3 ${ENROL} POST: awaits something between the access check and the switch`]);
  eq("3: one method without it", plant(PROGRAM, (s) => { const i = s.indexOf(GATE, s.indexOf("export async function DELETE")); return s.slice(0, i) + s.slice(i + GATE.length); }),
    [`1 ${PROGRAM} DELETE: calls none of journeysEnabled`, `3 ${PROGRAM} DELETE: does not read the switch`]);
  eq("3: read, and nothing done with it", plant(ENROL, (s) => s.replace(GATE, "  journeysEnabled();\n")), [`3 ${ENROL} POST: ${ENDS}`]);
  eq("3: the wrong way round", plant(ENROL, (s) => s.replace(GATE, GATE.replace("!journeysEnabled", "journeysEnabled"))), [`3 ${ENROL} POST: ${ENDS}`]);
  eq("3: in one branch only", plant(ENROL, (s) => s.replace(GATE, `  if (body.program_id) {\n  ${GATE}  }\n`)), [`3 ${ENROL} POST: ${ENDS}`]);
  eq("3: a page that reads before the switch", plant(`${LEARNER}journey/page.tsx`, (s) => s.replace("  if (!journeysEnabled()) notFound();\n", "").replace("  const all = ((enrRows", "  if (!journeysEnabled()) notFound();\n  const all = ((enrRows")),
    [`3 ${LEARNER}journey/page.tsx default: awaits something between the access check and the switch`]);
  eq("3: the admin page's switch before the role check", plant(`${ADMIN}journey-admin/page.tsx`, (s) => s.replace("  if (!journeysEnabled()) notFound();\n", "").replace("  if (!canManage(role))", "  if (!journeysEnabled()) notFound();\n  if (!canManage(role))")),
    [`3 ${ADMIN}journey-admin/page.tsx default: reads the switch before the access check`]);
  eq("3: the reminder closed for every target", plant("app/api/manager/remind/route.ts", (s) => s.replace('body.target === "journey" && !journeysEnabled()', "!journeysEnabled()")),
    ['3 app/api/manager/remind/route.ts POST: does not end on if (body.target === "journey" && !journeysEnabled())']);
  eq("3: a menu item outside the switch", plant(`${ADMIN}layout.tsx`, (s) => s.replace("{manage && journeysEnabled() && <NavItem", "{journeysEnabled() && null}{manage && <NavItem")), [`3 ${ADMIN}layout.tsx default: names a mark outside the switch's arm`]);
  eq("3: …or in an arm that opens without it", plant(`${ADMIN}layout.tsx`, (s) => s.replace("{manage && journeysEnabled() && <NavItem", "{(manage || journeysEnabled()) && <NavItem")), [`3 ${ADMIN}layout.tsx default: names a mark outside the switch's arm`]);
  eq("3: the dashboard's read outside the switch", plant(`${LEARNER}dashboard/page.tsx`, (s) => s.replace("  if (journeysEnabled()) {\n", "  journeysEnabled();\n  {\n")), [`3 ${LEARNER}dashboard/page.tsx default: names a mark outside the switch's arm`]);

  for (const s of SWITCHES) {
    eq(`4: a client file imports ${s.module}`, plant("components/new.tsx", `"use client";\nimport { x } from "@/${s.module}";\nexport const a = x;`), [`4 components/new.tsx: a client file imports ${s.module}`]);
    eq(`4: NEXT_PUBLIC_${s.name}`, plant("lib/new.ts", `export const a = process.env.NEXT_PUBLIC_${s.name};`), [`4 lib/new.ts: NEXT_PUBLIC_${s.name}`]);
    for (const core of ["lib/scoring/policy.ts", "app/api/xapi/statements/route.ts"]) eq(`5: ${core} imports ${s.module}`, plant(core, (src) => `import { x } from "@/${s.module}";\n${src}`), [`5 ${core}: the core imports ${s.module}`]);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main();
