/**
 * Unit tests for individualResultOf() in lib/scoring/context-read.ts (ADR
 * 0024 step 42): the learner's Individual result on one course, from rows a
 * page already holds.
 *
 *   (a) with 0107: the Individual rows only. A path's, a journey's and a
 *       preview's row change nothing, whatever their result; a retake is
 *       found by the grant that names it (N9) and only an Individual grant is
 *       the unused one; the course's rule and the grants' expiry are the
 *       caller's;
 *   (b) without 0107: every row read as one undivided context, path tags
 *       included, today's reading;
 *   (c) it never throws and never reads a failure as "not started": a failed
 *       read's null, rows that contradict each other, a row that is not one;
 *   (d) the same answer as readContextResult(), the strict read of the same
 *       rule, on both databases;
 *   (e) the caller's other columns stay on the rows, and its rows are not
 *       written to.
 *
 * No database.
 *
 * Run:  npx tsx tests/unit/individual-result.test.ts   (or npm run test:unit)
 */
import { individualResultOf, readContextResult } from "../../lib/scoring/context-read";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

type Row = Record<string, unknown> & { id: string; course_version_id: string };
type Grant = Record<string, unknown> & { id: string };

const uid = (prefix: string, n: number) => `00000000-0000-4000-8000-${prefix}${String(n).padStart(12 - prefix.length, "0")}`;
const A = (n: number) => uid("a", n);
const G = (n: number) => uid("c", n);
const PATH = uid("b", 1);
const ENR = uid("e", 1);
const DAY = uid("d", 1);
const V1 = uid("ab", 1);
const I = "individual";
const P = `path:${PATH}`;
const J = `journey:${ENR}:${DAY}`;
const PREVIEW = "preview";
const NOW = "2026-06-01T00:00:00Z";

type Outcome = "passed" | "failed" | "completed" | "open" | "abandoned";
/** A row as `select("*")` answers it with 0107, on day `day` of February. */
function row(n: number, key: string, outcome: Outcome, day: number, o: Record<string, unknown> = {}): Row {
  const d = String(day).padStart(2, "0");
  const done = outcome === "passed" || outcome === "failed" || outcome === "completed";
  return {
    id: A(n),
    course_version_id: V1,
    context_kind: key.split(":")[0],
    context_key: key,
    status: outcome === "open" ? "in_progress" : outcome,
    completion_status: done ? "completed" : "in_progress",
    success_status: outcome === "passed" ? "passed" : outcome === "failed" ? "failed" : "unknown",
    score: outcome === "passed" ? 0.9 : outcome === "failed" ? 0.4 : null,
    started_at: `2026-02-${d}T09:00:00Z`,
    completed_at: done ? `2026-02-${d}T09:30:00Z` : null,
    is_revision: false,
    learning_path_id: key === P ? PATH : null,
    journey_enrollment_id: key === J ? ENR : null,
    journey_day: key === J ? 1 : null,
    journey_day_id: key === J ? DAY : null,
    journey_version_id: null,
    progress_pct: outcome === "open" ? 40 : null,
    ...o,
  };
}
const grant = (n: number, key: string, used: string | null, o: Record<string, unknown> = {}): Grant => ({
  id: G(n), context_key: key, used_attempt_id: used, used_at: used ? "2026-02-02T10:00:00Z" : null, expires_at: null, created_at: "2026-02-02T08:00:00Z", ...o,
});
/** The same row or grant as a database without 0107 answers it. */
const pre0107 = <T extends Record<string, unknown>>(r: T): T => {
  const out: Record<string, unknown> = { ...r };
  for (const c of ["context_kind", "context_key", "journey_day_id", "journey_version_id"]) delete out[c];
  return out as T;
};

type Answer = ReturnType<typeof individualResultOf<Row, Grant>>;
const of = (attempts: Row[] | null | undefined, grants: Grant[] | null | undefined = [], passRequired = true, now = NOW): Answer =>
  individualResultOf({ attempts, grants, passRequired, now });
const brief = (r: Answer) =>
  r.ok
    ? [r.result.status, r.result.scoring.officialAttempt?.id ?? null, r.result.scoring.officialScore, r.result.done, r.result.stored, r.result.rows.map((x) => x.id)]
    : [r.reason];
const NOT_STARTED = ["not_started", null, null, false, false, []];
const PASSED = (n: number, rows: number[]) => ["passed", A(n), 0.9, true, true, rows.map(A)];

async function main() {
  console.log("\n(a) with 0107: the Individual rows only");
  eq("no attempt at all: not started", brief(of([])), NOT_STARTED);
  eq("passed in the path, not started as an Individual course: not started", brief(of([row(1, P, "passed", 1)])), NOT_STARTED);
  eq("passed in a journey: not started", brief(of([row(1, J, "passed", 1)])), NOT_STARTED);
  eq("a preview passed (a staff member's): not started", brief(of([row(1, PREVIEW, "passed", 1)])), NOT_STARTED);
  eq("open in the path only: not in progress", brief(of([row(1, P, "open", 1)])), NOT_STARTED);
  {
    const others = [row(2, P, "failed", 1), row(3, J, "failed", 2), row(4, PREVIEW, "failed", 3), row(5, P, "open", 9)];
    eq("Individual passed after a fail in every other context: passed, that row alone", brief(of([...others, row(1, I, "passed", 5)])), PASSED(1, [1]));
    eq("…Individual failed beside a pass elsewhere: failed", brief(of([row(2, P, "passed", 1), row(1, I, "failed", 5)])), ["failed", A(1), 0.4, false, true, [A(1)]]);
    eq("…Individual open beside a pass elsewhere: in progress", brief(of([row(2, P, "passed", 1), row(1, I, "open", 5)]))[0], "in_progress");
  }
  eq("an abandoned and a revision row never make the result",
    brief(of([row(1, I, "abandoned", 1), row(2, I, "passed", 2), row(3, I, "failed", 3, { is_revision: true })])), PASSED(2, [1, 2, 3]));
  eq("completed, not passed, on a course that asks for a pass: not done", (() => { const r = of([row(1, I, "completed", 1)], [], true); return r.ok && [r.result.status, r.result.done]; })(), ["completed", false]);
  eq("…and on one that does not: done", (() => { const r = of([row(1, I, "completed", 1)], [], false); return r.ok && r.result.done; })(), true);
  eq("a granted retake replaces the result, whatever context its grant is labelled with (N9)",
    brief(of([row(1, I, "failed", 1), row(2, I, "passed", 3)], [grant(1, P, A(2))])), PASSED(2, [1, 2]));
  eq("…without the grant, the first result stands", brief(of([row(1, I, "failed", 1), row(2, I, "passed", 3)]))[0], "failed");
  {
    const unused = (grants: Grant[], now = NOW) => { const r = of([row(1, I, "failed", 1)], grants, true, now); return r.ok ? r.result.unusedGrant?.id ?? null : r.reason; };
    eq("an unused grant of the path is not the Individual course's", unused([grant(1, P, null)]), null);
    eq("an unused Individual grant is", unused([grant(1, P, null), grant(2, I, null)]), G(2));
    const expiring = [grant(1, I, null, { expires_at: "2026-03-01T00:00:00Z" })];
    eq("…until it expires, by the caller's clock", [unused(expiring, "2026-02-20T00:00:00Z"), unused(expiring)], [G(1), null]);
  }
  eq("the answer says the columns are there", (() => { const r = of([row(1, I, "open", 1)]); return r.ok && r.contextColumns; })(), true);

  console.log("\n(b) without 0107: one undivided context");
  {
    const rows = [row(1, P, "failed", 1), row(2, I, "passed", 3), row(3, I, "open", 5)].map(pre0107);
    const r = of(rows, [pre0107(grant(1, I, A(2)))]);
    eq("every row counts, the path-tagged one included, and the retake chain is today's", brief(r), PASSED(2, [1, 2, 3]));
    eq("…each reads as Individual", r.ok && r.result.rows.map((x) => [x.context_kind, x.context_key]), [[I, I], [I, I], [I, I]]);
    eq("…and the answer says so", r.ok && r.contextColumns, false);
    eq("a path-tagged pass alone reads passed there, as today", brief(of([pre0107(row(1, P, "passed", 1))])), PASSED(1, [1]));
    eq("grants that a reader has labelled individual (step 8) are the same there", brief(of(rows, [grant(1, I, A(2))])), brief(r));
    eq("without is_revision too (before 0103): no row is a revision", brief(of(rows.map((x) => { const { is_revision: _r, ...rest } = x; void _r; return rest as Row; }), [grant(1, I, A(2))])), brief(r));
  }
  eq("no attempt, a grant without the column: ok, undivided", (() => { const r = of([], [pre0107(grant(1, I, null))]); return r.ok && [r.contextColumns, r.result.status, r.result.unusedGrant?.id]; })(), [false, "not_started", G(1)]);

  console.log("\n(c) never throws, never reads a failure as not started");
  for (const [what, attempts, grants, want] of [
    ["the attempts read failed (null)", null, [], "empty_answer"],
    ["the attempts read failed (undefined)", undefined, [], "empty_answer"],
    ["the grants read failed", [row(1, I, "passed", 1)], null, "empty_answer"],
    ["one row with a key and one without", [row(1, I, "passed", 1), pre0107(row(2, P, "passed", 2))], [], "rule"],
    ["a row that names its kind and no key (a select that left context_key out)", [row(1, P, "passed", 1, { context_key: undefined })], [], "rule"],
    ["a null key", [row(1, P, "passed", 1, { context_key: null })], [], "rule"],
    ["keyed rows and a grant without a key", [row(1, I, "failed", 1)], [pre0107(grant(1, I, A(1)))], "rule"],
    ["rows with no key and a path's grant: not a database without 0107", [pre0107(row(1, P, "passed", 1))], [grant(1, P, null)], "rule"],
    ["a null in the rows", [null as unknown as Row], [], "rule"],
    ["rows that are not a list", {} as unknown as Row[], [], "rule"],
  ] as Array<[string, Row[] | null | undefined, Grant[] | null, string]>) {
    let got: unknown;
    try { const r = individualResultOf({ attempts, grants, passRequired: true, now: NOW }); got = r.ok ? `ok: ${r.result.status}` : r.reason; } catch (e) { got = `threw ${String(e)}`; }
    eq(`${what}: {ok: false, ${want}}`, got, want);
  }

  console.log("\n(d) the same answer as the strict read of the same rule");
  {
    const attempts = [row(1, I, "failed", 1), row(2, P, "passed", 2), row(3, I, "passed", 4), row(4, PREVIEW, "passed", 5), row(5, I, "open", 6, { is_revision: true })];
    const grants = [grant(1, P, A(3)), grant(2, I, null), grant(3, P, null)];
    const client = (with0107: boolean) => ({
      from(table: string) {
        const eqs: Array<[string, unknown]> = [];
        let columns = "";
        const b: Record<string, unknown> = {
          select: (c: string) => { columns = c; return b; },
          eq: (c: string, v: unknown) => { eqs.push([c, v]); return b; },
          in: () => b,
          abortSignal: () => b,
          then: (res: (v: unknown) => unknown) => {
            if (!with0107 && columns.includes("context_key")) return Promise.resolve({ data: null, error: { code: "42703", message: `column ${table}.context_key does not exist` } }).then(res);
            const source = table === "course_attempts" ? attempts : grants;
            const key = eqs.find(([c]) => c === "context_key")?.[1];
            return Promise.resolve({ data: source.filter((r) => key === undefined || r.context_key === key).map((r) => (with0107 ? r : pre0107(r))), error: null }).then(res);
          },
        };
        return b;
      },
    });
    const whole = (r: { ok: boolean; result?: { status: string; stored: boolean; done: boolean; liveRetake: boolean; rows: Array<{ id: string }>; officialRows: Array<{ id: string }>; retakeIds: ReadonlySet<string>; scoring: { officialAttempt: { id: string } | null }; unusedGrant: { id: string } | null } }) =>
      r.ok && r.result ? [r.result.status, r.result.stored, r.result.done, r.result.liveRetake, r.result.rows.map((x) => x.id), r.result.officialRows.map((x) => x.id), [...r.result.retakeIds], r.result.scoring.officialAttempt?.id, r.result.unusedGrant?.id] : "refused";
    for (const with0107 of [true, false]) {
      const strict = await readContextResult(client(with0107), { userId: "u1", courseId: "c1", key: I, passRequired: true, now: NOW, versionIds: [V1] });
      const held = with0107 ? of(attempts, grants) : of(attempts.map(pre0107), grants.map(pre0107));
      eq(`${with0107 ? "with" : "without"} 0107`, whole(held), whole(strict));
      eq("…and it is an answer", [strict.ok, strict.ok && strict.contextColumns, held.ok && held.contextColumns], [true, with0107, with0107]);
    }
  }

  console.log("\n(e) the caller's rows");
  {
    const mine = [row(1, P, "open", 1, { progress_pct: 80 }), row(2, I, "open", 2, { progress_pct: 40 })];
    const before = JSON.stringify(mine);
    const r = of(mine);
    eq("the open Individual row keeps its progress_pct, never the path's", r.ok && r.result.rows.map((x) => x.progress_pct), [40]);
    of(mine.map(pre0107));
    eq("nothing is written to the caller's rows", JSON.stringify(mine), before);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
