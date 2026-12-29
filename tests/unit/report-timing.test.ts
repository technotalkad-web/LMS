/**
 * The manual timing job (.github/workflows/report-timing.yml, ADR 0024 steps
 * 9 and 71) and the throwaway database it uses
 * (scripts/refresh-timing/local-db.mjs), read from the files:
 *   (a) the job starts by hand only, may only read the repository, names no
 *       secret, no hosted address and no Supabase tool, and runs Postgres 17
 *       with both timers at 1,000, 20,000 and 60,000 attempts;
 *   (b) the timers' real-server path connects to 127.0.0.1 only, reads no
 *       connection string, and refuses a hosted server or one that holds a
 *       database of its own.
 *
 * No database.
 *
 * Run:  npx tsx tests/unit/report-timing.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};
const root = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const code = (yml: string) => yml.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");

const jobProblems = (yml: string) => {
  const out: string[] = [];
  const s = code(yml);
  const on = /^on:\n((?: {2}.*\n)+)/m.exec(s)?.[1].trim();
  if (on !== "workflow_dispatch: {}") out.push(`it starts on ${on}`);
  if (/^permissions:\n((?: {2}.*\n)+)/m.exec(s)?.[1].trim() !== "contents: read") out.push("its permissions are not contents: read");
  for (const x of ["secrets.", "vars.", "supabase", "https://", "DATABASE_URL"]) if (s.toLowerCase().includes(x.toLowerCase())) out.push(`it holds "${x}"`);
  if (!s.includes("image: postgres:17\n")) out.push("its database is not postgres:17");
  const runs = [...s.matchAll(/run: node (.+)$/gm)].map((m) => m[1].replace(/ --label "[^"]*"/, ""));
  const want = [...[1000, 20000, 60000].map((n) => `scripts/refresh-timing/run.mjs --server --with-0109 --gate --scale ${n}`), "scripts/scoring-timing/run.mjs --server"];
  if (JSON.stringify(runs) !== JSON.stringify(want)) out.push(`it runs ${JSON.stringify(runs)}`);
  return out;
};

async function main() {
  console.log("\n(a) the job");
  const yml = read(".github/workflows/report-timing.yml");
  eq("by hand only, read only, no secret, Postgres 17, both timers", jobProblems(yml), []);
  eq("control: a push trigger is caught", jobProblems(yml.replace("  workflow_dispatch: {}\n", "  workflow_dispatch: {}\n  push: {}\n")).length, 1);
  eq("control: a secret is caught", jobProblems(yml.replace("PGPASSWORD: throwaway", "PGPASSWORD: ${{ secrets.X }}")), ['it holds "secrets."']);

  console.log("\n(b) the throwaway database");
  const src = read("scripts/refresh-timing/local-db.mjs");
  const env = [...new Set([...src.matchAll(/process\.env\.(\w+)/g)].map((m) => m[1]))].sort();
  eq("the environment it reads", env, ["PGLITE_DIR", "PGPASSWORD", "PGPORT", "PG_CLIENT_DIR"]);
  eq("the only host", [...src.matchAll(/\bhost: (\w+)/g)].map((m) => m[1]).concat(/const HOST = "([^"]+)"/.exec(src)?.[1] ?? ""), ["HOST", "127.0.0.1"]);
  const { refusal, SHIM_ROLES } = (await import(pathToFileURL(path.join(root, "scripts/refresh-timing/local-db.mjs")).href)) as {
    refusal: (names: string[], address: string | null, hosted: boolean) => string | null; SHIM_ROLES: string[];
  };
  const fresh = ["postgres", "template0", "template1"];
  eq("an empty server on this machine or in its container is taken",
    ["127.0.0.1/32", "172.18.0.2/16", "::1", null].map((a) => refusal(fresh, a, false)), [null, null, null, null]);
  eq("a server elsewhere is refused", ["10.0.1.5", "172.32.0.1", "2406:da1a::1"].map((a) => refusal(fresh, a, false) === null), [false, false, false]);
  eq("a server with a database of its own is refused", refusal([...fresh, "app"], "127.0.0.1", false) === null, false);
  eq("a hosted project's database is refused", refusal(fresh, "127.0.0.1", true) === null, false);
  const made = [...read("scripts/migration-rehearsal/shim.sql").matchAll(/^create role (\w+)/gm), ...read("scripts/migration-rehearsal/shim-dashboard.sql").matchAll(/^create role (\w+)/gm)].map((m) => m[1]).sort();
  eq("it removes exactly the roles the rehearsal's shim creates", [...SHIM_ROLES].sort(), made);

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}
void main();
