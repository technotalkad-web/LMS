/**
 * Guard for ADR 0009 step 5 (attempt rows are written only by the server) and
 * ADR 0008 C (package_validations likewise). Migration 0099 drops the
 * learner/admin write policies on both tables; any write left on a caller
 * (RLS) client would then fail on every launch, commit or upload. This reads
 * the sources instead of a database:
 *
 *   - every `.from("course_attempts")` / `.from("package_validations")` chain
 *     under app/, lib/ and components/ that calls .insert/.update/.upsert/
 *     .delete is listed below with its receiver, in file order; a new write
 *     site, a moved one or a receiver that is not a service client fails;
 *   - every `updateAttemptFailSoft(` call is listed the same way, and the
 *     functions that pass a parameter through (processStatement,
 *     updateProgressFromState, forceRestartOlderVersions) are checked at
 *     their call sites;
 *   - the sites ADR 0009 steps 2-4 moved carry their explicit filters, and
 *     every package_validations write names organization_id;
 *   - ADR 0014 step 3: the launch page's new writes (the closes, the 0100
 *     columns after consume_grant, the SCORM seed) carry theirs, and the two
 *     0103 functions that write attempt rows (consume_grant,
 *     flag_revision_attempt) are listed by hand with their receiver;
 *   - ADR 0024 P2-5: the launch page's preview insert (context_kind
 *     'preview', preview_kind 'course', previewAttemptColumns, no official
 *     tag) and the close of an open legacy_role row before it (note N4)
 *     carry theirs;
 *   - ADR 0024 P2-6 (step 23): the journey re-tag of a resumed row is gone
 *     (a row's context is fixed at its insert); both Start inserts name
 *     context_kind with the tags; consume_grant is called in its nine-argument
 *     day-id form, and the seven-argument record_revision_visit (its context
 *     key) is listed by hand beside it, with its plain-insert fallback naming
 *     context_key; every close of a Start takes the launch's context key.
 *
 * A receiver is resolved lexically with the TypeScript parser: the binding
 * or parameter of that name in scope at the write (the enclosing functions'
 * parameters and the bindings declared before it in the enclosing blocks),
 * not the first binding of the name anywhere in the file.
 *
 * Run:  npx tsx tests/unit/attempt-write-sites.test.ts   (or npm run test:unit)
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
const SCAN_DIRS = ["app", "lib", "components"];

function walk(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(e.name)) out.push(p);
  }
}
const files: string[] = [];
for (const d of SCAN_DIRS) walk(path.join(root, d), files);
const rel = (f: string) => path.relative(root, f).split(path.sep).join("/");
const sources = new Map<string, string>(files.map((f) => [rel(f), fs.readFileSync(f, "utf8")]));

/** The statement that starts at `start`: up to a `;` or an unmatched closer at depth 0, skipping strings. */
function statementFrom(src: string, start: number): string {
  let depth = 0;
  let i = start;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      for (i++; i < src.length && src[i] !== ch; i++) if (src[i] === "\\") i++;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) break;
      depth--;
    } else if (ch === ";" && depth === 0) break;
  }
  return src.slice(start, i);
}

/** The expression the call at `at` is made on: `svc`, `opts.supabase`, `serviceClient()`. */
function receiverBefore(src: string, at: number): string {
  const before = src.slice(Math.max(0, at - 120), at).replace(/\s+$/, "");
  return (before.match(/([\w$.]+(?:\(\))?)$/) ?? [])[1] ?? "?";
}

type Write = { receiver: string; stmt: string; method: string; at: number };
function writesOn(table: string): Map<string, Write[]> {
  const re = new RegExp(`\\.from\\(\\s*["'\`]${table}["'\`]\\s*\\)`, "g");
  const out = new Map<string, Write[]>();
  for (const [file, src] of sources) {
    for (const m of src.matchAll(re)) {
      const stmt = statementFrom(src, (m.index ?? 0) + m[0].length);
      const w = /\.(insert|update|upsert|delete)\(/.exec(stmt);
      if (!w) continue;
      const list = out.get(file) ?? [];
      list.push({ receiver: receiverBefore(src, m.index ?? 0), stmt, method: w[1], at: m.index ?? 0 });
      out.set(file, list);
    }
  }
  return out;
}

type Call = { args: string; at: number };
function callsOf(fn: string): Map<string, Call[]> {
  const re = new RegExp(`(?<!function\\s)\\b${fn}\\(`, "g");
  const out = new Map<string, Call[]>();
  for (const [file, src] of sources) {
    for (const m of src.matchAll(re)) {
      const args = statementFrom(src, (m.index ?? 0) + m[0].length);
      const list = out.get(file) ?? [];
      list.push({ args: args.replace(/\s+/g, " ").trim(), at: m.index ?? 0 });
      out.set(file, list);
    }
  }
  return out;
}

const asts = new Map<string, ts.SourceFile>();
function ast(file: string): ts.SourceFile {
  let sf = asts.get(file);
  if (!sf) {
    sf = ts.createSourceFile(file, sources.get(file) ?? "", ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    asts.set(file, sf);
  }
  return sf;
}
function bindsName(name: ts.BindingName, id: string): boolean {
  if (ts.isIdentifier(name)) return name.text === id;
  return name.elements.some((e) => !ts.isOmittedExpression(e) && bindsName(e.name, id));
}
type Decl = { kind: "binding"; init: string } | { kind: "param" } | null;
/**
 * The declaration of `id` in scope at offset `at`: walking out from the
 * innermost node, an enclosing function's parameter, or a `const`/`let`
 * declared before `at` directly in an enclosing block (or the file).
 */
function declarationAt(file: string, at: number, id: string): Decl {
  const sf = ast(file);
  const chain: ts.Node[] = [];
  let node: ts.Node = sf;
  for (;;) {
    chain.push(node);
    const child = node.getChildren(sf).find((c) => c.getStart(sf) <= at && at < c.getEnd());
    if (!child) break;
    node = child;
  }
  for (let i = chain.length - 1; i >= 0; i--) {
    const n = chain[i];
    if (ts.isFunctionLike(n) && n.parameters.some((p) => bindsName(p.name, id))) return { kind: "param" };
    const stmts = ts.isBlock(n) || ts.isSourceFile(n) || ts.isCaseClause(n) || ts.isDefaultClause(n) ? n.statements : null;
    if (!stmts) continue;
    let found: Decl = null;
    for (const st of stmts) {
      if (st.getStart(sf) >= at) break;
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        if (bindsName(d.name, id)) found = { kind: "binding", init: d.initializer ? d.initializer.getText(sf) : "" };
      }
    }
    if (found) {
      // `const { supabase } = opts` with `opts` a parameter: a pass-through.
      if (found.kind === "binding" && /^[A-Za-z_$][\w$]*$/.test(found.init) && !ts.isSourceFile(n)) {
        const outer = declarationAt(file, stmtStartOf(n, at, sf), found.init);
        if (outer?.kind === "param") return { kind: "param" };
      }
      return found;
    }
  }
  return null;
}
/** An offset inside `block` before `at` (used to resolve a destructuring source). */
function stmtStartOf(block: ts.Node, at: number, sf: ts.SourceFile): number {
  const stmts = (block as ts.Block).statements ?? [];
  const first = stmts.find((st) => st.getStart(sf) < at);
  return first ? first.getStart(sf) : at;
}
const isParamAt = (file: string, at: number, id: string) => declarationAt(file, at, id)?.kind === "param";

/**
 * A receiver is a service client at offset `at` when the binding in scope
 * there is createServiceClient(...) / serviceClient(), and the file's
 * serviceClient() is the service-role one (local, or lib/xapi/auth's).
 * `serviceClient()` itself is checked the same way. A parameter is never a
 * service client here: pass-throughs are listed as such and checked at
 * their callers below.
 */
function isServiceReceiver(file: string, receiver: string, at: number): boolean {
  const src = sources.get(file) ?? "";
  const localServiceFn =
    /function serviceClient\(\)[^{]*\{[^}]*SUPABASE_SERVICE_ROLE_KEY/.test(src) ||
    /import \{[^}]*\bserviceClient\b[^}]*\} from "@\/lib\/xapi\/auth"/.test(src);
  if (receiver === "serviceClient()") return localServiceFn;
  if (!/^[A-Za-z_$][\w$]*$/.test(receiver)) return false;
  const decl = declarationAt(file, at, receiver);
  if (!decl || decl.kind !== "binding") return false;
  const init = decl.init.replace(/^await\s+/, "");
  if (init === "serviceClient()") return localServiceFn;
  // createServiceClient must be supabase-js's, used with the service-role key.
  return init.startsWith("createServiceClient(") &&
    /import \{[^}]*createClient as createServiceClient[^}]*\} from "@supabase\/supabase-js"/.test(src) &&
    /SUPABASE_SERVICE_ROLE_KEY/.test(init);
}

// ---------------------------------------------------------------- course_attempts
type Site = { receivers: string[]; params?: string[]; what: string };
const ATTEMPT_WRITES: Record<string, Site> = {
  // ADR 0014 step 3: one service client for every launch write; the
  // grant-retake reset moved into consume_grant (listed by hand below).
  // ADR 0024 P2-5 item 3: a Preview by mode adds two writes, the close of an
  // open legacy_role row of the version (note N4) and the preview insert.
  // ADR 0024 P2-6 (step 23): the journey re-tag of a resumed row is deleted.
  "app/[org]/(learner)/courses/[courseId]/launch/page.tsx": {
    receivers: ["svcAttempt", "svcAttempt", "svcAttempt", "svcAttempt", "svcAttempt", "svcAttempt", "svcAttempt", "svcAttempt", "svcAttempt"],
    what:
      "deactivated-slot close, stale-revision close, the preview's legacy_role close (ADR 0024 note N4), " +
      "the preview insert (ADR 0024 P2-5), the 0100 columns after consume_grant opened, " +
      "flagged-row close of a first launch, attempt insert, attempt insert retry without the 0100 columns (ADR 0006 note (c) of 2026-10-19), " +
      "the SCORM revision seed",
  },
  "app/api/courses/[courseId]/language-preference/route.ts": { receivers: ["svc"], what: "language switch abandon" },
  "app/api/courses/[courseId]/packages/[packageId]/versions/[versionId]/restart/route.ts": { receivers: ["svc"], what: "per-version restart" },
  // ADR 0011 step 12: the force-restart writes of versions/route.ts (multipart)
  // and lib/courses/direct-upload.ts (direct upload) moved here, one write
  // for both paths; its client is the parameter, checked at both callers below.
  "lib/attempts/force-restart.ts": { receivers: ["svc"], params: ["svc"], what: "forced restart (both replace paths)" },
  // ADR 0024 step 31: the out_of_scope marker, then the latch.
  "lib/integrations/webhook.ts": { receivers: ["svc", "svc"], what: "webhook out_of_scope marker, webhook latch" },
  // ADR 0024 step 31: the hold sweep's marker; its client is the parameter, checked at the sweep's one caller below.
  "lib/integrations/webhook-hold.ts": { receivers: ["svc"], params: ["svc"], what: "hold sweep's not_official marker" },
  // updateAttemptFailSoft's own write: its client is the parameter, checked at every call below.
  "lib/courses/progress.ts": { receivers: ["svc"], params: ["svc"], what: "updateAttemptFailSoft" },
};
const FAILSOFT_CALLS: Record<string, Site> = {
  "app/api/scorm/[attemptId]/commit/route.ts": { receivers: ["svc"], what: "SCORM commit" },
  // updateProgressFromState(svc, …) passes its parameter on; its callers are checked below.
  "lib/courses/progress.ts": { receivers: ["svc"], params: ["svc"], what: "updateProgressFromState" },
  // processStatement({ supabase }) passes its parameter on; its caller is checked below.
  // ADR 0014 step 4 (R-5): the revision row's last_activity_at stamp, then the derivation's write.
  "lib/xapi/process-statement.ts": { receivers: ["supabase", "supabase"], params: ["supabase"], what: "processStatement (R-5 stamp, derivation)" },
};

console.log("\ncourse_attempts: every write site is a listed service-client write (ADR 0009 step 5)");
const attemptWrites = writesOn("course_attempts");
for (const [file, site] of Object.entries(ATTEMPT_WRITES)) {
  const writes = attemptWrites.get(file) ?? [];
  eq(`${site.what}: receivers in file order`, writes.map((w) => w.receiver), site.receivers);
  eq(
    `${site.what}: each receiver is the service client in scope at its write`,
    writes.map((w) => (site.params?.includes(w.receiver) ? isParamAt(file, w.at, w.receiver) : isServiceReceiver(file, w.receiver, w.at))),
    writes.map(() => true)
  );
}
const unlistedAttemptWrites = [...attemptWrites.keys()].filter((f) => !(f in ATTEMPT_WRITES));
eq("no other file under app/, lib/, components/ writes course_attempts", unlistedAttemptWrites, []);

const failSoft = callsOf("updateAttemptFailSoft");
for (const [file, site] of Object.entries(FAILSOFT_CALLS)) {
  const calls = failSoft.get(file) ?? [];
  const firstArg = (c: Call) => c.args.split(",")[0].trim();
  eq(`updateAttemptFailSoft in ${site.what}: first arguments`, calls.map(firstArg), site.receivers);
  eq(
    `updateAttemptFailSoft in ${site.what}: each client is the service client (or the listed parameter) in scope`,
    calls.map((c) => (site.params?.includes(firstArg(c)) ? isParamAt(file, c.at, firstArg(c)) : isServiceReceiver(file, firstArg(c), c.at))),
    calls.map(() => true)
  );
}
const unlistedFailSoft = [...failSoft.keys()].filter((f) => !(f in FAILSOFT_CALLS) && f !== "lib/courses/progress.ts");
eq("no other file calls updateAttemptFailSoft", unlistedFailSoft, []);

console.log("\ncourse_attempts: parameter pass-throughs receive a service client at every call");
{
  const ps = callsOf("processStatement");
  const psFiles = [...ps.keys()].filter((f) => f !== "lib/xapi/process-statement.ts");
  eq("processStatement is called from the xAPI statements route only", psFiles, ["app/api/xapi/statements/route.ts"]);
  const psCalls = ps.get("app/api/xapi/statements/route.ts") ?? [];
  eq("processStatement receives supabase: svc", psCalls.length > 0 && psCalls.every((c) => /\bsupabase:\s*svc\b/.test(c.args)), true);
  eq(
    "statements route: `svc` is the service client in scope at every processStatement call",
    psCalls.map((c) => isServiceReceiver("app/api/xapi/statements/route.ts", "svc", c.at)),
    psCalls.map(() => true)
  );

  const up = callsOf("updateProgressFromState");
  const upFiles = [...up.keys()].filter((f) => f !== "lib/courses/progress.ts");
  eq("updateProgressFromState is called from the xAPI state route only", upFiles, ["app/api/xapi/activities/state/route.ts"]);
  const upCalls = up.get("app/api/xapi/activities/state/route.ts") ?? [];
  eq("updateProgressFromState receives svc", upCalls.length > 0 && upCalls.every((c) => /^svc\b/.test(c.args)), true);
  eq(
    "state route: `svc` is the service client in scope at every updateProgressFromState call",
    upCalls.map((c) => isServiceReceiver("app/api/xapi/activities/state/route.ts", "svc", c.at)),
    upCalls.map(() => true)
  );

  // ADR 0024 step 31: sweepHeldWebhooks(svc, …) hands its parameter to
  // markNotOfficial; its one caller is the cron route. The Attention Center's
  // heldWebhookSummary, a page render, never reaches the write.
  const CRON = "app/api/cron/gamification-refresh/route.ts";
  const sw = callsOf("sweepHeldWebhooks");
  eq("sweepHeldWebhooks is called from the gamification cron route only, once, first argument svc",
    [...sw].map(([f, calls]) => [f, calls.map((c) => c.args.split(",")[0].trim())]), [[CRON, ["svc"]]]);
  eq("cron route: `svc` is the service client in scope at the call", (sw.get(CRON) ?? []).map((c) => isServiceReceiver(CRON, "svc", c.at)), [true]);
  const HOLD = "lib/integrations/webhook-hold.ts";
  const marks = callsOf("markNotOfficial");
  const holdSrc = sources.get(HOLD) ?? "";
  eq("markNotOfficial is called once, with the sweep's svc, inside sweepHeldWebhooks",
    [[...marks.keys()], (marks.get(HOLD) ?? []).map((c) => [c.args, isParamAt(HOLD, c.at, "svc"),
      c.at > holdSrc.indexOf("export async function sweepHeldWebhooks") && c.at < holdSrc.indexOf("export async function heldWebhookSummary")])],
    [[HOLD], [["svc, row.id", true, true]]]);

  // ADR 0011 step 12: forceRestartOlderVersions(svc, …) writes with its
  // parameter; its two callers must pass the service client.
  const fr = callsOf("forceRestartOlderVersions");
  const MULTIPART = "app/api/courses/[courseId]/packages/[packageId]/versions/route.ts";
  const DIRECT = "lib/courses/direct-upload.ts";
  eq("forceRestartOlderVersions is called from the two replace paths only", [...fr.keys()].sort(), [MULTIPART, DIRECT].sort());
  const firstArgOf = (c: Call) => c.args.split(",")[0].trim();
  const mpCalls = fr.get(MULTIPART) ?? [];
  eq("multipart replace: one call, first argument svc", mpCalls.map(firstArgOf), ["svc"]);
  eq(
    "multipart replace: `svc` is the service client in scope at the call",
    mpCalls.map((c) => isServiceReceiver(MULTIPART, "svc", c.at)),
    mpCalls.map(() => true)
  );
  const duCalls = fr.get(DIRECT) ?? [];
  eq("direct finalize: one call, first argument serviceClient()", duCalls.map(firstArgOf), ["serviceClient()"]);
  eq(
    "direct finalize: serviceClient() is the service-role one",
    duCalls.map((c) => isServiceReceiver(DIRECT, "serviceClient()", c.at)),
    duCalls.map(() => true)
  );
  eq(
    "lib/xapi/auth serviceClient() uses the service-role key",
    /const serviceClient = \(\) => \{[^}]*SUPABASE_SERVICE_ROLE_KEY/.test(sources.get("lib/xapi/auth.ts") ?? "") &&
      /export \{[^}]*\bserviceClient\b[^}]*\}/.test(sources.get("lib/xapi/auth.ts") ?? ""),
    true
  );
}

// ADR 0014 step 3: the 0103 functions that write attempt rows are not
// `.from("course_attempts")` chains, so they are listed here by hand:
// consume_grant (the abandon, the retake insert, the grant stamp in one
// transaction) and flag_revision_attempt (the cutover flag).
console.log("\ncourse_attempts: the 0103 functions that write attempt rows, listed by hand (ADR 0014 step 3)");
{
  const LAUNCH = "app/[org]/(learner)/courses/[courseId]/launch/page.tsx";
  // ADR 0024 P2-6: record_revision_visit (it writes revision_visits, beside
  // the attempt rows) is listed with them in its seven-argument form.
  for (const fn of ["consume_grant", "flag_revision_attempt", "record_revision_visit"]) {
    const re = new RegExp(`\\.rpc\\(\\s*["'\`]${fn}["'\`]`, "g");
    const sites: Array<{ file: string; receiver: string; at: number }> = [];
    for (const [file, src] of sources) {
      for (const m of src.matchAll(re)) sites.push({ file, receiver: receiverBefore(src, m.index ?? 0), at: m.index ?? 0 });
    }
    eq(`${fn}: called from the launch page only, once`, sites.map((s) => s.file), [LAUNCH]);
    eq(`${fn}: on svcAttempt, the service client in scope`,
      sites.map((s) => [s.receiver, isServiceReceiver(s.file, s.receiver, s.at)]), [["svcAttempt", true]]);
  }
  // The forms PostgREST picks by the argument names (ADR 0024 step 10 and
  // step 23): consume_grant's nine, with p_journey_day_id, so the call never
  // reaches the eight-argument wrapper; record_revision_visit's seven, with
  // p_context_key, so the visit's 10 s dedupe is per context.
  const src = sources.get(LAUNCH) ?? "";
  const argNames = (fn: string, bodyRe: RegExp) => {
    const at = src.indexOf(`.rpc("${fn}"`);
    const m = at >= 0 ? bodyRe.exec(src.slice(at)) : null;
    return m ? [...m[1].matchAll(/\b(p_[a-z_]+):/g)].map((x) => x[1]) : null;
  };
  eq("consume_grant: the nine-argument (day-id) form, every argument named",
    argNames("consume_grant", /^\.rpc\("consume_grant", \{([\s\S]*?)\}\);/),
    ["p_grant_id", "p_user_id", "p_course_id", "p_version_id", "p_org_id", "p_learning_path_id", "p_journey_enrollment_id", "p_journey_day", "p_journey_day_id"]);
  eq("…its tags are the launch's (tags.<column>)",
    /p_learning_path_id: tags\.learning_path_id,\s*p_journey_enrollment_id: tags\.journey_enrollment_id,\s*p_journey_day: tags\.journey_day,\s*p_journey_day_id: tags\.journey_day_id,/.test(src), true);
  eq("record_revision_visit: the seven-argument form, p_context_key the launch's key",
    [/const visit = \{\s*p_org: org\.id,\s*p_user: user\.id,\s*p_course: c\.id,\s*p_version: v\.id,\s*p_attempt: visitAttemptId,\s*p_kind: v\.manifest_type,\s*p_context_key: ctxKey,\s*\};/.test(src),
      /\.rpc\("record_revision_visit", visit\)/.test(src)], [true, true]);
  eq("…its plain-insert fallback names context_key",
    /\.from\("revision_visits"\)\.insert\(\{[\s\S]*?launch_kind: visit\.p_kind,\s*context_key: visit\.p_context_key,\s*\}\)/.test(src), true);
}

console.log("\ncourse_attempts: the moved writes carry their explicit filters (ADR 0009 steps 2-4)");
{
  const launch = attemptWrites.get("app/[org]/(learner)/courses/[courseId]/launch/page.tsx") ?? [];
  // ADR 0024 P2-6 (step 23): the journey re-tag of a resumed row is deleted:
  // no write by the resumed row's id (existing.id) is left on the page.
  eq("no journey re-tag: no write by existing.id, and no update names journey_enrollment_id",
    launch.filter((w) => /\.eq\("id", existing\.id\)/.test(w.stmt) || (w.method === "update" && /journey_enrollment_id/.test(w.stmt))).length, 0);
  // ADR 0024 P2-5: the preview insert (context_kind 'preview') is checked on
  // its own below; `ins` and `inserts` are the Start's.
  const isPreviewInsert = (w: { stmt: string }) => /context_kind: "preview"/.test(w.stmt);
  const ins = launch.find((w) => w.receiver === "svcAttempt" && w.method === "insert" && !isPreviewInsert(w));
  eq("attempt insert: user_id = session user, organization_id = org", !!ins &&
    /\buser_id: user\.id\b/.test(ins.stmt) &&
    /\borganization_id: org\.id\b/.test(ins.stmt) &&
    /\bcourse_version_id: v\.id\b/.test(ins.stmt), true);
  // ADR 0006 note (c) of 2026-10-19: the retry without the 0100 columns is
  // the same row (same user, organisation and version); only the first
  // insert names the P4 columns.
  const allInserts = launch.filter((w) => w.receiver === "svcAttempt" && w.method === "insert");
  const previewInserts = allInserts.filter(isPreviewInsert);
  const inserts = allInserts.filter((w) => !isPreviewInsert(w));
  // ADR 0024 P2-5 item 3 (step 22's preview row): exactly one preview insert,
  // the caller's own row on the resolved version, context_kind 'preview' and
  // preview_kind 'course' named literally, the 0100 columns through
  // previewAttemptColumns (is_preview true, launch_mode 'Normal'), and no
  // official tag: no path or journey tag and no revision flag.
  eq("the preview insert: one, own row on this version, preview/course, previewAttemptColumns, no official tag",
    previewInserts.map((w) =>
      /\buser_id: user\.id\b/.test(w.stmt) &&
      /\borganization_id: org\.id\b/.test(w.stmt) &&
      /\bcourse_version_id: v\.id\b/.test(w.stmt) &&
      /\bpreview_kind: "course"/.test(w.stmt) &&
      /\.\.\.previewAttemptColumns\(/.test(w.stmt) &&
      !/\b(learning_path_id|journey_enrollment_id|journey_day|is_revision)\b/.test(w.stmt)), [true]);
  eq("attempt insert + retry: both carry user_id, organization_id and course_version_id", inserts.length === 2 &&
    inserts.every((w) =>
      /\buser_id: user\.id\b/.test(w.stmt) &&
      /\borganization_id: org\.id\b/.test(w.stmt) &&
      /\bcourse_version_id: v\.id\b/.test(w.stmt)), true);
  eq("attempt insert + retry: exactly one names the 0100 columns (the first, through p4AttemptColumns)",
    inserts.map((w) => /\.\.\.\(p4 \? p4AttemptColumns\(/.test(w.stmt)), [true, false]);
  // ADR 0014 step 3 (I-3, I-4): both name is_revision only when it was named.
  eq("attempt insert + retry: both carry the same is_revision spread",
    inserts.map((w) => /\.\.\.\(namedIsRevision \? \{ is_revision: true \} : \{\}\)/.test(w.stmt)), [true, true]);
  // ADR 0024 P2-6 (step 23): both name the launch's context and its tags,
  // the same six keys, from the resolver's context (attempt-insert-sites
  // section (e) holds the scan's reading of them).
  eq("attempt insert + retry: both name context_kind and the five tags (tags.<column>), no conditional journey spread",
    inserts.map((w) =>
      /context_kind: tags\.context_kind,\s*learning_path_id: tags\.learning_path_id,\s*journey_enrollment_id: tags\.journey_enrollment_id,\s*journey_day: tags\.journey_day,\s*journey_day_id: tags\.journey_day_id,\s*journey_version_id: tags\.journey_version_id,/.test(w.stmt) &&
      !/journeyCtx|pathContextId/.test(w.stmt)), [true, true]);
  // Every close of a Start takes the launch's context key (inLaunchContext;
  // a preview's takes its course previews).
  const launchSrc = sources.get("app/[org]/(learner)/courses/[courseId]/launch/page.tsx") ?? "";
  eq("the deactivated-slot, stale-revision and flagged-row closes each run through inLaunchContext (3 of the page's 4 abandons; the 4th is N4's legacy_role close)",
    [(launchSrc.match(/await inLaunchContext\(\s*svcAttempt\s*\.from\("course_attempts"\)\s*\.update\(\{ status: "abandoned" \}\)/g) ?? []).length,
      (launchSrc.match(/\.update\(\{ status: "abandoned" \}\)/g) ?? []).length], [3, 4]);
  eq("…inLaunchContext: a Start's rows by the launch's context key, a preview's by its course previews",
    /function inLaunchContext<Q>\(query: Q\): Q \{[\s\S]{0,120}if \(!preview\) return q\.eq\("context_key", ctxKey\);[\s\S]{0,160}\.eq\("preview_kind", "course"\);\s*\}/.test(launchSrc), true);
  // ADR 0014 step 3: the new writes on attempt rows and their filters.
  const byStmt = (re: RegExp) => launch.filter((w) => re.test(w.stmt));
  eq("deactivated-slot close: .in(id) .eq(user_id) .eq(status, in_progress)",
    byStmt(/\.in\("id", closable\)/).map((w) => /\.eq\("user_id", user\.id\)/.test(w.stmt) && /\.eq\("status", "in_progress"\)/.test(w.stmt)), [true]);
  eq("stale-revision close: own rows, in progress, flagged only",
    byStmt(/\.in\("id", r\.staleRevisionIds\)/).map((w) =>
      /\.eq\("user_id", user\.id\)/.test(w.stmt) && /\.eq\("status", "in_progress"\)/.test(w.stmt) && /\.eq\("is_revision", true\)/.test(w.stmt)), [true]);
  // ADR 0024 note N4: before a preview insert, the close of an open
  // legacy_role row of the version (both rows carry the key `preview`). It is
  // the only write that names preview_kind 'legacy_role'; it closes previews
  // only, never a real attempt, and sends no "abandoned" statement
  // (tests/unit/lrs-abandon-sites.test.ts holds that).
  const isLegacyClose = (w: { stmt: string }) => /\.eq\("preview_kind", "legacy_role"\)/.test(w.stmt);
  eq("the preview's legacy_role close (N4): this version, own rows, in progress, previews only",
    byStmt(/\.eq\("preview_kind", "legacy_role"\)/).map((w) =>
      w.method === "update" && /\.update\(\{ status: "abandoned" \}\)/.test(w.stmt) &&
      /\.eq\("course_version_id", v\.id\)/.test(w.stmt) && /\.eq\("user_id", user\.id\)/.test(w.stmt) &&
      /\.eq\("status", "in_progress"\)/.test(w.stmt) && /\.eq\("context_kind", "preview"\)/.test(w.stmt)), [true]);
  eq("flagged-row close (a first launch): this version, own rows, in progress, flagged only",
    byStmt(/\.eq\("course_version_id", v\.id\)/).filter((w) => w.method === "update" && !isLegacyClose(w)).map((w) =>
      /\.eq\("user_id", user\.id\)/.test(w.stmt) && /\.eq\("status", "in_progress"\)/.test(w.stmt) && /\.eq\("is_revision", true\)/.test(w.stmt)), [true]);
  eq("the P4 update after opened: by the retake's id, user and organisation",
    byStmt(/\.update\(p4AttemptColumns\(/).map((w) =>
      /\.eq\("id", retakeId\)/.test(w.stmt) && /\.eq\("user_id", user\.id\)/.test(w.stmt) && /\.eq\("organization_id", org\.id\)/.test(w.stmt)), [true]);
  eq("the SCORM seed update: by id and user, conditional on is_revision and in_progress",
    byStmt(/\.update\(\{ cmi_data: cmi \}\)/).map((w) =>
      /\.eq\("id", attemptId\)/.test(w.stmt) && /\.eq\("user_id", user\.id\)/.test(w.stmt) &&
      /\.eq\("is_revision", true\)/.test(w.stmt) && /\.eq\("status", "in_progress"\)/.test(w.stmt)), [true]);
  const commit = sources.get("app/api/scorm/[attemptId]/commit/route.ts") ?? "";
  eq("SCORM commit: updateAttemptFailSoft(svc, attemptId, update, { userId: user.id })",
    /updateAttemptFailSoft\(svc, attemptId, update, \{ userId: user\.id \}\)/.test(commit), true);
  eq("SCORM commit: the attempt read stays on the caller client, own rows only",
    /await supabase\s*\.from\("course_attempts"\)\s*\.select\([\s\S]*?\)\s*\.eq\("id", attemptId\)\s*\.eq\("user_id", user\.id\)/.test(commit), true);
  eq("SCORM commit: an abandoned attempt still answers 410",
    /if \(a\?\.status === "abandoned"\) return attemptAbandonedResponse\(\);/.test(commit) &&
    /if \(error\?\.abandoned\) return attemptAbandonedResponse\(\);/.test(commit), true);
  // ADR 0024 step 31: each terminal marker names the marker column alone, one
  // literal value, and is guarded by the row's id, a null marker and a null
  // latch, so it is written once and never over a sent message.
  const isMarker = (value: string) => (w: Write) =>
    new RegExp(`^\\s*\\.update\\(\\{ webhook_skip_reason: "${value}" \\}\\)\\s*\\.eq\\("id", attemptId\\)\\s*\\.is\\("webhook_skip_reason", null\\)\\s*\\.is\\("completion_webhook_at", null\\)$`).test(w.stmt);
  eq("webhook.ts: the out_of_scope marker, by id, marker null, latch null; then the latch",
    (attemptWrites.get("lib/integrations/webhook.ts") ?? []).map((w) => [isMarker("out_of_scope")(w), /^\s*\.update\(\{ completion_webhook_at:/.test(w.stmt)]),
    [[true, false], [false, true]]);
  eq("webhook.ts: the first fire's latch is taken on a null latch and a null marker",
    /: latchQuery\.is\("completion_webhook_at", null\);\s*if \(hasContext && !opts\?\.refireFrom\) latchQuery = latchQuery\.is\("webhook_skip_reason", null\);\s*const latch = await latchQuery/.test(sources.get("lib/integrations/webhook.ts") ?? ""), true);
  eq("webhook-hold.ts: the not_official marker, by id, marker null, latch null",
    (attemptWrites.get("lib/integrations/webhook-hold.ts") ?? []).map(isMarker("not_official")), [true]);
  // ADR 0011: the forced restart's update is id-bound and keeps today's conditions.
  const fr = (attemptWrites.get("lib/attempts/force-restart.ts") ?? [])[0];
  eq("forced restart: .update({ status: abandoned }) .in(id) .in(course_version_id) .eq(status, in_progress)", !!fr &&
    /\.update\(\{ status: "abandoned" \}\)/.test(fr.stmt) &&
    /\.in\("id", ids\)/.test(fr.stmt) &&
    /\.in\("course_version_id", versionIds\)/.test(fr.stmt) &&
    /\.eq\("status", "in_progress"\)/.test(fr.stmt), true);
  const progress = sources.get("lib/courses/progress.ts") ?? "";
  eq("updateAttemptFailSoft: .eq(id) .neq(status, abandoned) and the user_id filter",
    /\.eq\("id", attemptId\)\s*\.neq\("status", "abandoned"\)/.test(progress) &&
    /if \(extra\?\.userId\) q = q\.eq\("user_id", extra\.userId\);/.test(progress), true);
}

// ---------------------------------------------------------------- package_validations
const VALIDATION_WRITES: Record<string, Site> = {
  "app/api/courses/validate-package/route.ts": {
    receivers: ["serviceClient()", "serviceClient()", "serviceClient()", "serviceClient()"],
    what: "override, validate_existing, reject, pending insert",
  },
  "lib/courses/validation/gate.ts": {
    receivers: ["serviceClient()", "serviceClient()", "serviceClient()", "svc", "serviceClient()"],
    what: "accept, blocked insert, inline insert, accept-time recheck, link to version",
  },
  "lib/courses/direct-upload.ts": {
    receivers: ["svc", "svc", "serviceClient()", "serviceClient()"],
    what: "finalize integrity (2), consume, acknowledge",
  },
};

console.log("\npackage_validations: every write site is a listed service-client write (ADR 0008 C)");
const validationWrites = writesOn("package_validations");
for (const [file, site] of Object.entries(VALIDATION_WRITES)) {
  const writes = validationWrites.get(file) ?? [];
  eq(`${site.what}: receivers in file order`, writes.map((w) => w.receiver), site.receivers);
  eq(
    `${site.what}: each receiver is the service client in scope at its write`,
    writes.map((w) => isServiceReceiver(file, w.receiver, w.at)),
    writes.map(() => true)
  );
  eq(
    `${site.what}: every write names organization_id`,
    writes.map((w) =>
      w.method === "insert"
        ? /\borganization_id:/.test(w.stmt)
        : /\.eq\("organization_id",/.test(w.stmt) && /\.eq\("id",/.test(w.stmt)
    ),
    writes.map(() => true)
  );
}
const unlistedValidationWrites = [...validationWrites.keys()].filter((f) => !(f in VALIDATION_WRITES));
eq("no other file under app/, lib/, components/ writes package_validations", unlistedValidationWrites, []);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
