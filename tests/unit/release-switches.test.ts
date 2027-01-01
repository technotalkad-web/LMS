/**
 * The release switches (ADR 0033 step 1): PRODUCT_JOURNEYS
 * (lib/journey/flag.ts) and CRM_INTEGRATION (lib/integrations/flag.ts). Each
 * part runs for both names.
 *
 *   (i)   The reading: on only for "on", "1" and "true" (trimmed, any case).
 *         Absent, empty and every other value read off, and no other name is
 *         read, the other switch's included.
 *   (ii)  wrangler.toml: the top-level [vars] (the staging Worker's) set the
 *         name on; [env.production.vars] carries no such line, so production
 *         reads off in the pilot (ADR 0033 part 2); the name is set once in
 *         the file. Planted texts prove the reader sees a line under
 *         [env.production.vars] and passes over a comment line.
 *   (iii) Step 4's other places set it on: both in-runner scripts, and the
 *         unit runner for every unit test file.
 *   (iv)  Who reads each switch: the files of app/, lib/ and components/
 *         that import its module, read with the TypeScript parser (an
 *         import, an export from, a dynamic import or a require; a comment
 *         is not an import).
 *
 * It reads sources, not a database.
 * Run:  node scripts/run-unit-tests.mjs release-switches   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

type Reader = (env?: Record<string, string | undefined>) => boolean;
/** Each switch: its setting's name, its module, and what the module exports. */
const SWITCHES = [
  {
    name: "PRODUCT_JOURNEYS",
    module: "lib/journey/flag",
    load: async (): Promise<[string, Reader]> => { const m = await import("../../lib/journey/flag"); return [m.PRODUCT_JOURNEYS_ENV, m.journeysEnabled]; },
    // The closed list of release-switch-sites.test.ts, which holds how each reads it.
    readers: [
      "app/[org]/(admin)/journey-admin/page.tsx",
      "app/[org]/(admin)/layout.tsx",
      "app/[org]/(learner)/courses/[courseId]/page.tsx",
      "app/[org]/(learner)/dashboard/page.tsx",
      "app/[org]/(learner)/journey/certificate/page.tsx",
      "app/[org]/(learner)/journey/page.tsx",
      "app/[org]/(learner)/layout.tsx",
      "app/api/cron/journey-nudges/route.ts",
      "app/api/journey/enrollments/route.ts",
      "app/api/journey/program/route.ts",
      "app/api/manager/remind/route.ts",
    ],
  },
  {
    name: "CRM_INTEGRATION",
    module: "lib/integrations/flag",
    load: async (): Promise<[string, Reader]> => { const m = await import("../../lib/integrations/flag"); return [m.CRM_INTEGRATION_ENV, m.crmEnabled]; },
    // As above.
    readers: [
      "app/[org]/(admin)/integrations/page.tsx",
      "app/[org]/(admin)/preview-reports/[attemptId]/page.tsx",
      "app/api/integrations/enter/route.ts",
      "app/api/integrations/exit/route.ts",
      "app/api/org/api-keys/route.ts",
      "app/api/org/integration-settings/route.ts",
      "lib/integrations/auth.ts",
      "lib/integrations/webhook.ts",
    ],
  },
];

/**
 * The settings of each table of a TOML text, by the table's name: the
 * assignment names between a "[table]" line and the next line that starts
 * with "[". Comment lines are not settings. The lines before the first table
 * are under "".
 */
function settingsOf(toml: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>([["", new Map()]]);
  let table = "";
  for (const raw of toml.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      table = line.replace(/^\[+/, "").replace(/\]+.*$/, "").trim();
      if (!out.has(table)) out.set(table, new Map());
      continue;
    }
    if (line === "" || line.startsWith("#")) continue;
    const m = /^([A-Za-z0-9_.-]+)\s*=\s*(.*)$/.exec(line);
    if (m) out.get(table)!.set(m[1], m[2].replace(/\s+#.*$/, "").trim().replace(/^"(.*)"$/, "$1"));
  }
  return out;
}
/** How many tables of a TOML text set the name. */
const timesSet = (toml: string, name: string) => [...settingsOf(toml).values()].filter((s) => s.has(name)).length;

/** The .ts and .tsx files under a folder of the repository. */
function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) { if (d.name !== "node_modules") walk(p, out); }
    else if (/\.(ts|tsx)$/.test(d.name)) out.push(p);
  }
  return out;
}

/** Whether a source (at `rel`, from the repository's root) imports the module `mod`. */
function importsFlag(rel: string, src: string, mod: string): boolean {
  const target = (spec: string) => {
    const s = spec.startsWith("@/") ? spec.slice(2) : spec.startsWith(".") ? path.posix.join(path.posix.dirname(rel), spec) : spec;
    return path.posix.normalize(s).replace(/\.(ts|tsx|js)$/, "") === mod;
  };
  const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let found = false;
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) && target(n.moduleSpecifier.text)) found = true;
    if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === "require")) && n.arguments[0] && ts.isStringLiteral(n.arguments[0]) && target(n.arguments[0].text)) found = true;
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

async function main() {
  const files = ["app", "lib", "components"].flatMap((d) => walk(path.join(ROOT, d)));
  eq(`non-vacuous: files read (${files.length})`, files.length > 300, true);

  for (const { name, module, load, readers } of SWITCHES) {
    console.log(`\n${name}: (i) the reading`);
    {
      const [exported, enabled] = await load();
      eq(`${module}.ts names it`, exported, name);
      eq("absent reads off", [enabled({}), enabled({ [name]: undefined })], [false, false]);
      for (const v of ["", "off", "0", "false", "no", "yes", "enabled"]) eq(`${JSON.stringify(v)} reads off`, enabled({ [name]: v }), false);
      for (const v of ["on", "1", "true", " ON ", "True"]) eq(`${JSON.stringify(v)} reads on`, enabled({ [name]: v }), true);
      const others = SWITCHES.filter((o) => o.name !== name).map((o) => [o.name, "on"]);
      eq("no other name is read", enabled({ [`NEXT_PUBLIC_${name}`]: "on", [`${name}_ON`]: "1", ...Object.fromEntries(others) }), false);
      const saved = process.env[name];
      const now: boolean[] = [];
      for (const v of ["on", "off"]) { process.env[name] = v; now.push(enabled()); }
      if (saved === undefined) delete process.env[name]; else process.env[name] = saved;
      eq("without an argument it reads the process's settings, at each call", now, [true, false]);
    }

    console.log(`\n${name}: (ii) wrangler.toml: on for the staging Worker, absent from production`);
    {
      const toml = read("wrangler.toml");
      const tables = settingsOf(toml);
      eq("the top-level [vars] (the staging Worker) set it on", tables.get("vars")?.get(name) ?? null, "on");
      const prod = tables.get("env.production.vars");
      eq("[env.production.vars] is found (it sets ALDS_P4) and carries no such line", [prod?.has("ALDS_P4") ?? false, prod?.has(name) ?? false], [true, false]);
      eq("the name is set once in the whole file", timesSet(toml, name), 1);
      const planted = `[vars]\nALDS_P4 = "on"\n${name} = "on"\n\n[env.production.vars]\nALDS_P4 = "on"\n${name} = "on"\n`;
      eq("planted: a line under [env.production.vars] is seen", settingsOf(planted).get("env.production.vars")?.has(name) ?? false, true);
      eq("planted: a comment line is not a setting", timesSet(`[env.production.vars]\n# ${name} = "on"\nALDS_P4 = "on"\n`, name), 0);
    }

    console.log(`\n${name}: (iii) the in-runner scripts and the unit runner set it on`);
    {
      for (const f of ["scripts/e2e-in-runner.sh", "scripts/lifecycle-nightly.sh"]) {
        eq(`${f} exports ${name}="on"`, new RegExp(`^\\s*export ${name}="on"\\s*$`, "m").test(read(f)), true);
      }
      const runner = read("scripts/run-unit-tests.mjs");
      const line = /const SWITCHES_ON = \{([^}]*)\}/.exec(runner)?.[1] ?? "";
      eq("scripts/run-unit-tests.mjs sets it on and passes it to every test file",
        [new RegExp(`\\b${name}:\\s*"on"`).test(line), /env:\s*\{\s*\.\.\.process\.env,\s*\.\.\.SWITCHES_ON\s*\}/.test(runner)], [true, true]);
    }

    console.log(`\n${name}: (iv) who reads the switch`);
    {
      const own = path.posix.dirname(module);
      eq("planted: an import by the @/ name is found", importsFlag("app/x/route.ts", `import { x } from "@/${module}";`, module), true);
      eq("planted: a relative import is found", importsFlag(`${own}/other.ts`, `import { x } from "./flag";`, module), true);
      eq("planted: a comment naming the module is not an import", importsFlag("app/x/route.ts", `// read from "@/${module}" later\nexport const a = 1;`, module), false);
      const found = files
        .map((abs) => path.relative(ROOT, abs).split(path.sep).join("/"))
        .filter((rel) => importsFlag(rel, read(rel), module))
        .sort();
      eq("the files that read it", found, readers);
    }
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : "test crashed");
  process.exit(1);
});
