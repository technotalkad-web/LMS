/**
 * The admin gamification page's 30-day XP (ADR 0024 step 35): the event rows
 * of 0107 stay out, a database without the column reads every row as before,
 * and a month of more than 1,000 rows is summed whole. A stubbed query
 * builder that honours the filters, the order and the 1,000-row limit of one
 * request; no database, no network.
 *
 * Run:  node scripts/run-unit-tests.mjs gamification-xp-window   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { xpSince } from "../../app/[org]/(admin)/gamification/xp-window";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const ORG = "org-1", SINCE = "2026-11-29T00:00:00.000Z";
type Row = { id: string; organization_id: string; created_at: string; xp: number; event_only?: boolean };
type Err = { code: string; message: string };
const MISSING: Err = { code: "42703", message: "column xp_events.event_only does not exist" };

/** `fault`: the error of the n-th request (from 1), if any. */
function db(rows: Row[], fault: (n: number, filtered: boolean) => Err | null = () => null) {
  const requests: string[] = [];
  const from = () => {
    const keep: Array<(r: Row) => boolean> = [];
    let filtered = false, by: keyof Row | null = null, max = 1000;
    const q = {
      select: () => q,
      eq: (c: keyof Row, v: unknown) => { if (c === "event_only") filtered = true; keep.push((r) => r[c] === v); return q; },
      gte: (c: keyof Row, v: string) => { keep.push((r) => String(r[c]) >= v); return q; },
      gt: (c: keyof Row, v: string) => { keep.push((r) => String(r[c]) > v); return q; },
      order: (c: keyof Row) => { by = c; return q; },
      limit: (n: number) => { max = Math.min(n, 1000); return q; },
      then: (done: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
        requests.push(filtered ? "filtered" : "every row");
        const error = fault(requests.length, filtered);
        const found = rows.filter((r) => keep.every((k) => k(r)));
        if (by) found.sort((a, b) => (String(a[by!]) < String(b[by!]) ? -1 : 1));
        return Promise.resolve(error ? { data: null, error } : { data: found.slice(0, max), error: null }).then(done, bad);
      },
    };
    return q;
  };
  return { svc: { from } as unknown as SupabaseClient, requests };
}
/** `n` rows in an order that is not their ids'. */
const many = (n: number, more: Partial<Row> = {}): Row[] =>
  Array.from({ length: n }, (_, i) => ({ id: String((i * 7919) % n).padStart(6, "0"), organization_id: ORG, created_at: "2026-12-10T00:00:00.000Z", xp: 1, event_only: false, ...more }));

async function main() {
  const realWarn = console.warn;
  console.warn = () => {};
  const row = (id: string, xp: number, more: Partial<Row> = {}): Row => ({ id, organization_id: ORG, created_at: "2026-12-10T00:00:00.000Z", xp, event_only: false, ...more });

  console.log("\na database with 0107");
  // An event row pays 0; here it carries 50, so that one that is read shows.
  const mixed = db([row("a", 10), row("b", 50, { event_only: true }), row("c", 5), row("d", 70, { organization_id: "org-2" }), row("e", 90, { created_at: "2026-11-01T00:00:00.000Z" })]);
  eq("the event rows, another organisation's and older rows stay out", [await xpSince(mixed.svc, ORG, SINCE), mixed.requests], [15, ["filtered"]]);
  eq("no row: 0", await xpSince(db([]).svc, ORG, SINCE), 0);
  const big = db(many(2500));
  eq("2,500 rows are summed whole, in three requests", [await xpSince(big.svc, ORG, SINCE), big.requests.length], [2500, 3]);
  eq("exactly 1,000 rows, too", await xpSince(db(many(1000)).svc, ORG, SINCE), 1000);

  console.log("\na database without 0107");
  const older = db(many(2500, { event_only: undefined }), (_n, filtered) => (filtered ? MISSING : null));
  eq("every row is summed, and the column is asked for once", [await xpSince(older.svc, ORG, SINCE), older.requests], [2500, ["filtered", "every row", "every row", "every row"]]);

  console.log("\na read that fails");
  const timeout = { code: "57014", message: "canceling statement due to statement timeout" };
  const first = db(many(10), () => timeout);
  eq("another error is not retried without the filter: 0", [await xpSince(first.svc, ORG, SINCE), first.requests], [0, ["filtered"]]);
  eq("a later page fails: 0, never a part of the sum", await xpSince(db(many(2500), (n) => (n === 2 ? timeout : null)).svc, ORG, SINCE), 0);

  console.log("\nthe page");
  const page = fs.readFileSync(path.resolve(__dirname, "../../app/[org]/(admin)/gamification/page.tsx"), "utf8");
  eq("reads its XP through xpSince alone", [/xpSince\(svc, org\.id, monthAgo\)/.test(page), page.includes("xp_events")], [true, false]);

  console.warn = realWarn;
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
