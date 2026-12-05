import { NextResponse } from "next/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { recordHeartbeat } from "@/lib/ops/heartbeat";
import { cronBudget, sendDueAlert } from "@/lib/notifications/smtp-state";
import { drainOrg } from "@/lib/notifications/outbox";
import { buildMailCronDetail, type CronErrorCounts, type CronErrorWord } from "@/lib/ops/health-status";

/**
 *   POST /api/cron/mail-drain
 *   header: x-cron-secret: <CRON_SECRET>
 *
 * The scheduled drain of the tenant mail waiting list (migration 0118,
 * lib/notifications/outbox.ts). One call, on one cron budget (its count's
 * limit keeps the heartbeat's two calls inside the 40):
 *   1. At most one tenant alert that is due, the oldest (sendDueAlert),
 *      before the call's own mail, so what it costs is not left for the
 *      drain. Only this scheduled route sends one; the administrator's
 *      drain route never does.
 *   2. The drain (drainOrg, "scheduled"): each claim takes up to four of the
 *      oldest waiting rows of the organisation whose oldest waiting row not
 *      on hold is oldest, and sends them on that organisation's own run,
 *      through its own SMTP. An organisation that is not ready after its
 *      probe, whose daily limit has stopped routine mail, or of which the
 *      call ended no row while every row came back for a failure that did
 *      not leave, is held for 30 minutes in that claim's finishing call; the
 *      next claim serves another. A claim is made only with room for it.
 *
 * The answer and the heartbeat are built by buildMailCronDetail: numbers and
 * booleans only, never an organisation's id, an address or a message.
 *   - due: the rows this call claimed; sent; failed: the rows its sends ended
 *     failed or unconfirmed (it may have left);
 *   - left: the rows any scheduled call could take now, across every
 *     organisation, after this call, and left_complete true. When no claim
 *     answered (the call's own failed step, or no room for a claim after the
 *     alert) the number is not known: left is left out and left_complete is
 *     false. After a call whose last act put an organisation on hold with
 *     no claim after it, left still counts that organisation's waiting rows
 *     and on_hold does not yet: left is then an upper bound, and the next
 *     call's numbers are exact;
 *   - at the answer's top level only (the heartbeat keeps the counts above):
 *     retried (rows handed back to waiting), cancelled, on_hold (rows on
 *     hold, every organisation; left out when no claim answered), held
 *     (organisations this call put on hold), alert (1 when it sent one),
 *     progress (it sent an alert, or ended, finished or held any row) and
 *     no_0118. It is learnt from a claim, so it is proven false only beside
 *     left_complete true.
 * It answers 200 on a clean run and 500 on its own failed step: a read or
 * write of the waiting list, the alert step, settings or a state that could
 * not be read, a members read, the platform's limit on calls. A tenant's
 * failed send is not one. Without migration 0118 it answers 200 with
 * no_0118 true and every count of the list 0 (an alert that is due still
 * goes). Heartbeat "mail-drain", carrying the last successful run.
 *
 * No schedule calls it yet: its line in .github/workflows/cron.yml is added
 * once this route is live on production.
 */

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

async function run() {
  const svc = createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  // LEGITIMATE NEXT_PUBLIC_SITE_URL use: crons have no inbound request to
  // derive an origin from (same pattern as api/cron/journey-nudges). The
  // alert's Settings link needs it.
  const base = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? "";
  const budget = cronBudget();
  const errors: CronErrorCounts = {};

  // 1. At most one alert that is due, the oldest.
  const alert = await sendDueAlert({ baseUrl: base, budget, db: svc });
  if (alert.kind === "failed") errors.alert = 1;
  const alertSent = alert.kind === "sent";

  // 2. The waiting list, claim by claim, on the same budget.
  const drain = await drainOrg({ mode: "scheduled", budget, db: svc });
  for (const [word, n] of Object.entries(drain.errors) as Array<[CronErrorWord, number | undefined]>) {
    if (n) errors[word] = (errors[word] ?? 0) + n;
  }

  // Without the list nothing waits; with it, a number no claim answered is not known.
  const left = drain.no0118 ? 0 : drain.left ?? undefined;
  const onHold = drain.no0118 ? 0 : drain.onHold ?? undefined;
  return buildMailCronDetail(
    {
      errors,
      unreadableOrgs: 0,
      stoppedBeforeSend: false,
      no0114: drain.no0114,
      due: drain.due,
      sent: drain.sent,
      failed: drain.failed,
      left,
      leftComplete: left !== undefined,
    },
    {
      retried: drain.retried,
      cancelled: drain.cancelled,
      ...(onHold !== undefined ? { on_hold: onHold } : {}),
      held: drain.held,
      alert: alertSent ? 1 : 0,
      progress: alertSent || drain.progress,
      no_0118: drain.no0118,
    }
  );
}

export async function POST(request: Request) {
  const secret = request.headers.get("x-cron-secret");
  if (!process.env.CRON_SECRET || secret !== process.env.CRON_SECRET) {
    return unauthorized();
  }
  const detail = await run();
  await recordHeartbeat("mail-drain", detail.heartbeat, detail.ok, { carryLastOk: true });
  return NextResponse.json(detail.answer, { status: detail.ok ? 200 : 500 });
}
