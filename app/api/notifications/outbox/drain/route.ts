import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { CHECK_FAILED } from "@/lib/auth/api-admin";
import { resolveOrgMembership } from "@/lib/auth/org-membership";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { MIDDLEWARE_CALLS, requestBudget } from "@/lib/notifications/smtp-state";
import { drainOrg, outboxBatchCounts, readOutboxSummary, type NotReadyWord, type OutboxBatchCounts } from "@/lib/notifications/outbox";

/**
 *   POST /api/notifications/outbox/drain
 *   body: { orgSlug, batchId? }
 *
 * An administrator's page sends its organisation's waiting mail (the tenant
 * mail waiting list, migration 0118, lib/notifications/outbox.ts), a few at a
 * time, through the organisation's own SMTP. The page calls it again after
 * each answer until `done`, or until `progress` is false or `not_ready` is
 * set.
 *
 * The guard is the broadcast route's: no session 401; a membership that
 * does not count (or no organisation of that slug) 404; a role other than
 * super_owner, owner or admin 403; a membership that cannot be read 503.
 * Then a batchId that is not a uuid is 400, before any other read.
 *
 * The drain (drainOrg, "page") takes only the caller's own organisation,
 * found by the membership, never by the body: its oldest waiting rows first,
 * whatever batch queued them and whether they are on hold or not, claim by
 * claim on one request budget. It sends no alert and writes no hold. Its
 * budget counts its own calls from the first (the middleware's session read,
 * the session, the membership's two reads), and keeps out of the drain's
 * room the reads of its end: the organisation's waiting count, and the
 * batch's numbers when a batch is named. So the whole request stays within
 * the 40.
 *
 * The answer, numbers, booleans and one fixed word only:
 *   - sent_now: the mail this call sent (any batch of the organisation);
 *   - batch, only when a batch is named: { total, sent, failed,
 *     not_confirmed, waiting, not_sent } of that batch, read with the
 *     caller's organisation (failed counts failed rows only; not_confirmed
 *     counts unconfirmed rows, which may have arrived; waiting counts rows
 *     on hold and being sent; not_sent counts expired and cancelled rows);
 *     null when it could not be read;
 *   - org_waiting: the organisation's mail waiting, on hold or being sent;
 *     null when it could not be read;
 *   - not_ready: null, or why the organisation cannot send now ("failing",
 *     "daily_limit", "not_configured", "paused" or "unreadable");
 *   - progress: this call ended or finished any row;
 *   - done: nothing is left to wait (the batch's, when one is named; else
 *     the organisation's). Never true on a count that could not be read.
 * Without migration 0118 nothing can wait: sent_now 0, org_waiting 0, a
 * named batch all zeros, progress false and done true. A failed step of the
 * drain itself is answered as this: the call stops, and its answer reads
 * progress false.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The request's own calls before its drain: the middleware's session read, the session, and the membership (the organisation, then the member row). */
const OWN_CALLS = MIDDLEWARE_CALLS + 1 + 2;
const NO_BATCH: OutboxBatchCounts = { total: 0, sent: 0, failed: 0, not_confirmed: 0, waiting: 0, not_sent: 0 };

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { orgSlug?: unknown; batchId?: unknown };
  if (typeof body.orgSlug !== "string" || !body.orgSlug.trim()) {
    return NextResponse.json({ error: "orgSlug required" }, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user: caller },
  } = await supabase.auth.getUser();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // The org and the caller's role, from a membership that counts.
  const callerMem = await resolveOrgMembership<{ id: string }>(supabase, { slug: body.orgSlug }, caller.id, "id");
  if (callerMem === "unreadable") {
    return NextResponse.json({ error: CHECK_FAILED }, { status: 503 });
  }
  if (callerMem === "none") {
    return NextResponse.json({ error: "Org not found" }, { status: 404 });
  }
  const org = callerMem.org;
  const r = callerMem.role;
  const canWrite = r === "super_owner" || r === "owner" || r === "admin";
  if (!canWrite) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const batchId = body.batchId === undefined || body.batchId === null ? null : body.batchId;
  if (batchId !== null && (typeof batchId !== "string" || !UUID.test(batchId))) {
    return NextResponse.json({ error: "batchId must be a uuid" }, { status: 400 });
  }

  const svc = createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const budget = requestBudget({ spent: OWN_CALLS });
  // The end's reads come off the drain's room, not onto the calls spent.
  const endReads = 1 + (batchId !== null ? 1 : 0);
  budget.callLimit -= endReads;
  const drain = await drainOrg({ mode: "page", organizationId: org.id, budget, db: svc });

  let orgWaiting: number | null;
  let batch: OutboxBatchCounts | null | undefined;
  if (drain.no0118) {
    orgWaiting = 0;
    batch = batchId !== null ? NO_BATCH : undefined;
  } else {
    const summary = await readOutboxSummary(svc, org.id, budget);
    const row = Array.isArray(summary) ? summary.find((x) => x.organization_id === org.id) ?? null : null;
    orgWaiting = summary === "missing" ? 0 : row ? row.pending + row.on_hold + row.sending : null;
    if (batchId !== null) {
      const counts = await outboxBatchCounts(svc, org.id, batchId, budget);
      batch = counts === "missing" ? NO_BATCH : counts === "unreadable" ? null : counts;
    }
  }
  const done = drain.no0118 || (batchId !== null ? batch !== null && batch !== undefined && batch.waiting === 0 : orgWaiting === 0);
  const notReady: NotReadyWord | null = drain.notReady;

  return NextResponse.json({
    sent_now: drain.sent,
    ...(batchId !== null ? { batch } : {}),
    org_waiting: orgWaiting,
    not_ready: notReady,
    progress: drain.progress,
    done,
  });
}
