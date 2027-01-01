/**
 * A small in-memory world behind a stubbed fetch, shared by the unit tests
 * of ADR 0029's run and alert (tenant-smtp-state, tenant-smtp-alert,
 * tenant-daily-limit, mail-budget). Not a test file: the runner reads only
 * *.test.ts.
 *
 * It answers what lib/notifications/send.ts and smtp-state.ts ask for:
 * notification_settings, organizations, the function tenant_mail_status,
 * notification_templates, the send-smtp function, notification_log inserts,
 * tenant_smtp_state (read, upsert, conditional update), the members and
 * profiles an alert reads, and platform_email_log for the alert's platform
 * mail. Every request is recorded. Fixtures use reserved .stub names only.
 *
 * The two cron routes run here too (mail-budget.test.ts): any other table a
 * test puts in `world.tables` is answered from those rows (filters, order,
 * offset and a page cap of 1000 rows, as the server has), and a function in
 * `world.rpc` answers its call. A table that is in neither still throws.
 *
 * As the server would (ADR 0029, the note of 2026-11-22): every filter of a
 * read, a count and a conditional update is honoured (eq, neq, is, lt, lte,
 * gt, gte, in, or and and, and array literals), and eq compares the exact
 * text, as a value read and passed back is; a row gets its time when it is
 * written, from Date.now(); notification_log and platform_email_log keep
 * their rows, and counts and tenant_mail_status's sent_24h are counted from
 * them (`sent24h` adds the mail sent before the test); an insert-or-ignore
 * that finds its row answers no row; one chosen write can fail on its own
 * (`failWrite`), beside the switches that fail every state write or log
 * insert; and every database call is answered
 * from the rows as they are when it arrives and handed back after a wait
 * (`readDelayMs`, else one turn of the event loop), so that runs started
 * together interleave.
 *
 * The waiting list of migration 0118 (`outbox`): "missing" by default, as a
 * database without 0118 answers (the table PGRST205, its three functions
 * PGRST202), so every case that does not turn it on runs the code's path for
 * a database without the list. "present": `outboxRows` holds the rows; an
 * insert skips a key already there (ignore-duplicates on the organisation
 * and the key), applies the table's checks and asks back the columns of its
 * select; mail_outbox_claim, mail_outbox_finish and mail_outbox_summary
 * answer by the file's rules: the claim's two sweeps (each ended row with
 * one failed log row in `log`), the organisation named or the one with the
 * oldest waiting row not on hold, up to p_limit rows claimed for 5 minutes;
 * the finish changes only rows still sending, writes its log rows into
 * `log`, frees a cancelled row's key and applies the hold after the
 * outcomes, capped at 60 minutes. The reminder state the file writes for a
 * reminder row, and a completion notice's stamp, are left out here: the
 * rehearsal holds them. `outboxFails` fails one chosen insert or call.
 */

export type Row = Record<string, unknown>;
export type Req = { method: string; path: string; table: string; query: URLSearchParams; body: unknown; prefer: string; accept: string; signal: boolean };

export const SUPABASE = "http://stub.supabase.test";
export const ORG = "0a000000-0000-4000-8000-0000000000a1";
export const OTHER_ORG = "0a000000-0000-4000-8000-0000000000b1";

export type SmtpAnswer = { ok: true } | { ok: false; error: string } | "hang";

export type World = {
  settings: Row | null | "fail";
  org: Row | null | "fail";
  /** More organisations, read as the server would beside `org`. */
  otherOrgs: Row[];
  /** tenant_mail_status: computed from the state row and sent24h; "missing" (no 0114), "fail" (another error), "empty" (no row). */
  status: "computed" | "missing" | "fail" | "empty";
  sent24h: number;
  /** The organisation's tenant_smtp_state row, or null. Writes change it. */
  state: Row | null;
  /** Other organisations' state rows (for the alert's oldest-due read). */
  otherStates: Row[];
  stateTable: "ok" | "missing" | "fail";
  stateWriteFails: boolean;
  logFails: boolean;
  templateFails: boolean;
  /** The answer of send-smtp for each call, by recipient address; the default is { ok: true }. */
  smtp: (to: string, n: number) => SmtpAnswer;
  members: Array<{ organization_id: string; user_id: string; role: string; status: string; line_manager_id?: string | null }>;
  membersFail: boolean;
  profiles: Record<string, string>;
  profilesFail: boolean;
  platformLog: Row[];
  /** Any other table's rows, by name: read, updated and inserted into as the server would. */
  tables: Record<string, Row[]>;
  /** A database function's answer, by name (without "rpc/"), from its body. */
  rpc: Record<string, (body: Row | null) => unknown>;
  /** Called with each request as it is recorded (a test's clock, for one). */
  onRequest: ((r: Req) => void) | null;
  /** Tables of world.tables whose writes the server refuses. */
  writeFails: string[];
  /** The ops_heartbeats row a failed cron run reads before it writes (the carry), or none. */
  heartbeat: Row | null;
  /** Each other organisation's 24-hour count, for tenant_mail_status of every organisation (the others' default to 0). */
  otherSent: Record<string, number>;
  /** notification_settings of every organisation, for a read with no organisation filter; null: the one row of `settings`, for ORG. */
  allSettings: Row[] | null;
  /** Tables that answer as not on this database (PGRST205). */
  missingTables: string[];
  /** A database without 0107: a read of course_attempts that names context_kind answers a missing column (42703). */
  noContexts: boolean;
  /** notification_log's rows: every insert lands here with its time. */
  log: Row[];
  /** A database call's answer is handed back after this many milliseconds; 0: after one turn of the event loop. */
  readDelayMs: number;
  /** A write (an insert, an upsert or an update) for which this answers true fails: one chosen write, such as the state write that flips. */
  failWrite: ((r: Req) => boolean) | null;
  /** The waiting list: "missing" (no 0118, the default) or "present". */
  outbox: "missing" | "present";
  /** mail_outbox's rows, while the list is present. */
  outboxRows: Row[];
  /** An insert or a call of the waiting list for which this answers true (or a message) fails (a server error, not "missing"). */
  outboxFails: ((what: "insert" | "claim" | "finish" | "summary", r: Req) => boolean | string) | null;
};

/** The server answers at most this many rows, whatever a read asks (lib/db/chunked.ts). */
export const SERVER_ROW_CAP = 1000;

export const statusColumns = (state: Row | null) => ({
  state: state?.state ?? null,
  state_changed_at: state?.state_changed_at ?? null,
  last_success_at: state?.last_success_at ?? null,
  last_failure_at: state?.last_failure_at ?? null,
  last_error_code: state?.last_error_code ?? null,
  failed_recipients: (state?.failed_recipients as string[] | undefined) ?? [],
  last_alert_at: state?.last_alert_at ?? null,
  alert_due_at: state?.alert_due_at ?? null,
  daily_limit: state?.daily_limit ?? null,
});

export const SMTP_SETTINGS: Row = {
  smtp_host: "smtp.tenant.stub", smtp_port: 465, smtp_secure: true, smtp_user: "mailer", smtp_password: "stub-tenant-password",
  from_email: "noreply@tenant.stub", from_name: "Tenant", reply_to: null, email_paused: false, event_paused: {},
  logo_url: null, brand_color: null, footer_text: null,
};

export let world: World;
export let requests: Req[] = [];
let smtpCalls = 0;

export function freshWorld(over: Partial<World> = {}): World {
  requests = [];
  smtpCalls = 0;
  world = {
    settings: { ...SMTP_SETTINGS },
    org: { id: ORG, name: "Tenant A", slug: "tenant-a", deleted_at: null },
    otherOrgs: [],
    status: "computed",
    sent24h: 0,
    state: null,
    otherStates: [],
    stateTable: "ok",
    stateWriteFails: false,
    logFails: false,
    templateFails: false,
    smtp: () => ({ ok: true }),
    members: [],
    membersFail: false,
    profiles: {},
    profilesFail: false,
    platformLog: [],
    tables: {},
    rpc: {},
    onRequest: null,
    writeFails: [],
    heartbeat: null,
    otherSent: {},
    allSettings: null,
    missingTables: [],
    noContexts: false,
    log: [],
    readDelayMs: 0,
    failWrite: null,
    outbox: "missing",
    outboxRows: [],
    outboxFails: null,
    ...over,
  };
  lastStamp = 0;
  nextId = 1;
  nextRowId = 1;
  return world;
}

let lastStamp = 0;
let nextId = 1;
/** A row's time when it is written: the clock's, and never earlier than the world's last one. */
export function stamp(): string {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp).toISOString();
}
const newId = (prefix: string) => `${prefix}-${String(nextId++).padStart(6, "0")}`;
let nextRowId = 1;
/** A waiting-list row's id: a uuid, as the finish checks. */
const newRowId = () => `0c000000-0000-4000-8000-${String(nextRowId++).padStart(12, "0")}`;
/** One turn of the event loop, or the world's wait: an answer is handed back after other runs have gone on. */
const pause = () => new Promise<void>((res) => (world.readDelayMs > 0 ? setTimeout(res, world.readDelayMs) : setImmediate(res)));

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "", quoted = false;
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && ch === "(") depth++;
    if (!quoted && ch === ")") depth--;
    if (!quoted && ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
const unquote = (v: string) => (v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v);
const asTime = (v: unknown) => (typeof v === "string" ? Date.parse(v) : NaN);

/** The text a value is compared as: an array as its literal ("{a,b}"), anything else as itself. */
const asText = (val: unknown) => (Array.isArray(val) ? `{${val.join(",")}}` : String(val));
/** An order between two values: by time when both read as times, else by their text. */
function cmp(val: unknown, want: string): number {
  if (Number.isFinite(asTime(val)) && Number.isFinite(asTime(want))) return asTime(val) - asTime(want);
  const a = asText(val);
  return a < want ? -1 : a > want ? 1 : 0;
}
function evalOp(val: unknown, opv: string): boolean {
  if (opv === "is.null") return val === null || val === undefined;
  if (opv === "not.is.null") return !(val === null || val === undefined);
  // The exact text: a time passed back as it was read matches, a reformatted one does not.
  if (opv.startsWith("eq.")) return val !== null && val !== undefined && asText(val) === unquote(opv.slice(3));
  if (opv.startsWith("neq.")) return val !== null && val !== undefined && asText(val) !== unquote(opv.slice(4));
  const ord = /^(lt|lte|gt|gte)\.(.*)$/.exec(opv);
  if (ord) {
    if (val === null || val === undefined) return false;
    const c = cmp(val, unquote(ord[2]));
    return ord[1] === "lt" ? c < 0 : ord[1] === "lte" ? c <= 0 : ord[1] === "gt" ? c > 0 : c >= 0;
  }
  if (opv.startsWith("in.(")) return opv.slice(4, -1).split(",").map(unquote).includes(asText(val));
  throw new Error(`stub: operator not understood: ${opv}`);
}
/** One condition of an or/and list: "col.op.value", or a nested "and(...)" or "or(...)". */
function evalCond(r: Row, c: string): boolean {
  if (c.startsWith("and(")) return splitTop(c.slice(4, -1)).every((x) => evalCond(r, x));
  if (c.startsWith("or(")) return splitTop(c.slice(3, -1)).some((x) => evalCond(r, x));
  const i = c.indexOf(".");
  return evalOp(r[c.slice(0, i)], c.slice(i + 1));
}
export function matches(r: Row, q: URLSearchParams): boolean {
  for (const [k, v] of q) {
    if (["select", "order", "limit", "offset", "on_conflict", "columns"].includes(k)) continue;
    if (k === "or") { if (!splitTop(v.slice(1, -1)).some((c) => evalCond(r, c))) return false; continue; }
    if (k === "and") { if (!splitTop(v.slice(1, -1)).every((c) => evalCond(r, c))) return false; continue; }
    if (!evalOp(r[k], v)) return false;
  }
  return true;
}
const project = (r: Row, select: string) => {
  if (!select || select === "*") return r;
  const out: Row = {};
  for (const k of select.split(",").map((x) => x.trim())) out[k] = r[k];
  return out;
};

const MISSING_TABLE = { code: "PGRST205", message: "Could not find the table 'public.tenant_smtp_state' in the schema cache" };

/** A filter on an embedded table ("course_versions.course_id") is the embed's own; the tests' rows already hold only what it lets through. */
function ownFilters(q: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of q) if (!k.includes(".")) out.append(k, v);
  return out;
}

/** The order a read asks for ("a.asc,b.desc"), on the row's own columns. */
function ordered(rows: Row[], order: string | null): Row[] {
  if (!order) return rows;
  const keys = order.split(",").map((o) => { const [col, dir] = o.split("."); return { col, desc: dir === "desc" }; });
  return [...rows].sort((a, b) => {
    for (const { col, desc } of keys) {
      const x = String(a[col] ?? ""), y = String(b[col] ?? "");
      if (x !== y) return (x < y ? -1 : 1) * (desc ? -1 : 1);
    }
    return 0;
  });
}

/** Any table a test put in world.tables, answered as the server would. */
function genericTable(table: string, method: string, q: URLSearchParams, body: unknown, prefer: string, accept: string): Response {
  const rows = world.tables[table];
  if (method !== "GET" && world.writeFails.includes(table)) return json({ code: "XX000", message: "stub write failure" }, 500);
  const select = q.get("select") ?? "";
  const whole = select.includes("(") || select.includes("*");
  const shape = (r: Row) => (whole ? r : project(r, select));
  if (method === "GET") {
    const hit = ordered(rows.filter((r) => matches(r, ownFilters(q))), q.get("order"));
    const offset = Number(q.get("offset") ?? 0);
    const limit = Math.min(q.has("limit") ? Number(q.get("limit")) : hit.length, SERVER_ROW_CAP);
    const out = hit.slice(offset, offset + limit).map(shape);
    return accept.includes("vnd.pgrst.object") ? json(out[0] ?? null) : json(out);
  }
  if (method === "PATCH") {
    const hit = rows.filter((r) => matches(r, ownFilters(q)));
    for (const r of hit) Object.assign(r, body as Row);
    return /return=representation/.test(prefer) ? json(hit.map(shape)) : new Response(null, { status: 204 });
  }
  if (method === "POST") {
    const added = (Array.isArray(body) ? body : [body]) as Row[];
    rows.push(...added.map((r) => ({ ...r })));
    return /return=representation/.test(prefer) ? json(added.map(shape), 201) : new Response(null, { status: 201 });
  }
  throw new Error(`stub: ${method} ${table}`);
}

function stateRows(): Row[] {
  return [...(world.state ? [world.state] : []), ...world.otherStates];
}

function stateTable(method: string, q: URLSearchParams, body: unknown, prefer: string, accept: string): Response {
  if (world.stateTable === "missing") return json(MISSING_TABLE, 404);
  if (world.stateTable === "fail" && method === "GET") return json({ code: "XX000", message: "stub read failure" }, 500);
  if (method !== "GET" && (world.stateWriteFails || world.stateTable === "fail")) return json({ code: "XX000", message: "stub write failure" }, 500);
  const select = q.get("select") ?? "";
  if (method === "GET") {
    let rows = stateRows().filter((r) => matches(r, q));
    const order = q.get("order");
    if (order === "alert_due_at.asc") rows = rows.sort((a, b) => asTime(a.alert_due_at) - asTime(b.alert_due_at));
    const limit = q.has("limit") ? Number(q.get("limit")) : rows.length;
    const out = rows.slice(0, limit).map((r) => project(r, select));
    return accept.includes("vnd.pgrst.object") ? json(out[0] ?? null) : json(out);
  }
  if (method === "POST") {
    const rec = body as Row;
    const ignore = /resolution=ignore-duplicates/.test(prefer);
    const existing = stateRows().find((r) => r.organization_id === rec.organization_id);
    let written: Row | null = null;
    if (existing) {
      if (!ignore) { Object.assign(existing, rec); written = existing; }
    } else {
      written = { state: null, state_changed_at: stamp(), last_success_at: null, last_failure_at: null, last_error_code: null, failed_recipients: [], last_alert_at: null, alert_due_at: null, daily_limit: null, ...rec };
      if (rec.organization_id === ORG) world.state = written;
      else world.otherStates.push(written);
    }
    if (/return=representation/.test(prefer)) return json(written ? [project(written, select)] : [], 201);
    return new Response(null, { status: 201 });
  }
  if (method === "PATCH") {
    const hit = stateRows().filter((r) => matches(r, q));
    for (const r of hit) Object.assign(r, body as Row);
    if (/return=representation/.test(prefer)) return json(hit.map((r) => project(r, select)));
    return new Response(null, { status: 204 });
  }
  throw new Error(`stub: ${method} tenant_smtp_state`);
}

/**
 * Each database call is answered from the rows as they are when it arrives,
 * and the answer is handed back after the world's wait: so other runs'
 * calls arrive in between, as they do against a server.
 */
export const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const answer = await serve(input, init);
  if (url.pathname.startsWith("/rest/v1/")) await pause();
  return answer;
};

const serve = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const h = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const raw = typeof init?.body === "string" ? init.body : "";
  let body: unknown = null;
  if (raw) { try { body = JSON.parse(raw); } catch { body = raw; } }
  const p = url.pathname;
  const table = p.replace("/rest/v1/", "");
  const q = url.searchParams;
  const prefer = h.get("prefer") ?? "";
  const accept = h.get("accept") ?? "";
  const req: Req = { method, path: p, table, query: q, body, prefer, accept, signal: Boolean(init?.signal) };
  requests.push(req);
  world.onRequest?.(req);
  const select = q.get("select") ?? "";

  if (p === "/functions/v1/send-smtp") {
    const answer = world.smtp(String((body as Row).to), smtpCalls++);
    if (answer === "hang") {
      return new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    }
    return json(answer);
  }
  if (world.noContexts && table === "course_attempts" && url.search.includes("context_kind")) return json({ code: "42703", message: "column course_attempts.context_kind does not exist" }, 400);
  if (world.missingTables.includes(table)) return json({ code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` }, 404);
  if (method !== "GET" && method !== "HEAD" && !table.startsWith("rpc/") && world.failWrite?.(req)) return json({ code: "XX000", message: "stub write failure" }, 500);
  if (table === "notification_settings") {
    if (world.settings === "fail") return json({ code: "XX000", message: "stub read failure" }, 500);
    if (!q.has("organization_id")) {
      // Every organisation's settings (the health check and the console).
      const all = world.allSettings ?? (world.settings ? [{ organization_id: ORG, ...world.settings }] : []);
      return json(all.map((r) => project(r, select)));
    }
    return json(world.settings ? [world.settings] : []);
  }
  if (table === "organizations") {
    if (world.org === "fail") return json({ code: "XX000", message: "stub read failure" }, 500);
    const rows = [...(world.org ? [world.org] : []), ...world.otherOrgs].filter((o) => matches(o, q)).map((o) => project(o, select));
    return accept.includes("vnd.pgrst.object") ? json(rows[0] ?? null) : json(rows);
  }
  if (table === "rpc/tenant_mail_status") {
    if (world.status === "missing") return json({ code: "PGRST202", message: "Could not find the function public.tenant_mail_status(p_org) in the schema cache" }, 404);
    if (world.status === "fail") return json({ code: "57014", message: "canceling statement due to statement timeout" }, 500);
    if (world.status === "empty") return json([]);
    const orgId = (body as Row | null)?.p_org;
    // The organisation's sent mail of 24 hours: what was sent before the test, and its sent rows here.
    const dayAgo = Date.now() - 24 * 3_600_000;
    const sentHere = (id: unknown) => world.log.filter((r) => r.organization_id === id && r.status === "sent" && asTime(r.sent_at) >= dayAgo).length;
    if (orgId === null || orgId === undefined) {
      // Every organisation that is not deleted, one row each.
      const orgs = [...(world.org && world.org !== "fail" ? [world.org] : []), ...world.otherOrgs].filter((o) => o.deleted_at === null || o.deleted_at === undefined);
      return json(
        orgs.map((o) => {
          const id = String(o.id);
          const state = id === ORG ? world.state : world.otherStates.find((r) => r.organization_id === id) ?? null;
          return { organization_id: id, ...statusColumns(state), sent_24h: (id === ORG ? world.sent24h : world.otherSent[id] ?? 0) + sentHere(id) };
        })
      );
    }
    const state = orgId === ORG ? world.state : world.otherStates.find((r) => r.organization_id === orgId) ?? null;
    return json([{ organization_id: orgId, ...statusColumns(state), sent_24h: world.sent24h + sentHere(orgId) }]);
  }
  if (table === "notification_templates") {
    if (world.templateFails) return json({ code: "XX000", message: "stub read failure" }, 500);
    return json([]);
  }
  if (table === "notification_log") {
    if (world.logFails) return json({ code: "XX000", message: "stub write failure" }, 500);
    if (method === "GET") return json(ordered(world.log.filter((r) => matches(r, q)), q.get("order")).slice(0, q.has("limit") ? Number(q.get("limit")) : undefined).map((r) => project(r, select)));
    if (method === "HEAD") return new Response(null, { status: 200, headers: { "content-range": `*/${world.log.filter((r) => matches(r, q)).length}` } });
    const added = (Array.isArray(body) ? (body as Row[]) : [body as Row]).map((r) => ({ id: newId("log"), sent_at: stamp(), ...r }));
    world.log.push(...added);
    return /return=representation/.test(prefer) ? json(added.map((r) => project(r, select)), 201) : new Response(null, { status: 201 });
  }
  if (table === "tenant_smtp_state") return stateTable(method, q, body, prefer, accept);
  if (table === "mail_outbox" || OUTBOX_FUNCTIONS.includes(table)) return outboxCall(req);
  if (table === "organization_members") {
    if (world.membersFail) return json({ code: "XX000", message: "stub read failure" }, 500);
    let rows = world.members.filter((r) => matches(r as Row, q)).sort((a, b) => a.user_id.localeCompare(b.user_id));
    const offset = Number(q.get("offset") ?? 0);
    const limit = Math.min(q.has("limit") ? Number(q.get("limit")) : rows.length, SERVER_ROW_CAP);
    rows = rows.slice(offset, offset + limit);
    return json(rows.map((r) => project(r as Row, select)));
  }
  if (table === "profiles") {
    if (world.profilesFail) return json({ code: "XX000", message: "stub read failure" }, 500);
    const ids = (q.get("id") ?? "").replace(/^in\.\(/, "").replace(/\)$/, "").split(",").filter(Boolean);
    return json(ids.filter((id) => world.profiles[id]).map((id) => ({ id, email: world.profiles[id] })));
  }
  if (table === "platform_email_log") {
    if (method === "POST") {
      const added = (Array.isArray(body) ? (body as Row[]) : [body as Row]).map((r) => ({ id: newId("pel"), sent_at: stamp(), ...r }));
      world.platformLog.push(...added);
      return /return=representation/.test(prefer) ? json(added.map((r) => project(r, select)), 201) : new Response(null, { status: 201 });
    }
    if (method === "HEAD") return new Response(null, { status: 200, headers: { "content-range": `*/${world.platformLog.filter((r) => matches(r, q)).length}` } });
    return json(ordered(world.platformLog.filter((r) => matches(r, q)), q.get("order")).slice(0, q.has("limit") ? Number(q.get("limit")) : undefined).map((r) => project(r, select)));
  }
  if (table === "ops_heartbeats") {
    // A failed cron run reads its own row once (world.heartbeat, or none), then writes.
    if (method === "GET") return accept.includes("vnd.pgrst.object") ? json(world.heartbeat) : json(world.heartbeat ? [world.heartbeat] : []);
    return new Response(null, { status: 201 });
  }
  if (table.startsWith("rpc/") && world.rpc[table.slice(4)]) return json(world.rpc[table.slice(4)](body as Row | null));
  if (p.startsWith("/rest/v1/") && Object.prototype.hasOwnProperty.call(world.tables, table)) return genericTable(table, method, q, body, prefer, accept);
  throw new Error(`stub: unexpected ${method} ${p}`);
};

/* ---------------- the waiting list (migration 0118) ---------------- */

const OUTBOX_FUNCTIONS = ["rpc/mail_outbox_claim", "rpc/mail_outbox_finish", "rpc/mail_outbox_summary"];
/** The table's event check: the twelve events of the waiting list. */
const OUTBOX_EVENTS = [
  "asset_assignment", "asset_unassignment", "asset_update", "path_assignment", "path_unassignment",
  "asset_completion", "path_completion", "journey_completion", "asset_reminder", "journey_nudge", "journey_escalation", "custom_broadcast",
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCK_MS = 5 * 60_000;
const LIFE_MS = 24 * 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const held = (r: Row, now: number) => r.not_before !== null && r.not_before !== undefined && asTime(r.not_before) > now;
const byAge = (a: Row, b: Row) => (asTime(a.created_at) - asTime(b.created_at)) || String(a.id).localeCompare(String(b.id));

/** One failed log row for a row the claim ends, from its values as read. */
function sweptLog(r: Row, error: string): void {
  const p = (r.payload ?? {}) as Row;
  const log = (p.log ?? {}) as Row;
  world.log.push({ id: newId("log"), sent_at: stamp(), organization_id: r.organization_id, event_type: r.event_type, channel: "email", to_user_id: r.to_user_id, to_address: r.to_address, subject: log.subject ?? null, status: "failed", error, context: log.context ?? null });
}

function outboxCall(req: Req): Response {
  const fn = req.table === "mail_outbox" ? "insert" : (req.table.slice("rpc/mail_outbox_".length) as "claim" | "finish" | "summary");
  if (world.outbox === "missing") {
    return req.table === "mail_outbox"
      ? json({ code: "PGRST205", message: "Could not find the table 'public.mail_outbox' in the schema cache" }, 404)
      : json({ code: "PGRST202", message: `Could not find the function public.${req.table.slice(4)} in the schema cache` }, 404);
  }
  const failed = world.outboxFails?.(fn, req);
  if (failed) return json({ code: "XX000", message: typeof failed === "string" ? failed : "stub waiting-list failure" }, 500);
  const now = Date.now();
  const body = (req.body ?? {}) as Row;
  if (fn === "insert") {
    if (req.method !== "POST") throw new Error(`stub: ${req.method} mail_outbox`);
    const rows = (Array.isArray(req.body) ? req.body : [req.body]) as Row[];
    for (const r of rows) {
      const ctx = ((r.payload as Row | null)?.context ?? null) as Row | null;
      if (!OUTBOX_EVENTS.includes(String(r.event_type))) return json({ code: "23514", message: "new row violates check constraint \"mail_outbox_event_type_check\"" }, 400);
      if (ctx && ("password" in ctx || "otp_code" in ctx)) return json({ code: "23514", message: "new row violates check constraint \"mail_outbox_no_credential\"" }, 400);
      if (!r.to_address || !r.payload) return json({ code: "23514", message: "new row violates check constraint \"mail_outbox_live_has_address\"" }, 400);
    }
    const ignore = /resolution=ignore-duplicates/.test(req.prefer);
    const added: Row[] = [];
    for (const r of rows) {
      const taken = r.dedupe_key !== null && r.dedupe_key !== undefined &&
        [...world.outboxRows, ...added].some((o) => o.organization_id === r.organization_id && o.dedupe_key === r.dedupe_key);
      if (taken) {
        if (ignore) continue;
        return json({ code: "23505", message: "duplicate key value violates unique constraint \"mail_outbox_dedupe_idx\"" }, 409);
      }
      const created = stamp();
      added.push({ id: newRowId(), status: "pending", error_code: null, created_at: created, expires_at: iso(asTime(created) + LIFE_MS), locked_until: null, not_before: null, finished_at: null, batch_id: null, dedupe_key: null, ...r });
    }
    world.outboxRows.push(...added);
    const select = req.query.get("select") ?? "";
    return /return=representation/.test(req.prefer) ? json(added.map((r) => project(r, select)), 201) : new Response(null, { status: 201 });
  }
  if (fn === "claim") {
    const limit = body.p_limit;
    if (typeof limit !== "number" || limit < 1 || limit > 8) return json({ code: "22023", message: "mail_outbox_claim: p_limit must be 1 to 8" }, 400);
    const pOrg = (body.p_org ?? null) as string | null;
    let unconfirmed = 0, expired = 0;
    for (const r of world.outboxRows.filter((o) => o.status === "sending" && asTime(o.locked_until) < now).sort((a, b) => asTime(a.locked_until) - asTime(b.locked_until)).slice(0, 200)) {
      sweptLog(r, "queue_unconfirmed");
      Object.assign(r, { status: "unconfirmed", error_code: "queue_unconfirmed", finished_at: stamp(), locked_until: null, to_address: null, payload: null });
      unconfirmed++;
    }
    for (const r of world.outboxRows.filter((o) => o.status === "pending" && asTime(o.expires_at) < now).sort((a, b) => asTime(a.expires_at) - asTime(b.expires_at)).slice(0, 200)) {
      sweptLog(r, "queue_expired");
      Object.assign(r, { status: "expired", error_code: "queue_expired", finished_at: stamp(), locked_until: null, to_address: null, payload: null, dedupe_key: null });
      expired++;
    }
    const live = (o: Row) => o.status === "pending" && asTime(o.expires_at) >= now;
    const org = pOrg ?? (world.outboxRows.filter((o) => live(o) && !held(o, now)).sort(byAge)[0]?.organization_id as string | undefined) ?? null;
    const claimed = org === null ? [] : world.outboxRows.filter((o) => o.organization_id === org && live(o) && (pOrg !== null || !held(o, now))).sort(byAge).slice(0, limit);
    for (const r of claimed) Object.assign(r, { status: "sending", locked_until: iso(now + LOCK_MS) });
    const pending = world.outboxRows.filter(live);
    return json({
      org,
      rows: claimed.map((r) => ({ id: r.id, event_type: r.event_type, to_user_id: r.to_user_id, to_address: r.to_address, payload: r.payload, dedupe_key: r.dedupe_key, batch_id: r.batch_id, created_at: r.created_at })),
      workable: pending.filter((o) => !held(o, now)).length,
      on_hold: pending.filter((o) => held(o, now)).length,
      swept: { unconfirmed, expired },
    });
  }
  if (fn === "finish") {
    const results = body.p_results;
    if (!Array.isArray(results)) return json({ code: "22023", message: "mail_outbox_finish: p_results must be an array" }, 400);
    for (const [n, e] of (results as unknown[]).entries()) {
      const item = e as Row | null;
      const log = item?.log;
      const bad = !item || typeof item !== "object" || !UUID.test(String(item.id ?? "")) ||
        !["sent", "failed", "unconfirmed", "cancelled", "retry"].includes(String(item.outcome ?? "")) ||
        (log !== undefined && log !== null && (typeof log !== "object" || Array.isArray(log) || !["sent", "failed"].includes(String((log as Row).status ?? ""))));
      if (bad) return json({ code: "22023", message: `mail_outbox_finish: entry ${n + 1} is not { id, outcome, error_code?, log? }` }, 400);
    }
    let finished = 0, retried = 0, skipped = 0;
    for (const item of results as Row[]) {
      const r = world.outboxRows.find((o) => o.id === item.id && o.status === "sending");
      if (!r) { skipped++; continue; }
      if (item.outcome === "retry") { Object.assign(r, { status: "pending", locked_until: null }); retried++; continue; }
      const log = item.log as Row | null | undefined;
      if (log && typeof log === "object") {
        world.log.push({ id: newId("log"), sent_at: stamp(), organization_id: r.organization_id, event_type: r.event_type, channel: "email", to_user_id: r.to_user_id, to_address: r.to_address, subject: log.subject ?? null, status: log.status, error: log.error ?? null, context: log.context ?? null });
      }
      Object.assign(r, { status: item.outcome, finished_at: stamp(), error_code: item.error_code ?? null, locked_until: null, to_address: null, payload: null, ...(item.outcome === "cancelled" ? { dedupe_key: null } : {}) });
      finished++;
    }
    if (body.p_hold_org) {
      const minutes = Math.min(Math.max(Number(body.p_hold_minutes ?? 1) || 1, 1), 60);
      for (const r of world.outboxRows) if (r.organization_id === body.p_hold_org && r.status === "pending") r.not_before = iso(now + minutes * 60_000);
    }
    return json({ finished, retried, skipped });
  }
  // summary
  const pOrg = (body.p_org ?? null) as string | null;
  const pBatch = (body.p_batch ?? null) as string | null;
  if (pBatch !== null && pOrg === null) return json([]);
  const dayAgo = now - LIFE_MS;
  const summarise = (orgId: string, rows: Row[], whole: boolean) => {
    const recent = (r: Row) => whole || asTime(r.finished_at) >= dayAgo;
    const pend = rows.filter((r) => r.status === "pending");
    const holds = pend.filter((r) => held(r, now)).map((r) => asTime(r.not_before));
    const count = (st: string) => rows.filter((r) => r.status === st && recent(r)).length;
    const oldest = pend.map((r) => asTime(r.created_at)).sort((a, b) => a - b)[0];
    return {
      organization_id: orgId,
      pending: pend.filter((r) => !held(r, now)).length,
      on_hold: holds.length,
      sending: rows.filter((r) => r.status === "sending").length,
      oldest_pending_at: oldest === undefined ? null : iso(oldest),
      hold_ends_at: holds.length ? iso(Math.max(...holds)) : null,
      sent: count("sent"), failed: count("failed"), unconfirmed: count("unconfirmed"), expired: count("expired"), cancelled: count("cancelled"),
    };
  };
  if (pOrg !== null) {
    return json([summarise(pOrg, world.outboxRows.filter((r) => r.organization_id === pOrg && (pBatch === null || r.batch_id === pBatch)), pBatch !== null)]);
  }
  const orgs = [...new Set(world.outboxRows.map((r) => String(r.organization_id)))].sort();
  return json(orgs.map((o) => summarise(o, world.outboxRows.filter((r) => r.organization_id === o), false))
    .filter((x) => x.pending + x.on_hold + x.sending + x.sent + x.failed + x.unconfirmed + x.expired + x.cancelled > 0));
}

/* ---------------- what was asked ---------------- */

export const sends = () => requests.filter((r) => r.path === "/functions/v1/send-smtp").map((r) => r.body as Row);
export const logInserts = () => requests.filter((r) => r.table === "notification_log" && r.method === "POST");
export const logRows = () => logInserts().flatMap((r) => (Array.isArray(r.body) ? (r.body as Row[]) : [r.body as Row]));
export const statusCalls = () => requests.filter((r) => r.table === "rpc/tenant_mail_status");
export const stateWrites = () => requests.filter((r) => r.table === "tenant_smtp_state" && r.method !== "GET");
export const outboxInserts = () => requests.filter((r) => r.table === "mail_outbox" && r.method === "POST");
export const claims = () => requests.filter((r) => r.table === "rpc/mail_outbox_claim");
export const finishes = () => requests.filter((r) => r.table === "rpc/mail_outbox_finish");
export const outbound = () => requests.length;

export const PLATFORM_ENV: Record<string, string> = {
  PLATFORM_SMTP_HOST: "smtp.platform.stub",
  PLATFORM_SMTP_PORT: "465",
  PLATFORM_SMTP_USER: "platform-mailer",
  PLATFORM_SMTP_PASSWORD: "stub-platform-password",
  PLATFORM_SMTP_FROM: "LMS Platform <mailer-0029>",
  PLATFORM_EMAIL_ALLOW_DOMAINS: "*",
};

let installed: typeof fetch | null = null;
/** Install the stub and the environment the modules read. */
export function installStub(): void {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-service-key-0029";
  delete process.env.SEND_SMTP_FUNCTION_URL;
  delete process.env.TENANT_EMAIL_DEFAULT_DAILY_LIMIT;
  installed = globalThis.fetch;
  globalThis.fetch = stub as typeof fetch;
}
export function removeStub(): void {
  if (installed) globalThis.fetch = installed;
}

/** Capture every console line while fn runs. */
export async function captureLogs<T>(fn: () => Promise<T>): Promise<{ value: T; lines: string[] }> {
  const lines: string[] = [];
  const saved = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  const cap = (...a: unknown[]) => { lines.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")); };
  console.log = cap; console.warn = cap; console.error = cap; console.info = cap;
  try {
    return { value: await fn(), lines };
  } finally {
    Object.assign(console, saved);
  }
}

let pass = 0, fail = 0;
export const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};
export function finish(): void {
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}
