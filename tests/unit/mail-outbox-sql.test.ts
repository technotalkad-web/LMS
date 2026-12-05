/**
 * Static checks over migration 0118 (supabase/migrations/0118_mail_outbox.sql,
 * the tenant mail waiting list) and its before-check
 * (ops/0118-before-checks.sql). No database: the rehearsal
 * (scripts/migration-rehearsal, the 0118-* scenarios) runs the files; this
 * reads their text.
 *
 *   - the event check of public.mail_outbox lists no credential event
 *     (password_reset, magic_link, account_creation, account_invite) and is
 *     exactly the twelve events of the waiting list, in the file's order;
 *     the eleven that are not journey_completion are tenant events of the
 *     app today;
 *   - every privilege on the table and on each function the file creates is
 *     revoked, then granted literally: the file's grant and revoke
 *     statements are exactly those, in that order;
 *   - no security definer, no grant delete, no grant all, no default
 *     privileges; each function runs with its caller's rights and an empty
 *     search_path;
 *   - the unique index on (organization_id, dedupe_key) has no where, so an
 *     insert through the Data API can skip a duplicate;
 *   - each of the claim's two sweeps is one statement that selects its rows
 *     for update skip locked, updates only those still in the status it
 *     read, and writes its log rows joined to the rows the update returned;
 *   - the before-check's two marker lines are there, once each, and its rows
 *     are named Q1 to Q13 in order; the rows that can read REFUSES are the
 *     facts the migration's section 0 refuses on;
 *   - ops/RUNBOOK.md gives the 30-day delete of the migration's header word
 *     for word, and no other delete or truncate of the table, and names the
 *     reverse and the six fixed log lines it explains.
 *
 * Each check is a function that lists what is wrong; it runs on the files
 * as they are (nothing wrong) and on planted copies made in memory (each
 * planted fault is found).
 *
 * Run:  npx tsx tests/unit/mail-outbox-sql.test.ts   (or npm run test:unit)
 */
import fs from "node:fs";
import path from "node:path";
import { QUEUE_EVENTS, TENANT_EVENTS } from "../../lib/notifications/routing";
import { CLAIM_FAILED_EVENT, FINISH_FAILED_EVENT, QUEUE_CAPPED_EVENT, QUEUE_UNWRITABLE_EVENT, RETRY_UNWRITTEN_EVENT } from "../../lib/notifications/outbox";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};

const root = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const MIGRATION = "supabase/migrations/0118_mail_outbox.sql";
const BEFORE_CHECK = "ops/0118-before-checks.sql";
const RUNBOOK = "ops/RUNBOOK.md";

/**
 * The events the waiting list admits: the code's QUEUE_EVENTS and
 * journey_completion, in the file's order (journey_completion after
 * path_completion).
 */
const WAITING_LIST_EVENTS: string[] = QUEUE_EVENTS.flatMap((e) => (e === "path_completion" ? [e, "journey_completion"] : [e]));
const CREDENTIAL_EVENTS = ["password_reset", "magic_link", "account_creation", "account_invite"];

/** The SQL as code: comments dropped and string literals kept, in one left-to-right pass. */
const code = (sql: string) => sql.replace(/--[^\n]*|'(?:[^']|'')*'/g, (t) => (t[0] === "'" ? t : ""));
const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The statement that starts at `from` in `text`: up to and including the
 * first `;` outside parentheses and string literals.
 */
function statementAt(text: string, from: number): string {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      i = end < 0 ? text.length : end;
    } else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === ";" && depth === 0) return text.slice(from, i + 1);
  }
  return text.slice(from);
}

/** The create table statement of public.mail_outbox, as code. */
const createTable = (sql: string) => {
  const c = code(sql);
  const at = c.search(/create table if not exists public\.mail_outbox\s*\(/i);
  return at < 0 ? "" : statementAt(c, at);
};

/* ---------------- the event check ---------------- */
function eventFindings(sql: string): string[] {
  const m = /constraint\s+mail_outbox_event_type_check\s+check\s*\(\s*event_type\s+in\s*\(([^)]*)\)\s*\)/i.exec(createTable(sql));
  if (!m) return ["the create table statement has no mail_outbox_event_type_check on event_type"];
  const listed = [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
  const out: string[] = [];
  for (const e of CREDENTIAL_EVENTS) if (listed.includes(e)) out.push(`the event check lists the credential event ${e}`);
  if (JSON.stringify(listed) !== JSON.stringify(WAITING_LIST_EVENTS)) out.push(`the event check lists ${listed.join(", ")}`);
  return out;
}

/* ---------------- revoked, then granted literally ---------------- */
/** Each function the file creates, as public.name(argument types). */
function createdFunctions(sql: string): string[] {
  return [...code(sql).matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)\s*\(([^)]*)\)/gi)].map((m) => {
    const types = m[2]
      .split(",")
      .map((a) => a.trim().replace(/\s+default\s+[\s\S]*$/i, "").split(/\s+/).slice(1).join(" "))
      .filter(Boolean)
      .join(", ");
    return `public.${m[1]}(${types})`.toLowerCase();
  });
}

/** What the file's grant and revoke statements must be, from what it creates. */
function wantedPrivilegeStatements(sql: string): string[] {
  const out = [
    "revoke all on public.mail_outbox from public, anon, authenticated, service_role;",
    "grant select, insert, update on public.mail_outbox to service_role;",
  ];
  for (const f of createdFunctions(sql)) {
    out.push(`revoke all on function ${f} from public, anon, authenticated;`);
    out.push(`grant execute on function ${f} to service_role;`);
  }
  return out;
}

function privilegeFindings(sql: string): string[] {
  const c = code(sql);
  const got = [...c.matchAll(/^[ \t]*(?:grant|revoke)\b[^;]*;/gim)].map((m) => squash(m[0]));
  const want = wantedPrivilegeStatements(sql);
  const out: string[] = [];
  if (createdFunctions(sql).length !== 3) out.push(`the file creates ${createdFunctions(sql).length} functions, not 3`);
  if (JSON.stringify(got) !== JSON.stringify(want)) out.push(`the grant and revoke statements read: ${got.join(" | ")}`);
  return out;
}

/* ---------------- no wider rights ---------------- */
function rightsFindings(sql: string): string[] {
  const raw = sql.toLowerCase();
  const c = code(sql).toLowerCase();
  const out: string[] = [];
  for (const t of ["security definer", "grant delete", "grant all", "alter default privileges"]) {
    if (raw.includes(t)) out.push(`the file holds "${t}"`);
  }
  const fns = createdFunctions(sql).length;
  const invoker = (c.match(/\bsecurity\s+invoker\b/g) ?? []).length;
  const searchPath = (c.match(/\bset\s+search_path\s*=\s*''/g) ?? []).length;
  if (invoker !== fns) out.push(`${invoker} "security invoker" for ${fns} functions`);
  if (searchPath !== fns) out.push(`${searchPath} "set search_path = ''" for ${fns} functions`);
  return out;
}

/* ---------------- the key's unique index ---------------- */
function indexFindings(sql: string): string[] {
  const c = code(sql);
  const starts = [...c.matchAll(/create\s+unique\s+index\s+if\s+not\s+exists\s+mail_outbox_dedupe_idx\b/gi)];
  if (starts.length !== 1) return [`${starts.length} statements create mail_outbox_dedupe_idx`];
  const stmt = squash(statementAt(c, starts[0].index ?? 0));
  const out: string[] = [];
  if (!stmt.includes("on public.mail_outbox (organization_id, dedupe_key)")) out.push(`the key's index reads: ${stmt}`);
  if (/\bwhere\b/.test(stmt)) out.push("the key's index is partial (it has a where)");
  return out;
}

/* ---------------- the claim's two sweeps ---------------- */
/** The body of public.mail_outbox_claim, as code. */
const claimBody = (sql: string) => {
  const c = code(sql);
  const at = c.search(/create\s+or\s+replace\s+function\s+public\.mail_outbox_claim\s*\(/i);
  if (at < 0) return "";
  const open = c.indexOf("$$", at);
  const close = open < 0 ? -1 : c.indexOf("$$", open + 2);
  return open < 0 || close < 0 ? "" : c.slice(open + 2, close);
};

function sweepFindings(sql: string): string[] {
  const body = claimBody(sql);
  if (!body) return ["no body for public.mail_outbox_claim"];
  const statements = [...body.matchAll(/\bwith\s+picked\s+as\s*\(/gi)].map((m) => statementAt(body, m.index ?? 0));
  const out: string[] = [];
  const sweeps: Array<[string, string]> = [["unconfirmed", "sending"], ["expired", "pending"]];
  for (const [ends, from] of sweeps) {
    const found = statements.filter((s) => new RegExp(`\\bset\\s+status\\s*=\\s*'${ends}'`, "i").test(s));
    if (found.length !== 1) {
      out.push(`${found.length} statements of the claim end rows ${ends}`);
      continue;
    }
    const s = found[0];
    const picked = statementAt(s, s.indexOf("(") + 1);
    const tag = `the sweep to ${ends}`;
    if (!/\bfor\s+update\s+skip\s+locked\b/i.test(picked)) out.push(`${tag}: its rows are not selected for update skip locked`);
    if (!new RegExp(`\\bo\\.status\\s*=\\s*'${from}'`, "i").test(picked)) out.push(`${tag}: it does not select rows that are ${from}`);
    const update = /\bupdate\s+public\.mail_outbox\s+m\b[\s\S]*?\breturning\b/i.exec(s)?.[0] ?? "";
    if (!update) out.push(`${tag}: no update of public.mail_outbox in the statement`);
    else if (!new RegExp(`\\bwhere\\b[\\s\\S]*\\bm\\.status\\s*=\\s*'${from}'`, "i").test(update)) {
      out.push(`${tag}: the update does not re-check that the row is still ${from}`);
    }
    if (!/\binsert\s+into\s+public\.notification_log\b[\s\S]*?\bjoin\s+ended\s+e\s+on\s+e\.id\s*=/i.test(s)) {
      out.push(`${tag}: its log rows are not joined to the rows the update returned`);
    }
    if (!/\bfrom\s+ended\s*;$/i.test(s.trim())) out.push(`${tag}: the statement does not end on the rows the update returned`);
  }
  return out;
}

/* ---------------- the before-check ---------------- */
const BEGIN = "-- before-check select: begin";
const END = "-- before-check select: end";

/** The Q ids of section 0's refusals in the migration. */
const sectionZeroRefusals = (sql: string) => {
  const c = code(sql);
  const at = c.search(/^do \$\$/m);
  const block = at < 0 ? "" : c.slice(at, c.indexOf("$$;", at));
  return [...new Set([...block.matchAll(/v_refused\s*:=\s*v_refused\s*\|\|\s*(?:format\(\s*)?'(Q\d+)\s/g)].map((m) => m[1]))].sort();
};

function beforeCheckFindings(check: string, sql: string): string[] {
  const out: string[] = [];
  const lines = check.split("\n");
  for (const marker of [BEGIN, END]) {
    const n = lines.filter((l) => l === marker).length;
    if (n !== 1) out.push(`the marker line "${marker}" is there ${n} times`);
  }
  const b = lines.indexOf(BEGIN);
  const e = lines.indexOf(END);
  if (b < 0 || e < b) return out.length ? out : ["the markers are out of order"];
  const select = lines.slice(b + 1, e).join("\n");
  const rows = [...select.matchAll(/select\s+(\d+)(?:\s+as\s+o)?\s*,\s*'(Q\d+)'/gi)].map((m) => [Number(m[1]), m[2]] as const);
  const ids = rows.map(([, id]) => id);
  const want = Array.from({ length: 13 }, (_, i) => `Q${i + 1}`);
  if (JSON.stringify(ids) !== JSON.stringify(want)) out.push(`the rows are named ${ids.join(", ")}`);
  const misordered = rows.filter(([n, id]) => `Q${n}` !== id).map(([, id]) => id);
  if (misordered.length) out.push(`rows out of their place: ${misordered.join(", ")}`);
  // the rows that can read REFUSES, from each row's own part of the select
  const parts = select.split(/\n\s*union all\s*\n/i);
  const refusing = parts
    .filter((p) => p.includes("'REFUSES'"))
    .map((p) => /'(Q\d+)'/.exec(p)?.[1] ?? "?")
    .sort();
  const refused = sectionZeroRefusals(sql);
  if (JSON.stringify(refusing) !== JSON.stringify(refused)) {
    out.push(`the before-check can refuse on ${refusing.join(", ")}; section 0 refuses on ${refused.join(", ")}`);
  }
  return out;
}

/**
 * The runbook's part for the waiting list: the one delete of the migration's
 * header (the 30-day statement) given word for word, no other delete and no
 * truncate of the table, and the reverse and the six fixed log lines named
 * (completion_mail_not_queued is written as text: a route file exports only
 * its handlers).
 */
function runbookFindings(runbook: string, sql: string): string[] {
  const out: string[] = [];
  const at = /^begin;[ \t]*$/m.exec(sql);
  const header = at ? sql.slice(0, at.index) : "";
  const given = [...header.matchAll(/^--\s+(delete from public\.mail_outbox\b[^\n]*;)[ \t]*$/gm)].map((m) => m[1]);
  if (given.length !== 1) return [`the migration's header gives ${given.length} deletes on mail_outbox`];
  const deletes = [...runbook.matchAll(/delete\s+from\s+public\.mail_outbox\b[^;]*;/gi)].map((m) => m[0]);
  if (deletes.length !== 1) out.push(`the runbook gives ${deletes.length} deletes on mail_outbox`);
  else if (deletes[0] !== given[0]) out.push("the runbook's statement differs from the migration's");
  if (/truncate\s+(table\s+)?(only\s+)?public\.mail_outbox\b/i.test(runbook)) out.push("the runbook truncates mail_outbox");
  for (const name of [
    "ops/0118-reverse.sql",
    QUEUE_CAPPED_EVENT,
    RETRY_UNWRITTEN_EVENT,
    QUEUE_UNWRITABLE_EVENT,
    CLAIM_FAILED_EVENT,
    FINISH_FAILED_EVENT,
    "completion_mail_not_queued",
  ]) {
    if (!runbook.includes(name)) out.push(`the runbook does not name ${name}`);
  }
  return out;
}

/* ---------------- the files as they are ---------------- */
const mig = read(MIGRATION);
const before = read(BEFORE_CHECK);
const runbook = read(RUNBOOK);

console.log(`${MIGRATION}: the event check`);
eq("no credential event, and exactly the twelve events of the waiting list", eventFindings(mig), []);
eq("…the code's QUEUE_EVENTS are eleven, and twelve with journey_completion", [QUEUE_EVENTS.length, WAITING_LIST_EVENTS.length, WAITING_LIST_EVENTS.includes("journey_completion")], [11, 12, true]);
eq("the eleven that are not journey_completion are tenant events of the app today",
  WAITING_LIST_EVENTS.filter((e) => e !== "journey_completion" && !(TENANT_EVENTS as readonly string[]).includes(e)), []);
eq("…and no credential event is outside the app's tenant events (the four are real events)",
  CREDENTIAL_EVENTS.filter((e) => !(TENANT_EVENTS as readonly string[]).includes(e)), []);

console.log(`\n${MIGRATION}: every privilege revoked, then granted literally`);
eq("the three functions it creates", createdFunctions(mig),
  ["public.mail_outbox_claim(integer, uuid)", "public.mail_outbox_finish(jsonb, uuid, integer)", "public.mail_outbox_summary(uuid, uuid)"]);
eq("the grant and revoke statements are exactly the revoke and the grant of each object, in order", privilegeFindings(mig), []);

console.log(`\n${MIGRATION}: no wider rights`);
eq("no security definer, grant delete, grant all or default privileges; each function security invoker with an empty search_path", rightsFindings(mig), []);

console.log(`\n${MIGRATION}: the key's unique index`);
eq("one unique index on (organization_id, dedupe_key), with no where", indexFindings(mig), []);

console.log(`\n${MIGRATION}: the claim's two sweeps`);
eq("each is one statement: for update skip locked, the status re-checked, the log rows joined to the update's rows", sweepFindings(mig), []);

console.log(`\n${BEFORE_CHECK}: markers and rows`);
eq("the markers once each, the rows Q1 to Q13 in order, and its REFUSES rows are section 0's refusals", beforeCheckFindings(before, mig), []);
eq("…section 0 refuses on Q1 to Q11", sectionZeroRefusals(mig), Array.from({ length: 11 }, (_, i) => `Q${i + 1}`).sort());

console.log(`\n${RUNBOOK}: the waiting list's part`);
eq("the 30-day delete of the migration's header word for word and no other; the reverse and the six fixed log lines named", runbookFindings(runbook, mig), []);
eq("…the five fixed log lines of outbox.ts are mail_queue_capped, mail_outbox_retry_unwritten, mail_queue_unwritable, mail_outbox_claim_failed and mail_outbox_finish_failed",
  [QUEUE_CAPPED_EVENT, RETRY_UNWRITTEN_EVENT, QUEUE_UNWRITABLE_EVENT, CLAIM_FAILED_EVENT, FINISH_FAILED_EVENT],
  ["mail_queue_capped", "mail_outbox_retry_unwritten", "mail_queue_unwritable", "mail_outbox_claim_failed", "mail_outbox_finish_failed"]);

/* ---------------- planted copies ---------------- */
/** A copy of `text` with `from` replaced by `to` once; the test fails if `from` is not there. */
const plant = (text: string, from: string | RegExp, to: string) => {
  const found = typeof from === "string" ? text.includes(from) : from.test(text);
  eq(`(the planted text ${String(from).replace(/\n/g, "\\n").slice(0, 60)} is in the file)`, found, true);
  return text.replace(from, to);
};
const nonEmpty = (n: string, findings: string[]) => eq(n, findings.length > 0, true);

console.log("\nplanted faults are found");
nonEmpty("a credential event added to the event check",
  eventFindings(plant(mig, "'custom_broadcast')),", "'custom_broadcast', 'password_reset')),")));
nonEmpty("journey_completion left out of the event check",
  eventFindings(plant(mig, "'asset_completion', 'path_completion', 'journey_completion',", "'asset_completion', 'path_completion',")));
nonEmpty("the table's revoke without service_role",
  privilegeFindings(plant(mig, "revoke all on public.mail_outbox from public, anon, authenticated, service_role;", "revoke all on public.mail_outbox from public, anon, authenticated;")));
nonEmpty("delete granted on the table",
  privilegeFindings(plant(mig, "grant select, insert, update on public.mail_outbox to service_role;", "grant select, insert, update, delete on public.mail_outbox to service_role;")));
nonEmpty("a function's revoke left out",
  privilegeFindings(plant(mig, "revoke all on function public.mail_outbox_summary(uuid, uuid) from public, anon, authenticated;\n", "")));
nonEmpty("a grant before its revoke",
  privilegeFindings(plant(mig,
    "revoke all on function public.mail_outbox_claim(integer, uuid) from public, anon, authenticated;\ngrant execute on function public.mail_outbox_claim(integer, uuid) to service_role;",
    "grant execute on function public.mail_outbox_claim(integer, uuid) to service_role;\nrevoke all on function public.mail_outbox_claim(integer, uuid) from public, anon, authenticated;")));
nonEmpty("a function made security definer",
  rightsFindings(plant(mig, "security invoker", "security definer")));
nonEmpty("grant all added",
  rightsFindings(plant(mig, "grant select, insert, update on public.mail_outbox to service_role;", "grant all on public.mail_outbox to service_role;")));
nonEmpty("the key's index made partial",
  indexFindings(plant(mig, "on public.mail_outbox (organization_id, dedupe_key);", "on public.mail_outbox (organization_id, dedupe_key) where dedupe_key is not null;")));
nonEmpty("the first sweep without skip locked",
  sweepFindings(plant(mig, "     for update skip locked\n  ),\n  facts as (", "     for update\n  ),\n  facts as (")));
nonEmpty("the first sweep's update without its status re-check",
  sweepFindings(plant(mig, "     where m.id = f.id and m.status = 'sending'", "     where m.id = f.id")));
nonEmpty("the second sweep's update without its status re-check",
  sweepFindings(plant(mig, "      from picked p\n     where m.id = p.id and m.status = 'pending'", "      from picked p\n     where m.id = p.id")));
nonEmpty("the second sweep's log rows not joined to the update's rows",
  sweepFindings(plant(mig, "      from picked p join ended e on e.id = p.id", "      from picked p")));
nonEmpty("the second sweep split in two statements",
  sweepFindings(plant(mig, "    returning m.id\n  ),\n  logged as (\n    insert into public.notification_log\n      (organization_id, event_type, channel, to_user_id, to_address, subject, status, error, context)\n    select p.organization_id",
    "    returning m.id\n  )\n  select 1;\n  with logged as (\n    insert into public.notification_log\n      (organization_id, event_type, channel, to_user_id, to_address, subject, status, error, context)\n    select p.organization_id")));
nonEmpty("a before-check marker left out",
  beforeCheckFindings(plant(before, `${END}`, "-- end"), mig));
nonEmpty("the before-check's row Q13 left out",
  beforeCheckFindings(plant(before, /\n  union all\n  select 13, 'Q13'[\s\S]*?'info'\n/, "\n"), mig));
nonEmpty("a before-check row renamed",
  beforeCheckFindings(plant(before, "select 12, 'Q12'", "select 12, 'Q14'"), mig));
nonEmpty("a refusing before-check row that section 0 does not refuse on",
  beforeCheckFindings(before, plant(mig, "v_refused := v_refused || 'Q5 public.reminder_state", "v_refused := v_refused || 'X5 public.reminder_state")));
const RUNBOOK_DELETE = "delete from public.mail_outbox where status in ('sent', 'failed', 'unconfirmed', 'expired', 'cancelled') and finished_at < now() - interval '30 days';";
nonEmpty("the runbook's delete with 3 days for 30",
  runbookFindings(plant(runbook, RUNBOOK_DELETE, RUNBOOK_DELETE.replace("'30 days'", "'3 days'")), mig));
nonEmpty("the runbook's delete without its status list",
  runbookFindings(plant(runbook, RUNBOOK_DELETE, "delete from public.mail_outbox where finished_at < now() - interval '30 days';"), mig));
nonEmpty("the runbook's delete left out",
  runbookFindings(plant(runbook, RUNBOOK_DELETE, ""), mig));
nonEmpty("a second delete on the table in the runbook",
  runbookFindings(`${runbook}\n\`\`\`sql\ndelete from public.mail_outbox where status = 'sent';\n\`\`\`\n`, mig));
nonEmpty("a truncate of the table in the runbook",
  runbookFindings(`${runbook}\ntruncate table public.mail_outbox;\n`, mig));
nonEmpty("the runbook without mail_outbox_retry_unwritten",
  runbookFindings(runbook.split(RETRY_UNWRITTEN_EVENT).join("mail_outbox_retry"), mig));
nonEmpty("the runbook without completion_mail_not_queued",
  runbookFindings(runbook.split("completion_mail_not_queued").join("completion_mail"), mig));
nonEmpty("the migration's header delete changed, the runbook not",
  runbookFindings(runbook, plant(mig, "and finished_at < now() - interval '30 days';", "and finished_at < now() - interval '31 days';")));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
