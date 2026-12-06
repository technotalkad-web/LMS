#!/usr/bin/env node
// =============================================================================
// scripts/staging-cron-post.mjs: one scheduled call made by hand on staging
// (ADR 0029, "Gates": gate G1 (b), and with ADR 0032 gate G4).
// Also ADR 0037 decision request 5: one --once POST of each refresh route.
// =============================================================================
//
// RUN BY HAND, STAGING ONLY. .github/workflows/cron.yml posts only to
// production, with production's secret, so nothing in it can be run against
// staging. This script repeats a POST to one cron route of the staging app
// and stops at the first of: an answer with nothing left, a call that sent
// nothing more, or a 4-minute limit.
//
// It refuses every address but the staging Worker (my-lms.mentora.workers.dev),
// over https, with no port, path or query (ADR 0037: Cloud Run staging is
// retired). The production Worker is refused by name as well.
//
// Output: the route, each call's HTTP status and wall time (from the request
// to the end of its answer), and the answer's top-level numbers and booleans
// (the mail routes, mail-drain included, print only these). For the two
// refresh routes it also prints the top-level key names, the counts and
// stop word of completion_sweep_drain, the list lengths of webhook_sweep
// (never the ids in them), and the number of refresh entries and of those
// carrying an error; a refresh answer that is not JSON prints only whether it
// holds "1102". Never the address, the secret, an id or a message.
//
// SETTINGS (environment only; the script reads no file):
//   STAGING_BASE_URL      the staging app's address
//   STAGING_CRON_SECRET   the staging app's cron secret
//
// USAGE:
//   node scripts/staging-cron-post.mjs <reminders | journey-nudges | mail-drain | gamification-refresh | refresh-report-views> [--once]
//   node scripts/staging-cron-post.mjs mail-drain --once
// mail-drain and the two refresh routes run only with --once: one request,
// never repeated (ADR 0037 section 5 and decision request 5). The refresh
// routes' request has a 150 s limit; mail-drain's has no limit of its own.
// A once-only route named without --once is refused before any setting is
// read or any call is made.
//
// EXIT: 0 the last answer was ok; 1 an answer was not ok; 2 refused (not
// staging, a setting or the route missing, or a once-only route without
// --once); 3 the call itself failed, or a refresh route gave no answer
// within 150 s.
// =============================================================================

import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROUTES = new Set(["reminders", "journey-nudges", "mail-drain", "gamification-refresh", "refresh-report-views"]);
/** The routes refused without --once: one request each, never repeated. */
export const ONCE_ONLY = new Set(["gamification-refresh", "refresh-report-views", "mail-drain"]);
/** The refresh routes: their 150 s limit, their extra printed parts and their not-JSON line. */
export const REFRESH_ROUTES = new Set(["gamification-refresh", "refresh-report-views"]);
const CALL_LIMIT_MS = 150_000;
const DRAIN_STOPS = new Set(["done", "busy", "time", "limit", "stalled", "error", "absent"]); // the DrainStop type, lib/ops/completion-sweep.ts:98
const WORKER_HOST = "my-lms.mentora.workers.dev";
const PRODUCTION_HOST = "my-lms-prod.mentora.workers.dev";
const LIMIT_MS = 4 * 60_000;
const PAUSE_MS = 2_000;

function refuse(msg) {
  console.error(`refused: ${msg}`);
  process.exit(2);
}

/** True only for https://<a staging app host>, with nothing after the host. */
export function isStagingAppUrl(raw) {
  let u;
  try {
    u = new URL(String(raw ?? ""));
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.port !== "" || u.username || u.password) return false;
  if (u.pathname !== "/" || u.search || u.hash) return false;
  if (u.hostname === PRODUCTION_HOST) return false;
  return u.hostname === WORKER_HOST;
}

const isNumber = (v) => typeof v === "number" && Number.isFinite(v);
const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * What a refresh answer adds to its line (ADR 0037 F2): key names, counts and
 * one stop word. Never an id, a view name, a list member or a message.
 */
function refreshParts(body) {
  const parts = [`keys=${Object.keys(body).filter((k) => /^[A-Za-z0-9_]{1,40}$/.test(k)).join(",")}`];
  const drain = body.completion_sweep_drain;
  if (isPlainObject(drain)) {
    for (const k of ["calls", "candidates", "handled", "failed", "stalled", "ms"]) {
      if (isNumber(drain[k])) parts.push(`drain.${k}=${drain[k]}`);
    }
    if (typeof drain.stopped === "string" && DRAIN_STOPS.has(drain.stopped)) parts.push(`drain.stopped=${drain.stopped}`);
  }
  const sweep = body.webhook_sweep;
  if (isPlainObject(sweep)) {
    if (isNumber(sweep.scanned)) parts.push(`webhook_sweep.scanned=${sweep.scanned}`);
    for (const k of ["fired", "skipped", "unfired"]) {
      if (Array.isArray(sweep[k])) parts.push(`webhook_sweep.${k}=${sweep[k].length}`);
    }
    parts.push(`webhook_sweep.error=${typeof sweep.error === "string" && sweep.error !== ""}`);
  }
  // gamification-refresh answers its entries as `views`; refresh-report-views
  // spreads its jsonb array into the answer, at the keys "0", "1", …
  const entries = [];
  if (Array.isArray(body.views)) entries.push(...body.views);
  else for (let i = 0; Object.prototype.hasOwnProperty.call(body, String(i)); i++) entries.push(body[String(i)]);
  const objects = entries.filter(isPlainObject);
  const errors = objects.filter((e) => e.error !== null && e.error !== undefined).length;
  parts.push(`entries=${objects.length} entry_errors=${errors}`);
  return parts;
}

/** The answer's numbers and booleans, in one line; for a refresh route also refreshParts. */
export function printable(body, route) {
  if (!isPlainObject(body)) return "(no answer body)";
  const parts = Object.entries(body)
    .filter(([, v]) => isNumber(v) || typeof v === "boolean")
    .map(([k, v]) => `${k}=${v}`);
  if (REFRESH_ROUTES.has(route)) parts.push(...refreshParts(body));
  return parts.join(" ");
}

/** A refresh answer that is not JSON: only whether it holds Cloudflare's 1102. */
export function notJsonLine(text) {
  return `(answer not JSON) cloudflare_1102=${/1102/.test(text)}`;
}

/** Why this route is refused as asked, or null: a once-only route named without --once. No setting is read. */
export function onceRefusal(route, once) {
  return ONCE_ONLY.has(route) && !once ? `${route} runs only with --once` : null;
}

async function main() {
  const route = process.argv[2];
  const once = process.argv.includes("--once");
  if (!route || !ROUTES.has(route)) refuse(`name one route: ${[...ROUTES].join(" or ")}`);
  const onlyOnce = onceRefusal(route, once);
  if (onlyOnce) refuse(onlyOnce);
  const base = (process.env.STAGING_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const secret = process.env.STAGING_CRON_SECRET ?? "";
  if (!base) refuse("STAGING_BASE_URL is not set");
  if (!secret) refuse("STAGING_CRON_SECRET is not set");
  if (!isStagingAppUrl(`${base}/`)) refuse("STAGING_BASE_URL is not a staging app address");

  const started = Date.now();
  let calls = 0;
  for (;;) {
    calls++;
    const t0 = Date.now();
    let res;
    let text;
    try {
      const init = { method: "POST", headers: { "x-cron-secret": secret } };
      if (REFRESH_ROUTES.has(route)) init.signal = AbortSignal.timeout(CALL_LIMIT_MS);
      res = await fetch(`${base}/api/cron/${route}`, init);
      text = await res.text();
    } catch (e) {
      const name = e && typeof e === "object" ? e.name : "";
      if (REFRESH_ROUTES.has(route) && (name === "TimeoutError" || name === "AbortError")) {
        console.error(`call ${calls}: no answer within 150 s wall_ms=${Date.now() - t0}`);
      } else {
        console.error(`call ${calls}: the request failed before an answer`);
      }
      process.exit(3);
    }
    const wallMs = Date.now() - t0;
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    console.log(`${route} call ${calls}: HTTP ${res.status} wall_ms=${wallMs} ${body === null && REFRESH_ROUTES.has(route) ? notJsonLine(text) : printable(body, route)}`);
    if (res.status === 401 || res.status === 403) refuse("the secret was not accepted");
    const ok = res.ok && body?.ok !== false;
    if (!ok) process.exit(1);
    if (once) break;
    // Nothing left, an unknown count, or a call that sent nothing more (a
    // daily limit, an organisation not ready): the next call would do the same.
    const left = typeof body?.left === "number" ? body.left : null;
    const sent = typeof body?.sent === "number" ? body.sent : 0;
    if (left === null || left === 0 || sent === 0) break;
    if (Date.now() - started + PAUSE_MS > LIMIT_MS) {
      console.log(`stopped after 4 minutes; left=${left}`);
      break;
    }
    await new Promise((r) => setTimeout(r, PAUSE_MS));
  }
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invoked === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    console.error("the script failed");
    process.exit(3);
  });
}
