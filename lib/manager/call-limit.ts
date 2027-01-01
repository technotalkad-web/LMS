import { isCallLimitMessage } from "@/lib/email/smtp-function";
import { WORKERS_SUBREQUEST_BUDGET } from "@/lib/integrations/webhook-hold";

/**
 * The Report Card's outbound calls in one request. The hosting plan allows a
 * number of them (WORKERS_SUBREQUEST_BUDGET) and throws on the next: a read that answers "nothing" on an error would then be an empty list.
 * So the calls are counted where they leave, in the database client's fetch,
 * and a request that ran out is known by `refused`, whatever a reader made of
 * the error. Nothing worked out by such a request is stored or shown.
 */

/** The budget of the free plan, the one plan on which the card goes above the house target. */
const FREE_PLAN_BUDGET = 50;
/** The sign-in check and the layouts of a page make about this many beside its own (read from the code). */
const PAGE_OTHER_CALLS = 13;

/**
 * The card's limits under a plan's budget (ADR 0024, note of 2027-01-01, point
 * 11). `run`: the refresh's calls in one run, all organisations together;
 * `page`: a page's own calls. The house target is four fifths of the budget,
 * sign-in and layout included. On the free plan a batch would not fit under
 * it, so there a run has the budget less 6 (its heartbeat is one of them) and
 * a page the budget less those other calls.
 */
export function cardCalls(budget: number): { run: number; page: number } {
  const free = budget <= FREE_PLAN_BUDGET;
  const target = Math.floor(budget * 0.8);
  return { run: free ? budget - 6 : target, page: (free ? budget : target) - PAGE_OTHER_CALLS };
}
/** 44 and 37 on the free plan. Both follow the plan change by themselves. */
export const { run: REPORT_CARD_CALLS, page: PAGE_CALLS } = cardCalls(WORKERS_SUBREQUEST_BUDGET);

/** What one batch of the refresh may take, its write included. With less left it is not begun. */
export const BATCH_CALLS = 34;

export type Calls = { readonly limit: number; made: number; /** A call was asked for and not made; it stays so. */ refused: boolean };

export const callsUpTo = (limit: number): Calls => ({ limit, made: 0, refused: false });
export const callsLeft = (calls: Calls): number => calls.limit - calls.made;

/**
 * The fetch of a database client that counts on `calls` and makes none past
 * the limit: the answer is an error then (a status the client does not try
 * again). The platform's own refusal is the same answer.
 *
 * `page`: in a page's render the framework makes an identical GET once, unless
 * it has an abort signal, so it is counted once.
 */
export function limitedFetch(calls: Calls, opts: { page?: boolean } = {}): typeof fetch {
  const asked = new Set<string>();
  const refuse = () => {
    calls.refused = true;
    return Response.json({ code: "CALL_LIMIT", message: "Too many subrequests: this request's calls are used up." }, { status: 429 });
  };
  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const url = request ? request.url : String(input);
    const shared = opts.page === true && (init?.method ?? request?.method ?? "GET").toUpperCase() === "GET" && !init?.signal;
    if (calls.refused) return refuse();
    if (!shared || !asked.has(url)) {
      if (callsLeft(calls) <= 0) return refuse();
      calls.made++;
      if (shared) asked.add(url);
    }
    try {
      return await fetch(input, init);
    } catch (e) {
      if (isCallLimitMessage(e instanceof Error ? e.message : null)) return refuse();
      throw e;
    }
  };
}
