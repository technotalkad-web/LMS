/**
 * No page, route or library reads a scoring view directly, but for the reads
 * named in ALLOWED (ADR 0024 step 9).
 *
 * These views score attempts with window functions. A read for one learner and
 * one course reaches only that learner's rows; a read for one organisation, or
 * a filter on a computed column such as `failed` or `overdue`, scores the whole
 * database, and the planner may do it once per row: seconds at 1,000 attempts.
 * The app meets them through SQL functions and materialized views, and in the
 * keyed reads named in ALLOWED.
 *
 * When this test fails, a direct reader has appeared. Give the read the learner
 * (or a keyed lateral read in SQL), add it to READS in
 * scripts/refresh-timing/reads.mjs with a limit, and then name it in ALLOWED.
 *
 * A name counts as read when it stands alone in a string literal of the code:
 * that also catches `const VIEW = "..."` handed to `.from(VIEW)`. Comments do
 * not count.
 *
 * No database.
 *
 * Run:  npx tsx tests/unit/scoring-view-readers.test.ts   (or npm run test:unit)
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
const VIEWS = [
  "v_context_attempt_scoring", "v_context_attempt_summary", "v_course_attempt_scoring", "v_course_attempt_summary",
  "v_individual_enrollment_status", "v_journey_progress", "v_path_progress", "v_path_step_status", "v_product_enrollments",
];
/** "file: view" of a direct reader that was measured and accepted. */
const ALLOWED: string[] = [
  // The completion message of a path: one step of one learner, by path, learner and course (reads.mjs, steps_learner).
  "lib/integrations/webhook.ts: v_path_step_status",
  // The admin's path report: the steps of one path of one organisation, and its attempts without a result (report_steps, report_started).
  // The Report Card: the steps of at most 100 learners of one organisation (card_steps).
  "lib/paths/report-read.ts: v_context_attempt_summary",
  "lib/paths/report-read.ts: v_path_step_status",
];

/** The scoring views a source text names in a string literal of its own. */
const readsOf = (text: string, file = "x.tsx") => {
  const found = new Set<string>();
  const walk = (n: ts.Node): void => {
    if (ts.isStringLiteralLike(n) && VIEWS.includes(n.text.trim().replace(/^public\./, ""))) found.add(n.text.trim().replace(/^public\./, ""));
    ts.forEachChild(n, walk);
  };
  walk(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return [...found].sort();
};
const files = (dir: string): string[] => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []);

console.log("\nno direct reader of a scoring view");
const all = ["app", "lib", "components"].flatMap(files);
eq("the three folders were read", all.length > 200, true);
eq("the views exist under these names", VIEWS.filter((v) => !fs.readdirSync(path.join(root, "supabase/migrations"))
  .some((f) => fs.readFileSync(path.join(root, "supabase/migrations", f), "utf8").includes(`view public.${v} `))), []);
eq("no file names one", all.flatMap((f) => {
  const text = fs.readFileSync(path.join(root, f), "utf8");
  return VIEWS.some((v) => text.includes(v)) ? readsOf(text, f).map((v) => `${f}: ${v}`) : [];
}).filter((x) => !ALLOWED.includes(x)), []);
{
  // The one accepted read keeps its three keys: without them it scores more than one learner's rows.
  const keyed = (text: string) => /\.from\("v_path_step_status"\)\s*\.select\("passed_ever, passed_by_rule, done_recorded_at"\)\s*\.eq\("path_id", [^\n]+\)\s*\.eq\("user_id", [^\n]+\)\s*\.eq\("course_id", [^\n]+\)\s*\.maybeSingle\(\)/.test(text)
    && text.split('"v_path_step_status"').length === 2;
  const text = fs.readFileSync(path.join(root, "lib/integrations/webhook.ts"), "utf8");
  eq("the completion message reads one step by path, learner and course, once", keyed(text), true);
  eq("control: the same read without the learner is caught", keyed(text.replace(/\s*\.eq\("user_id", r\.user_id\)(?=\s*\.eq\("course_id")/, "")), false);
}
{
  // The two reads of the path report keep their path, the Report Card's keeps its learners, and each is written once.
  const text = fs.readFileSync(path.join(root, "lib/paths/report-read.ts"), "utf8").replace(/\r\n/g, "\n");
  const keyed = (s: string) => [
    /\.from\("v_path_step_status"\)\s*\.select\("[^"]+"\)\s*\.eq\("organization_id", orgId\)\s*\.eq\("path_id", pathId\)/.test(s),
    /\.from\("v_context_attempt_summary"\)\s*\.select\("[^"]+", counted\)\s*\.eq\("context_key", `path:\$\{pathId\}`\)/.test(s),
    /\.from\("v_path_step_status"\)\s*\.select\("[^"]+", counted\)\s*\.eq\("organization_id", orgId\)\s*\.in\("user_id", part\)/.test(s),
    s.split('.from("v_path_step_status")').length === 3 && s.split('.from("v_context_attempt_summary")').length === 2,
  ];
  eq("the path report reads the steps by organisation and path or learners, and the attempts by the path's context", keyed(text), [true, true, true, true]);
  eq("control: the steps of every organisation's path are caught", keyed(text.replace(/(v_path_step_status"\)\s*\.select\("[^"]+"\)\s*)\.eq\("organization_id", orgId\)/, "$1"))[0], false);
  eq("control: the attempts of every path are caught", keyed(text.replace('.eq("context_key", `path:${pathId}`)\n      .is(', ".is("))[1], false);
  eq("control: the steps of every learner of an organisation are caught", keyed(text.replace('.in("user_id", part)\n        .or(', ".or("))[2], false);
}
eq("control: a direct read is caught", readsOf('const a = await svc.from("v_product_enrollments").select("*");'), ["v_product_enrollments"]);
eq("control: a name kept in a constant is caught", readsOf("const VIEW = `v_path_step_status`; svc.from(VIEW);"), ["v_path_step_status"]);
eq("control: a comment is not a read", readsOf("// v_path_progress decides this\nconst a = 1;"), []);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
