/**
 * Unit test for the Attention Center's requests for another attempt
 * (lib/attention/collect.ts attemptRequestItems, through collectAttention;
 * ADR 0024 step 37): the administrator approves them from the page, so each
 * line names the product the attempt is asked for in, as the queue's chip
 * does.
 *   1. the Library, a path by its name, a journey; one read more for every
 *      path row together, none when there is no path row;
 *   2. a name that cannot be read, is another organisation's or is gone: the
 *      request stays, as "Learning Path", never as the Library's;
 *   3. a database without 0107: the line as before, no read more.
 *
 * No database, no network: a by-table stub that applies .eq and .in.
 *
 * Run:  npx tsx tests/unit/attention-attempt-requests.test.ts   (or npm run test:unit)
 */
import { collectAttention } from "../../lib/attention/collect";
import { ATTENTION_PROVIDERS } from "../../lib/attention/types";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown>;
const PATH = "20000000-0000-4000-8000-00000000000a";
const PATH_2 = "20000000-0000-4000-8000-00000000000b";

/** `broken`: the paths' read answers an error, or throws. */
function world(requests: Row[], broken: "error" | "throws" | null = null) {
  const tables: Record<string, Row[]> = {
    attempt_requests: requests,
    profiles: [{ id: "u1", first_name: "Learner", last_name: "One", email: "one@example.test" }],
    courses: [{ id: "c1", title: "Course K" }],
    learning_paths: [
      { id: PATH, organization_id: "o1", name: "Path P" },
      { id: PATH_2, organization_id: "o2", name: "Another organisation's path" },
    ],
  };
  const reads: string[] = [];
  const from = (table: string) => {
    if (table === "learning_paths" && broken === "throws") throw new Error("client exploded");
    reads.push(table);
    const filters: Array<(r: Row) => boolean> = [];
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
      in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
      order: () => q,
      limit: () => q,
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(table === "learning_paths" && broken
          ? { data: null, error: { code: "57014", message: "timeout" } }
          : { data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null }).then(res, rej),
    };
    return q;
  };
  return { svc: { from }, reads };
}
const request = (id: string, over: Row = {}): Row => ({
  id, organization_id: "o1", user_id: "u1", course_id: "c1", status: "pending", attempts_used: 1, created_at: `2026-12-0${id}T09:00:00Z`,
  context_kind: "individual", learning_path_id: null, ...over,
});
const inPath = (id: string, path = PATH) => request(id, { context_kind: "path", learning_path_id: path });
const ONLY_REQUESTS = { enabled: true, config: Object.fromEntries(ATTENTION_PROVIDERS.map((p) => [p.type, { enabled: p.type === "attempt-request" }])) };

const warned: string[] = [];
async function see(requests: Row[], broken: "error" | "throws" | null = null) {
  const w = world(requests, broken);
  warned.length = 0;
  const { items } = await collectAttention({ svc: w.svc, orgId: "o1", orgSlug: "acme", settings: ONLY_REQUESTS, dismissals: new Map() });
  return {
    lines: Object.fromEntries(items.map((i) => [i.inline?.id ?? "", i.context])),
    pathReads: w.reads.filter((t) => t === "learning_paths").length,
    reads: w.reads.length,
    logs: warned.map((l) => JSON.parse(l) as Row),
  };
}

async function main() {
  const realWarn = console.warn;
  console.warn = (...m: unknown[]) => { warned.push(m.map(String).join(" ")); };
  try {
    console.log("\n1. the line names the product");
    const all = await see([request("1"), inPath("2"), inPath("3"), request("4", { context_kind: "journey", attempts_used: null })]);
    eq("the Library, the path by its name, a journey", all.lines, {
      1: "Course K · Library · requesting 2nd attempt",
      2: "Course K · Learning Path: Path P · requesting 2nd attempt",
      3: "Course K · Learning Path: Path P · requesting 2nd attempt",
      4: "Course K · Journey",
    });
    const library = await see([request("1")]);
    eq("one read more for every path row together, none without one; nothing logged", [all.pathReads, all.reads - library.reads, library.pathReads, all.logs], [1, 1, 0, []]);

    console.log("\n2. a name that is not there");
    const nameless = "Course K · Learning Path · requesting 2nd attempt";
    for (const broken of ["error", "throws"] as const) {
      const r = await see([request("1"), inPath("2")], broken);
      eq(`the names' read ${broken === "error" ? "fails" : "throws"}: both requests stay, the path's never as the Library's`, r.lines, { 1: "Course K · Library · requesting 2nd attempt", 2: nameless });
      eq("…one log line, with the organisation's id and the code only", r.logs, [{ event: "attention_path_names_unreadable", org_id: "o1", code: broken === "error" ? "57014" : "thrown" }]);
    }
    eq("another organisation's path is never named", (await see([inPath("2", PATH_2)])).lines, { 2: nameless });

    console.log("\n3. a database without 0107");
    const { context_kind: _k, learning_path_id: _p, ...bare } = request("1");
    void _k; void _p;
    const old = await see([bare]);
    eq("the line as before, and no read of the paths", [old.lines, old.pathReads], [{ 1: "Course K · requesting 2nd attempt" }, 0]);
  } finally {
    console.warn = realWarn;
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
