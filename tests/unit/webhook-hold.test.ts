/**
 * Unit test for ADR 0015 steps 2, 5 and 6 (lib/integrations/webhook-hold.ts):
 *   (i)   decideCompletionWebhook, every row of step 9 (i), the order of its
 *         rules, and normalizeSuccess;
 *   (ii)  sweepHeldWebhooks against a recording fake: the filters of the
 *         shared selection (each exclusion asserted by name on the recorded
 *         filter, since the fake does not evaluate predicates), the paging on
 *         small opts, the caps, and what each row's outcome lists;
 *   (iii) heldWebhookSummary and heldWebhookItem, the registry defaults of
 *         "held-webhooks", its dispatch line in collect.ts (a source check), and
 *         heldWebhookItems through the exported collectAttention on the fake,
 *         with the real classifyAttemptInContext (step 9 (iii)), that function
 *         itself, and classifyAttempt with its versions read failing;
 *   (iv)  WEBHOOK_HOLD_SWEEP_FROM's format, and that it is not in the future;
 *         SCORM_LATCH_FROM, a placeholder until the merge;
 *   (v)   the caps never exceed ADR 0015's ceilings;
 *   (vi)  a completed cmi5 Preview is never selected by the sweep or the
 *         provider (a fake that honours the preview filter), and on a database
 *         without 0107 one failed read per run, then today's selection;
 *   (vii) ADR 0024 step 31 on a fake that evaluates every filter and update:
 *         every manifest type, the marker and stamp filters, the F1 bound on
 *         scorm12, the merge of the two reads, and the not_official marker.
 * No DB: the recording fake of failed-uploads.test.ts (with `or` and `gte`
 * recorded too) stands in for supabase-js; fire and classify are injected.
 * Each page is two reads (ADR 0024 note F1): the fake lists the scorm12 one
 * apart (`scorm`) and answers it empty, so (i) to (vi) read as one select a
 * page, the cmi5/xAPI one.
 * The budget rule itself is asserted where the per-row costs are measured,
 * under the fetch stub of webhook-hold-route.test.ts.
 *
 * Run:  npx tsx tests/unit/webhook-hold.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import {
  HELD_MAX_COUNT,
  HELD_MAX_SCANNED,
  HELD_PAGE_SIZE,
  SWEEP_MAX_FIRES,
  SCORM_LATCH_FROM,
  SWEEP_MAX_SCANNED,
  WEBHOOK_HOLD_SWEEP_FROM,
  decideCompletionWebhook,
  heldWebhookItem,
  heldWebhookPage,
  heldWebhookSummary,
  normalizeSuccess,
  sweepHeldWebhooks,
  sweepKindOf,
  type HoldInput,
  type HoldSuccess,
  type SweepDeps,
} from "../../lib/integrations/webhook-hold";
import { collectAttention } from "../../lib/attention/collect";
import { classifyAttempt, classifyAttemptInContext } from "../../lib/scoring/attempt-kind";
import { ATTENTION_PROVIDERS, effectiveConfig } from "../../lib/attention/types";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

/* ---------------- fake supabase client ---------------- */

type Op = { op: string; args: unknown[] };
type Query = { table: string; ops: Op[] };
type Responder = (q: Query) => { data?: unknown; error?: unknown; count?: number | null };

function fakeClient(respond: Responder, rpc: (name: string, args: Record<string, unknown>) => { data?: unknown; error?: unknown } = () => ({ data: [] })) {
  const queries: Query[] = [];
  const scorm: Query[] = [];
  const rpcs: Array<[string, Record<string, unknown>]> = [];
  const client = {
    from(table: string) {
      const q: Query = { table, ops: [] };
      queries.push(q);
      const b: Record<string, unknown> = {};
      for (const op of ["select", "update", "insert", "delete", "eq", "neq", "in", "lt", "gt", "gte", "is", "not", "or", "order", "limit", "range"]) {
        b[op] = (...args: unknown[]) => {
          q.ops.push({ op, args });
          if (op === "in" && JSON.stringify(args) === '["course_versions.manifest_type",["scorm12"]]') scorm.push(...queries.splice(queries.indexOf(q), 1));
          return b;
        };
      }
      const settle = async () => ({ data: null, error: null, count: null, ...(scorm.includes(q) ? { data: [] } : respond(q)) });
      b.maybeSingle = () => settle();
      b.single = () => settle();
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => settle().then(res, rej);
      return b;
    },
    rpc: (name: string, args: Record<string, unknown>) => {
      rpcs.push([name, args]);
      return Promise.resolve({ data: null, error: null, ...rpc(name, args) });
    },
  };
  return { client: client as never, queries, scorm, rpcs };
}
const arg = (q: Query | undefined, op: string, col?: string) => q?.ops.find((o) => o.op === op && (col === undefined || o.args[0] === col))?.args;
const all = (q: Query | undefined, op: string) => (q?.ops ?? []).filter((o) => o.op === op).map((o) => o.args);

type Row = { id: string; completed_at: string };
/** Serves `rows` in order, as many per select as its recorded limit asks for (the fake does not evaluate filters). */
function pagedResponder(rows: Row[]): Responder {
  let pos = 0;
  return (q) => {
    if (isMarkerWrite(q)) return {};
    const limit = Number(arg(q, "limit")?.[0] ?? rows.length);
    const page = rows.slice(pos, pos + limit);
    pos += page.length;
    return { data: page.map((r) => ({ ...r, course_versions: { manifest_type: "cmi5" } })) };
  };
}
const row = (id: string, completed_at: string): Row => ({ id, completed_at });

type Kind = { official: boolean; attemptNumber: number | null } | null | "throw";
/** Injected classify and fire that record their calls. */
function recordingDeps(kinds: Record<string, Kind>, fireAnswer: (id: string, call: number) => boolean | "throw" = () => true) {
  const classified: string[] = [];
  const fires: Array<[string, number | null]> = [];
  const deps: SweepDeps = {
    classify: async (_svc, id) => {
      classified.push(id);
      const k = kinds[id] ?? null;
      if (k === "throw") throw new Error("classify failed");
      return k;
    },
    fire: async (id, n) => {
      fires.push([id, n]);
      const a = fireAnswer(id, fires.length);
      if (a === "throw") throw new Error("fire failed");
      return a;
    },
    now: () => NOW,
  };
  return { deps, classified, fires };
}

/** Runs `fn` with console.warn captured. */
async function captureWarn<T>(fn: () => Promise<T>): Promise<{ value: T; lines: string[] }> {
  const orig = console.warn;
  const lines: string[] = [];
  console.warn = (...a: unknown[]) => { lines.push(a.map((x) => (typeof x === "string" ? x : String(x))).join(" ")); };
  try {
    return { value: await fn(), lines };
  } finally {
    console.warn = orig;
  }
}
const sweepLines = (lines: string[]) =>
  lines.flatMap((l) => { try { const o = JSON.parse(l); return o?.event === "webhook_sweep" ? [o] : []; } catch { return []; } });

const NOW = new Date("2026-11-04T12:00:00.000Z");
const SWEEP_LT = "2026-11-04T11:45:00.000Z"; // NOW − 15 minutes
const PROVIDER_LT = "2026-11-03T12:00:00.000Z"; // NOW − 24 hours
const COMPLETENESS_OR = "completion_status.eq.completed,success_status.eq.passed";
const keysetOr = (r: Row) => `completed_at.lt."${r.completed_at}",and(completed_at.eq."${r.completed_at}",id.lt."${r.id}")`;
const OFFICIAL = (n: number | null = 1): Kind => ({ official: true, attemptNumber: n });
const NOT_OFFICIAL: Kind = { official: false, attemptNumber: 2 };
/** The writer's word for a row that is not complete: not official, no number. Never a definite answer. */
const NO_NUMBER: Kind = { official: false, attemptNumber: null };
const isMarkerWrite = (q: Query) => q.ops.some((o) => o.op === "update");
const selects = (queries: Query[]) => queries.filter((q) => !isMarkerWrite(q));
const BIG = { pageSize: 10, maxFires: 10, maxScanned: 10 };

async function main() {
  /* ---------------- (i) decideCompletionWebhook ---------------- */
  console.log("\n(i) decideCompletionWebhook (ADR 0015 step 2; every row of step 9 (i))");
  {
    const TS = "2026-10-29T10:00:00.000Z";
    const d = (
      before: [boolean, HoldSuccess, string | null | undefined],
      after: [boolean, HoldSuccess],
      batch: [boolean, boolean],
      official = true
    ) => {
      const input: HoldInput = {
        official,
        before: { complete: before[0], successStatus: before[1], webhookAt: before[2] },
        after: { complete: after[0], successStatus: after[1] },
        batch: { completingStatementCarriedSuccess: batch[0], terminated: batch[1] },
      };
      return decideCompletionWebhook(input);
    };
    eq("a two-element array (completed + passed) → fire", d([false, null, null], [true, "passed"], [true, false]), "fire");
    eq("a lone completed → hold", d([false, null, null], [true, null], [false, false]), "hold");
    eq("a later passed in its own request → fire", d([true, null, null], [true, "passed"], [true, false]), "fire");
    eq("a lone completed + terminated in the same batch, webhookAt null → fire", d([false, null, null], [true, null], [false, true]), "fire");
    eq("a second terminated in a later request, webhookAt set → none", d([true, null, TS], [true, null], [false, true]), "none");
    eq("webhookAt undefined (column unreadable) with a terminated → hold (the branch stays inert)", d([false, null, undefined], [true, null], [false, true]), "hold");
    eq("webhookAt undefined with a passed → fire", d([false, null, undefined], [true, "passed"], [true, false]), "fire");
    eq("failed then passed with webhookAt set → refire", d([true, "failed", TS], [true, "passed"], [true, false]), "refire");
    eq("a result-less first message (before {true, null, ts}) then passed → refire", d([true, null, TS], [true, "passed"], [true, false]), "refire");
    eq("failed with webhookAt set, then a later failed → none", d([true, "failed", TS], [true, "failed"], [true, false]), "none");
    eq("failed then passed with webhookAt null → fire (no re-fire needed)", d([true, "failed", null], [true, "passed"], [true, false]), "fire");
    eq("not official → none", d([false, null, null], [true, "passed"], [true, false], false), "none");
    eq("an in_progress row with a terminated and no AU completed (after.complete false) → none", d([false, null, null], [false, null], [false, true]), "none");
    eq("a plain-xAPI course-level passed with result.completion true → fire", d([false, null, null], [true, "passed"], [true, false]), "fire");
    eq("the completing statement carried a result and the pass/fail did not change → fire (that trigger alone)", d([false, "failed", null], [true, "failed"], [true, false]), "fire");
    eq("the same result on a row already complete before the request → hold", d([true, "failed", null], [true, "failed"], [true, false]), "hold");
    eq("a third request repeating passed on a latched row → none (it became passed once)", d([true, "passed", TS], [true, "passed"], [true, false]), "none");
    eq("passed on a row latched while not complete before the request → none, never refire", d([false, null, TS], [true, "passed"], [true, false]), "none");
    eq("a known result read before and no result read after, latch null → hold, never fire", d([true, "failed", null], [true, null], [false, false]), "hold");
    eq("passed on both reads of a complete row, latch null → hold", d([true, "passed", null], [true, "passed"], [false, false]), "hold");
    eq("(b) before (b′): a re-fire input has webhookAt set and still answers refire, not none", d([true, null, TS], [true, "passed"], [false, false]), "refire");
    eq("(b′) before (c): a latched row with a new failed answers none, never fire", d([true, null, TS], [true, "failed"], [true, false]), "none");
    eq("normalizeSuccess('unknown') → null", normalizeSuccess("unknown"), null);
    eq("normalizeSuccess('passed') → passed", normalizeSuccess("passed"), "passed");
    eq("normalizeSuccess('failed') → failed", normalizeSuccess("failed"), "failed");
    eq("normalizeSuccess(undefined) → null", normalizeSuccess(undefined), null);
  }

  /* ---------------- (ii) sweepHeldWebhooks ---------------- */
  console.log("\n(ii) sweepHeldWebhooks (ADR 0015 step 5) against the recording fake");
  {
    // The default call: no opts, the exported caps apply.
    const { client, queries, scorm } = fakeClient(pagedResponder([]));
    const { deps, classified, fires } = recordingDeps({});
    const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps));
    const q = queries[0];
    eq("default call: two selects on course_attempts, one per type bound", [...queries, ...scorm].map((x) => [x.table, arg(x, "in", "course_versions.manifest_type")?.[1]]),
      [["course_attempts", ["cmi5", "xapi"]], ["course_attempts", ["scorm12"]]]);
    eq("default call: both read unmarked, stamped rows only", [q, scorm[0]].map((x) => [arg(x, "is", "webhook_skip_reason"), arg(x, "not")]),
      [[["webhook_skip_reason", null], ["side_effects_at", "is", null]], [["webhook_skip_reason", null], ["side_effects_at", "is", null]]]);
    const F1 = new Set(["in", "gte"]);
    eq("default call: the scorm12 select differs in its type and its start date alone, the later of the two constants (F1)",
      [JSON.stringify(scorm[0].ops.filter((o) => !F1.has(o.op))) === JSON.stringify(q.ops.filter((o) => !F1.has(o.op))), arg(scorm[0], "gte", "completed_at")], [true, ["completed_at", SCORM_LATCH_FROM]]);
    eq("default call: selects id and completed_at with the !inner course_versions embed", arg(q, "select"), ["id, completed_at, course_versions!inner(manifest_type)"]);
    eq("default call: the latch-null filter (is completion_webhook_at null)", arg(q, "is", "completion_webhook_at"), ["completion_webhook_at", null]);
    eq("default call: the completeness or, and no other or", all(q, "or"), [[COMPLETENESS_OR]]);
    eq("default call: neq status abandoned", arg(q, "neq", "status"), ["status", "abandoned"]);
    eq("a row younger than 15 minutes is excluded: lt completed_at now − 15 minutes", arg(q, "lt", "completed_at"), ["completed_at", SWEEP_LT]);
    eq("a row completed before the start date is excluded: gte completed_at WEBHOOK_HOLD_SWEEP_FROM", arg(q, "gte", "completed_at"), ["completed_at", WEBHOOK_HOLD_SWEEP_FROM]);
    eq("default call: order completed_at desc, id desc", all(q, "order"), [["completed_at", { ascending: false }], ["id", { ascending: false }]]);
    eq("default call: limit min(HELD_PAGE_SIZE, SWEEP_MAX_SCANNED)", arg(q, "limit"), [Math.min(HELD_PAGE_SIZE, SWEEP_MAX_SCANNED)]);
    eq("default call: no organisation restriction", arg(q, "eq", "organization_id"), undefined);
    eq("default call on an empty window: nothing classified or fired", [classified.length, fires.length], [0, 0]);
    eq("default call on an empty window: the result", res, { scanned: 0, fired: [], skipped: [], unfired: [] });
  }
  {
    // Paging: two rows, then a short page of one.
    const r1 = row("a1", "2026-11-04T11:30:00.000Z"), r2 = row("a2", "2026-11-04T11:20:00.000Z"), r3 = row("a3", "2026-11-04T11:10:00.000Z");
    const { client, queries, scorm } = fakeClient(pagedResponder([r1, r2, r3]));
    const { deps } = recordingDeps({ a1: NOT_OFFICIAL, a2: NOT_OFFICIAL, a3: NOT_OFFICIAL });
    const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, { pageSize: 2, maxFires: 10, maxScanned: 10 }));
    const pages = selects(queries);
    eq("{pageSize 2}: two rows then one → two selects, no third after the short page", pages.length, 2);
    eq("{pageSize 2}: the first select carries the completeness or only", all(pages[0], "or"), [[COMPLETENESS_OR]]);
    eq("{pageSize 2}: the second select carries the keyset or with page 1's last row (completed_at and id, lt)", all(pages[1], "or"), [[COMPLETENESS_OR], [keysetOr(r2)]]);
    eq("{pageSize 2}: each select asks for 2", [arg(pages[0], "limit"), arg(pages[1], "limit")], [[2], [2]]);
    eq("{pageSize 2}: the second select keeps the 15-minute lt and the start-date gte",
      [arg(pages[1], "lt", "completed_at"), arg(pages[1], "gte", "completed_at")],
      [["completed_at", SWEEP_LT], ["completed_at", WEBHOOK_HOLD_SWEEP_FROM]]);
    eq("{pageSize 2}: the second select keeps the latch-null, type and abandoned filters",
      [arg(pages[1], "is", "completion_webhook_at"), arg(pages[1], "in", "course_versions.manifest_type"), arg(pages[1], "neq", "status")],
      [["completion_webhook_at", null], ["course_versions.manifest_type", ["cmi5", "xapi"]], ["status", "abandoned"]]);
    eq("{pageSize 2}: the scorm12 select of page 2 carries the same cursor", all(scorm[1], "or"), [[COMPLETENESS_OR], [keysetOr(r2)]]);
    eq("{pageSize 2}: every row scanned and skipped", [res.scanned, res.skipped], [3, ["a1", "a2", "a3"]]);
  }
  {
    // No opts: the exported caps bound the scan and the fire calls, whatever their values.
    const many = Array.from({ length: SWEEP_MAX_SCANNED + SWEEP_MAX_FIRES + 5 }, (_, i) => row(`m${i}`, "2026-11-04T10:00:00.000Z"));
    const skipped = fakeClient(pagedResponder(many));
    const s = recordingDeps({});
    const { value: scan } = await captureWarn(() => sweepHeldWebhooks(skipped.client, s.deps));
    eq("no opts, non-official rows: exactly SWEEP_MAX_SCANNED rows scanned", scan.scanned, SWEEP_MAX_SCANNED);
    eq("no opts, non-official rows: ceil(SWEEP_MAX_SCANNED / HELD_PAGE_SIZE) selects", skipped.queries.length, Math.ceil(SWEEP_MAX_SCANNED / HELD_PAGE_SIZE));
    const official = fakeClient(pagedResponder(many));
    const o = recordingDeps(Object.fromEntries(many.map((r) => [r.id, OFFICIAL(1)])));
    await captureWarn(() => sweepHeldWebhooks(official.client, o.deps));
    eq("no opts, official rows: min(SWEEP_MAX_FIRES, SWEEP_MAX_SCANNED) fire calls", o.fires.length, Math.min(SWEEP_MAX_FIRES, SWEEP_MAX_SCANNED));
  }
  {
    // Each request asks for min(pageSize, remaining scan).
    const rows = ["b1", "b2", "b3", "b4", "b5", "b6", "b7"].map((id, i) => row(id, `2026-11-04T10:0${i}:00.000Z`));
    const { client, queries } = fakeClient(pagedResponder(rows));
    const { deps } = recordingDeps({});
    await captureWarn(() => sweepHeldWebhooks(client, deps, { pageSize: 4, maxFires: 10, maxScanned: 6 }));
    eq("{pageSize 4, maxScanned 6}: the second select carries limit 2", arg(queries[1], "limit"), [2]);
    eq("{pageSize 4, maxScanned 6}: no third select once 6 rows are scanned", queries.length, 2);
  }
  {
    // maxFires bounds fire calls, fired plus unfired.
    const rows = ["c1", "c2", "c3", "c4", "c5", "c6"].map((id, i) => row(id, `2026-11-04T10:0${9 - i}:00.000Z`));
    const kinds = Object.fromEntries(rows.map((r) => [r.id, OFFICIAL(1)]));
    const { client, queries } = fakeClient(pagedResponder(rows));
    const { deps, fires, classified } = recordingDeps(kinds, (_id, call) => call !== 2);
    const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, { pageSize: 2, maxFires: 3, maxScanned: 10 }));
    eq("{maxFires 3}: exactly 3 fire calls, the second answering false", fires.map(([id]) => id), ["c1", "c2", "c3"]);
    eq("{maxFires 3}: fired lists the first and third ids, in order", res.fired, ["c1", "c3"]);
    eq("{maxFires 3}: unfired lists the second", res.unfired, ["c2"]);
    eq("{maxFires 3}: no select after the page that reached the cap", queries.length, 2);
    eq("{maxFires 3}: the row after the cap is not classified", classified, ["c1", "c2", "c3"]);
  }
  {
    // maxScanned bounds the rows scanned.
    const rows = ["d1", "d2", "d3", "d4", "d5", "d6"].map((id, i) => row(id, `2026-11-04T10:0${9 - i}:00.000Z`));
    const { client, queries } = fakeClient(pagedResponder(rows));
    const { deps, fires } = recordingDeps({});
    const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, { pageSize: 2, maxFires: 10, maxScanned: 4 }));
    eq("{maxScanned 4}: pages of non-official rows → two selects and no third", queries.length, 2);
    eq("{maxScanned 4}: 4 rows scanned and skipped, none fired", [res.scanned, res.skipped.length, fires.length], [4, 4, 0]);
  }
  {
    // Newest first, below the cap: skipped rows newer than a held official row do not hide it.
    const n1 = row("n1", "2026-11-04T11:40:00.000Z"), n2 = row("n2", "2026-11-04T11:35:00.000Z"), h = row("h1", "2026-11-04T09:00:00.000Z");
    const { client } = fakeClient(pagedResponder([n1, n2, h]));
    const { deps } = recordingDeps({ n1: NOT_OFFICIAL, n2: NOT_OFFICIAL, h1: OFFICIAL(1) });
    const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, { pageSize: 2, maxFires: 10, maxScanned: 10 }));
    eq("page 1 all skipped, page 2 holds the official row → it is fired", [res.skipped, res.fired], [["n1", "n2"], ["h1"]]);
  }
  {
    // A held cmi5 row older than 15 minutes is fired with its attemptNumber.
    const { client } = fakeClient(pagedResponder([row("e1", "2026-11-04T11:00:00.000Z")]));
    const { deps, fires } = recordingDeps({ e1: OFFICIAL(1) });
    const { value: res, lines } = await captureWarn(() => sweepHeldWebhooks(client, deps, BIG));
    eq("a held official row is fired with its attemptNumber", fires, [["e1", 1]]);
    eq("…and listed in fired", res.fired, ["e1"]);
    eq("one webhook_sweep log line per run, ids and counts only", sweepLines(lines), [{ event: "webhook_sweep", scanned: 1, fired: ["e1"], skipped: [], unfired: [] }]);
  }
  {
    // A non-official row and a null classification are skipped and logged.
    const { client } = fakeClient(pagedResponder([row("f1", "2026-11-04T11:00:00.000Z"), row("f2", "2026-11-04T10:00:00.000Z")]));
    const { deps, fires } = recordingDeps({ f1: NOT_OFFICIAL, f2: null });
    const { value: res, lines } = await captureWarn(() => sweepHeldWebhooks(client, deps, BIG));
    eq("a non-official row and a null classification are skipped, nothing fired", [res.skipped, fires.length], [["f1", "f2"], 0]);
    eq("…both ids are in the log line's skipped", sweepLines(lines).map((l) => l.skipped), [["f1", "f2"]]);
  }
  {
    // Official with no attempt number is no sound answer. Skipped, retried next run; the next row still fires.
    const { client } = fakeClient(pagedResponder([row("y1", "2026-11-04T11:00:00.000Z"), row("y2", "2026-11-04T10:00:00.000Z")]));
    const { deps, fires } = recordingDeps({ y1: OFFICIAL(null), y2: OFFICIAL(2) });
    const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, BIG));
    eq("official with no attempt number is skipped, the next row fired", [res.skipped, res.fired, fires], [["y1"], ["y2"], [["y2", 2]]]);
  }
  {
    // A skipped row spends no fire call, at the caps' own maxFires.
    const { client } = fakeClient(pagedResponder([row("x1", "2026-11-04T11:00:00.000Z"), row("x2", "2026-11-04T10:30:00.000Z"), row("x3", "2026-11-04T10:00:00.000Z")]));
    const { deps, fires } = recordingDeps({ x1: OFFICIAL(null), x2: OFFICIAL(1), x3: OFFICIAL(2) });
    const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, { pageSize: 10, maxFires: 2, maxScanned: 3 }));
    eq("official with no number spends no fire call", [res.skipped, fires.length], [["x1"], 2]);
  }
  {
    // fire answering false → unfired; fire throwing → unfired and the next row still fired.
    const { client } = fakeClient(pagedResponder([row("g1", "2026-11-04T11:00:00.000Z"), row("g2", "2026-11-04T10:50:00.000Z"), row("g3", "2026-11-04T10:40:00.000Z")]));
    const { deps } = recordingDeps({ g1: OFFICIAL(1), g2: OFFICIAL(2), g3: OFFICIAL(1) }, (id) => (id === "g1" ? false : id === "g2" ? "throw" : true));
    const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, BIG));
    eq("a fire answering false puts the id in unfired, not in fired", [res.unfired.includes("g1"), res.fired.includes("g1")], [true, false]);
    eq("a fire throwing puts the id in unfired and the next row is fired", [res.unfired, res.fired], [["g1", "g2"], ["g3"]]);
  }
  {
    // A classify that throws on one row skips it (retried next run); the next row is still fired.
    const { client } = fakeClient(pagedResponder([row("k1", "2026-11-04T11:00:00.000Z"), row("k2", "2026-11-04T10:00:00.000Z")]));
    const { deps } = recordingDeps({ k1: "throw", k2: OFFICIAL(1) });
    const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, BIG));
    eq("a classify that throws skips that row and the next row is fired", [res.skipped, res.fired], [["k1"], ["k2"]]);
  }
  {
    // A select error reports and fires nothing (a database without 0082 errors the select).
    const { client, queries } = fakeClient(() => ({ error: { code: "42703", message: "column course_attempts.completion_webhook_at does not exist" } }));
    const { deps, fires, classified } = recordingDeps({});
    const { value: res, lines } = await captureWarn(() => sweepHeldWebhooks(client, deps, BIG));
    eq("a select error is reported in error", res.error, "column course_attempts.completion_webhook_at does not exist");
    eq("…nothing classified or fired, one select", [classified.length, fires.length, queries.length], [0, 0, 1]);
    eq("…and the run still logs its line", sweepLines(lines).length, 1);
  }
  {
    // A select error on a later page stops the run: what was fired stays listed, nothing more is fired.
    let selects = 0;
    const page1 = [row("r1", "2026-11-04T11:00:00.000Z"), row("r2", "2026-11-04T10:00:00.000Z")];
    const { client, queries } = fakeClient(() => {
      selects++;
      return selects === 1 ? { data: page1 } : { error: { message: "page 2 failed" } };
    });
    const { deps, fires } = recordingDeps({ r1: OFFICIAL(1), r2: OFFICIAL(1) });
    const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, { pageSize: 2, maxFires: 10, maxScanned: 10 }));
    eq("a select error on page 2 sets error", res.error, "page 2 failed");
    eq("…page 1's fires stay listed and nothing more is fired", [res.fired, fires.length, queries.length], [["r1", "r2"], 2, 2]);
  }
  {
    // heldWebhookPage itself: its defaults, the probe's fromIso, and a client that throws.
    const { client, queries, scorm } = fakeClient(pagedResponder([]));
    const page = await heldWebhookPage(client, { olderThanIso: SWEEP_LT });
    eq("heldWebhookPage: limit defaults to HELD_PAGE_SIZE", arg(queries[0], "limit"), [HELD_PAGE_SIZE]);
    eq("heldWebhookPage: gte defaults to WEBHOOK_HOLD_SWEEP_FROM", arg(queries[0], "gte", "completed_at"), ["completed_at", WEBHOOK_HOLD_SWEEP_FROM]);
    eq("heldWebhookPage: no rows and no error on an empty answer", page, { rows: [], error: null });
    await heldWebhookPage(client, { olderThanIso: SWEEP_LT, fromIso: "2026-01-01T00:00:00.000Z", after: null });
    eq("heldWebhookPage: fromIso never lowers the scorm12 bound", arg(scorm[1], "gte", "completed_at"), ["completed_at", SCORM_LATCH_FROM]);
    eq("heldWebhookPage: fromIso replaces the gte value (the staging probe only)", arg(queries[1], "gte", "completed_at"), ["completed_at", "2026-01-01T00:00:00.000Z"]);
    eq("heldWebhookPage: after null sends no keyset or", all(queries[1], "or"), [[COMPLETENESS_OR]]);
    const answered = fakeClient(pagedResponder([row("x1", "2026-11-04T11:00:00.000Z")]));
    const one = await heldWebhookPage(answered.client, { olderThanIso: SWEEP_LT });
    eq("heldWebhookPage: a row answers id and completed_at only", one, { rows: [{ id: "x1", completed_at: "2026-11-04T11:00:00.000Z" }], error: null });
    const throwing = { from() { throw new Error("client failed"); } } as never;
    eq("heldWebhookPage: a client that throws answers no rows and the error", await heldWebhookPage(throwing, { olderThanIso: SWEEP_LT }), { rows: [], error: "client failed" });
  }

  /* ---------------- (iii) heldWebhookSummary, heldWebhookItem, the registry ---------------- */
  console.log("\n(iii) heldWebhookSummary and heldWebhookItem (ADR 0015 step 6)");
  {
    const { client, queries } = fakeClient(pagedResponder([]));
    const { deps } = recordingDeps({});
    const s = await heldWebhookSummary(client, "org-1", { classify: deps.classify, now: deps.now });
    const q = queries[0];
    eq("the selection carries eq organization_id", arg(q, "eq", "organization_id"), ["organization_id", "org-1"]);
    eq("the selection carries the 24-hour lt", arg(q, "lt", "completed_at"), ["completed_at", PROVIDER_LT]);
    eq("the selection carries the start-date gte (its value the constant)", arg(q, "gte", "completed_at"), ["completed_at", WEBHOOK_HOLD_SWEEP_FROM]);
    eq("the default call carries limit min(HELD_PAGE_SIZE, HELD_MAX_SCANNED)", arg(q, "limit"), [Math.min(HELD_PAGE_SIZE, HELD_MAX_SCANNED)]);
    eq("the same held filters as the sweep (latch null, type bound, completeness, not abandoned)",
      [arg(q, "is", "completion_webhook_at"), arg(q, "in", "course_versions.manifest_type"), all(q, "or"), arg(q, "neq", "status")],
      [["completion_webhook_at", null], ["course_versions.manifest_type", ["cmi5", "xapi"]], [[COMPLETENESS_OR]], ["status", "abandoned"]]);
    eq("an empty window → count 0, not truncated, no error", s, { count: 0, oldestCompletedAt: null, truncated: false, error: null });
  }
  {
    const o1 = row("p1", "2026-11-02T10:00:00.000Z"), n = row("p2", "2026-11-02T09:00:00.000Z"), o2 = row("p3", "2026-11-01T08:00:00.000Z");
    const { client } = fakeClient(pagedResponder([o1, n, o2]));
    const { deps } = recordingDeps({ p1: OFFICIAL(1), p2: NOT_OFFICIAL, p3: OFFICIAL(1) });
    // maxScanned above the row count, so a short page ends the scan whatever HELD_MAX_SCANNED is:
    // a full last page exactly at the bound answers truncated true, because the scan cannot tell
    // whether more rows follow.
    const s = await heldWebhookSummary(client, "org-1", { classify: deps.classify, now: deps.now }, { maxScanned: 10 });
    eq("two official rows and one non-official → count 2", s.count, 2);
    eq("…oldestCompletedAt the older of the two", s.oldestCompletedAt, o2.completed_at);
    eq("…not truncated", s.truncated, false);
  }
  {
    // The provider's classify carries no number (classifyAttemptInContext): official alone counts.
    const o = row("z2", "2026-11-02T10:00:00.000Z");
    const { client, queries } = fakeClient(pagedResponder([o, row("z1", "2026-11-01T08:00:00.000Z")]));
    const s = await heldWebhookSummary(client, "org-1", { classify: async (_svc, id) => ({ official: id === "z2" }), now: () => NOW }, { maxScanned: 10 });
    eq("official with no attempt number is counted; not official is not", [s.count, s.oldestCompletedAt], [1, o.completed_at]);
    eq("…and the provider writes no marker for the row that is not official", queries.filter(isMarkerWrite).length, 0);
  }
  {
    // A null classification (its own read failed) is not official: not counted, and the scan goes on.
    const n = row("z3", "2026-11-01T08:00:00.000Z"), o = row("z4", "2026-11-02T10:00:00.000Z");
    const { client } = fakeClient(pagedResponder([o, n]));
    const { deps } = recordingDeps({ z3: null, z4: OFFICIAL(1) });
    const s = await heldWebhookSummary(client, "org-1", { classify: deps.classify, now: deps.now }, { maxScanned: 10 });
    eq("a null classification is not counted", [s.count, s.oldestCompletedAt, s.error], [1, o.completed_at, null]);
  }
  {
    const rows = [row("q1", "2026-11-02T10:00:00.000Z"), row("q2", "2026-11-02T09:00:00.000Z"), row("q3", "2026-11-02T08:00:00.000Z"), row("q4", "2026-11-01T08:00:00.000Z")];
    const { client, queries } = fakeClient(pagedResponder(rows));
    const { deps, classified } = recordingDeps({ q1: NOT_OFFICIAL, q2: NOT_OFFICIAL, q3: NOT_OFFICIAL, q4: OFFICIAL(1) });
    const s = await heldWebhookSummary(client, "org-1", { classify: deps.classify, now: deps.now }, { pageSize: 2, maxScanned: 3 });
    eq("{pageSize 2, maxScanned 3}: two selects", queries.length, 2);
    eq("…the second with the keyset or and limit 1", [all(queries[1], "or"), arg(queries[1], "limit")], [[[COMPLETENESS_OR], [keysetOr(rows[1])]], [1]]);
    eq("…the official row beyond the bound is never classified", classified, ["q1", "q2", "q3"]);
    eq("…count 0, truncated true (the bound is real)", [s.count, s.truncated], [0, true]);
  }
  {
    // No opts: HELD_MAX_SCANNED bounds the scan, whatever its value.
    const many = Array.from({ length: HELD_MAX_SCANNED + 5 }, (_, i) => row(`s${i}`, "2026-11-02T10:00:00.000Z"));
    const { client } = fakeClient(pagedResponder(many));
    const { deps, classified } = recordingDeps({});
    const s = await heldWebhookSummary(client, "org-1", { classify: deps.classify, now: deps.now });
    eq("no opts: exactly HELD_MAX_SCANNED rows classified", classified.length, HELD_MAX_SCANNED);
    eq("no opts: truncated true at the scan bound", s.truncated, true);
  }
  {
    // HELD_MAX_COUNT bounds the count inside a page.
    const rows = Array.from({ length: HELD_MAX_COUNT + 5 }, (_, i) => row(`u${i}`, new Date(Date.parse("2026-11-02T10:00:00.000Z") - i * 60_000).toISOString()));
    const { client, queries } = fakeClient(pagedResponder(rows));
    const { deps, classified } = recordingDeps(Object.fromEntries(rows.map((r) => [r.id, OFFICIAL(1)])));
    const s = await heldWebhookSummary(client, "org-1", { classify: deps.classify, now: deps.now }, { pageSize: HELD_MAX_COUNT + 5, maxScanned: 1000 });
    eq("HELD_MAX_COUNT official rows: the count stops at the bound", s.count, HELD_MAX_COUNT);
    eq("…the rows beyond it are not classified", classified.length, HELD_MAX_COUNT);
    eq("…truncated true, one select", [s.truncated, queries.length], [true, 1]);
    eq("…oldestCompletedAt the oldest row counted", s.oldestCompletedAt, rows[HELD_MAX_COUNT - 1].completed_at);
  }
  {
    // Exactly HELD_MAX_COUNT official rows and then a short page: no bound stopped the scan.
    const rows = Array.from({ length: HELD_MAX_COUNT }, (_, i) => row(`v${i}`, "2026-11-02T10:00:00.000Z"));
    const { client } = fakeClient(pagedResponder(rows));
    const { deps } = recordingDeps(Object.fromEntries(rows.map((r) => [r.id, OFFICIAL(1)])));
    const s = await heldWebhookSummary(client, "org-1", { classify: deps.classify, now: deps.now }, { pageSize: HELD_MAX_COUNT + 5, maxScanned: 1000 });
    eq("exactly HELD_MAX_COUNT rows then a short page → the count, not truncated", [s.count, s.truncated], [HELD_MAX_COUNT, false]);
  }
  {
    const { client } = fakeClient(pagedResponder([row("w1", "2026-11-02T10:00:00.000Z")]));
    const { deps } = recordingDeps({ w1: "throw" });
    const s = await heldWebhookSummary(client, "org-1", { classify: deps.classify, now: deps.now }, { maxScanned: 10 });
    eq("a classify that throws → count 0, not truncated, error set", s, { count: 0, oldestCompletedAt: null, truncated: false, error: "classify failed" });
  }
  {
    const before = Date.now();
    const fallback = heldWebhookItem({ count: 1, oldestCompletedAt: null, orgSlug: "qa-org", priority: "high" });
    eq("no oldest date → occurredAt is the current time", Date.parse(fallback?.occurredAt ?? "") >= before, true);
    eq("the priority given is the item's priority", heldWebhookItem({ count: 1, oldestCompletedAt: null, orgSlug: "qa-org", priority: "critical" })?.priority, "critical");
  }
  {
    const item2 = heldWebhookItem({ count: 2, oldestCompletedAt: "2026-11-01T08:00:00.000Z", orgSlug: "qa-org", priority: "high" });
    eq("count 2 → key held-webhooks:all:2", item2?.key, "held-webhooks:all:2");
    eq("count 2 → title \"2 completion webhooks held\"", item2?.title, "2 completion webhooks held");
    eq("count 2 → href /qa-org/reports", item2?.href, "/qa-org/reports");
    eq("count 2 → dismissible true", item2?.dismissible, true);
    eq("count 2 → inline null", item2?.inline, null);
    eq("count 2 → the item in the overdue item's shape", item2, {
      key: "held-webhooks:all:2",
      type: "held-webhooks",
      priority: "high",
      title: "2 completion webhooks held",
      who: null,
      context: "Completions whose CRM webhook has not fired after 24 hours",
      occurredAt: "2026-11-01T08:00:00.000Z",
      actionLabel: "Review learners",
      href: "/qa-org/reports",
      inline: null,
      dismissible: true,
    });
    eq("count 1 → \"1 completion webhook held\"", heldWebhookItem({ count: 1, oldestCompletedAt: "2026-11-01T08:00:00.000Z", orgSlug: "qa-org", priority: "high" })?.title, "1 completion webhook held");
    eq("count 0 → null", heldWebhookItem({ count: 0, oldestCompletedAt: null, orgSlug: "qa-org", priority: "high" }), null);
  }
  {
    const { client } = fakeClient(() => ({ error: { code: "42703", message: "column course_attempts.completion_webhook_at does not exist" } }));
    const { deps } = recordingDeps({});
    const s = await heldWebhookSummary(client, "org-1", { classify: deps.classify, now: deps.now });
    eq("a select error → count 0, error set", [s.count, s.error], [0, "column course_attempts.completion_webhook_at does not exist"]);
    eq("…and the item is null", heldWebhookItem({ count: s.count, oldestCompletedAt: s.oldestCompletedAt, orgSlug: "qa-org", priority: "high" }), null);
  }
  {
    eq("effectiveConfig(null).byType[\"held-webhooks\"] → enabled, high", effectiveConfig(null).byType["held-webhooks"], { enabled: true, priority: "high" });
    eq("the registry entry (ADR 0015 step 6)", ATTENTION_PROVIDERS.find((p) => p.type === "held-webhooks"), {
      type: "held-webhooks",
      label: "Completion webhooks held",
      description: "cmi5/xAPI completions whose CRM webhook has not fired after 24 hours.",
      defaultEnabled: true,
      defaultPriority: "high",
      configurablePriority: true,
    });
    const collect = fs.readFileSync(path.resolve(__dirname, "../../lib/attention/collect.ts"), "utf8");
    eq("collect.ts dispatches \"held-webhooks\" to heldWebhookItems under run(", /p\.type === "held-webhooks"\) jobs\.push\(run\(heldWebhookItems\(svc, orgId, orgSlug, c\.priority\)\)\);/.test(collect), true);
  }

  /* ---------------- heldWebhookItems, through collectAttention on the fake ---------------- */
  console.log("\n(iii) heldWebhookItems through collectAttention, with the real classifyAttemptInContext (ADR 0015 step 9 (iii); ADR 0024 step 28)");
  {
    const OLD_1 = "2026-11-04T01:00:00.000Z";
    const OLD_2 = "2026-11-04T00:30:00.000Z";
    const isHeldPage = (q: Query) => q.table === "course_attempts" && String(arg(q, "select")?.[0] ?? "").includes("course_versions!inner(manifest_type)");
    const eqValue = (q: Query, col: string) => arg(q, "eq", col)?.[1];
    /** Two held rows, each the official attempt of its context unless named: `flagged` carry is_revision, `beyond` have an earlier official attempt. */
    const world = (o: { flagged?: string[]; beyond?: string[]; no0107?: boolean; rpcError?: boolean; heldError?: boolean; throwOnAttempt?: boolean } = {}) =>
      fakeClient(
        (q) => {
          if (isHeldPage(q)) {
            if (o.heldError) return { error: { code: "42703", message: "column course_attempts.completion_webhook_at does not exist" } };
            if (o.no0107 && arg(q, "is", "webhook_skip_reason")) return { error: { code: "42703", message: "column course_attempts.context_kind does not exist" } };
            return { data: [{ id: "a1", completed_at: OLD_1, course_versions: { manifest_type: "xapi" } }, { id: "a2", completed_at: OLD_2, course_versions: { manifest_type: "cmi5" } }] };
          }
          if (q.table === "course_attempts" && arg(q, "eq", "id")) {
            if (o.throwOnAttempt) throw new Error("the client failed");
            if (o.no0107) return { error: { code: "42703", message: "column course_attempts.context_kind does not exist" } };
            const id = String(eqValue(q, "id"));
            return { data: { user_id: `u-${id}`, is_revision: (o.flagged ?? []).includes(id), status: "completed", context_kind: "path", context_key: "path:p1", completion_status: "completed", success_status: "unknown", course_versions: { course_id: "c1" } } };
          }
          return { data: [] };
        },
        (name, args) => {
          if (name !== "official_attempt_in_context") return { data: [] };
          if (o.rpcError) return { error: { code: "57014", message: "canceling statement due to statement timeout" } };
          const id = String(args.p_user).slice(2);
          return { data: (o.beyond ?? []).includes(id) ? `${id}-earlier` : id };
        }
      );
    const heldOf = async (client: never, over: { settings?: { enabled?: boolean | null; config?: Record<string, { enabled?: boolean; priority?: string }> | null } | null; dismissals?: Map<string, string> } = {}) => {
      // The organisation's own email (the tenant-smtp provider, ADR 0029) is not modelled by this stub: it is off here, so the totals count this provider's items alone.
      const out = await collectAttention({ svc: client, orgId: "o1", orgSlug: "qa-org", settings: over.settings ?? { enabled: true, config: { "tenant-smtp": { enabled: false } } }, dismissals: over.dismissals ?? new Map<string, string>() });
      return { out, items: out.items.filter((i) => i.type === "held-webhooks") };
    };
    {
      const { client, queries, scorm, rpcs } = world();
      const { out, items } = await heldOf(client);
      eq("two held official rows: one item, the count in its key, the priority the registry's, the href from the organisation's slug", items, [{
        key: "held-webhooks:all:2",
        type: "held-webhooks",
        priority: "high",
        title: "2 completion webhooks held",
        who: null,
        context: "Completions whose CRM webhook has not fired after 24 hours",
        occurredAt: OLD_2,
        actionLabel: "Review learners",
        href: "/qa-org/reports",
        inline: null,
        dismissible: true,
      }]);
      eq("…byPriority counts it", out.byPriority.high, 1);
      const pages = queries.filter(isHeldPage);
      eq("…one held-row select (a short page)", pages.length, 1);
      eq("…for the organisation's id", eqValue(pages[0], "organization_id"), "o1");
      eq("…no opts: limit min(HELD_PAGE_SIZE, HELD_MAX_SCANNED)", arg(pages[0], "limit"), [Math.min(HELD_PAGE_SIZE, HELD_MAX_SCANNED)]);
      eq("…and one scorm12 select, for the same organisation, from SCORM_LATCH_FROM", scorm.map((q) => [eqValue(q, "organization_id"), arg(q, "gte", "completed_at")?.[1]]), [["o1", SCORM_LATCH_FROM]]);
      eq("…the start date", arg(pages[0], "gte", "completed_at"), ["completed_at", WEBHOOK_HOLD_SWEEP_FROM]);
      const ageHours = (Date.now() - Date.parse(String(arg(pages[0], "lt", "completed_at")?.[1]))) / 3_600_000;
      eq("…a younger row is excluded: older than 24 hours", ageHours > 23.99 && ageHours < 24.01, true);
      eq("…the real classifyAttemptInContext read each row, by id", queries.filter((q) => q.table === "course_attempts" && arg(q, "eq", "id")).map((q) => eqValue(q, "id")), ["a1", "a2"]);
      eq("…and asked for the official attempt of its own context", rpcs.filter(([n]) => n === "official_attempt_in_context").map(([, a]) => a),
        [{ p_user: "u-a1", p_course: "c1", p_context_key: "path:p1" }, { p_user: "u-a2", p_course: "c1", p_context_key: "path:p1" }]);
      eq("…a page render: no write and no call of the writer", [queries.filter(isMarkerWrite).length, rpcs.some(([n]) => n === "record_learning_activity")], [0, false]);
    }
    {
      const { client, queries } = world();
      const { items } = await heldOf(client, { settings: { enabled: true, config: { "held-webhooks": { enabled: false } } } });
      eq("disabled by an admin: no item, no held-row select", [items.length, queries.filter(isHeldPage).length], [0, 0]);
    }
    {
      const { client } = world();
      const { items } = await heldOf(client, { settings: { enabled: true, config: { "held-webhooks": { enabled: true, priority: "critical" } } } });
      eq("the configured priority reaches the item", items[0]?.priority, "critical");
    }
    {
      const { client } = world({ flagged: ["a1"] });
      const { items } = await heldOf(client);
      eq("a flagged row is not official: not counted", [items[0]?.key, items[0]?.title], ["held-webhooks:all:1", "1 completion webhook held"]);
    }
    {
      const { client } = world({ beyond: ["a2"] });
      const { items } = await heldOf(client);
      eq("a row that is not its context's official attempt: not counted, and not the oldest", [items[0]?.key, items[0]?.occurredAt], ["held-webhooks:all:1", OLD_1]);
    }
    {
      const { client } = world({ flagged: ["a1"], beyond: ["a2"] });
      eq("only non-official rows: nothing", (await heldOf(client)).items, []);
    }
    {
      const { client } = world({ rpcError: true });
      eq("the official-attempt read failing: no answer, so nothing", (await heldOf(client)).items, []);
    }
    {
      const { client, scorm } = world({ no0107: true });
      const { out, items } = await heldOf(client);
      eq("a database without 0107: no item, the page still answers, and no scorm12 select", [items, out.total, scorm.length], [[], 0, 0]);
    }
    {
      const { client } = world({ heldError: true });
      const { out, items } = await heldOf(client);
      eq("a select error (a database without 0082): nothing, and the page still answers", [items, out.total], [[], 0]);
    }
    {
      const { client } = world({ throwOnAttempt: true });
      const { out, items } = await heldOf(client);
      eq("a client that throws inside the classification: nothing, and the page still answers", [items, out.total], [[], 0]);
    }
    {
      const { client } = world();
      eq("dismissed at this count: hidden", (await heldOf(client, { dismissals: new Map([["held-webhooks:all:2", "2026-11-04T02:00:00.000Z"]]) })).items, []);
    }
    {
      const { client } = world();
      eq("dismissed at another count: it re-surfaces", (await heldOf(client, { dismissals: new Map([["held-webhooks:all:1", "2026-11-04T02:00:00.000Z"]]) })).items.length, 1);
    }
  }

  /* ---------------- classifyAttempt with its versions read failing, on the fake ---------------- */
  console.log("\n(iii) classifyAttempt with its versions read failing: a failed list read, so official with no number (ADR 0015)");
  {
    const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" };
    const COMPLETED_AT = "2026-11-04T01:00:00.000Z";
    const listRow = (id: string, completed_at: string) => ({ id, score: 0.8, started_at: "2026-10-01T00:00:00.000Z", completed_at, completion_status: "completed", success_status: "unknown", status: "completed", is_revision: false });
    /** The row n0 on version v1; unless `alone`, the learner's first attempt is on v0, so n0 is beyond the window through it. The list read honours its version filter. */
    const world = (o: { versionsError?: boolean; versionsTransport?: boolean; listError?: boolean; flagged?: boolean; alone?: boolean } = {}) =>
      fakeClient((q) => {
        if (q.table === "course_versions") return o.versionsTransport ? { error: { code: "", message: "TypeError: fetch failed" } } : o.versionsError ? { error: TIMEOUT } : { data: [{ id: "v0" }, { id: "v1" }] };
        if (q.table === "course_attempts" && String(arg(q, "select")?.[0] ?? "").includes("course_versions!inner(manifest_type)")) {
          return { data: [{ id: "n0", completed_at: COMPLETED_AT, course_versions: { manifest_type: "xapi" } }] };
        }
        if (q.table === "course_attempts" && arg(q, "eq", "id")) {
          return { data: { id: "n0", user_id: "u1", organization_id: "o1", course_version_id: "v1", course_versions: { course_id: "c1" }, is_revision: o.flagged === true } };
        }
        if (q.table === "course_attempts" && arg(q, "eq", "user_id")) {
          if (o.listError) return { error: TIMEOUT };
          const versions = (arg(q, "in", "course_version_id")?.[1] ?? []) as string[];
          const onVersion: Record<string, ReturnType<typeof listRow>[]> = { v0: o.alone ? [] : [listRow("first", "2026-10-01T00:00:00.000Z")], v1: [listRow("n0", COMPLETED_AT)] };
          return { data: versions.flatMap((v) => onVersion[v] ?? []) };
        }
        return { data: [] };
      });
    const healthy = world();
    const sound = await classifyAttempt(healthy.client, "n0");
    eq("the versions read healthy: a row beyond the window through another version is not official, number 2", [sound?.official, sound?.attemptNumber], [false, 2]);
    const failing = world({ versionsError: true });
    const kind = await classifyAttempt(failing.client, "n0");
    eq("the versions read failing: official, a null number, never a wrong 1", [kind?.official, kind?.attemptNumber], [true, null]);
    eq("…scoring ran on no rows", kind?.scoring.attemptNumber.size, 0);
    eq("…the same subrequests, the list read still made", failing.queries.map((q) => q.table), healthy.queries.map((q) => q.table));
    const listFailing = await classifyAttempt(world({ listError: true }).client, "n0");
    eq("…the same answer as a failed list read", [kind?.official, kind?.attemptNumber], [listFailing?.official, listFailing?.attemptNumber]);
    const transport = await classifyAttempt(world({ versionsTransport: true }).client, "n0");
    eq("…a rejected fetch, whose error has an empty code, is the same", [transport?.official, transport?.attemptNumber], [true, null]);
    const flagged = await classifyAttempt(world({ versionsError: true, flagged: true }).client, "n0");
    eq("…a revision row stays not official", [flagged?.official, flagged?.attemptNumber], [false, null]);

  }

  /* ---------------- classifyAttemptInContext, on the fake ---------------- */
  console.log("\n(iii) classifyAttemptInContext: the writer's rule, read only (ADR 0024 steps 9 and 28)");
  {
    const BASE = { user_id: "u1", is_revision: false, status: "completed", context_kind: "individual", context_key: "individual", completion_status: "completed", success_status: "unknown", course_versions: { course_id: "c1" } };
    const ask = async (attempt: Record<string, unknown> | null, rpc: { data?: unknown; error?: unknown }, attemptError?: unknown) => {
      const f = fakeClient(() => ({ data: attempt, error: attemptError ?? null }), () => rpc);
      return { kind: await classifyAttemptInContext(f.client, "n0"), queries: f.queries.length, rpcs: f.rpcs };
    };
    const own = await ask(BASE, { data: "n0" });
    eq("the context's official attempt is this one: official, two reads, no number", [own.kind, own.queries, own.rpcs], [{ official: true }, 1, [["official_attempt_in_context", { p_user: "u1", p_course: "c1", p_context_key: "individual" }]]]);
    eq("another attempt is: not official", (await ask(BASE, { data: "other" })).kind, { official: false });
    eq("the context has none: not official", (await ask(BASE, { data: null })).kind, { official: false });
    eq("complete by its passed alone: official", (await ask({ ...BASE, completion_status: "incomplete", success_status: "passed" }, { data: "n0" })).kind, { official: true });
    for (const [name, over] of [["a preview", { context_kind: "preview" }], ["a revision visit", { is_revision: true }], ["an abandoned row", { status: "abandoned" }], ["an incomplete row", { completion_status: "incomplete" }]] as const) {
      eq(`${name}: not official, whatever the context's official attempt is`, (await ask({ ...BASE, ...over }, { data: "n0" })).kind, { official: false });
    }
    const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" };
    eq("the attempt read failing: null", (await ask(null, { data: "n0" }, TIMEOUT)).kind, null);
    eq("no such attempt: null", (await ask(null, { data: "n0" })).kind, null);
    eq("no 0107 column: null", (await ask(null, { data: "n0" }, { code: "42703", message: "column course_attempts.context_kind does not exist" })).kind, null);
    eq("the function failing: null", (await ask(BASE, { error: TIMEOUT })).kind, null);
    eq("no such function: null", (await ask(BASE, { error: { code: "PGRST202", message: "Could not find the function" } })).kind, null);
    eq("a client that throws: null", await classifyAttemptInContext({ from() { throw new Error("client failed"); } }, "n0"), null);
  }

  /* ---------------- sweepKindOf ---------------- */
  console.log("\n(iii) sweepKindOf: the writer's answer as the sweep reads it");
  {
    eq("answered: official and the number as they are", [sweepKindOf({ kind: "answered", official: true, attemptNumber: 2 }), sweepKindOf({ kind: "answered", official: false, attemptNumber: 3 })],
      [{ official: true, attemptNumber: 2 }, { official: false, attemptNumber: 3 }]);
    eq("skipped and failed: null, never \"not official\"", [sweepKindOf({ kind: "skipped" }), sweepKindOf({ kind: "failed" })], [null, null]);
  }

  /* ---------------- (iv) the start date ---------------- */
  console.log("\n(iv) WEBHOOK_HOLD_SWEEP_FROM (ADR 0015 step 5)");
  {
    eq("is a UTC midnight ISO instant", /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/.test(WEBHOOK_HOLD_SWEEP_FROM), true);
    eq("parses to the same instant", new Date(WEBHOOK_HOLD_SWEEP_FROM).toISOString(), WEBHOOK_HOLD_SWEEP_FROM);
    eq("is not after today's date in UTC (a future date would hide every held row)", Date.parse(WEBHOOK_HOLD_SWEEP_FROM) <= Date.now(), true);
  }

  console.log("\n(iv) SCORM_LATCH_FROM (ADR 0024 note F1)");
  {
    // THE REAL VALUE IS SET BEFORE THE MERGE, in the last commit: a UTC time after the deploy of the latched SCORM route has finished.
    eq("PLACEHOLDER: the far-future literal; its real value, and this line, are set before the merge", SCORM_LATCH_FROM, "9999-12-31T00:00:00.000Z");
    eq("parses to the same instant", new Date(SCORM_LATCH_FROM).toISOString(), SCORM_LATCH_FROM);
    eq("is not before WEBHOOK_HOLD_SWEEP_FROM", Date.parse(SCORM_LATCH_FROM) >= Date.parse(WEBHOOK_HOLD_SWEEP_FROM), true);
  }

  /* ---------------- (v) the ceilings ---------------- */
  console.log("\n(v) the caps never exceed ADR 0015's ceilings");
  {
    eq("SWEEP_MAX_FIRES <= 200", SWEEP_MAX_FIRES <= 200, true);
    eq("SWEEP_MAX_SCANNED <= 1000", SWEEP_MAX_SCANNED <= 1000, true);
    eq("HELD_MAX_COUNT <= 200", HELD_MAX_COUNT <= 200, true);
    eq("HELD_MAX_SCANNED <= 1000", HELD_MAX_SCANNED <= 1000, true);
    eq("HELD_PAGE_SIZE <= 200", HELD_PAGE_SIZE <= 200, true);
  }

  /* ---------------- (vi) a Preview is never selected ---------------- */
  console.log("\n(vi) a Preview is never selected, and the one decision of a run");
  {
    type Held = Row & { context_kind?: string };
    const NO_CONTEXT_COLUMN = { code: "42703", message: "column course_attempts.context_kind does not exist" };
    const isPreviewFilter = (args: unknown[]) => args[0] === "context_kind" && args[1] === "preview";
    const filtered = (q: Query | undefined) => all(q, "neq").some(isPreviewFilter);
    /** Serves the rows in order (each request at its recorded limit, after the keyset's last id), honouring the preview filter; without 0107 a filtered select answers 42703. */
    const previewAware = (rows: Held[], o: { no0107?: boolean } = {}): Responder => (q) => {
      if (filtered(q) && o.no0107) return { error: NO_CONTEXT_COLUMN };
      const keyset = all(q, "or")[1]?.[0];
      const afterId = typeof keyset === "string" ? /id\.lt\."([^"]+)"/.exec(keyset)?.[1] : undefined;
      const from = afterId ? rows.findIndex((r) => r.id === afterId) + 1 : 0;
      const limit = Number(arg(q, "limit")?.[0] ?? rows.length);
      const visible = rows.slice(from).filter((r) => !filtered(q) || r.context_kind !== "preview");
      return { data: visible.slice(0, limit).map((r) => ({ id: r.id, completed_at: r.completed_at, course_versions: { manifest_type: "cmi5" } })) };
    };
    const o1: Held = { ...row("o1", "2026-11-04T11:30:00.000Z"), context_kind: "individual" };
    const pv: Held = { ...row("pv", "2026-11-04T11:20:00.000Z"), context_kind: "preview" };
    const o2: Held = { ...row("o2", "2026-11-04T11:10:00.000Z"), context_kind: "path" };
    const three = () => recordingDeps({ o1: OFFICIAL(1), pv: OFFICIAL(1), o2: OFFICIAL(1) });

    {
      const { client, queries } = fakeClient(previewAware([o1, pv, o2]));
      const { deps, classified, fires } = three();
      const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, BIG));
      eq("the sweep: a completed cmi5 Preview between two held official rows is never classified or fired", [classified, fires.map(([id]) => id)], [["o1", "o2"], ["o1", "o2"]]);
      eq("…the result names it nowhere", [res.scanned, res.fired, res.skipped, res.unfired], [2, ["o1", "o2"], [], []]);
      eq("…the selection carries neq context_kind preview beside neq status abandoned", all(queries[0], "neq"), [["status", "abandoned"], ["context_kind", "preview"]]);
    }
    {
      const { client, queries } = fakeClient(previewAware([o1, pv, o2]));
      const { deps, classified } = three();
      await captureWarn(() => sweepHeldWebhooks(client, deps, { pageSize: 1, maxFires: 10, maxScanned: 10 }));
      eq("{pageSize 1}: every page carries the filter, and the Preview is never on one", [queries.map(filtered), classified], [[true, true, true], ["o1", "o2"]]);
    }
    {
      const { client, queries } = fakeClient(previewAware([o1, pv, o2]));
      const { deps, classified } = three();
      const s = await heldWebhookSummary(client, "org-1", { classify: deps.classify, now: deps.now }, { maxScanned: 10 });
      eq("the provider: the Preview is never classified nor counted", [classified, s.count, s.oldestCompletedAt], [["o1", "o2"], 2, o2.completed_at]);
      eq("…its selection carries the filter", filtered(queries[0]), true);
    }
    {
      // A database without 0107: no Preview by mode can exist there, and the run reads today's selection after one failed read.
      const { client, queries, scorm } = fakeClient(previewAware([o1, o2], { no0107: true }));
      const { deps, classified } = three();
      const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, { pageSize: 1, maxFires: 10, maxScanned: 10 }));
      eq("without 0107: the first select answers 42703 and is made once more without the filter; every later page is unfiltered",
        queries.map(filtered), [true, false, false, false]);
      eq("…one failed read for the whole run, then today's rows", [res.error, classified], [undefined, ["o1", "o2"]]);
      eq("…today's selection is cmi5 and xAPI alone, with no marker and no stamp named", queries.slice(1).map((q) => [arg(q, "in", "course_versions.manifest_type")?.[1], arg(q, "is", "webhook_skip_reason"), arg(q, "not")]),
        [1, 2, 3].map(() => [["cmi5", "xapi"], undefined, undefined]));
      eq("…and no scorm12 select is ever made", scorm.length, 0);
    }
    {
      const { client, queries } = fakeClient(previewAware([o1, o2], { no0107: true }));
      const { deps } = three();
      const s = await heldWebhookSummary(client, "org-1", { classify: deps.classify, now: deps.now }, { maxScanned: 10 });
      eq("the provider without 0107: one failed read, then today's count", [queries.map(filtered), s.count, s.error], [[true, false], 2, null]);
    }
    {
      // No state passed: each call decides afresh (no decision outlives its call).
      const { client, queries } = fakeClient(previewAware([o1], { no0107: true }));
      await heldWebhookPage(client, { olderThanIso: SWEEP_LT });
      await heldWebhookPage(client, { olderThanIso: SWEEP_LT });
      eq("heldWebhookPage without a state: each call tries the filter first", queries.map(filtered), [true, false, true, false]);
      const other = fakeClient(() => ({ error: { code: "57014", message: "canceling statement due to statement timeout" } }));
      const failed = await heldWebhookPage(other.client, { olderThanIso: SWEEP_LT });
      eq("…any other error is returned as it is, never retried without the filter", [failed, other.queries.length], [{ rows: [], error: "canceling statement due to statement timeout" }, 1]);
    }
    for (const column of ["webhook_skip_reason", "side_effects_at"]) {
      // Whichever of 0107's three filtered columns the database names first, the fallback is the same.
      const error = { code: "42703", message: `column course_attempts.${column} does not exist` };
      const { client, queries, scorm } = fakeClient((q) => (arg(q, "is", "webhook_skip_reason") ? { error } : { data: [{ id: "o1", completed_at: o1.completed_at }] }));
      const { deps } = recordingDeps({ o1: NOT_OFFICIAL });
      const { value: res } = await captureWarn(() => sweepHeldWebhooks(client, deps, BIG));
      eq(`without 0107, the error naming ${column}: today's selection`, [res.error, res.skipped, queries.length, scorm.length], [undefined, ["o1"], 2, 0]);
      eq("…and no marker is written there, even on a definite not official", queries.filter(isMarkerWrite).length, 0);
    }
  }

  /* ---------------- (vii) every type, the marker, the F1 bound ---------------- */
  console.log("\n(vii) the hold sweep for every manifest type (ADR 0024 step 31, note F1), on a fake that evaluates the filters");
  {
    type A = {
      id: string; completed_at: string; manifest_type: string; organization_id: string; status: string; completion_status: string; success_status: string;
      context_kind: string; completion_webhook_at: string | null; webhook_skip_reason: string | null; side_effects_at: string | null;
    };
    const at = (iso: string, over: Partial<A> & { id: string }): A => ({
      completed_at: iso, manifest_type: "cmi5", organization_id: "o1", status: "completed", completion_status: "completed", success_status: "unknown",
      context_kind: "individual", completion_webhook_at: null, webhook_skip_reason: null, side_effects_at: iso, ...over,
    });
    /** Microseconds since the epoch, as Postgres compares a timestamptz. */
    const us = (iso: string) => BigInt(Math.floor(Date.parse(iso) / 1000)) * BigInt(1_000_000) + BigInt((/\.(\d+)/.exec(iso)?.[1] ?? "").padEnd(6, "0").slice(0, 6));
    /** One table: every filter, the order, the limit and every update are evaluated. */
    const table = (rows: A[]) => {
      const reads: string[][] = [];
      const writes: Array<{ patch: unknown; hit: string[] }> = [];
      const from = () => {
        const tests: Array<(r: A) => boolean> = [];
        let limit = Infinity;
        let patch: Partial<A> | null = null;
        const value = (r: A, col: string) => (r as unknown as Record<string, unknown>)[col.replace("course_versions.", "")];
        const add = (t: (r: A) => boolean) => { tests.push(t); return b; };
        const b: Record<string, unknown> = {
          select: () => b,
          order: () => b,
          update: (x: Partial<A>) => { patch = x; return b; },
          limit: (n: number) => { limit = n; return b; },
          eq: (c: string, v: unknown) => add((r) => value(r, c) === v),
          neq: (c: string, v: unknown) => add((r) => value(r, c) !== v),
          is: (c: string, v: unknown) => add((r) => value(r, c) === v),
          not: (c: string, _is: string, v: unknown) => add((r) => value(r, c) !== v),
          in: (c: string, v: unknown[]) => add((r) => v.includes(value(r, c))),
          lt: (_c: string, v: string) => add((r) => us(r.completed_at) < us(v)),
          gte: (_c: string, v: string) => add((r) => us(r.completed_at) >= us(v)),
          or: (e: string) => {
            if (e === COMPLETENESS_OR) return add((r) => r.completion_status === "completed" || r.success_status === "passed");
            const m = /^completed_at\.lt\."([^"]+)",and\(completed_at\.eq\."([^"]+)",id\.lt\."([^"]+)"\)$/.exec(e);
            if (!m) throw new Error(`an or the fake does not know: ${e}`);
            return add((r) => us(r.completed_at) < us(m[1]) || (us(r.completed_at) === us(m[2]) && r.id < m[3]));
          },
          then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
            const hit = rows.filter((r) => tests.every((t) => t(r)));
            if (patch) {
              hit.forEach((r) => Object.assign(r, patch));
              writes.push({ patch, hit: hit.map((r) => r.id) });
              return Promise.resolve({ data: null, error: null }).then(res, rej);
            }
            hit.sort((x, y) => (us(x.completed_at) === us(y.completed_at) ? (x.id < y.id ? 1 : -1) : us(x.completed_at) < us(y.completed_at) ? 1 : -1));
            const page = hit.slice(0, limit);
            reads.push(page.map((r) => r.id));
            return Promise.resolve({ data: page.map((r) => ({ id: r.id, completed_at: r.completed_at })), error: null }).then(res, rej);
          },
        };
        return b;
      };
      return { client: { from } as never, reads, writes };
    };
    /** Hours after the SCORM bound, whatever its value: the cases below hold for the placeholder and for the real one. */
    const after = (hours: number, us3 = "") => new Date(Date.parse(SCORM_LATCH_FROM) + hours * 3_600_000).toISOString().replace("Z", `${us3}Z`);
    const LATE = () => new Date(Date.parse(SCORM_LATCH_FROM) + 20 * 3_600_000);
    const sweepAt = async (rows: A[], kinds: Record<string, Kind>, now: () => Date, opts = BIG as { pageSize?: number; maxFires?: number; maxScanned?: number }) => {
      const t = table(rows);
      const rec = recordingDeps(kinds, (id) => {
        rows.find((r) => r.id === id)!.completion_webhook_at = "sent";
        return true;
      });
      const { value: res, lines } = await captureWarn(() => sweepHeldWebhooks(t.client, { ...rec.deps, now }, opts));
      return { ...t, ...rec, res, lines };
    };
    const allOfficial = (rows: A[]) => Object.fromEntries(rows.map((r) => [r.id, OFFICIAL(1)]));

    {
      const rows = ["cmi5", "xapi", "scorm12"].map((manifest_type, i) => at(after(3 - i), { id: manifest_type, manifest_type }));
      const w = await sweepAt(rows, allOfficial(rows), LATE);
      eq("completed after the bound: a cmi5, an xAPI and a scorm12 row each fire, newest first", w.res.fired, ["cmi5", "xapi", "scorm12"]);
    }
    {
      // The paste-window rows: their message went inline, unlatched, and the completion sweep stamped them.
      const window = ["2026-11-05T00:00:00.000Z", "2026-12-20T08:00:00.000Z"].map((iso, i) => at(iso, { id: `s${i}`, manifest_type: "scorm12" }));
      const edge = at(new Date(Date.parse(SCORM_LATCH_FROM) - 1).toISOString(), { id: "edge", manifest_type: "scorm12" });
      const own = at("2026-12-20T07:00:00.000Z", { id: "x1" });
      const rows = [...window, edge, own];
      const w = await sweepAt(rows, allOfficial(rows), LATE);
      eq("F1: a stamped scorm12 row completed before SCORM_LATCH_FROM is never classified, fired or marked, up to its last millisecond; the cmi5 row beside it fires",
        [w.classified, w.res.fired, rows.map((r) => r.webhook_skip_reason)], [["x1"], ["x1"], [null, null, null, null]]);
      const first = at(SCORM_LATCH_FROM, { id: "first", manifest_type: "scorm12" });
      eq("F1: one completed at the bound itself is held", (await sweepAt([first], allOfficial([first]), LATE)).res.fired, ["first"]);
    }
    {
      // With the placeholder no scorm12 row may ever be swept, whatever the day.
      const rows = ["2026-11-06T00:00:00.000Z", "2027-05-01T00:00:00.000Z", "2099-01-01T00:00:00.000Z"].map((iso, i) => at(iso, { id: `s${i}`, manifest_type: "scorm12" }));
      const w = await sweepAt(rows, allOfficial(rows), () => new Date("2099-06-01T00:00:00.000Z"));
      eq("the PLACEHOLDER sweeps no scorm12 row at all (this line goes when the real value is set)", [w.res.scanned, w.fires.length], [0, 0]);
    }
    {
      const base = "2026-12-20T08:00:00.000Z";
      const rows = [
        at(base, { id: "ok" }),
        at(base, { id: "pre", webhook_skip_reason: "pre_0107" }),
        at(base, { id: "not", webhook_skip_reason: "not_official" }),
        at(base, { id: "out", webhook_skip_reason: "out_of_scope" }),
        at(base, { id: "sent", completion_webhook_at: base }),
        at(base, { id: "unstamped", side_effects_at: null }),
        at(base, { id: "preview", context_kind: "preview" }),
        at(base, { id: "abandoned", status: "abandoned" }),
        at(base, { id: "open", completion_status: "incomplete" }),
        at("2026-11-04T23:59:59.999Z", { id: "old" }),
      ];
      const w = await sweepAt(rows, allOfficial(rows), LATE);
      eq("a marked, sent, unstamped, preview (0107's backfill stamped those), abandoned, incomplete or too old row is not selected", w.classified, ["ok"]);
      eq("…no row's marker changed", rows.map((r) => r.webhook_skip_reason).filter(Boolean), ["pre_0107", "not_official", "out_of_scope"]);
    }
    {
      // The two reads as one newest-first page: neither type hides the other, and the cursor loses and repeats nothing.
      const rows = [
        at(after(9), { id: "c1" }), at(after(8), { id: "s1", manifest_type: "scorm12" }), at(after(7), { id: "s2", manifest_type: "scorm12" }),
        at(after(6), { id: "c2", manifest_type: "xapi" }), at(after(5, "400"), { id: "a9" }), at(after(5, "456"), { id: "a1", manifest_type: "scorm12" }),
        at(after(4), { id: "t2", manifest_type: "scorm12" }), at(after(4), { id: "t1" }), at(after(4), { id: "t3" }), at(after(1), { id: "s9", manifest_type: "scorm12" }),
      ];
      const order = ["c1", "s1", "s2", "c2", "a1", "a9", "t3", "t2", "t1", "s9"];
      for (const pageSize of [1, 2, 3, 10]) {
        const fresh = rows.map((r) => ({ ...r }));
        const w = await sweepAt(fresh, Object.fromEntries(rows.map((r) => [r.id, null])), LATE, { pageSize, maxFires: 100, maxScanned: 100 });
        eq(`{pageSize ${pageSize}}: one order over both reads, microseconds and equal instants included, each row once`, w.classified, order);
      }
      const page = await heldWebhookPage(table(rows).client, { olderThanIso: after(20), pageSize: 3 });
      eq("a page is cut to its size", page.rows.map((r) => r.id), order.slice(0, 3));
    }
    {
      const base = (h: number) => `2026-12-20T0${h}:00:00.000Z`;
      const rows = [at(base(9), { id: "n1", manifest_type: "cmi5" }), at(base(8), { id: "h1" }), at(base(7), { id: "z1" }), at(base(6), { id: "i1" }), at(base(5), { id: "e1" }), at(base(4), { id: "o1" })];
      const w = await sweepAt(rows, { n1: NOT_OFFICIAL, h1: null, z1: OFFICIAL(null), i1: NO_NUMBER, e1: "throw", o1: OFFICIAL(3) }, LATE);
      eq("a definite not official is marked, once, by its id", w.writes, [{ patch: { webhook_skip_reason: "not_official" }, hit: ["n1"] }]);
      eq("…no answer, no number, or a throw leaves no marker", rows.map((r) => r.webhook_skip_reason), ["not_official", null, null, null, null, null]);
      eq("…each of them is skipped, and the official row fires with the writer's number", [w.res.skipped, w.fires], [["n1", "h1", "z1", "i1", "e1"], [["o1", 3]]]);
      const again = await sweepAt(rows, { n1: OFFICIAL(1), h1: OFFICIAL(1) }, LATE);
      eq("the next run: the marked row is gone for good, the unanswered ones are retried", [again.classified, again.res.fired], [["h1", "z1", "i1", "e1"], ["h1"]]);
    }
    {
      // Between the page and the marker another caller sends the message, or marks the row.
      for (const [name, over] of [["latched", { completion_webhook_at: "sent" }], ["marked", { webhook_skip_reason: "out_of_scope" }]] as const) {
        const r = at("2026-12-20T08:00:00.000Z", { id: "r1" });
        const t = table([r]);
        await captureWarn(() => sweepHeldWebhooks(t.client, { classify: async () => { Object.assign(r, over); return { official: false, attemptNumber: 2 }; }, fire: async () => true, now: LATE }, BIG));
        eq(`a row ${name} meanwhile is left as it is`, [t.writes.map((x) => x.hit), r.webhook_skip_reason], [[[]], name === "marked" ? "out_of_scope" : null]);
      }
    }
    {
      const failing = fakeClient((q) => (isMarkerWrite(q) ? { error: { code: "57014", message: "canceling statement due to statement timeout" } } : { data: [{ id: "n1", completed_at: "2026-12-20T08:00:00.000Z" }] }));
      const { deps } = recordingDeps({ n1: NOT_OFFICIAL });
      const { value: res, lines } = await captureWarn(() => sweepHeldWebhooks(failing.client, deps, BIG));
      eq("the marker write failing: the row is skipped, the run goes on, one line with the id and the code", [res.skipped, res.error, lines[0]], [["n1"], undefined, "[integrations] not_official marker failed: n1 57014"]);
    }
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
