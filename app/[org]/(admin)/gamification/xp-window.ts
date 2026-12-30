/**
 * The XP an organisation earned since a date (the page's 30-day figure). It
 * leaves out the event rows of 0107 (`event_only`): each marks that a learner
 * earned a rule in one context and pays nothing. Without the filter they
 * would still add 0, but fill the pages this reads.
 *
 * Read in pages of 1,000, the most one request returns, each starting after
 * the last id of the one before. The first page decides for all of them
 * whether the column exists: on a database without 0107 every row is read, as
 * before. A read that fails answers 0, as the page always has, never a part
 * of the sum.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { readWithOptionalFilter, type OptionalFilterState } from "@/lib/scoring/attempt-kind";

const PAGE = 1000;

export async function xpSince(svc: SupabaseClient, orgId: string, since: string): Promise<number> {
  const events: OptionalFilterState = { applies: null };
  let sum = 0;
  for (let last: string | null = null; ; ) {
    const { data, error } = await readWithOptionalFilter("event_only", events, (apply) => {
      let q = svc.from("xp_events").select("id, xp").eq("organization_id", orgId).gte("created_at", since);
      if (apply) q = q.eq("event_only", false);
      if (last) q = q.gt("id", last);
      return q.order("id").limit(PAGE);
    });
    if (error) {
      console.warn("[gamification] XP of the last 30 days not read:", error.code ?? "unknown");
      return 0;
    }
    const rows = (data ?? []) as Array<{ id: string; xp: number }>;
    for (const r of rows) sum += r.xp;
    if (rows.length < PAGE) return sum;
    last = rows[rows.length - 1].id;
  }
}
