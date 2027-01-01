/**
 * Where the release switches are read (ADR 0033 steps 2, 3 and 5): a source
 * scan of app/, lib/ and components/, in two halves: Journeys and the CRM.
 *
 *   1. In every route file under the half's folder, each HTTP method calls the
 *      switch (or another call the half accepts). A method that calls the
 *      CRM's key check starts with it and ends there when it answers nothing.
 *   2. A file whose code names one of the half's marks (for Journeys a table
 *      or function, a route, page or mail event, a reader, the manager's
 *      reminder; for the CRM a table, a route or page, a cookie, the making
 *      or checking of a key) is on exactly one list: closed, keyed (a route
 *      the key check closes), inert (with the reason nothing happens there
 *      while the switch is off) or core. A listed file that names nothing
 *      fails too. An inert or core file inserts only into a table it names on
 *      the spot, never one of the half's.
 *   3. In a closed file the switch is read after the file's own access calls
 *      and before anything else is awaited or written ("answer"), or every
 *      mark in the function stands inside an arm the switch opens ("hide").
 *      No other function of the file is exported or names a mark, except a
 *      helper, or a function that stays open, listed with its reason. A
 *      function that stays open makes the listed write and no other. Where
 *      there is no access check, the switch is the first statement.
 *   4. No "use client" file imports a switch module, and neither name
 *      appears with NEXT_PUBLIC_.
 *   5. The core never imports either switch.
 *
 * Forms the scan cannot read are forbidden in the folder and in the closed
 * files: a re-export, export *, a destructured export, and a default export
 * that is not a function declaration.
 *
 * "Inert" holds only while there are 0 journey programs. Where a program
 * exists (staging), an inert file still reads and shows it with the switch
 * off. The release's count of programs watches for that, not this test.
 *
 * What it does not see, so a new entry point can still pass:
 *   - a file that reaches journeys or the CRM without a mark in its own code: through a
 *     helper of another module, a view, a database function or trigger, or a
 *     name put together or held in a variable;
 *   - what an inert or core file does with a mark, beyond the insert rule:
 *     the reason beside each inert file is a person's reading, not a check;
 *   - a comment or an import path that names a mark;
 *   - what a route of the folder does with the switch when the route is not
 *     on a list (rule 1 looks for the call only), and the order
 *     inside the file held by another test (`heldBy`);
 *   - anything outside app/, lib/ and components/, and a write made straight
 *     to the database.
 *
 * It reads the source with TypeScript's parser: no type checker, no network.
 * It is a tripwire for the common mistakes. The off answers themselves are
 * held by journeys-switch.test.ts, manager-remind-calls.test.ts,
 * journey-nudges-switch.test.ts, webhook-context.test.ts and
 * crm-switch.test.ts (which also draws the
 * integrations page: its forms are in a client file, which cannot read a
 * switch). The planted sources at the end are the forms it is known to catch.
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
  /** Other functions of the file that may name a mark, each with its reason. An "answer" function uses them after the switch. */
  helpers?: Record<string, string>;
  /** Functions that work with the switch off, each with its reason and every write call it makes. */
  stays?: Record<string, { why: string; writes: string[] }>;
  /** Marks a "hide" function may name outside the arm, each with its reason. */
  open?: Record<string, string>;
};
type Half = {
  /** The function that reads the switch, and its module. */
  switch: string;
  module: string;
  folder: string;
  /** The calls that close a route file under the folder. */
  closedBy: string[];
  /** The one of them that reads the switch for a route: it is the first thing each method does. */
  key?: string;
  /** The route files closed by the key check. */
  keyed: string[];
  marks: RegExp;
  /** The tables: an inert or core file never inserts into one. */
  tables: RegExp;
  /** A mark that is a property and a text somewhere in its value. */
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
  keyed: [],
  marks: /\bjourney_(?:programs|days|enrollments|versions|day_progress|save_days|repin_enrollments|reminder_counts|record_completion|credit_state|nudge|escalation)\b|\/api\/journey\/|\bjourney-admin\b|\/journey(?=[/?#]|$)|\b(?:sendReminders|readJourneyCredits|readDraftDays)\b/,
  tables: /^journey_/,
  property: ["target", "journey"],
  closed: {
    [`${LEARNER}layout.tsx`]: { fns: ["default"], after: ["requireOrgAccess"], how: "hide" },
    [`${ADMIN}layout.tsx`]: { fns: ["default"], after: ["requireOrgAccess", "canManage"], how: "hide" },
    [`${LEARNER}journey/page.tsx`]: { fns: ["default"], after: ["requireOrgAccess"], how: "answer" },
    [`${LEARNER}journey/certificate/page.tsx`]: { fns: ["default"], after: ["requireOrgAccess"], how: "answer" },
    [`${ADMIN}journey-admin/page.tsx`]: { fns: ["default"], after: ["requireOrgAccess", "canManage"], how: "answer" },
    [`${LEARNER}dashboard/page.tsx`]: { fns: ["default"], after: ["requireOrgAccess"], how: "hide", helpers: { JourneyBanner: "drawn from the banner's data, which only the switch's arm sets" } },
    [`${LEARNER}courses/[courseId]/page.tsx`]: { fns: ["default"], after: ["requireOrgAccess"], how: "hide" },
    "app/api/journey/program/route.ts": { fns: "methods", after: ["ctx"], how: "answer", helpers: { readDraft: "the draft the publish and its dry run read" } },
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
    "lib/integrations/webhook.ts": `reads the program of a journey completion for its message: ${NEEDS_PROGRAM}`,
    "lib/journey/draft-read.ts": "a reader, called by the closed admin page and program route",
    "lib/lrs/context.ts": "names the journey of an attempt that has one",
    "lib/lrs/profile.ts": "the analytics profile's own names",
    "lib/lrs/sweep.ts": `forwards journey completions: ${NEEDS_PROGRAM}`,
    "lib/manager/actions.ts": "the reminder's sender, called by the closed remind route only",
    "lib/manager/insights.ts": `the Report Card's journeys: ${NEEDS_PROGRAM}`,
    "lib/manager/report-card.ts": "the Report Card's second journey reminder button; the route it calls is closed",
    "lib/notifications/completion-notices.ts": `the journey completion mail, one for each claim of a journey: ${NEEDS_PROGRAM}`,
    "lib/notifications/routing.ts": "the list of mail events",
    "lib/notifications/templates.ts": "the default mail texts",
    "lib/notifications/types.ts": "the names of the mail events",
    "lib/reference-codes.ts": `reads a program's code: ${NEEDS_PROGRAM}`,
    "lib/tickets/context.ts": `reads a program's name: ${NEEDS_PROGRAM}`,
  },
};
const CRM: Half = {
  switch: "crmEnabled",
  module: "lib/integrations/flag",
  folder: "app/api/integrations/",
  closedBy: ["authenticateApiKey", "crmEnabled"],
  key: "authenticateApiKey",
  keyed: ["catalog", "employees", "learner-summary", "progress", "sso-link"].map((r) => `app/api/integrations/${r}/route.ts`),
  marks: /\borg_(?:api_keys|integration_settings)\b|\/api\/org\/(?:api-keys|integration-settings)\b|\/integrations(?=[/?#]|$)|\bcrm_(?:embed|return)\b|\b(?:authenticateApiKey|generateApiKey|hashApiKey)\b/,
  tables: /^org_(?:api_keys|integration_settings)$/,
  closed: {
    "lib/integrations/auth.ts": {
      fns: ["authenticateApiKey"], after: [], how: "answer",
      stays: {
        generateApiKey: { why: "makes the text of a key and stores nothing; the closed create method is its one caller", writes: [] },
        hashApiKey: { why: "hashes a text; no read", writes: ["update(key)"] },
        resolveMember: { why: "called by the feeds, after the key check", writes: [] },
      },
    },
    "app/api/integrations/enter/route.ts": { fns: "methods", after: [], how: "answer" },
    "app/api/integrations/exit/route.ts": { fns: "methods", after: [], how: "answer", helpers: { leaveTo: "clears the two cookies, off and on" } },
    "app/api/org/api-keys/route.ts": {
      fns: ["POST"], after: ["ctx"], how: "answer",
      stays: {
        GET: { why: "the list: names and prefixes", writes: [] },
        DELETE: { why: "revoke", writes: ["update({ is_active: false })"] },
      },
    },
    "app/api/org/integration-settings/route.ts": {
      fns: ["POST"], after: ["ctx"], how: "answer", only: "url",
      stays: { GET: { why: "shows the Super Owner the saved address, never the secret", writes: [] } },
    },
    // The one function that sends. Its caller works with the switch off, so that a completion is latched or marked when it happens.
    "lib/integrations/webhook.ts": {
      fns: ["fireCompletionWebhook"], after: [], how: "answer",
      stays: {
        fireCompletionWebhookForAttempt: {
          why: "latches or marks the completion, off and on, then hands it to the function that sends",
          writes: ['update({ webhook_skip_reason: "out_of_scope" })', "update({ completion_webhook_at: new Date().toISOString() })"],
        },
        webhookScope: { why: "decides from two texts; no read", writes: [] },
      },
    },
    [`${ADMIN}integrations/page.tsx`]: { fns: ["default"], after: ["requireOrgAccess", "redirect"], how: "hide", open: { org_api_keys: "the key list and revoke stay" } },
  },
  inert: {
    [`${ADMIN}integrations/integrations-client.tsx`]: "draws the forms only when the page says the switch is on; the routes they call are closed",
    [`${ADMIN}layout.tsx`]: "the menu item stays: its page says the integration is off",
    [`${LEARNER}layout.tsx`]: "hides the menu on a cookie that only the closed entry sets; its link leaves through the exit",
    "app/auth/callback/route.ts": "reads the organisation's name out of a sign-in link's address, for its error page",
    "lib/preview/runs.ts": "reads whether an address is saved, for one line of a preview's page; its one caller asks the switch first",
    "lib/supabase/middleware.ts": "lets the folder's routes answer without a session, as before: each refuses for itself",
  },
};
const HALVES: Half[] = [JOURNEYS, CRM];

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
/** A call's own name: f(), x.f() and x["f"]() are all "f". */
const calleeName = (c: ts.CallExpression) =>
  ts.isIdentifier(c.expression) ? c.expression.text
    : ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text
      : ts.isElementAccessExpression(c.expression) && ts.isStringLiteralLike(c.expression.argumentExpression) ? c.expression.argumentExpression.text : "";
const callsOf = (n: ts.Node, names: string[]) =>
  under(n).filter((x): x is ts.CallExpression => ts.isCallExpression(x) && names.includes(calleeName(x)));

const has = (n: ts.Node, k: ts.SyntaxKind) => ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === k);
/** The functions and constants at the top of a file by name; "default" for the default export. */
function functionsOf(sf: ts.SourceFile): Fn[] {
  const out: Fn[] = [];
  for (const s of sf.statements) {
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

/** Whether a file exports in a form functionsOf cannot read (types aside). */
const exportsUnread = (sf: ts.SourceFile) => sf.statements.some((s) =>
  (ts.isExportDeclaration(s) && !s.isTypeOnly) || ts.isExportAssignment(s)
  || (ts.isVariableStatement(s) && has(s, ts.SyntaxKind.ExportKeyword) && s.declarationList.declarations.some((d) => !ts.isIdentifier(d.name))));
/** The HTTP methods of a route file; `export const GET = handle` is read as the file's own function `handle`. */
function methodsOf(sf: ts.SourceFile): Fn[] {
  const all = functionsOf(sf);
  return all.filter((f) => f.exported && METHODS.includes(f.name)).map((f) => {
    const own = ts.isIdentifier(f.body) ? all.find((g) => g.name === (f.body as ts.Identifier).text) : undefined;
    return own ? { ...f, body: own.body } : f;
  });
}

/** The nodes of a source that name one of the half's marks. */
function marksIn(root: ts.Node, half: Half): ts.Node[] {
  return under(root).filter((n) => {
    if (half.property && ts.isPropertyAssignment(n) && n.name.getText() === half.property[0]
      && under(n.initializer).some((x) => ts.isStringLiteralLike(x) && x.text === half.property![1])) return true;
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
/** The parts of a condition joined by &&; anything else is one part. */
function parts(cond: ts.Expression): ts.Expression[] {
  if (ts.isParenthesizedExpression(cond)) return parts(cond.expression);
  if (ts.isBinaryExpression(cond) && cond.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return [...parts(cond.left), ...parts(cond.right)];
  return [cond];
}
/** Whether a node stands in an arm that only an ON switch opens: the plain call is one of the condition's && parts. */
function insideOnArm(node: ts.Node, stop: ts.Node, sw: string): boolean {
  const on = (cond: ts.Expression) => parts(cond).some((x) => flat(x) === `${sw}()`);
  for (let n = node; n !== stop && n.parent; n = n.parent) {
    const p = n.parent;
    if (ts.isIfStatement(p) && p.thenStatement === n && on(p.expression)) return true;
    if (ts.isConditionalExpression(p) && p.whenTrue === n && on(p.condition)) return true;
    if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && p.right === n && on(p.left)) return true;
  }
  return false;
}
/** What a function may await before the switch: the page's inputs, the request's body and the access calls. */
function isInput(a: ts.AwaitExpression, access: string[]): boolean {
  if (ts.isIdentifier(a.expression)) return ["params", "searchParams"].includes(a.expression.text);
  if (!ts.isCallExpression(a.expression)) return false;
  return access.includes(calleeName(a.expression)) || /^request\.json\(\)(\.catch\(\(\) => \(\{\}\)\))?$/.test(flat(a.expression));
}
/** Whether a function starts with `const x = await <key>(request); if (!x) return …`. */
function startsWithKey(fn: Fn, key: string): boolean {
  if (!ts.isBlock(fn.body)) return false;
  const [first, second] = fn.body.statements;
  const read = first && /^const (\w+) = await (\w+)\(request\);$/.exec(flat(first));
  return !!read && read[2] === key && !!second && ts.isIfStatement(second) && flat(second.expression) === `!${read[1]}` && leaves(second.thenStatement);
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
    const open = (m: ts.Node) => ts.isStringLiteralLike(m) && m.text in (site.open ?? {});
    return marksIn(fn.body, half).some((m) => !open(m) && !insideOnArm(m, fn.body, half.switch)) ? ["names a mark outside the switch's arm"] : [];
  }
  const out: string[] = [];
  const at = reads[0].getStart();
  const before = under(fn.body).filter((n) => n.getStart() < at);
  if (before.some((n) => ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && WRITES.includes(n.expression.name.text))) out.push("writes before the switch");
  if (before.some((n) => ts.isAwaitExpression(n) && !isInput(n, site.after))) out.push("awaits something else before the switch");
  if (before.some((n) => ts.isIdentifier(n) && n.text in (site.helpers ?? {}))) out.push("uses a helper before the switch");
  const want = site.only ? `${site.only} && !${half.switch}()` : `!${half.switch}()`;
  const ends = ts.isBlock(fn.body) && fn.body.statements.some((s) => ts.isIfStatement(s) && flat(s.expression) === want && s.getStart() <= at && at < s.getEnd() && leaves(s.thenStatement));
  if (!ends) out.push(`does not end on if (${want})`);
  else if (site.after.length === 0 && (fn.body as ts.Block).statements[0].getEnd() < at) out.push("does something before the switch");
  return out;
}

/** What is wrong in a closed file outside its checked functions. */
function restProblems(sf: ts.SourceFile, checked: Fn[], site: Site, half: Half): string[] {
  const out: string[] = [];
  const literal = (n: ts.Node) => ts.isLiteralExpression(n) || n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword;
  const all = functionsOf(sf), stays = site.stays ?? {};
  for (const f of all) if (f.exported && !(f.name in stays) && !checked.some((c) => c.body === f.body) && !literal(f.body)) out.push(`exports ${f.name}, which is not checked`);
  for (const [name, s] of Object.entries(stays)) {
    const f = all.find((x) => x.name === name);
    if (!f) out.push(`${name}, which stays open, is not there`);
    else if (JSON.stringify(callsOf(f.body, WRITES).map((c) => `${calleeName(c)}(${c.arguments.map(flat).join(", ")})`)) !== JSON.stringify(s.writes)) out.push(`${name}, which stays open, writes something else than listed`);
  }
  const helpers = all.filter((f) => f.name in (site.helpers ?? {}));
  for (const h of Object.keys(site.helpers ?? {})) if (!helpers.some((f) => f.name === h && marksIn(f.body, half).length > 0)) out.push(`the helper ${h} names nothing`);
  const seen = new Set([...checked, ...helpers, ...all.filter((f) => f.name in stays)].flatMap((f) => under(f.body)));
  // A function's own name is not a use of it.
  const outside = sf.statements.filter((s) => !ts.isImportDeclaration(s)).flatMap((s) => marksIn(s, half)).filter((m) => !seen.has(m) && !(ts.isFunctionDeclaration(m.parent) && m.parent.name === m));
  if (outside.length > 0) out.push("names a mark outside its checked functions");
  return out;
}

/** Whether a file inserts into one of the half's tables, or into a table it does not name on the spot. */
function insertsUnnamed(sf: ts.SourceFile, half: Half): boolean {
  return callsOf(sf, ["insert", "upsert"]).some((c) => {
    // Down the chain to its from("table").
    let x: ts.Expression = c;
    while (ts.isCallExpression(x) && calleeName(x) !== "from" && (ts.isPropertyAccessExpression(x.expression) || ts.isElementAccessExpression(x.expression))) x = x.expression.expression;
    const table = ts.isCallExpression(x) && calleeName(x) === "from" ? x.arguments[0] : undefined;
    return !table || !ts.isStringLiteralLike(table) || half.tables.test(table.text);
  });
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
      if (!rel.startsWith(half.folder) || !rel.endsWith("/route.ts")) continue;
      if (exportsUnread(sf)) out.push(`1 ${rel}: exports in a form the scan does not read`);
      const methods = methodsOf(sf);
      for (const m of methods) {
        if (callsOf(m.body, half.closedBy).length === 0) out.push(`1 ${rel} ${m.name}: calls none of ${half.closedBy.join(", ")}`);
        else if (half.key && (half.keyed.includes(rel) || callsOf(m.body, [half.key]).length > 0) && !startsWithKey(m, half.key)) out.push(`1 ${rel} ${m.name}: does not start with the key check`);
      }
    }
    // 2. one list each
    for (const { rel, sf } of sources) {
      const lists = [rel in half.closed && "closed", half.keyed.includes(rel) && "keyed", rel in half.inert && "inert", inCore(rel) && "core"].filter(Boolean);
      const inert = rel in half.inert;
      const names = factsOf(rel, sf).names.get(half)!;
      if (names && lists.length === 0) out.push(`2 ${rel}: on no list`);
      if (lists.length > 1) out.push(`2 ${rel}: on ${lists.join(" and ")}`);
      if (!names && lists.length > 0 && !inCore(rel)) out.push(`2 ${rel}: listed, names nothing`);
      if (inert && moduleOf.get(rel)!.includes(half.module)) out.push(`2 ${rel}: inert, imports the switch`);
      if ((inert || inCore(rel)) && insertsUnnamed(sf, half)) out.push(`2 ${rel}: inserts into a closed table, or into one it does not name on the spot`);
    }
    for (const rel of [...Object.keys(half.closed), ...half.keyed, ...Object.keys(half.inert)]) if (!tree.has(rel)) out.push(`2 ${rel}: listed, no such file`);
    // 3. the closed files
    for (const [rel, site] of Object.entries(half.closed)) {
      if (!tree.has(rel)) continue;
      const sf = parse(rel, tree.get(rel)!);
      if (!moduleOf.get(rel)!.includes(half.module)) out.push(`3 ${rel}: does not import ${half.module}`);
      if (exportsUnread(sf) && !rel.startsWith(half.folder)) out.push(`3 ${rel}: exports in a form the scan does not read`);
      if ("heldBy" in site) {
        if (callsOf(sf, [half.switch]).length === 0) out.push(`3 ${rel}: does not read the switch`);
        continue;
      }
      const fns = site.fns === "methods" ? methodsOf(sf) : functionsOf(sf).filter((f) => site.fns.includes(f.name));
      if (fns.length < (site.fns === "methods" ? 1 : site.fns.length)) out.push(`3 ${rel}: a listed function is not there`);
      for (const f of fns) for (const p of siteProblems(f, site, half)) out.push(`3 ${rel} ${f.name}: ${p}`);
      for (const p of restProblems(sf, fns, site, half)) out.push(`3 ${rel}: ${p}`);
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
  // The core is on both halves' lists: one line for one fault.
  return [...new Set(out)];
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
  eq("1: …a method re-exported from elsewhere", plant("app/api/journey/new/route.ts", 'export { GET } from "@/lib/x";'), ["1 app/api/journey/new/route.ts: exports in a form the scan does not read"]);
  for (const [name, src] of [
    ["everything re-exported", 'export * from "@/lib/x";'],
    ["a destructured export", 'import { handlers } from "@/lib/x";\nexport const { GET, POST } = handlers;'],
    ["a list export", "const GET = async () => null;\nexport { GET };"],
  ]) {
    eq(`1: …${name}, in a new route`, plant("app/api/journey/new/route.ts", src), ["1 app/api/journey/new/route.ts: exports in a form the scan does not read"]);
    eq(`1: …${name}, beside a listed route's methods`, plant(ENROL, (s) => s + src.replace("{ GET, POST }", "{ GET }")), [`1 ${ENROL}: exports in a form the scan does not read`]);
  }
  eq("2: a new page that reads a journey table", plant("app/[org]/(learner)/new/page.tsx", 'export default async function P() { await db.from("journey_enrollments").select("id"); return null; }'), ["2 app/[org]/(learner)/new/page.tsx: on no list"]);
  eq("2: a new link to the journey page", plant("components/new.tsx", "export const L = ({ s }: { s: string }) => <a href={`/${s}/journey`}>x</a>;"), ["2 components/new.tsx: on no list"]);
  eq("2: a new caller of the manager's reminder", plant("lib/new.ts", 'import { sendReminders } from "@/lib/manager/actions";\nexport const go = (a: never) => sendReminders(a, {});'), ["2 lib/new.ts: on no list"]);
  eq("2: a new reminder button for a journey", plant("components/new.tsx", 'export const a = { kind: "remind", target: "journey" };'), ["2 components/new.tsx: on no list"]);
  eq("2: …written as const", plant("components/new.tsx", 'export const a = { kind: "remind" as const, target: "journey" as const };'), ["2 components/new.tsx: on no list"]);
  eq("2: …or chosen", plant("components/new.tsx", 'export const a = (j: boolean) => ({ target: j ? "journey" : "course" });'), ["2 components/new.tsx: on no list"]);
  for (const [name, code] of [
    ["a program insert", 'await db.from("journey_programs").insert({ name: "x" });'],
    ["…an upsert, with a filter between", 'await db.from("journey_programs").select("id").upsert({ name: "x" });'],
    ["…a table held in a variable", 'const t = "journey_programs"; await db.from(t).insert({ name: "x" });'],
    ["…a query held in a variable", 'const q = db.from("journey_programs"); await q.insert({ name: "x" });'],
    ["…the method by its name", 'await db.from("journey_programs")["insert"]({ name: "x" });'],
  ]) {
    for (const rel of ["app/api/content-scopes/route.ts", "lib/scoring/policy.ts"]) {
      eq(`2: ${name}, in ${rel}`, plant(rel, (s) => `${s}\nexport async function planted(db: any) { ${code} }\n`), [`2 ${rel}: inserts into a closed table, or into one it does not name on the spot`]);
    }
  }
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
  eq("3: the switch after a read", plant(ENROL, move("  const versionId = ")), [`3 ${ENROL} POST: awaits something else before the switch`]);
  eq("3: the switch after a write", plant(ENROL, move("  return NextResponse.json({\n    ok: true,\n    enrolled")), [`3 ${ENROL} POST: writes before the switch`, `3 ${ENROL} POST: awaits something else before the switch`]);
  eq("3: one method without it", plant(PROGRAM, (s) => { const i = s.indexOf(GATE, s.indexOf("export async function DELETE")); return s.slice(0, i) + s.slice(i + GATE.length); }),
    [`1 ${PROGRAM} DELETE: calls none of journeysEnabled`, `3 ${PROGRAM} DELETE: does not read the switch`]);
  eq("3: read, and nothing done with it", plant(ENROL, (s) => s.replace(GATE, "  journeysEnabled();\n")), [`3 ${ENROL} POST: ${ENDS}`]);
  eq("3: the wrong way round", plant(ENROL, (s) => s.replace(GATE, GATE.replace("!journeysEnabled", "journeysEnabled"))), [`3 ${ENROL} POST: ${ENDS}`]);
  eq("3: in one branch only", plant(ENROL, (s) => s.replace(GATE, `  if (body.program_id) {\n  ${GATE}  }\n`)), [`3 ${ENROL} POST: ${ENDS}`]);
  eq("3: a page that reads before the switch", plant(`${LEARNER}journey/page.tsx`, (s) => s.replace("  if (!journeysEnabled()) notFound();\n", "").replace("  const all = ((enrRows", "  if (!journeysEnabled()) notFound();\n  const all = ((enrRows")),
    [`3 ${LEARNER}journey/page.tsx default: awaits something else before the switch`]);
  eq("3: the admin page's switch before the role check", plant(`${ADMIN}journey-admin/page.tsx`, (s) => s.replace("  if (!journeysEnabled()) notFound();\n", "").replace("  if (!canManage(role))", "  if (!journeysEnabled()) notFound();\n  if (!canManage(role))")),
    [`3 ${ADMIN}journey-admin/page.tsx default: reads the switch before the access check`]);
  eq("3: the reminder closed for every target", plant("app/api/manager/remind/route.ts", (s) => s.replace('body.target === "journey" && !journeysEnabled()', "!journeysEnabled()")),
    ['3 app/api/manager/remind/route.ts POST: does not end on if (body.target === "journey" && !journeysEnabled())']);
  eq("3: a menu item outside the switch", plant(`${ADMIN}layout.tsx`, (s) => s.replace("{manage && journeysEnabled() && <NavItem", "{journeysEnabled() && null}{manage && <NavItem")), [`3 ${ADMIN}layout.tsx default: names a mark outside the switch's arm`]);
  eq("3: …or in an arm that opens without it", plant(`${ADMIN}layout.tsx`, (s) => s.replace("{manage && journeysEnabled() && <NavItem", "{(manage || journeysEnabled()) && <NavItem")), [`3 ${ADMIN}layout.tsx default: names a mark outside the switch's arm`]);
  for (const cond of ["journeysEnabled() === false", "!journeysEnabled()", "journeysEnabled() || manage", "journeysEnabled() !== true", "Boolean(journeysEnabled)"]) {
    eq(`3: …or in the arm of ${cond}`, plant(`${ADMIN}layout.tsx`, (s) => s.replace("{manage && journeysEnabled() && <NavItem", `{journeysEnabled() && null}{(${cond}) && <NavItem`)), [`3 ${ADMIN}layout.tsx default: names a mark outside the switch's arm`]);
  }
  eq("3: the dashboard's arm turned round", plant(`${LEARNER}dashboard/page.tsx`, (s) => s.replace("  if (journeysEnabled()) {\n", "  if (journeysEnabled() === false) {\n")), [`3 ${LEARNER}dashboard/page.tsx default: names a mark outside the switch's arm`]);
  {
    const PAGE = `${LEARNER}journey/page.tsx`, OUTSIDE = `3 ${PAGE}: names a mark outside its checked functions`;
    const add = (code: string) => plant(PAGE, (s) => `${s}\n${code}\n`);
    eq("3: a closed page's generateMetadata that reads a journey", add('export async function generateMetadata() { const { data } = await db.from("journey_programs").select("name"); return { title: data }; }'), [`3 ${PAGE}: exports generateMetadata, which is not checked`, OUTSIDE]);
    eq("3: …through a helper of another module", add("export const generateMetadata = async () => ({ title: await journeyTitle() });"), [`3 ${PAGE}: exports generateMetadata, which is not checked`]);
    eq("3: a closed page's helper that reads a journey", add('async function title() { return db.from("journey_programs").select("name"); }'), [OUTSIDE]);
    eq("3: …through the journey reader", add("const title = () => readJourneyCredits(db, []);"), [OUTSIDE]);
    eq("3: a closed page's default export re-exported", add('export { x } from "@/lib/x";'), [`3 ${PAGE}: exports in a form the scan does not read`]);
    eq("3: a read before the access check", plant(PAGE, (s) => s.replace("  const { user, org, role } = await requireOrgAccess(orgSlug);\n", "  await titleOf(orgSlug);\n  const { user, org, role } = await requireOrgAccess(orgSlug);\n")), [`3 ${PAGE} default: awaits something else before the switch`]);
    eq("3: a listed helper used before the switch", plant(PROGRAM, (s) => s.replace(GATE, "  void readDraft;\n" + GATE)), [`3 ${PROGRAM} POST: uses a helper before the switch`]);
    eq("3: a listed helper that names nothing", plant(`${LEARNER}dashboard/page.tsx`, (s) => s.replace("href={`/${orgSlug}/journey`}", 'href="/"')), [`3 ${LEARNER}dashboard/page.tsx: the helper JourneyBanner names nothing`]);
  }
  eq("3: the dashboard's read outside the switch", plant(`${LEARNER}dashboard/page.tsx`, (s) => s.replace("  if (journeysEnabled()) {\n", "  journeysEnabled();\n  {\n")), [`3 ${LEARNER}dashboard/page.tsx default: names a mark outside the switch's arm`]);

  {
    const ENTER = "app/api/integrations/enter/route.ts", AUTH = "lib/integrations/auth.ts", APIKEYS = "app/api/org/api-keys/route.ts", HOOK = "app/api/org/integration-settings/route.ts", PAGE = `${ADMIN}integrations/page.tsx`;
    const NEW = "app/api/integrations/new/route.ts", FEED = "app/api/integrations/catalog/route.ts", SSO = "app/api/integrations/sso-link/route.ts";
    const CRMFLAG = 'import { crmEnabled } from "@/lib/integrations/flag";\n';
    const OFF404 = '  if (!crmEnabled()) return NextResponse.json({ error: "crm_off" }, { status: 404 });\n', OFF409 = OFF404.replace("404", "409");
    const URLGATE = OFF409.replace("!crmEnabled()", "url && !crmEnabled()"), AUTHGATE = "  if (!crmEnabled()) return null;\n";
    const NOTFIRST = "does not start with the key check", NOEND = "does not end on if (!crmEnabled())";
    const swap = (rel: string, a: string, b: string) => plant(rel, (s) => s.replace(a, () => b));

    eq("CRM 1 and 2: a new route that reads neither the key nor the switch", plant(NEW, 'export async function GET() { return db.from("org_api_keys").select("id"); }'),
      [`1 ${NEW} GET: calls none of authenticateApiKey, crmEnabled`, `2 ${NEW}: on no list`]);
    eq("CRM 2: a new route behind the key check, on no list", plant(NEW, 'import { authenticateApiKey } from "@/lib/integrations/auth";\nexport async function GET(request: Request) {\n  const auth = await authenticateApiKey(request);\n  if (!auth) return null;\n  return auth;\n}'), [`2 ${NEW}: on no list`]);
    eq("CRM 1: a feed's method re-exported", plant(FEED, (s) => `${s}\nexport { PUT } from "@/lib/x";\n`), [`1 ${FEED}: exports in a form the scan does not read`]);
    eq("CRM 1: a feed's new method with no key check", plant(FEED, (s) => `${s}\nexport async function PUT() { return null; }\n`), [`1 ${FEED} PUT: calls none of authenticateApiKey, crmEnabled`]);
    eq("CRM 1: …one that is another module's function", plant(FEED, (s) => s.replace("export const POST = handle;", "export const POST = imported;")), [`1 ${FEED} POST: calls none of authenticateApiKey, crmEnabled`]);
    const CHECK = '  if (!auth) return NextResponse.json({ error: "Invalid or revoked API key" }, { status: 401 });\n';
    eq("CRM 1: a feed that does not act on the key check, both its methods", swap(FEED, CHECK, ""), [`1 ${FEED} GET: ${NOTFIRST}`, `1 ${FEED} POST: ${NOTFIRST}`]);
    eq("CRM 1: a feed that acts on it the wrong way round", swap(FEED, CHECK, CHECK.replace("!auth", "auth")), [`1 ${FEED} GET: ${NOTFIRST}`, `1 ${FEED} POST: ${NOTFIRST}`]);
    eq("CRM 1: a read before the key check", swap(SSO, "  const auth = await authenticateApiKey(request);\n", '  await db.from("profiles").select("id");\n  const auth = await authenticateApiKey(request);\n'), [`1 ${SSO} POST: ${NOTFIRST}`]);
    eq("CRM 1: a keyed route that reads the switch in place of the key", swap(SSO, "await authenticateApiKey(request)", "crmEnabled()"), [`1 ${SSO} POST: ${NOTFIRST}`]);

    for (const [name, src] of [
      ["a new reader of the keys", 'export const a = () => db.from("org_api_keys").select("key_hash");'],
      ["a new sender to the webhook address", 'export const a = () => db.from("org_integration_settings").select("webhook_url");'],
      ["a new maker of keys", 'import { generateApiKey } from "@/lib/integrations/auth";\nexport const a = () => generateApiKey();'],
      ["a new check of keys", 'import { hashApiKey } from "@/lib/integrations/auth";\nexport const a = (k: string) => hashApiKey(k);'],
      ["a new place that sets the embed cookie", 'export const a = (r: any) => r.cookies.set("crm_embed", "1");'],
      ["a new caller of the create route", 'export const a = () => fetch("/api/org/api-keys", { method: "POST" });'],
      ["a new caller of the settings route", 'export const a = () => fetch("/api/org/integration-settings", { method: "POST" });'],
      ["a new link into the embedded entry", "export const a = (t: string) => `/api/integrations/enter?to=${t}`;"],
    ]) eq(`CRM 2: ${name}`, plant("lib/new.ts", src), ["2 lib/new.ts: on no list"]);
    for (const table of ["org_api_keys", "org_integration_settings"]) {
      for (const rel of ["app/auth/callback/route.ts", "lib/scoring/policy.ts"]) {
        eq(`CRM 2: an insert into ${table}, in ${rel}`, plant(rel, (s) => `${s}\nexport async function planted(db: any) { await db.from("${table}").insert({}); }\n`),
          [`2 ${rel}: inserts into a closed table, or into one it does not name on the spot`]);
      }
    }
    eq("CRM 2: an inert file that reads the switch", plant("app/auth/callback/route.ts", (s) => CRMFLAG + s), ["2 app/auth/callback/route.ts: inert, imports the switch"]);

    eq("CRM 3: the key check without the switch", swap(AUTH, AUTHGATE, ""), [`3 ${AUTH} authenticateApiKey: does not read the switch`]);
    eq("CRM 3: …the switch after the key is looked at", plant(AUTH, (s) => s.replace(AUTHGATE, "").replace("  const key = raw?.trim();\n", `  const key = raw?.trim();\n${AUTHGATE}`)), [`3 ${AUTH} authenticateApiKey: does something before the switch`]);
    eq("CRM 3: …the switch after the read", plant(AUTH, (s) => s.replace(AUTHGATE, "").replace("  if (!row || row.is_active !== true)", `${AUTHGATE}  if (!row || row.is_active !== true)`)), [`3 ${AUTH} authenticateApiKey: awaits something else before the switch`, `3 ${AUTH} authenticateApiKey: does something before the switch`]);
    eq("CRM 3: …a second key check beside it", plant(AUTH, (s) => `${s}\nexport async function authenticateOld(h: string) { return db.from("org_api_keys").select("id").eq("key_hash", h); }\n`), [`3 ${AUTH}: exports authenticateOld, which is not checked`, `3 ${AUTH}: names a mark outside its checked functions`]);
    eq("CRM 3: the embedded entry the wrong way round", swap(ENTER, OFF404, OFF404.replace("!crm", "crm")), [`3 ${ENTER} GET: ${NOEND}`]);
    eq("CRM 1 and 3: the embedded entry without it", swap(ENTER, OFF404, ""), [`1 ${ENTER} GET: calls none of authenticateApiKey, crmEnabled`, `3 ${ENTER} GET: does not read the switch`]);
    const EXIT = "app/api/integrations/exit/route.ts", OFFEXIT = "  if (!crmEnabled()) return leaveTo(await ownOrigin(request));\n";
    eq("CRM 1 and 3: the exit without it", swap(EXIT, OFFEXIT, ""), [`1 ${EXIT} GET: calls none of authenticateApiKey, crmEnabled`, `3 ${EXIT} GET: does not read the switch`]);
    eq("CRM 3: the exit that reads the address first", plant(EXIT, (s) => s.replace(OFFEXIT, "").replace("  const safe =", `${OFFEXIT}  const safe =`)), [`3 ${EXIT} GET: does something before the switch`]);
    eq("CRM 3: a key made before the switch is read", plant(APIKEYS, (s) => s.replace(OFF409, "").replace("  // The ONLY time", `${OFF409}  // The ONLY time`)), [`3 ${APIKEYS} POST: writes before the switch`, `3 ${APIKEYS} POST: awaits something else before the switch`]);
    eq("CRM 3: the switch before the Super Owner check", plant(APIKEYS, (s) => s.replace(OFF409, "").replace("  const c = await ctx(body.orgSlug);\n", `${OFF409}  const c = await ctx(body.orgSlug);\n`)), [`3 ${APIKEYS} POST: reads the switch before the access check`]);
    eq("CRM 3: revoke that can also turn a key on", swap(APIKEYS, ".update({ is_active: false })", ".update({ is_active: body.on })"), [`3 ${APIKEYS}: DELETE, which stays open, writes something else than listed`]);
    eq("CRM 3: the list that also makes a key", swap(APIKEYS, "  return NextResponse.json({ keys: data ?? [] });", '  await c.supabase.from("org_api_keys").insert({});\n  return NextResponse.json({ keys: data ?? [] });'), [`3 ${APIKEYS}: GET, which stays open, writes something else than listed`]);
    eq("CRM 3: a new method of the keys route", plant(APIKEYS, (s) => `${s}\nexport async function PATCH() { return null; }\n`), [`3 ${APIKEYS}: exports PATCH, which is not checked`]);
    eq("CRM 3: a method that stays open is gone", swap(APIKEYS, "export async function DELETE", "async function REMOVE"), [`3 ${APIKEYS}: DELETE, which stays open, is not there`, `3 ${APIKEYS}: names a mark outside its checked functions`]);
    eq("CRM 3: clearing the address closed too", swap(HOOK, URLGATE, OFF409), [`3 ${HOOK} POST: does not end on if (url && !crmEnabled())`]);
    eq("CRM 3: an address saved before the switch is read", plant(HOOK, (s) => { const t = s.replace(URLGATE, ""), i = t.lastIndexOf("  return NextResponse.json({ ok: true });"); return t.slice(0, i) + URLGATE + t.slice(i); }), [`3 ${HOOK} POST: does not end on if (url && !crmEnabled())`]);
    const SEND = "lib/integrations/webhook.ts", OFFSEND = "  if (!crmEnabled()) return;\n";
    eq("CRM 3: the webhook's send without the switch", swap(SEND, OFFSEND, ""), [`3 ${SEND} fireCompletionWebhook: does not read the switch`]);
    eq("CRM 3: …the switch after the request has left", plant(SEND, (s) => s.replace(OFFSEND, "").replace("    } finally {\n      clearTimeout(timer);", `      if (!crmEnabled()) return;\n    } finally {\n      clearTimeout(timer);`)),
      [`3 ${SEND} fireCompletionWebhook: writes before the switch`, `3 ${SEND} fireCompletionWebhook: awaits something else before the switch`, `3 ${SEND} fireCompletionWebhook: does not end on if (!crmEnabled())`]);
    eq("CRM 3: …a second sender beside it", plant(SEND, (s) => `${s}\nexport async function sendOld(db: any) { return db.from("org_integration_settings").select("webhook_url"); }\n`), [`3 ${SEND}: exports sendOld, which is not checked`, `3 ${SEND}: names a mark outside its checked functions`]);
    eq("CRM 3: …the latch no longer taken", plant(SEND, (s) => s.replace(".update({ completion_webhook_at: new Date().toISOString() })", ".select()")), [`3 ${SEND}: fireCompletionWebhookForAttempt, which stays open, writes something else than listed`]);
    const ARM = `3 ${PAGE} default: names a mark outside the switch's arm`;
    eq("CRM 3: the page's address read outside the switch", swap(PAGE, "      crmEnabled()\n        ? supabase", "      crmEnabled() || true\n        ? supabase"), [ARM]);
    eq("CRM 3: the page's switch before the role check", swap(PAGE, "  if (![", "  crmEnabled();\n  if (!["), [`3 ${PAGE} default: reads the switch before the access check`]);
  }

  for (const s of SWITCHES) {
    eq(`4: a client file imports ${s.module}`, plant("components/new.tsx", `"use client";\nimport { x } from "@/${s.module}";\nexport const a = x;`), [`4 components/new.tsx: a client file imports ${s.module}`]);
    eq(`4: NEXT_PUBLIC_${s.name}`, plant("lib/new.ts", `export const a = process.env.NEXT_PUBLIC_${s.name};`), [`4 lib/new.ts: NEXT_PUBLIC_${s.name}`]);
    for (const core of ["lib/scoring/policy.ts", "app/api/xapi/statements/route.ts"]) eq(`5: ${core} imports ${s.module}`, plant(core, (src) => `import { x } from "@/${s.module}";\n${src}`), [`5 ${core}: the core imports ${s.module}`]);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main();
