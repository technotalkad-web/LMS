// =============================================================================
// Edge Function: send-smtp
// =============================================================================
//
// WHY THIS EXISTS:
//   The main app runs on Cloudflare Workers, which has no raw TCP sockets,
//   so the existing nodemailer-based SMTP send in lib/notifications/send.ts
//   cannot run there. Per-org SMTP is a real product feature (tenants can
//   bring their own mail server), so we kept it and moved the one piece
//   that needs raw TCP — the actual socket open + SMTP conversation —
//   into this Deno-based Supabase Edge Function.
//
//   The app continues to do everything else: template loading, placeholder
//   substitution, branding rendering, pause checks, and notification_log
//   writes. This function is a dumb "send via these SMTP creds" RPC.
//
// CONTRACT:
//   POST /functions/v1/send-smtp
//   Header: Authorization: Bearer <a current secret key of this project>
//   Body  (application/json):
//     {
//       host: string,            // smtp.example.com
//       port: number,            // 587 (STARTTLS) or 465 (implicit TLS)
//       secure: boolean,         // true = implicit TLS (port 465 style)
//       user?: string,           // optional — omit for unauthenticated relay
//       pass?: string,
//       from: string,            // "Name <addr@…>"  or  "addr@…"
//       to: string,              // single recipient address
//       replyTo?: string,
//       subject: string,
//       html: string,
//       text: string,            // fallback plain-text body
//     }
//   Response (200 always — error info in body):
//     { ok: true }                              on success
//     { ok: false, error: "<message>" }         on failure
//   Response codes other than 200/401/400 indicate infrastructure trouble
//   (function timed out, function not deployed, etc.).
//
// SECURITY:
//   The bearer must be a current secret key of this project. Two injected
//   variables say which those are, and both are read on every request:
//     - SUPABASE_SECRET_KEYS: a JSON object of key name to key. Every key in
//       it is accepted, whatever its name.
//     - SUPABASE_SERVICE_ROLE_KEY: accepted too, whenever it is set.
//   The main app already holds such a key (it's how it talks to the DB as
//   service role), so the same secret is reused — no new key to provision.
//   This function MUST NOT be invokable by anon/authenticated tokens
//   because a logged-in user could otherwise use it to send mail with
//   arbitrary From/To headers (spam / spoofing).
//
//   Every key accepted here already has full database access. If the platform
//   later offers secret keys with narrower rights, such a key would open this
//   function too: look at this rule again then.
//
//   An accepted request writes one log line: the NAME of the key that matched,
//   and types and lengths. Never a key; a name that is not a short lower-case
//   label is written as its position. Refused requests write at most one line
//   per 10 seconds, with a count of the lines held back.
//
// DEPLOY:
//   From the Supabase dashboard (Edge Functions → send-smtp), with this file.
//
//   JWT verification must be OFF, before and after the deploy, because we do
//   our own bearer check below: a secret key is not a JWT, so the platform's
//   check would refuse it.
//
// =============================================================================
// v2 HARDENING (2026-05-23):
//   Real-world testing against Gmail:587 revealed that denomailer 1.6.0's
//   STARTTLS read-loop throws "invalid cmd" on a background task that
//   escapes the request-scope try/catch. The throw kills the worker
//   before it can write a response, so Supabase returns HTTP 503 with no
//   body — opaque to the LMS, which then logs "unknown error" in
//   notification_log. The hardening below converts every failure mode
//   into a clean 200 + {ok:false, error:"..."} so admins always see a
//   useful message in the notification_log audit trail.
//
//   Specifically:
//     1. Top-level addEventListener("unhandledrejection", ...) keeps the
//        worker alive when denomailer throws from a background promise.
//     2. SMTPClient construction is in its own try/catch so a bad host
//        or bad config returns a distinct error from a send failure.
//     3. send() and close() are wrapped in a withTimeout() so a hung
//        socket can't exhaust the function's 60s request budget.
//     4. The Gmail:587 combo is rejected up-front with explicit guidance
//        to use port 465 instead, since that path is currently broken.
// =============================================================================

import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

interface SendPayload {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
}

// Hard cap for the SMTP conversation. The function's overall request
// budget is ~60s; we leave headroom for the response write and the
// connection close. If we hit this, the LMS will see a clean timeout
// error instead of a 503.
const SEND_TIMEOUT_MS = 25_000;
const CLOSE_TIMEOUT_MS = 5_000;

// -----------------------------------------------------------------------------
// v2 hardening: process-level safety nets.
// -----------------------------------------------------------------------------
// denomailer's STARTTLS path on Gmail:587 throws from an internal read-loop
// promise that we can't catch at the request scope. Without these listeners
// the throw terminates the isolate and Supabase returns 503. With them, the
// throw is logged to the function's log stream and the request keeps going
// (or times out cleanly via withTimeout below).
globalThis.addEventListener("unhandledrejection", (e) => {
  // deno-lint-ignore no-explicit-any
  const reason = (e as any).reason;
  console.error(
    "[send-smtp] unhandledrejection (suppressed to keep worker alive):",
    reason instanceof Error ? reason.stack ?? reason.message : reason
  );
  e.preventDefault();
});
globalThis.addEventListener("error", (e) => {
  // deno-lint-ignore no-explicit-any
  const err = (e as any).error;
  console.error(
    "[send-smtp] uncaught error (suppressed to keep worker alive):",
    err instanceof Error ? err.stack ?? err.message : err ?? e.message
  );
  e.preventDefault();
});

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function validatePayload(p: unknown): SendPayload | string {
  if (typeof p !== "object" || p === null) return "Body must be a JSON object.";
  const o = p as Record<string, unknown>;
  const required = ["host", "port", "secure", "from", "to", "subject", "html", "text"];
  for (const k of required) {
    if (o[k] === undefined || o[k] === null) return `Missing required field: ${k}`;
  }
  if (typeof o.host !== "string") return "host must be string";
  if (typeof o.port !== "number") return "port must be number";
  if (typeof o.secure !== "boolean") return "secure must be boolean";
  if (typeof o.from !== "string") return "from must be string";
  if (typeof o.to !== "string") return "to must be string";
  if (typeof o.subject !== "string") return "subject must be string";
  if (typeof o.html !== "string") return "html must be string";
  if (typeof o.text !== "string") return "text must be string";
  if (o.user !== undefined && typeof o.user !== "string") return "user must be string";
  if (o.pass !== undefined && typeof o.pass !== "string") return "pass must be string";
  if (o.replyTo !== undefined && typeof o.replyTo !== "string") return "replyTo must be string";
  return o as unknown as SendPayload;
}

// Race a promise against a hard timeout. The timeout error is thrown
// to the caller so the catch block can return a clean JSON error.
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error(`Timed out after ${ms}ms: ${label}`)),
      ms
    );
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

// -----------------------------------------------------------------------------
// The bearer check.
// -----------------------------------------------------------------------------
// The text between the two markers is evaluated on its own by
// tests/unit/send-smtp-auth.test.ts: no import and no Deno reference inside.
// The handler passes in the raw header and the two raw variables.

// AUTH-BLOCK-START
/** A shorter bearer is never accepted, and a shorter dictionary value is ignored. */
const MIN_KEY_CHARS = 32;
/** At most one "refused" line in this time, per isolate. */
const REFUSED_LINE_EVERY_MS = 10_000;

/**
 * absent: the variable is not set; unreadable: not a JSON object;
 * empty: no usable key in it; ok: at least one usable key.
 */
type DictionaryState = "absent" | "unreadable" | "empty" | "ok";
type NamedKey = { name: string; value: string };
type AuthResult = {
  outcome: "ok" | "refused" | "unconfigured";
  /** The line to log, or null when it is held back. */
  line: string | null;
};

let lastRefusedLineAt: number | null = null;
let refusedLinesHeld = 0;

/** The leading type word of a key, never more of it. */
function keyType(text: string): "none" | "jwt" | "secret" | "publishable" | "other" {
  if (text.length === 0) return "none";
  if (text.startsWith("eyJ")) return "jwt";
  if (text.startsWith("sb_secret_")) return "secret";
  if (text.startsWith("sb_publishable_")) return "publishable";
  return "other";
}

/**
 * A key's name as it may be logged: a short lower-case label. Anything else
 * could be key text, whole or in part, and is replaced by its position.
 */
function printableName(name: string, position: number): string {
  const plain =
    /^[a-z][a-z0-9_-]{0,23}$/.test(name) &&
    !/^(sb_|re_|eyj)/.test(name) &&
    !/^[0-9a-f]{12,}$/.test(name);
  return plain ? name : `name#${position}`;
}

/** Reads the key dictionary. Never throws; what cannot be used is ignored. */
function readDictionary(raw: string | undefined): { state: DictionaryState; keys: NamedKey[] } {
  if (raw === undefined) return { state: "absent", keys: [] };
  if (raw.trim().length === 0) return { state: "empty", keys: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { state: "unreadable", keys: [] };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { state: "unreadable", keys: [] };
  }
  const keys: NamedKey[] = [];
  Object.entries(parsed).forEach(([name, value], i) => {
    if (typeof value !== "string" || value.length < MIN_KEY_CHARS) return;
    keys.push({ name: printableName(name, i + 1), value });
  });
  return { state: keys.length > 0 ? "ok" : "empty", keys };
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** Compares two SHA-256 digests over all 32 bytes, in constant time. */
function sameDigest(a: Uint8Array, b: Uint8Array): boolean {
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * Accepts a bearer that equals a key of the dictionary or the service
 * variable. Every candidate is compared, with no early exit; the first match
 * is reported, so a key that is in both is reported by its dictionary name.
 */
async function checkAuthorization(
  authorization: string | null,
  rawDictionary: string | undefined,
  rawServiceVar: string | undefined,
  nowMs: number
): Promise<AuthResult> {
  const header = authorization ?? "";
  const bearer = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  const serviceVar = rawServiceVar ?? "";
  const dictionary = readDictionary(rawDictionary);

  const slots: Array<{ label: string; digest: Uint8Array }> = [];
  for (const key of dictionary.keys) {
    slots.push({ label: `key:${key.name}`, digest: await sha256(key.value) });
  }
  let serviceVarInDictionary = false;
  if (serviceVar.length > 0) {
    const digest = await sha256(serviceVar);
    for (const slot of slots) {
      if (sameDigest(slot.digest, digest)) serviceVarInDictionary = true;
    }
    slots.push({ label: "service-var", digest });
  }

  const presentedDigest = await sha256(bearer);
  let matched: string | null = null;
  for (const slot of slots) {
    const same = sameDigest(slot.digest, presentedDigest);
    if (same && matched === null) matched = slot.label;
  }

  const serviceVarType = keyType(serviceVar);
  const serviceVarWord =
    serviceVarType === "none" ? "absent" : serviceVarType === "publishable" ? "other" : serviceVarType;
  const tail =
    `dict=${dictionary.state} names=[${dictionary.keys.map((k) => k.name).join(",")}]` +
    ` service_var=${serviceVarWord} in_dict=${serviceVarInDictionary}`;

  if (matched !== null && bearer.length >= MIN_KEY_CHARS) {
    return { outcome: "ok", line: `[send-smtp] auth ok slot=${matched} ${tail}` };
  }

  const outcome = slots.length === 0 ? "unconfigured" : "refused";
  const sinceLast = lastRefusedLineAt === null ? REFUSED_LINE_EVERY_MS : nowMs - lastRefusedLineAt;
  // A clock that stepped back (a negative time) writes the line.
  if (sinceLast >= 0 && sinceLast < REFUSED_LINE_EVERY_MS) {
    refusedLinesHeld++;
    return { outcome, line: null };
  }
  const line =
    `[send-smtp] auth refused presented=${keyType(bearer)},len=${bearer.length} ${tail} held=${refusedLinesHeld}`;
  lastRefusedLineAt = nowMs;
  refusedLinesHeld = 0;
  return { outcome, line };
}
// AUTH-BLOCK-END

Deno.serve(async (req: Request) => {
  // ---- method ----
  if (req.method !== "POST") {
    return json(405, { ok: false, error: "Use POST." });
  }

  // ---- auth ----
  const auth = await checkAuthorization(
    req.headers.get("authorization"),
    Deno.env.get("SUPABASE_SECRET_KEYS"),
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    Date.now()
  );
  if (auth.line !== null) console.log(auth.line);
  if (auth.outcome === "unconfigured") {
    return json(500, {
      ok: false,
      error: "SUPABASE_SERVICE_ROLE_KEY env var missing on the function.",
    });
  }
  if (auth.outcome !== "ok") {
    return json(401, { ok: false, error: "Invalid bearer token." });
  }

  // ---- body ----
  let body: unknown;
  try {
    body = await req.json();
  } catch (_e) {
    return json(400, { ok: false, error: "Body is not valid JSON." });
  }

  const payloadOrErr = validatePayload(body);
  if (typeof payloadOrErr === "string") {
    return json(400, { ok: false, error: payloadOrErr });
  }
  const p = payloadOrErr;

  // ---- v2 hardening: reject the known-broken Gmail:587 STARTTLS combo ----
  // with actionable advice instead of letting denomailer crash on it.
  // Tenants on other providers (O365, SES, Mailgun, etc.) using 587 will
  // still work because their EHLO responses don't trigger the denomailer
  // parser bug.
  if (
    (p.host === "smtp.gmail.com" || p.host === "smtp-relay.gmail.com") &&
    p.port === 587 &&
    p.secure === false
  ) {
    return json(200, {
      ok: false,
      error:
        "Gmail SMTP requires port 465 with implicit TLS (Secure = on) in this app due to a denomailer/STARTTLS incompatibility on port 587. Update notification settings to: host=smtp.gmail.com, port=465, secure=true.",
    });
  }

  // ---- construct client (separate try block for clearer errors) ----
  let client: SMTPClient;
  try {
    client = new SMTPClient({
      connection: {
        hostname: p.host,
        port: p.port,
        // denomailer uses `tls: true` for implicit-TLS (port 465).
        // For STARTTLS on port 587 it negotiates STARTTLS automatically
        // when `tls: false`.
        tls: p.secure,
        auth:
          p.user && p.pass
            ? { username: p.user, password: p.pass }
            : undefined,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return json(200, {
      ok: false,
      error: `SMTP client construction failed: ${msg}`,
    });
  }

  // ---- send (with timeout) ----
  try {
    await withTimeout(
      client.send({
        from: p.from,
        to: p.to,
        replyTo: p.replyTo,
        subject: p.subject,
        content: p.text,
        html: p.html,
      }),
      SEND_TIMEOUT_MS,
      `SMTP send to ${p.host}:${p.port}`
    );
    return json(200, { ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Common cases worth surfacing verbatim so the app's notification_log
    // shows a useful error to admins:
    //   - "Authentication failed" → bad user/pass
    //   - "Connection refused" → bad host/port
    //   - "self signed certificate" → cert chain issue
    //   - "Timed out after …"      → SMTP server hung mid-conversation
    console.error(`[send-smtp] send failed for ${p.host}:${p.port} →`, msg);
    return json(200, { ok: false, error: msg });
  } finally {
    try {
      await withTimeout(client.close(), CLOSE_TIMEOUT_MS, "SMTP close");
    } catch {
      // Closing a half-open connection can throw; we don't care.
    }
  }
});
