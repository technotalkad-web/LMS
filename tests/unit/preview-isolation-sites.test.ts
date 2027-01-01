/**
 * Guard for ADR 0024 steps 49, 62, 80 and 81 as phase 2 slice P2-3 builds
 * them: a Preview (a staff member's by-role row since the 0107 paste, a
 * Preview by mode from P2-5) never reaches a tenant LRS, a CRM feed or an
 * official report through a raw `course_attempts` read.
 *
 * It reads the sources, not a database. The files are parsed with the
 * TypeScript parser; a read site is a call `.from("course_attempts")`, a
 * call that passes the literal table name to a helper (the analytics
 * page's `fetchByIds(svc, "course_attempts", …)`), or a `.select(…)` whose
 * text embeds `course_attempts(` or `course_attempts!inner(` (the tenant
 * LRS statements source). A site whose chain calls insert, update, upsert
 * or delete is a write and is not read here. A read is filtered when it
 * sits inside `withoutPreviews(…, apply)` (or, for a helper call, passes a
 * function that calls it) and `apply` is the parameter of the function
 * given to `readWithContextFilter(state, (apply) => …)`, the one fallback
 * (`lib/scoring/context-read.ts`), with `state` a variable, a property or a
 * fresh `{ applies: null }`: on a database without 0107 it reads today's
 * select once (`docs/ARCHITECTURE.md` principle 6). A read inside
 * `individualContextOnly(state, …)` (the same rule for its state) takes the
 * Individual context only, which leaves previews out by construction (step
 * 49; which files is tests/unit/enrolment-definition.test.ts (e)). A read
 * that selects previews only (`.eq("context_kind", "preview")`) outside
 * every fallback is the drain's check (only-previews).
 *
 *   (a) the tenant LRS: every course_attempts read under lib/lrs/
 *       (lib/lrs/abandoned.ts included) is filtered, except the listed
 *       selects of a database without 0103 (which has no 0107 either);
 *       every loadAttemptContexts call there passes its caller's decision;
 *       the sweep's state is one per run; the live mirror's organisation
 *       read is filtered; the outbox drainer parks a Preview's rows before
 *       any post ("Resend all history" sets every row back to pending), and
 *       its preview path (previewRowIds and the statement that calls it)
 *       deletes nothing and writes only next_attempt_at and last_error
 *       (preview data is deleted by hand only; reading R26). The callers
 *       of enqueueAbandonedStatements are scanned in
 *       tests/unit/lrs-abandon-sites.test.ts, extended by this slice, not
 *       copied here.
 *   (b) the raw readers (step 49's row): every course_attempts read under
 *       lib/manager/, lib/attention/, lib/integrations/, lib/interactions/,
 *       the admin pages (app/[org]/(admin)/), the Report Card pages
 *       (app/[org]/(learner)/team-performance/), the CRM routes
 *       (app/api/integrations/) and the two learners CSV routes is filtered
 *       or takes the Individual context, except the listed exemptions with
 *       their reason and phase; READERS lists every reader of items 1 to 1c
 *       of the plan, so a new reader fails here until it is filtered and
 *       listed.
 *   (c) the dated interim limits the plan records (P2-3 item 1c).
 *   (d) no ContextFilterState lives at module level (a decision made before
 *       a paste must not outlive its request); every `applies:` an object
 *       literal writes under app/, lib/ and components/ is `null`, and only
 *       the fallback (lib/scoring/attempt-kind.ts) assigns `.applies`.
 *   (e) step 81: only lib/preview/purge.ts names purge_preview_data; the
 *       product-delete routes and the manual delete's route alone import it,
 *       never runs.ts; no workflow and no script outside the migration
 *       rehearsal names the function.
 *   (e2) step 85: the course's and the language's own delete run on the
 *       caller's session (the learner-history guard lets the service role
 *       through), and the course route counts and purges inside its admin
 *       branch alone.
 *   (f) planted sources: the scanner flags what it must.
 *   (g) P2-5 item 5b and item 4 (one person can hold a preview row and a
 *       real row of a course): the listed reads outside the launch page
 *       drop previews through the one fallback, each by its key; the
 *       launch page's own sites are pinned in tests/unit/alds-launch.test.ts
 *       (section 7: its preview branch reads through inLaunchContext, which
 *       this scanner does not follow). The P2-5 review added the grant
 *       decisions (the request, the approval, the bulk and ticket grants,
 *       the forced restart's 23505 path) and the language switch's
 *       in-progress read: none was ever exempt; each is listed here with
 *       its filter, and phase 4 (step 37) and P2-9 replace them. P2-7
 *       replaced the two it named: Continue's wait and the status route read
 *       the learner's rows in the attempt's own context through
 *       readContextResult (lib/scoring/context-read.ts), so a Preview is
 *       another context's row there; the scan pins that neither file reads
 *       course_attempts directly any more, but the status route's own row by
 *       its id. P2-9 replaced the language switch's: the route reads and
 *       abandons the open rows of one context by its key (`context_key`,
 *       never a preview's: the body's preview context is refused before any
 *       read), with no fallback on a database without 0107 (A19); the scan
 *       pins its one read and its abandon to that key.
 *
 *   (h) phase P, the course part (steps 62, 84 and 99): only lib/preview/
 *       reads the two preview tables or judges a preview by the official
 *       rule; every report read of lib/preview/runs.ts names the
 *       organisation; Preview Reports reads through that file alone and links
 *       to no official page, and no page outside it links to it but the menu.
 *
 * Run:  npx tsx tests/unit/preview-isolation-sites.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const root = path.resolve(__dirname, "../..");
const rel = (f: string) => path.relative(root, f).split(path.sep).join("/");
function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(e.name)) out.push(p);
  }
}
const parse = (name: string, src: string) =>
  ts.createSourceFile(name, src, ts.ScriptTarget.Latest, true, /\.tsx$/.test(name) ? ts.ScriptKind.TSX : /\.m?js$/.test(name) ? ts.ScriptKind.JS : ts.ScriptKind.TS);
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

const files: string[] = [];
for (const d of ["app", "lib", "components"]) walk(path.join(root, d), files);
const sources = new Map<string, string>(files.map((f) => [rel(f), fs.readFileSync(f, "utf8")]));

// ---------------------------------------------------------------------------
// The scanner. Pure over (file name, text), so the planted cases of (f) run
// through exactly the code that reads the repository.
// ---------------------------------------------------------------------------
const TABLE = "course_attempts";
const EMBED = /\bcourse_attempts(?:!inner)?\(/;
/** "only-previews": the read selects previews only (`.eq("context_kind", "preview")`) outside every fallback (the drain's check). */
type Filter = "preview" | "individual" | "only-previews" | "none";
type Site = { file: string; fn: string; line: number; kind: "read" | "write"; filter: Filter; column: string | null };

const calleeName = (c: ts.CallExpression): string | null =>
  ts.isIdentifier(c.expression) ? c.expression.text : ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : null;
const isStr = (n: ts.Node | undefined): n is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
  !!n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n));
const within = (inner: ts.Node, outer: ts.Node) => inner.getStart() >= outer.getStart() && inner.getEnd() <= outer.getEnd();
const isFn = (n: ts.Node): n is ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration | ts.MethodDeclaration =>
  ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n);

/** The nearest named function around `n`: a declaration's name, or the variable a function is assigned to. */
function fnName(n: ts.Node): string {
  for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) return p.name.getText();
    if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && ts.isVariableDeclaration(p.parent) && ts.isIdentifier(p.parent.name)) return p.parent.name.text;
  }
  return "(module)";
}

/** The whole call chain a node starts: `.from(…).select(…).eq(…)…` up to its last call. */
function chainOf(n: ts.Node): ts.Node {
  let cur = n;
  for (;;) {
    const p = cur.parent;
    if (p && ts.isPropertyAccessExpression(p) && p.expression === cur && p.parent && ts.isCallExpression(p.parent) && p.parent.expression === p) cur = p.parent;
    else return cur;
  }
}
function chainMethods(n: ts.Node): string[] {
  const out: string[] = [];
  const visit = (x: ts.Node) => {
    if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression)) {
      out.push(x.expression.name.text);
      visit(x.expression.expression);
    }
  };
  visit(n);
  return out;
}

const propText = (n: ts.PropertyName): string | null => (ts.isIdentifier(n) || ts.isStringLiteral(n) ? n.text : null);

/**
 * A fallback's state argument as the readers pass it: a variable or a
 * property (a decision handed in), or a fresh `{ applies: null }`. A literal
 * that decides (`{ applies: false }`, which never filters) or any other
 * expression does not count as decided by the fallback.
 */
function stateHandedIn(n: ts.Expression | undefined): boolean {
  if (!n) return false;
  if (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) return true;
  if (!ts.isObjectLiteralExpression(n) || n.properties.length !== 1) return false;
  const p = n.properties[0];
  return ts.isPropertyAssignment(p) && propText(p.name) === "applies" && p.initializer.kind === ts.SyntaxKind.NullKeyword;
}

/**
 * Whether `w`, a `withoutPreviews(query, apply, column?)` call, takes its
 * `apply` from the function given to `readWithContextFilter(state, fn)`,
 * that function also holds the site, and `state` is handed in or fresh
 * (stateHandedIn).
 */
function decidedByFallback(w: ts.CallExpression, site: ts.Node): boolean {
  const apply = w.arguments[1];
  if (!apply || !ts.isIdentifier(apply)) return false;
  for (let p: ts.Node | undefined = w.parent; p; p = p.parent) {
    if (!isFn(p)) continue;
    const params = p.parameters;
    if (!params.some((q) => ts.isIdentifier(q.name) && q.name.text === apply.text)) continue;
    const call = p.parent;
    return (
      params.length === 1 &&
      !!call && ts.isCallExpression(call) && calleeName(call) === "readWithContextFilter" &&
      stateHandedIn(call.arguments[0]) &&
      call.arguments[1] === p && within(site, p)
    );
  }
  return false;
}

/** The fallbacks: on a database without the column each re-reads without the filter. */
const FALLBACKS = new Set(["readWithContextFilter", "readWithOptionalFilter", "individualContextOnly"]);

/**
 * Whether the site's chain selects previews only (`.eq("context_kind",
 * "preview")`) outside every fallback. Inside one the re-read would drop the
 * filter and select every attempt, so it does not count.
 */
function previewsOnly(site: ts.Node): boolean {
  let eqPreview = false;
  const visit = (x: ts.Node) => {
    if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression)) {
      const [a0, a1] = x.arguments;
      if (x.expression.name.text === "eq" && isStr(a0) && a0.text === "context_kind" && isStr(a1) && a1.text === "preview") eqPreview = true;
      visit(x.expression.expression);
    }
  };
  visit(chainOf(site));
  if (!eqPreview) return false;
  for (let p: ts.Node | undefined = site.parent; p; p = p.parent) {
    if (ts.isCallExpression(p) && FALLBACKS.has(calleeName(p) ?? "")) return false;
  }
  return true;
}

function filterOf(site: ts.Node, helperCall: boolean): { filter: Filter; column: string | null } {
  const candidates: ts.CallExpression[] = [];
  for (let p: ts.Node | undefined = site.parent; p; p = p.parent) {
    if (ts.isCallExpression(p) && calleeName(p) === "withoutPreviews" && p.arguments[0] && within(site, p.arguments[0])) candidates.push(p);
    if (ts.isCallExpression(p) && calleeName(p) === "individualContextOnly") {
      return stateHandedIn(p.arguments[0]) ? { filter: "individual", column: null } : { filter: "none", column: null };
    }
  }
  if (helperCall) {
    const visit = (x: ts.Node) => {
      if (ts.isCallExpression(x) && calleeName(x) === "withoutPreviews") candidates.push(x);
      ts.forEachChild(x, visit);
    };
    ts.forEachChild(site, visit);
  }
  for (const w of candidates) {
    if (decidedByFallback(w, site)) {
      const col = w.arguments[2];
      return { filter: "preview", column: col === undefined ? "context_kind" : isStr(col) ? col.text : "?" };
    }
  }
  if (!helperCall && previewsOnly(site)) return { filter: "only-previews", column: null };
  return { filter: "none", column: null };
}

function scan(file: string, src: string): Site[] {
  const sf = parse(file, src);
  const out: Site[] = [];
  const add = (node: ts.Node, helperCall: boolean) => {
    const chain = chainOf(node);
    const write = chainMethods(chain).some((m) => ["insert", "update", "upsert", "delete"].includes(m));
    const { filter, column } = write ? { filter: "none" as Filter, column: null } : filterOf(node, helperCall);
    out.push({
      file,
      fn: fnName(node),
      line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      kind: write ? "write" : "read",
      filter,
      column,
    });
  };
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const name = calleeName(n);
      const a0 = n.arguments[0];
      if (name === "from" && ts.isPropertyAccessExpression(n.expression) && isStr(a0) && a0.text === TABLE) add(n, false);
      else if (name === "select" && ts.isPropertyAccessExpression(n.expression) && isStr(a0) && EMBED.test(a0.text)) add(n, false);
      else if (name !== "from" && n.arguments.some((a) => isStr(a) && a.text === TABLE)) add(n, true);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}
const key = (s: Site) => `${s.file} :: ${s.fn} :: ${s.filter}${s.column && s.column !== "context_kind" ? ` (${s.column})` : ""}`;
const allSites: Site[] = [];
for (const [file, src] of sources) if (src.includes(TABLE)) allSites.push(...scan(file, src));
const reads = allSites.filter((s) => s.kind === "read");

/**
 * The outbox drainer's preview path: the function previewRowIds and the
 * statement of the calling function's body that holds its call (the block
 * that consumes its answer). Answers whether both were found, every
 * `.delete(…)` call inside them, and the keys of every `.update({ … })` they
 * write. Preview data is kept until an authorised admin deletes it by hand
 * and the by-role rows are preserved (ADR 0024 line "Preview data", reading
 * R26), so the path parks a Preview's rows and never deletes them; the
 * route's other delete (an org whose forwarding is off) is outside it. Pure
 * over (file name, text), so (f) plants through it.
 */
function previewPath(file: string, src: string): { found: boolean; deletes: string[]; updates: string[][] } {
  const sf = parse(file, src);
  const at: { fn?: ts.Node; consumer?: ts.Node } = {};
  const find = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === "previewRowIds") at.fn = n;
    if (ts.isCallExpression(n) && calleeName(n) === "previewRowIds") {
      let s: ts.Node = n;
      while (s.parent && !(ts.isBlock(s.parent) && isFn(s.parent.parent))) s = s.parent;
      if (s.parent) at.consumer = s;
    }
    ts.forEachChild(n, find);
  };
  find(sf);
  const deletes: string[] = [];
  const updates: string[][] = [];
  const visit = (x: ts.Node) => {
    if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression)) {
      const name = x.expression.name.text;
      if (name === "delete") deletes.push(`${fnName(x)}:${sf.getLineAndCharacterOfPosition(x.getStart()).line + 1}`);
      const a0 = x.arguments[0];
      if (name === "update") updates.push(a0 && ts.isObjectLiteralExpression(a0) ? a0.properties.map((p) => (p.name ? p.name.getText(sf) : "…")) : ["?"]);
    }
    ts.forEachChild(x, visit);
  };
  for (const root of [at.fn, at.consumer]) if (root) visit(root);
  return { found: !!at.fn && !!at.consumer, deletes, updates };
}

// ---------------------------------------------------------------------------
console.log("\n(a) the tenant LRS: every course_attempts read under lib/lrs/ drops previews");
{
  const LRS_READS = [
    "lib/lrs/abandoned.ts :: enqueueAbandonedStatements :: preview",
    "lib/lrs/context.ts :: loadAttemptContexts :: none",
    "lib/lrs/context.ts :: loadAttemptContexts :: none",
    "lib/lrs/context.ts :: loadAttemptContexts :: preview",
    "lib/lrs/context.ts :: loadAttemptContexts :: preview",
    "lib/lrs/context.ts :: loadSiblings :: none",
    "lib/lrs/context.ts :: loadSiblings :: preview",
    "lib/lrs/enqueue.ts :: orgForAttempt :: preview",
    "lib/lrs/sweep.ts :: srcAttempts :: preview",
    "lib/lrs/sweep.ts :: srcPathSteps :: preview",
    "lib/lrs/sweep.ts :: srcPathSteps :: preview",
    "lib/lrs/sweep.ts :: srcScorm :: preview",
    "lib/lrs/sweep.ts :: srcStatements :: preview (course_attempts.context_kind)",
  ];
  const lrs = reads.filter((s) => s.file.startsWith("lib/lrs/"));
  eq("every course_attempts read under lib/lrs/, with its filter", lrs.map(key).sort(), [...LRS_READS].sort());

  // The unfiltered reads are today's selects of a database without 0103
  // (which has no 0107 either): each sits after a readOrMissing tier that
  // answered "missing" on is_revision.
  const ctx = read("lib/lrs/context.ts");
  const fallbacks = lrs.filter((s) => s.filter === "none");
  eq("the unfiltered reads are exactly the pre-0103 tiers: loadSiblings' safe() select and loadAttemptContexts' two older tiers", fallbacks.map((s) => s.fn), ["loadSiblings", "loadAttemptContexts", "loadAttemptContexts"]);
  const sibAt = ctx.indexOf("async function loadSiblings(");
  const sib = ctx.slice(sibAt, ctx.indexOf("export type LearnerDims", sibAt));
  eq("loadSiblings: the unfiltered select runs only after a missing is_revision (a failed tier throws first)",
    /if \("data" in flagged\) return flagged\.data;\s*if \("failed" in flagged\) throw new ContextReadError\("siblings"\);\s*return safe<Row\[\]>\(/.test(sib), true);
  const lacAt = ctx.indexOf("export async function loadAttemptContexts(");
  const lac = ctx.slice(lacAt, ctx.indexOf("const orgIds =", lacAt));
  eq("loadAttemptContexts: the older tiers run only when the first tier answered no data",
    /if \("failed" in flagged\) throw new ContextReadError\("attempts"\);\s*const attempts =\s*\("data" in flagged \? flagged\.data : null\) \?\?/.test(lac), true);
  eq("loadAttemptContexts takes the caller's decision (a fresh one when none is passed) and gives it to loadSiblings",
    /previews: ContextFilterState = \{ applies: null \}\s*\): Promise<Map<string, AttemptContext>>/.test(ctx) && /loadSiblings\(svc, userIds, courseIds, previews\)/.test(ctx), true);

  // Every loadAttemptContexts call under lib/lrs/ passes its caller's state.
  const calls: string[] = [];
  for (const [file, src] of sources) {
    if (!file.startsWith("lib/lrs/") && !file.startsWith("app/") && !file.startsWith("lib/")) continue;
    const sf = parse(file, src);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && calleeName(n) === "loadAttemptContexts") calls.push(`${file} :: ${fnName(n)} :: ${n.arguments[3]?.getText(sf) ?? "(none)"}`);
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  eq("every loadAttemptContexts call passes its caller's decision", calls.sort(), [
    "lib/lrs/abandoned.ts :: enqueueAbandonedStatements :: previews",
    "lib/lrs/enqueue.ts :: enrichForOutbox :: previews",
    "lib/lrs/sweep.ts :: srcAttempts :: env.previews",
    "lib/lrs/sweep.ts :: srcPathSteps :: env.previews",
    "lib/lrs/sweep.ts :: srcScorm :: env.previews",
    "lib/lrs/sweep.ts :: srcStatements :: env.previews",
  ]);

  const sweep = read("lib/lrs/sweep.ts");
  eq("the sweep: one decision per run (Env.previews), set fresh where each run's Env is built",
    /previews: ContextFilterState;/.test(sweep) &&
      (sweep.match(/previews: \{ applies: null \}/g) ?? []).length === 2 &&
      /const env: Env = \{ db, orgId, org, groups, chunk, previews: \{ applies: null \} \};/.test(sweep) &&
      /RUNNERS\[source\]\(\{ db, orgId, org, groups, chunk, previews: \{ applies: null \} \}, cursor\)/.test(sweep), true);
  eq("the sweep's attempt sources are exactly the four that read attempts (the others read xp_events, journeys, badges, ratings, assignments)",
    [...new Set(lrs.filter((s) => s.file === "lib/lrs/sweep.ts").map((s) => s.fn))].sort(), ["srcAttempts", "srcPathSteps", "srcScorm", "srcStatements"]);
  eq("…and RUNNERS still names each of them (\"Resend all history\" runs the same sources from the beginning of time)",
    ["statements: srcStatements", "attempts: srcAttempts", "path_steps: srcPathSteps", "scorm: srcScorm"].every((x) => sweep.includes(x)), true);

  const enq = read("lib/lrs/enqueue.ts");
  eq("the live mirror: the organisation read comes first and carries the call's decision; a preview's null org returns before any config read or enqueue",
    /const previews: ContextFilterState = \{ applies: null \};\s*const orgId = await orgForAttempt\(attemptId, previews\);\s*if \(!orgId\) return;\s*const cfg = await loadLrsConfig\(orgId\);/.test(enq) &&
      /await enrichForOutbox\(attemptId, statements, statementProfileOf\(cfg\), previews\)/.test(enq), true);

  // The outbox drainer: rows queued before the sources dropped previews, rows
  // "Resend all history" sets back to pending, and points or journey-day rows
  // that name a preview's attempt are parked before any post, never posted
  // and never deleted (behaviour: tests/unit/lrs-forward.test.ts).
  const DRAINER = "app/api/cron/lrs-forward/route.ts";
  eq("the drainer: one course_attempts read, previews only and outside every fallback (whose re-read would select every attempt)",
    reads.filter((s) => s.file === DRAINER).map(key), [`${DRAINER} :: previewRowIds :: only-previews`]);
  const drainer = read(DRAINER);
  eq("…the due select names attempt_id; a missing context_kind reads as no previews; the check runs before the batch is grouped and posted",
    /\.select\("id, organization_id, statement_id, payload, attempts, attempt_id"\)/.test(drainer) &&
      /if \(isMissingColumn\(error, "context_kind"\)\) return \{ ids: new Set\(\) \};/.test(drainer) &&
      drainer.indexOf("await previewRowIds(db, rows)") > 0 &&
      drainer.indexOf("await previewRowIds(db, rows)") < drainer.indexOf("const byOrg = new Map"), true);
  eq("…its preview path (previewRowIds and the statement that calls it) deletes nothing: its one write parks (next_attempt_at, last_error), status and attempts untouched",
    previewPath(DRAINER, drainer), { found: true, deletes: [], updates: [["next_attempt_at", "last_error"]] });
}

// ---------------------------------------------------------------------------
console.log("\n(b) the raw readers (step 49's row): every course_attempts read on an admin, manager, attention or CRM surface drops previews");
const RAW_SCOPE = (f: string) =>
  f.startsWith("lib/manager/") ||
  f.startsWith("lib/attention/") ||
  f.startsWith("lib/integrations/") ||
  f.startsWith("lib/interactions/") ||
  f.startsWith("app/[org]/(admin)/") ||
  f.startsWith("app/[org]/(learner)/team-performance/") ||
  f.startsWith("app/api/integrations/") ||
  f === "app/api/learning-paths/[id]/learners/export/route.ts" ||
  f === "app/api/courses/[courseId]/learners/export/route.ts";
/** Every reader of items 1 to 1c of the plan (P2-3), and the Individual readers of phase 1. */
const READERS: Array<[string, string]> = [
  // Item 1: both CRM feeds, Learner Analytics, the Report Card.
  ["lib/integrations/progress.ts :: usersMatchingAttempts :: preview", "item 1: the CRM progress feed's pre-selection"],
  ["lib/integrations/progress.ts :: buildProgress :: preview", "item 1: the CRM progress feed"],
  ["app/api/integrations/learner-summary/route.ts :: GET :: preview", "item 1: the CRM learner-summary feed"],
  ["app/[org]/(admin)/analytics/page.tsx :: AnalyticsPage :: preview", "item 1: Learner Analytics' tally and last activity (one read feeds every fold)"],
  ["lib/manager/insights.ts :: fetchAttemptRows :: preview", "item 1: the Report Card's engagement read"],
  // Item 1c: step 49's raw-reader row.
  ["app/[org]/(admin)/reports/page.tsx :: ReportsPage :: preview", "item 1c: the org Reports attempts read"],
  ["app/[org]/(admin)/reports/page.tsx :: ReportsPage :: preview", "item 1c: the org Reports ignored-pass read"],
  ["app/[org]/(admin)/attempt-requests/page.tsx :: AttemptRequestsPage :: preview", "item 1c"],
  ["app/[org]/(admin)/journey-admin/page.tsx :: JourneyAdminPage :: preview", "item 1c"],
  ["app/[org]/(admin)/learning-paths/page.tsx :: LearningPathsPage :: preview", "item 1c"],
  ["app/[org]/(admin)/learning-paths/[pathId]/learners/page.tsx :: PathLearnersPage :: preview", "item 1c"],
  ["app/[org]/(admin)/learning-paths/[pathId]/reports/page.tsx :: PathReportsPage :: preview", "item 1c: the path-context read"],
  ["app/[org]/(admin)/learning-paths/[pathId]/reports/page.tsx :: PathReportsPage :: preview", "item 1c: the official-verdict read"],
  ["app/api/learning-paths/[id]/learners/export/route.ts :: GET :: preview", "item 1c: the path learners CSV"],
  ["lib/attention/collect.ts :: ignoredPassItems :: preview", "item 1c: the Attention Center's ignored-pass items"],
  // P2-5 item 5b: the held-webhook sweep and the Attention count built on it. The filter stays after phase 3: 0107's backfill stamped complete previews.
  ["lib/integrations/webhook-hold.ts :: heldWebhookPage :: preview", "P2-5 item 5b: the hold sweep's and the Attention Center's held selection (one decision per run)"],
  // Phase 1 (step 49): the Individual product's reads; a preview is not Individual.
  ["app/[org]/(admin)/library/[courseId]/learners/page.tsx :: LearnersPage :: individual", "phase 1: the Individual context only"],
  ["app/api/courses/[courseId]/learners/export/route.ts :: GET :: individual", "phase 1: the Individual context only"],
];
/** In scope, not filtered by this slice: each with its reason and the phase that closes it. */
const EXEMPT: Array<[string, string]> = [
  ["lib/integrations/webhook.ts :: readRow :: none",
    "the completion webhook of one attempt, not a feed: the completion writer skips a preview (step 60), so neither write route nor the sweep calls it for one (step 80's webhook row)"],
  ["lib/interactions/labels.ts :: readChunk :: none",
    "question labels only: the text a stored statement gives a question id, through an attempts embed by version; no learner identity, no count and no date (no phase: not a learner record)"],
];
{
  const raw = reads.filter((s) => RAW_SCOPE(s.file));
  const want = [...READERS, ...EXEMPT].map(([k]) => k).sort();
  eq("every course_attempts read in scope, with its filter: READERS and EXEMPT, nothing else", raw.map(key).sort(), want);
  eq("no listed reader reads without a filter", READERS.filter(([k]) => k.endsWith(":: none")).map(([k]) => k), []);
  eq("non-vacuous: the scan found the plan's item 1 and 1c readers and P2-5's held selection", raw.filter((s) => s.filter === "preview").length, 16);
  const writes = allSites.filter((s) => s.kind === "write" && RAW_SCOPE(s.file)).map((s) => `${s.file} :: ${s.fn}`);
  eq("the only writes in scope are the webhook latch and the two terminal markers of ADR 0024 step 31 (not reads)", writes, [
    "lib/integrations/webhook-hold.ts :: markNotOfficial",
    "lib/integrations/webhook.ts :: fireCompletionWebhookForAttempt",
    "lib/integrations/webhook.ts :: fireCompletionWebhookForAttempt",
  ]);
  // The progress route shares one decision for the pre-selection and every batch.
  const route = read("app/api/integrations/progress/route.ts");
  eq("the CRM progress route: one decision for the request, passed to the pre-selection and every buildProgress call",
    /const previews: ContextFilterState = \{ applies: null \};/.test(route) &&
      /usersMatchingAttempts\(svc, orgId, f, previews\)/.test(route) &&
      // (P2-4 adds the journey credit read's own decision after it.)
      (route.match(/buildProgress\([^;]*, f, tz, previews, journeyCredits\)/g) ?? []).length === 2, true);
}

// ---------------------------------------------------------------------------
console.log("\n(c) the interim limits recorded by P2-3 (item 1c), each with the phase that ends it");
/**
 * INTERIM_0024 (2026-11-15, ADR 0024 P2-3 item 1c): until their own phases,
 * an enrolled staff member's Preview still counts as their own record here.
 * Each entry leaves this list in the pull request of its phase. (P2-5 took
 * one learner page off it early: the learner course page's own attempts read
 * drops previews, item 4's "Request another attempt" rule; see (g). The page
 * stays on PENDING_0024 because it still calls computeScoring itself.)
 *   - the reminders cron's completed-pairs read: a staff member who
 *     previewed an assigned course to completion gets no reminder for it;
 *     phase 7 moves the cron to the Individual rule (step 49's reminders row);
 *   - their own learner pages: the files on PENDING_0024
 *     (tests/unit/revision-listing.test.ts), phase 6.
 */
{
  const reminders = read("app/api/cron/reminders/route.ts");
  const sites = scan("app/api/cron/reminders/route.ts", reminders).filter((s) => s.kind === "read");
  eq("the reminders cron (phase 7): one course_attempts read, not yet filtered (this entry leaves when phase 7 filters it)",
    sites.map((s) => `${s.fn} :: ${s.filter}`), ["POST :: none"]);
  const listing = read("tests/unit/revision-listing.test.ts");
  eq("the learner pages (phase 6): PENDING_0024 still holds the learner dashboard and course pages",
    ["app/[org]/(learner)/dashboard/page.tsx", "app/[org]/(learner)/courses/[courseId]/page.tsx"].every((f) => listing.includes(`"${f}"`)), true);
}

// ---------------------------------------------------------------------------
/** The one file that may decide a filter state (readWithOptionalFilter). */
const DECIDER = "lib/scoring/attempt-kind.ts";
/**
 * Every `applies` a source writes. An object literal's `applies:` must be
 * `null` (a fresh decision; `{ applies: false }` would never filter), a
 * shorthand `{ applies }` is not allowed, and an assignment to `.applies` or
 * `["applies"]` is allowed only in DECIDER. A type's `applies:` is a
 * property signature, not a write, and is not read. Pure over (file, text),
 * so (f) plants through it.
 */
function stateWrites(file: string, src: string): { fresh: number; assigned: number; violations: string[] } {
  const sf = parse(file, src);
  const out = { fresh: 0, assigned: 0, violations: [] as string[] };
  const at = (n: ts.Node) => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAssignment(n) && propText(n.name) === "applies") {
      if (n.initializer.kind === ts.SyntaxKind.NullKeyword) out.fresh++;
      else out.violations.push(`${at(n)} applies: ${n.initializer.getText(sf)}`);
    } else if (ts.isShorthandPropertyAssignment(n) && n.name.text === "applies") {
      out.violations.push(`${at(n)} { applies }`);
    } else if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      n.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
      ((ts.isPropertyAccessExpression(n.left) && n.left.name.text === "applies") ||
        (ts.isElementAccessExpression(n.left) && isStr(n.left.argumentExpression) && n.left.argumentExpression.text === "applies"))
    ) {
      if (file === DECIDER) out.assigned++;
      else out.violations.push(`${at(n)} ${n.getText(sf)}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

console.log("\n(d) no preview decision lives at module level, and none is made outside the fallback");
{
  const top: string[] = [];
  for (const [file, src] of sources) {
    if (!src.includes("applies: null")) continue;
    const sf = parse(file, src);
    for (const st of sf.statements) {
      if (ts.isVariableStatement(st) && /applies:\s*null/.test(st.getText(sf))) top.push(file);
    }
  }
  eq("no top-level `{ applies: null }`: a decision made before a paste must not outlive its request", top, []);

  let fresh = 0, assigned = 0;
  const violations: string[] = [];
  for (const [file, src] of sources) {
    if (!src.includes("applies")) continue;
    const w = stateWrites(file, src);
    fresh += w.fresh;
    assigned += w.assigned;
    violations.push(...w.violations);
  }
  eq("every `applies:` an object literal writes under app/, lib/ and components/ is null, and only the fallback assigns `.applies`", violations, []);
  eq("non-vacuous: the fresh states were found (more than 20), and the fallback's two assignments", [fresh > 20, assigned], [true, 2]);
}

// ---------------------------------------------------------------------------
console.log("\n(e) step 81: only lib/preview/purge.ts may name purge_preview_data");
{
  /** The code without comments (strings and identifiers kept). */
  const code = (file: string, src: string) => ts.createPrinter({ removeComments: true }).printFile(parse(file, src));
  const naming = [...sources].filter(([file, src]) => src.includes("purge_preview_data") && code(file, src).includes("purge_preview_data")).map(([f]) => f);
  eq("no application file (app/, lib/, components/) but lib/preview/purge.ts names it", naming.filter((f) => f !== "lib/preview/purge.ts"), []);
  const wf = path.join(root, ".github/workflows");
  const yml = fs.existsSync(wf) ? fs.readdirSync(wf).filter((f) => /\.ya?ml$/.test(f) && fs.readFileSync(path.join(wf, f), "utf8").includes("purge_preview_data")) : [];
  eq("no workflow names it (nothing deletes Preview data on a schedule)", yml, []);
  eq("lib/preview/purge.ts names it", naming, ["lib/preview/purge.ts"]);
  const inScripts = (dir: string): string[] => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((d) => {
    const f = `${dir}/${d.name}`;
    if (d.isDirectory()) return f === "scripts/migration-rehearsal" ? [] : inScripts(f);
    return fs.readFileSync(path.join(root, f), "utf8").includes("purge_preview_data") ? [f] : [];
  });
  eq("no script outside the migration rehearsal names it", inScripts("scripts"), []);
  /** The product-delete routes (step 85) and the manual delete's route (step 99). */
  const PURGE_CALLERS = ["app/api/courses/[courseId]/route.ts", "app/api/learning-paths/[id]/route.ts", "app/api/preview/purge/route.ts"];
  const importers = (all: Map<string, string>) => [...all].filter(([file, src]) => /["'`](?:@\/lib\/preview|\.{1,2}(?:\/[\w.-]+)*|\.)\/purge(?:\.ts)?["'`]/.test(code(file, src))).map(([f]) => f).sort();
  eq("only the product-delete routes and the manual delete's route import it", importers(sources), PURGE_CALLERS);
  eq("planted: runs.ts, or a cron route, that imports it is found",
    importers(new Map([["lib/preview/runs.ts", 'import { purgeBeforeDelete } from "./purge";'], ["app/api/cron/x/route.ts", 'const p = await import("@/lib/preview/purge");'], ["lib/x.ts", "// @/lib/preview/purge\nexport const a = 1;"]])),
    ["app/api/cron/x/route.ts", "lib/preview/runs.ts"]);
}

// ---------------------------------------------------------------------------
console.log("\n(e2) step 85: the course and language deletes stay on the caller's session; the course's purge sits behind the admin check");
{
  const all = <T,>(sf: ts.Node, pick: (n: ts.Node) => T | null): T[] => {
    const out: T[] = [];
    const visit = (n: ts.Node) => { const x = pick(n); if (x !== null) out.push(x); ts.forEachChild(n, visit); };
    visit(sf);
    return out;
  };
  /** What the client of each `X.from(table)….delete()` in the file is: "session" (`X = await createClient()` in the same function, by the session helper), or its text. */
  const deleters = (file: string, src: string, table: string): string[] => {
    const sf = parse(file, src);
    const helper = /import \{ createClient \} from "@\/lib\/supabase\/server"/.test(src);
    return all(sf, (n) => {
      if (!ts.isCallExpression(n) || calleeName(n) !== "from" || !isStr(n.arguments[0]) || n.arguments[0].text !== table || !chainMethods(chainOf(n)).includes("delete")) return null;
      const client = (n.expression as ts.PropertyAccessExpression).expression;
      let fn: ts.Node | undefined = n.parent;
      while (fn && !isFn(fn)) fn = fn.parent;
      const made = all(fn ?? sf, (d) => (ts.isVariableDeclaration(d) && ts.isIdentifier(d.name) && d.name.text === client.getText() && d.initializer ? d.initializer.getText() : null));
      return helper && made.length === 1 && made[0] === "await createClient()" ? "session" : client.getText();
    });
  };
  const COURSE = "app/api/courses/[courseId]/route.ts", LANGUAGE = "app/api/courses/[courseId]/packages/[packageId]/route.ts";
  eq("the course route deletes the course once, on the session", deleters(COURSE, read(COURSE), "courses"), ["session"]);
  eq("the language route deletes the language once, on the session", deleters(LANGUAGE, read(LANGUAGE), "course_packages"), ["session"]);
  const planted = (init: string) => `import { createClient } from "@/lib/supabase/server";\nexport async function DELETE() { const db = ${init}; await db.from("courses").delete().eq("id", "x"); }`;
  eq("planted: a session delete, and one on a service client", [deleters("a.ts", planted("await createClient()"), "courses"), deleters("a.ts", planted("createServiceClient(url, key)"), "courses")], [["session"], ["db"]]);

  /** The guarded calls of a file, each with whether it sits in the `then` side of an `if (admin)`. */
  const GUARDED = new Set(["purgeBeforeDelete", "countKeptOnCourse", "countLearnerAttemptsOnCourse"]);
  const guarded = (file: string, src: string) => all(parse(file, src), (n) => {
    if (!ts.isCallExpression(n) || !GUARDED.has(calleeName(n) ?? "")) return null;
    for (let p: ts.Node | undefined = n.parent; p && !isFn(p); p = p.parent) {
      if (ts.isIfStatement(p) && ts.isIdentifier(p.expression) && p.expression.text === "admin" && within(n, p.thenStatement)) return `${calleeName(n)}: admin`;
    }
    return `${calleeName(n)}: anyone`;
  });
  eq("the course route counts and purges inside its admin branch alone", guarded(COURSE, read(COURSE)), ["countLearnerAttemptsOnCourse: admin", "countKeptOnCourse: admin", "purgeBeforeDelete: admin"]);
  eq("…admin is the caller's role, read by isOrgAdminCaller", /const admin = await isOrgAdminCaller\(supabase, orgId, user\.id\);\s*if \(admin === null\)[^\n]*503[^\n]*\n\s*if \(admin\) \{/.test(read(COURSE).slice(read(COURSE).indexOf("export async function DELETE("))), true);
  eq("planted: a purge call after the branch, or in its else, is found",
    guarded("a.ts", "async function f() { if (admin) { await purgeBeforeDelete(a); } else { await purgeBeforeDelete(b); } await purgeBeforeDelete(c); }"),
    ["purgeBeforeDelete: admin", "purgeBeforeDelete: anyone", "purgeBeforeDelete: anyone"]);
}

// ---------------------------------------------------------------------------
console.log("\n(h) phase P, the course part: Preview Reports stays apart from every official page (steps 62, 84 and 99)");
{
  const SECTION = "app/[org]/(admin)/preview-reports/";
  const code = (file: string, src: string) => ts.createPrinter({ removeComments: true }).printFile(parse(file, src));
  const having = (all: Map<string, string>, hint: string, re: RegExp) => [...all].filter(([f, src]) => src.includes(hint) && re.test(code(f, src))).map(([f]) => f).sort();

  const tables = (all: Map<string, string>) => [...having(all, "preview_runs", /["'`]preview_runs["'`]/), ...having(all, "preview_purge_log", /["'`]preview_purge_log["'`]/)];
  eq("only lib/preview/runs.ts reads a preview table", [...new Set(tables(sources))], ["lib/preview/runs.ts"]);
  /** A preview key built for the official rule: contextKeyOf({ kind: "preview" }) beside a contextResult call. */
  const judges = (all: Map<string, string>) =>
    having(all, "contextResult", /contextResult(?:<[^(]*>)?\(/).filter((f) => !f.startsWith("lib/scoring/context.ts") && /kind:\s*["']preview["']|key:\s*["'`]preview/.test(code(f, all.get(f)!)));
  eq("only lib/preview/runs.ts asks contextResult for a preview", judges(sources), ["lib/preview/runs.ts"]);
  eq("planted: an official reader that does is found",
    judges(new Map([["lib/reports/x.ts", 'const r = contextResult({ key: contextKeyOf({ kind: "preview" }), attempts });'], ["lib/reports/y.ts", 'const r = contextResult({ key: "individual", attempts });']])),
    ["lib/reports/x.ts"]);

  /** The table of each `.from(…)` read or write of a file that names no organisation, in a function (or a nested one) given `orgId`. */
  const unscoped = (file: string, src: string): { seen: number; without: string[] } => {
    const sf = parse(file, src);
    let seen = 0;
    const without: string[] = [];
    const givenOrg = (n: ts.Node) => {
      for (let p: ts.Node | undefined = n.parent; p; p = p.parent) if (isFn(p) && p.parameters.some((q) => ts.isIdentifier(q.name) && q.name.text === "orgId")) return true;
      return false;
    };
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && calleeName(n) === "from" && isStr(n.arguments[0]) && givenOrg(n)) {
        seen++;
        if (!/\.eq\("(?:course_attempts\.)?organization_id", orgId\)/.test(chainOf(n).getText(sf))) without.push(n.arguments[0].text);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return { seen, without };
  };
  eq("every report read of lib/preview/runs.ts names organization_id", unscoped("lib/preview/runs.ts", read("lib/preview/runs.ts")), { seen: 9, without: [] });
  eq("planted: one that does not is found",
    unscoped("a.ts", 'export function f(svc: X, orgId: string) { return svc.from("course_attempts").select("id").eq("context_kind", "preview"); }'), { seen: 1, without: ["course_attempts"] });

  const section = [...sources].filter(([f]) => f.startsWith(SECTION) || f === "app/api/preview/purge/route.ts");
  eq("the section and its route are found", section.length >= 8, true);
  eq("…neither reads a table itself", section.filter(([f, src]) => /\.from\(|\.rpc\(/.test(code(f, src))).map(([f]) => f), []);
  eq("…nor names an attempt column of the previews' own", section.filter(([f, src]) => /\b(preview_kind|preview_run_id)\b/.test(code(f, src))).map(([f]) => f), []);
  const OFFICIAL = /\}\/(?:reports|analytics|library|courses|learning-paths|paths|team-performance)\b/;
  eq("…and links to no official page", section.filter(([f, src]) => OFFICIAL.test(code(f, src))).map(([f]) => f), []);
  eq("planted: such a link is found", OFFICIAL.test("href={`/${orgSlug}/library/${id}`}"), true);
  eq("outside it, only the admin menu and the breadcrumb name the section",
    having(sources, "preview-reports", /preview-reports/).filter((f) => !f.startsWith(SECTION)), ["app/[org]/(admin)/_components/breadcrumbs.tsx", "app/[org]/(admin)/layout.tsx"]);
}

// ---------------------------------------------------------------------------
console.log("\n(g) P2-5 items 4 and 5b: the reads that must not count a preview beside a real row");
{
  /** Each read P2-5 filters outside the launch page, by its scanner key; each must read `preview`. */
  const FIVE_B: Array<[string, string]> = [
    ["app/[org]/(learner)/courses/[courseId]/page.tsx :: CourseDetailPage :: preview", "item 4: the course page's own record ('Request another attempt' follows the attempt's context)"],
    ["lib/courses/learner-history.ts :: countLearnerAttempts :: preview", "item 4: the record-protection count, by context_kind"],
    ["app/api/courses/[courseId]/packages/[packageId]/versions/[versionId]/restart/route.ts :: POST :: preview", "item 4: the restart's classes, by context_kind"],
    // The P2-5 review (gate F2, writes F1): a Preview beside a real attempt.
    // Phase 4, step 37: one product context's rows, no longer every row but the previews.
    ["app/api/attempt-requests/bulk/route.ts :: POST :: individual", "the bulk grant: who failed, one decision for every page (a path's rows by its key)"],
    ["lib/attempts/grant.ts :: grantExtraAttempts :: individual", "the ticket grant: who failed the Individual course, one decision for every page"],
  ];
  // Two files whose filtered list read went with the old official rule (ADR
  // 0024 step 28): still watched, so a new unfiltered read there fails below.
  const WATCHED = ["lib/scoring/attempt-kind.ts", "app/api/scorm/[attemptId]/commit/route.ts"];
  const files = new Set([...FIVE_B.map(([k]) => k.split(" :: ")[0]), ...WATCHED]);
  const found = reads.filter((s) => files.has(s.file)).map(key);
  eq("every listed read is found, filtered", FIVE_B.map(([k]) => k).filter((k) => !found.includes(k)), []);
  // The files' other reads, none in item 5b's list: the commit
  // route's bound row (by the attempt's id), classifyAttemptInContext's own
  // row (it answers "not official" for a preview by the row's own
  // context_kind), the restart's selection
  // (fetchAll by version: every open row is restarted, and the listed read
  // splits the classes), and officialFailedAttemptId, the attempt page's
  // ignored-pass remedy line (a learner's list on the course, read for an
  // ignored pass the writer refused; the attempt page's phase moves it). A
  // new unfiltered read in these files fails here until it is decided. The
  // forced restart's own two reads are checked below.
  eq("…and the files' unfiltered reads are exactly the known single-row or selection reads", found.filter((k) => k.endsWith(":: none")).sort(), [
    "app/api/courses/[courseId]/packages/[packageId]/versions/[versionId]/restart/route.ts :: select :: none",
    "app/api/scorm/[attemptId]/commit/route.ts :: POST :: none",
    "lib/scoring/attempt-kind.ts :: classifyAttemptInContext :: none",
    "lib/scoring/attempt-kind.ts :: officialFailedAttemptId :: none",
  ]);
  // P2-7 (step 27): Continue's wait and the status route read the learner's
  // rows through readContextResult in the attempt's own context, so neither
  // file has a list read of its own any more; the status route keeps its
  // own row's read by id (one row, its context's key, never a list).
  const CONTINUE = "app/[org]/(learner)/continue/page.tsx";
  const STATUS = "app/api/attempts/[attemptId]/result-stored/route.ts";
  eq("P2-7: the continue page reads no course_attempts directly, and the status route only its own row (by id, unfiltered)",
    [reads.filter((s) => s.file === CONTINUE).map(key), reads.filter((s) => s.file === STATUS).map(key)],
    [[], [`${STATUS} :: GET :: none`]]);
  eq("…both read the rows through readContextResult, in the attempt's context", [
    /readContextResult\(supabase, \{ userId: user\.id, courseId: fromCourseId, key, passRequired, versionIds, reuse \}\)/.test(read(CONTINUE)),
    /readContextResult\(supabase, \{ userId: user\.id, courseId, key, passRequired, versionIds \}\)/.test(read(STATUS)),
  ], [true, true]);
  eq("…and the status route's own read is the attempt by its id and the learner",
    /\.from\("course_attempts"\)\s*\.select\(columns\)\s*\.eq\("id", attemptId\)\s*\.eq\("user_id", user\.id\)\s*\.maybeSingle\(\)/.test(read(STATUS)), true);

  // Step 37: the learner's request and its approval read one context's rows
  // through readRecordsInContext, whose key is never a preview's
  // (parseRequestContext and contextOfRow give none), so neither file has a
  // course_attempts read of its own.
  const ASK = "app/api/attempt-requests/route.ts";
  const DECIDE = "app/api/attempt-requests/[id]/route.ts";
  eq("step 37: the request and its approval read no course_attempts directly, and both read through readRecordsInContext",
    [reads.filter((s) => s.file === ASK || s.file === DECIDE).map(key), [ASK, DECIDE].map((f) => /await readRecordsInContext\(s, \{/.test(read(f)))], [[], [true, true]]);

  // Step 38: the forced restart reads course_attempts for its selection and
  // its re-read by id only (every open row on the older versions is
  // restarted, whatever its context; the re-read checks the selected ids).
  // Whether a result stands is read through readRecordsInContext, in the
  // reset attempt's context.
  const RESTART = "lib/attempts/force-restart.ts";
  eq("step 38: the forced restart's own reads are the selection and its re-read; the result is read through readRecordsInContext",
    [reads.filter((s) => s.file === RESTART).map(key).sort(), /await readRecordsInContext\(svc, \{[^}]*key: stored\.key/.test(read(RESTART))],
    [[`${RESTART} :: readSelection :: none`, `${RESTART} :: rereadShortfall :: none`], true]);

  // P2-9 (step 27): the language switch reads and abandons the open rows of
  // one context, by its key, with no fallback (A19). Its key is never a
  // preview's: the body's preview context is refused before any read, and
  // contextKeyOf gives `individual`, `path:<id>` or `journey:<id>:<id>` for
  // the three forms parseSwitchContext admits. So the scanner's one read in
  // the file is unfiltered by context_kind (`:: none`), and these checks pin
  // it, and the abandon, to the key.
  const LANG = "app/api/courses/[courseId]/language-preference/route.ts";
  const lang = read(LANG);
  eq("P2-9: the language switch has one course_attempts read, in the handler", reads.filter((s) => s.file === LANG).map(key), [`${LANG} :: PUT :: none`]);
  eq("…it reads the context's open rows by the context's key, revision rows left out",
    /\.from\("course_attempts"\)\s*\.select\("id, course_version_id"\)\s*\.eq\("user_id", user\.id\)\s*\.in\("course_version_id", otherLangVerIds\)\s*\.eq\("status", "in_progress"\)\s*\.eq\("context_key", contextKey\)\s*\.eq\("is_revision", false\);/.test(lang), true);
  eq("…the abandon names the same key",
    /\.from\("course_attempts"\)\s*\.update\(\{ status: "abandoned" \}\)\s*\.in\("id", resettableIds\)\s*\.eq\("user_id", user\.id\)\s*\.eq\("status", "in_progress"\)\s*\.eq\("context_key", contextKey\)/.test(lang), true);
  eq("…the key is the parsed context's (contextKeyOf), and a preview context answers 400 before the session read",
    /const contextKey = contextKeyOf\(context\);/.test(lang) &&
      lang.indexOf('parsed.reason === "preview"') > 0 &&
      lang.indexOf('parsed.reason === "preview"') < lang.indexOf("supabase.auth.getUser()"), true);
  eq("…and no fallback to a read without the context (no readWithContextFilter, no withoutPreviews in the file)",
    [/readWithContextFilter|withoutPreviews/.test(lang)], [false]);
}

// ---------------------------------------------------------------------------
console.log("\n(f) planted sources: the scanner flags what it must");
{
  const one = (src: string) => scan("planted.ts", src).map((s) => `${s.kind}:${s.filter}${s.column && s.column !== "context_kind" ? `(${s.column})` : ""}`);
  eq("a plain read: none", one(`async function f(db) { return db.from("course_attempts").select("id").eq("id", x); }`), ["read:none"]);
  eq("a write is not a read", one(`async function f(db) { await db.from("course_attempts").update({ a: 1 }).eq("id", x); }`), ["write:none"]);
  eq("the filter through the fallback: preview",
    one(`async function f(db, s) { return readWithContextFilter(s, (apply) => withoutPreviews(db.from("course_attempts").select("id"), apply).limit(1)); }`), ["read:preview"]);
  eq("withoutPreviews without the fallback: none",
    one(`async function f(db, apply) { return withoutPreviews(db.from("course_attempts").select("id"), apply); }`), ["read:none"]);
  eq("withoutPreviews with a hard-coded true: none",
    one(`async function f(db, s) { return readWithContextFilter(s, (apply) => withoutPreviews(db.from("course_attempts").select("id"), true)); }`), ["read:none"]);
  eq("the fallback whose read never filters: none",
    one(`async function f(db, s) { return readWithContextFilter(s, (apply) => db.from("course_attempts").select("id")); }`), ["read:none"]);
  eq("an apply that is not the fallback's parameter: none",
    one(`async function f(db, s, other) { return readWithContextFilter(s, (apply) => withoutPreviews(db.from("course_attempts").select("id"), other)); }`), ["read:none"]);
  eq("the query outside withoutPreviews' first argument: none",
    one(`async function f(db, s) { const q = db.from("course_attempts").select("id"); return readWithContextFilter(s, (apply) => withoutPreviews(other, apply)); }`), ["read:none"]);
  eq("an embed through the fallback, with its column",
    one(`async function f(db, s) { return readWithContextFilter(s, (apply) => withoutPreviews(db.from("xapi_statements").select("id, course_attempts!inner(organization_id)"), apply, "course_attempts.context_kind")); }`),
    ["read:preview(course_attempts.context_kind)"]);
  eq("an unfiltered embed: none", one(`async function f(db) { return db.from("xapi_statements").select("id, course_attempts!inner(organization_id)"); }`), ["read:none"]);
  eq("a helper given the table, with the filter in its apply",
    one(`async function f(svc, s) { return readWithContextFilter(s, async (apply) => ({ data: await fetchByIds(svc, "course_attempts", "id", "user_id", ids, (q) => withoutPreviews(q, apply)), error: null })); }`), ["read:preview"]);
  eq("a helper given the table, no filter: none", one(`async function f(svc) { return fetchByIds(svc, "course_attempts", "id", "user_id", ids); }`), ["read:none"]);
  eq("the Individual filter: individual",
    one(`async function f(db, st) { return individualContextOnly(st, (c, a, b, only) => { const q = db.from("course_attempts").select(c); return only ? q.eq("context_kind", "individual") : q; }); }`), ["read:individual"]);

  // The state the fallback is given (finding M10 of the P2-3 review).
  const through = (state: string) =>
    one(`async function f(db, s, env) { return readWithContextFilter(${state}, (apply) => withoutPreviews(db.from("course_attempts").select("id"), apply)); }`);
  eq("a state handed in (a variable, a property) or a fresh { applies: null }: preview",
    [through("s"), through("env.previews"), through("{ applies: null }")], [["read:preview"], ["read:preview"], ["read:preview"]]);
  eq("a decided literal ({ applies: false } never filters, { applies: true }) or a call: none",
    [through("{ applies: false }"), through("{ applies: true }"), through("fresh()"), through("{ applies: null, other: 1 }")],
    [["read:none"], ["read:none"], ["read:none"], ["read:none"]]);
  eq("the Individual filter given a decided literal: none",
    one(`async function f(db) { return individualContextOnly({ applies: false }, (c, a, b, only) => db.from("course_attempts").select(c)); }`), ["read:none"]);

  // The drain's check: previews only, outside every fallback.
  eq("a previews-only select: only-previews",
    one(`async function f(db, ids) { return db.from("course_attempts").select("id").in("id", ids).eq("context_kind", "preview"); }`), ["read:only-previews"]);
  eq("a previews-only select inside the fallback (its re-read selects every attempt): none",
    one(`async function f(db, s) { return readWithContextFilter(s, (apply) => db.from("course_attempts").select("id").eq("context_kind", "preview")); }`), ["read:none"]);
  eq("another context_kind value: none",
    one(`async function f(db) { return db.from("course_attempts").select("id").eq("context_kind", "individual"); }`), ["read:none"]);

  // The drainer's preview path: a delete put back where the park is, or into previewRowIds, is flagged.
  const drain = (consume: string, inFn = "") =>
    previewPath("planted.ts", `async function previewRowIds(db, rows) { ${inFn} const { data } = await db.from("course_attempts").select("id").in("id", ids).eq("context_kind", "preview"); return { ids: new Set() }; }
export async function POST() {
  let rows = [];
  if (rows.some((r) => r.attempt_id)) {
    const check = await previewRowIds(db, rows);
    if (check.ids.size > 0) { ${consume} }
  }
  await db.from("lrs_forward_outbox").delete().in("id", off);
}`);
  const PARK = `await db.from("lrs_forward_outbox").update({ next_attempt_at: PARK_UNTIL, last_error: PARK_REASON }).in("id", part);`;
  eq("the park as the route writes it (the delete for an org whose forwarding is off is outside the path): nothing flagged",
    drain(PARK), { found: true, deletes: [], updates: [["next_attempt_at", "last_error"]] });
  eq("the delete put back in place of the park: flagged",
    drain(`await db.from("lrs_forward_outbox").delete().in("id", [...check.ids]);`), { found: true, deletes: ["POST:6"], updates: [] });
  eq("a delete inside previewRowIds: flagged",
    drain(PARK, `await db.from("lrs_forward_outbox").delete().in("attempt_id", ids);`).deletes, ["previewRowIds:1"]);
  eq("a park that also writes status (a dead letter would breach ops health): its keys show it",
    drain(`await db.from("lrs_forward_outbox").update({ status: "dead", next_attempt_at: PARK_UNTIL, last_error: PARK_REASON }).in("id", part);`).updates, [["status", "next_attempt_at", "last_error"]]);
  eq("a source without previewRowIds or its call: not found",
    [previewPath("planted.ts", `export async function POST() { await db.from("lrs_forward_outbox").delete().in("id", ids); }`).found,
      previewPath("planted.ts", `async function previewRowIds() { return { ids: new Set() }; }`).found], [false, false]);

  // Writes to a state (finding M11 of the P2-3 review: env.previews.applies = false in sweepOrg).
  const writes = (src: string, file = "planted.ts") => stateWrites(file, src).violations.length;
  eq("an assignment to .applies outside the fallback, in every form: flagged",
    [writes(`function f(env) { env.previews.applies = false; }`), writes(`function f(s) { s["applies"] = true; }`), writes(`function f(s) { s.applies ??= false; }`)], [1, 1, 1]);
  eq("a decided literal, a spread over a state and a shorthand: flagged",
    [writes(`const s = { applies: false };`), writes(`function f(s) { return { ...s, applies: true }; }`), writes(`function f(applies) { return { applies }; }`)], [1, 1, 1]);
  eq("a fresh literal, a type's property and the fallback's own assignment: not flagged",
    [writes(`type T = { applies: boolean | null }; function f() { const s: T = { applies: null }; return s; }`), writes(`function f(s) { s.applies = true; }`, DECIDER)], [0, 0]);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
