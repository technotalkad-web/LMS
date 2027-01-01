import { NextResponse } from "next/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { requireOrgAdminApi } from "@/lib/auth/api-admin";
import { readImpersonation } from "@/lib/auth/impersonation";
import { isSelectionHash, purgeByHand, PURGE_NOT_CHECKED, type ManualScope } from "@/lib/preview/purge";
import { readPreviewDeletion } from "@/lib/preview/runs";
import { resolveEmailsStrict } from "@/lib/users/emails";

/**
 * POST /api/preview/purge — the manual delete of Preview data (ADR 0024 steps
 * 81 and 99).
 *
 *   { orgSlug, dry_run: true, scope }                   the summary; nothing is deleted
 *   { orgSlug, dry_run: false, scope, selection_hash }  the delete the summary described
 *
 * `scope` is exactly one of { attempt_id }, { user_id }, { course_id } and
 * { organization: true }. Nothing else in the body is read: the organisation
 * is the one the caller administers, and the person named in the audit row is
 * the session's.
 *
 * Who: a super owner or an admin of the organisation (reading R25). A data
 * analyst and a learner get 403. So does a platform owner whose view-only
 * session is on this organisation, whatever their own role in it. When that
 * session cannot be checked the answer is 503, for anyone who carries one.
 *
 * It needs a signed-in session: no API key and no cron secret is accepted, and
 * nothing on a schedule calls it. It takes JSON alone (415), which a form on
 * another site cannot send, and no request of another site's page (403).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_SCOPES = ["attempt_id", "user_id", "course_id"] as const;

/** The selection, or null when it is not exactly one of the four. */
function scopeOf(v: unknown): ManualScope | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const entries = Object.entries(v);
  if (entries.length !== 1) return null;
  const [key, value] = entries[0];
  if (key === "organization") return value === true ? { organization: true } : null;
  const id = ID_SCOPES.find((k) => k === key);
  return id && typeof value === "string" && UUID.test(value) ? ({ [id]: value } as ManualScope) : null;
}

const isJson = (request: Request) => request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";

/**
 * Whether a browser says that another site's page sent this. The app's own
 * address is the Host header, as in lib/http/origin.ts, so it holds for every
 * host the app answers on. The scheme is left out: behind a proxy the app does
 * not see it. A caller that is no browser sends no Origin.
 */
function fromElsewhere(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  try {
    const sender = new URL(origin);
    return new URL(`${sender.protocol}//${request.headers.get("host")}`).host !== sender.host;
  } catch {
    return true;
  }
}

const answer = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status });

export async function POST(request: Request) {
  if (!isJson(request)) return answer(415, { deleted: false, error: "The request must be JSON. Nothing was deleted" });
  if (fromElsewhere(request)) return answer(403, { deleted: false, error: "The request came from another site. Nothing was deleted" });
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const auth = await requireOrgAdminApi(typeof body.orgSlug === "string" ? body.orgSlug : null);
  if ("error" in auth) return answer(auth.status, { error: auth.error });
  const { org, userId } = auth;
  const viewing = await readImpersonation();
  if (viewing === "unreadable") {
    return answer(503, { deleted: false, error: "We could not check this session. Nothing was deleted" });
  }
  if (viewing !== "none" && viewing.target_org_id === org.id) {
    return answer(403, { error: "You are viewing this organisation as a platform owner. Nothing can be deleted from here" });
  }

  const scope = scopeOf(body.scope);
  if (!scope) return answer(400, { error: "Choose one preview, one tester, one course or all preview data. Nothing was deleted" });
  if (typeof body.dry_run !== "boolean") return answer(400, { error: "dry_run must be true or false. Nothing was deleted" });
  const confirmed = isSelectionHash(body.selection_hash) ? body.selection_hash : null;
  if (!body.dry_run && !confirmed) {
    return answer(400, { error: "A delete needs the selection_hash of its summary. Nothing was deleted" });
  }

  // Previews belong to other people: the service role, after the checks above.
  const svc = createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
  const done = await purgeByHand(svc, { orgId: org.id, actorId: userId, scope }, body.dry_run ? null : confirmed);
  switch (done.kind) {
    case "summary":
      return answer(200, { deleted: false, ...done.summary });
    case "changed":
      return answer(409, { deleted: false, changed: true, error: "The selection changed. Nothing was deleted", ...done.summary });
    case "unavailable":
      return answer(503, { deleted: false, available: false, error: "Preview Reports are not available here yet" });
    case "not_checked":
      return answer(503, { deleted: false, error: PURGE_NOT_CHECKED });
    case "unconfirmed":
      return answer(503, { error: "The server could not confirm the delete. Look at Deletion history before you try again" });
  }

  // Who, when and how many, from the audit row. The delete is made and
  // recorded by now, so a failed read here only leaves the time or the name out.
  const log = done.logId ? await readPreviewDeletion(svc, org.id, done.logId) : null;
  const row = log?.state === "ok" ? log.deletion : null;
  const emails = row ? await resolveEmailsStrict(svc, [row.actorId]) : null;
  return answer(200, {
    deleted: true,
    counts: row?.counts ?? done.counts,
    kept: done.kept,
    at: row?.at ?? null,
    by: (row && emails && emails !== "unreadable" && emails.get(row.actorId)) || null,
  });
}
