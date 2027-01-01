import type { SupabaseClient } from "@supabase/supabase-js";
import { chunk, fetchAll, fetchByIds } from "@/lib/db/chunked";
import { BATCH_CALLS, callsLeft, callsUpTo, type Calls } from "./call-limit";
import { computeLearnerInsights, periodKey, type InsightsResult } from "./insights";
import type { LearnerInsight } from "./types";

/**
 * Report Card precompute (Phase 3, §13): the L3 screen reads insights the
 * 15-minute refresh stored in report_card_cache (0093) instead of computing
 * a few hundred people live on every request. Same rules as the live path —
 * the refresh calls computeLearnerInsights and stores its output.
 */

/** A cached row older than this is treated as missing (the page computes live). */
export const CACHE_MAX_AGE_MS = 45 * 60 * 1000;
/** Learners per computeLearnerInsights call during a refresh. */
const REFRESH_BATCH = 100;
const PERIODS: Array<number | null> = [7, 30, 90, null];
/**
 * The form of a stored card, kept inside the card itself as `v`. A change of
 * what the card says raises it. A card of another form, or with no number,
 * counts as missing: the page computes live and the refresh replaces it first,
 * so an old card is never shown beside new ones.
 *   2  each learning product in its own context (ADR 0024 step 49)
 *   3  a path line says whether the learner can go on, since when, and
 *      whether it is an item (ADR 0024, note of 2027-01-01, points 3 and 9);
 *      without them a path would lose its flags without a word
 */
export const CARD_VERSION = 3;
type StoredCard = LearnerInsight & { v?: unknown };

export type CachedInsights = { learners: LearnerInsight[]; computedAt: string; missing: string[] };

export type ScopedInsights = Pick<InsightsResult, "learners" | "catalog" | "benchmark" | "today"> & {
  /** Oldest cached row used, or null when everything was computed live. */
  computedAt: string | null;
};

/**
 * Insights for a manager scope: the cache when `useCache` and no content lens
 * (people missing from it are computed live and merged, so nobody vanishes),
 * otherwise live. Catalog / benchmark / calendar always come from the live
 * call (an empty one when nobody is missing).
 */
export async function loadScopedInsights(
  svc: SupabaseClient,
  opts: { orgId: string; orgSlug: string; userIds: string[]; periodDays: number | null; content?: string; useCache: boolean }
): Promise<ScopedInsights> {
  const { orgId, orgSlug, userIds, periodDays } = opts;
  const cached = opts.useCache && !opts.content ? await readCachedInsights(svc, orgId, userIds, periodDays) : null;
  if (!cached) {
    const live = await computeLearnerInsights(svc, { orgId, orgSlug, userIds, periodDays, content: opts.content });
    return { learners: live.learners, catalog: live.catalog, benchmark: live.benchmark, today: live.today, computedAt: null };
  }
  const live = await computeLearnerInsights(svc, { orgId, orgSlug, userIds: cached.missing, periodDays });
  const order = new Map(userIds.map((id, i) => [id, i]));
  const learners = [...cached.learners, ...live.learners].sort((a, b) => (order.get(a.userId) ?? 0) - (order.get(b.userId) ?? 0));
  return { learners, catalog: live.catalog, benchmark: live.benchmark, today: live.today, computedAt: cached.computedAt };
}

/**
 * Cached insights for `userIds` at `period`. Returns null when the cache is
 * missing, stale or of another form for more than a tenth of the people — the
 * caller then computes live.
 */
export async function readCachedInsights(
  svc: SupabaseClient,
  orgId: string,
  userIds: string[],
  periodDays: number | null
): Promise<CachedInsights | null> {
  if (userIds.length === 0) return { learners: [], computedAt: new Date().toISOString(), missing: [] };
  let rows: Array<{ user_id: string; computed_at: string; insight: StoredCard }>;
  try {
    rows = await fetchByIds<{ user_id: string; computed_at: string; insight: StoredCard }>(
      svc, "report_card_cache", "user_id, computed_at, insight", "user_id", userIds,
      (q) => q.eq("organization_id", orgId).eq("period", periodKey(periodDays)), "user_id"
    );
  } catch {
    return null; // pre-0093
  }
  const cutoff = Date.now() - CACHE_MAX_AGE_MS;
  const fresh = rows.filter((r) => r.insight.v === CARD_VERSION && new Date(r.computed_at).getTime() >= cutoff);
  const have = new Set(fresh.map((r) => r.user_id));
  const missing = userIds.filter((id) => !have.has(id));
  if (missing.length > Math.max(1, Math.floor(userIds.length / 10))) return null;
  const order = new Map(userIds.map((id, i) => [id, i]));
  const learners = fresh.map((r) => r.insight).sort((a, b) => (order.get(a.userId) ?? 0) - (order.get(b.userId) ?? 0));
  const computedAt = fresh.reduce((min, r) => (r.computed_at < min ? r.computed_at : min), fresh[0]?.computed_at ?? new Date().toISOString());
  return { learners, computedAt, missing };
}

/**
 * Recompute active members of an org for all four period windows and upsert
 * the rows, stalest people first, until `deadline` (ms epoch) — a large org
 * converges over consecutive runs. Returns counts for the cron's response.
 *
 * `calls`: the run's calls, counted by the fetch of `svc` and shared by every
 * organisation. A batch is begun only with BATCH_CALLS left, and a batch in
 * which a call was refused is not written: a soft read would have made an empty
 * list of it. The run stops there (`stopped`) and the next one goes on.
 * `over`: a batch that began with room did not fit, and will not fit next time.
 *
 * ADR 0014:188: a batch whose insights carry `historyUnavailable` (its grant
 * read failed) is never upserted, so a transient failure cannot pin "History
 * unavailable" in the cache for up to CACHE_MAX_AGE_MS. Its learners keep
 * their previous row (a good read, at most one refresh old) and are counted
 * in `skipped_unreadable` and in `pending`; once that row ages out they are
 * computed live, and a reload recomputes.
 *
 * `old_cards`: the members who still have no card of CARD_VERSION after the
 * run. It reaches 0 over consecutive runs, also where `pending` cannot,
 * because one run never holds everybody.
 */
export async function refreshOrgCache(
  svc: SupabaseClient,
  org: { id: string; slug: string },
  deadline = Number.POSITIVE_INFINITY,
  calls: Calls = callsUpTo(Number.POSITIVE_INFINITY)
): Promise<{ learners: number; batches: number; pending: number; skipped_unreadable: number; old_cards: number; stopped: boolean; over: boolean }> {
  const members: Array<{ user_id: string }> = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc
      .from("organization_members")
      .select("user_id")
      .eq("organization_id", org.id)
      .eq("status", "active")
      .order("user_id")
      .range(from, from + 999);
    if (error) throw new Error(`members: ${error.message}`);
    const page = (data ?? []) as Array<{ user_id: string }>;
    members.push(...page);
    if (page.length < 1000) break;
  }
  const ids = members.map((m) => m.user_id);
  // Stalest first (people with no row, or a card of another form, come first),
  // so a run cut by the deadline still moves the whole org forward.
  const age = new Map<string, string>();
  try {
    const rows = await fetchAll<{ user_id: string; computed_at: string; v: unknown }>(
      svc, "report_card_cache", "user_id, computed_at, v:insight->v", (q) => q.eq("organization_id", org.id).eq("period", "30"), "user_id"
    );
    for (const r of rows) if (r.v === CARD_VERSION) age.set(r.user_id, r.computed_at);
  } catch {
    /* pre-0093: the upsert below will surface the real error */
  }
  ids.sort((a, b) => (age.get(a) ?? "").localeCompare(age.get(b) ?? "") || a.localeCompare(b));
  let batches = 0;
  let done = 0;
  let skippedUnreadable = 0;
  let stopped = calls.refused;
  let over = false;
  for (const part of chunk(ids, REFRESH_BATCH)) {
    if (stopped || Date.now() > deadline) break;
    if (callsLeft(calls) < BATCH_CALLS) {
      stopped = true;
      break;
    }
    const result = await computeLearnerInsights(svc, { orgId: org.id, orgSlug: org.slug, userIds: part, periodDays: 30, periods: PERIODS }).catch((e: unknown) => {
      if (calls.refused) return null;
      throw e;
    });
    if (!result || calls.refused || callsLeft(calls) < 1) {
      stopped = over = true;
      console.warn(JSON.stringify({ event: "report_card_cache_batch_over_limit", org_id: org.id, learners: part.length, calls: calls.made }));
      break;
    }
    // One data load feeds every period window, so the 30-day learners carry the flag for all of them.
    if (result.learners.some((l) => l.historyUnavailable === true)) {
      skippedUnreadable += part.length;
      continue;
    }
    const computedAt = new Date().toISOString();
    const rows: Array<{ organization_id: string; user_id: string; period: string; computed_at: string; insight: StoredCard }> = [];
    for (const [key, learners] of result.byPeriod ?? []) {
      for (const l of learners) rows.push({ organization_id: org.id, user_id: l.userId, period: key, computed_at: computedAt, insight: { ...l, v: CARD_VERSION } });
    }
    // One statement holds the whole batch (100 people, four periods): all of it or none.
    for (const slice of chunk(rows, REFRESH_BATCH * PERIODS.length)) {
      const { error } = await svc.from("report_card_cache").upsert(slice, { onConflict: "organization_id,user_id,period" });
      if (error) throw new Error(`cache upsert: ${error.message}`);
    }
    for (const id of part) age.set(id, computedAt);
    batches++;
    done += part.length;
  }
  // Drop rows for people no longer active (deactivated / removed), with the calls that are left.
  if (ids.length > 0 && callsLeft(calls) > 1) {
    const { data: stale } = await svc
      .from("report_card_cache")
      .select("user_id")
      .eq("organization_id", org.id)
      .lt("computed_at", new Date(Date.now() - CACHE_MAX_AGE_MS).toISOString())
      .limit(1000);
    const gone = [...new Set(((stale ?? []) as Array<{ user_id: string }>).map((r) => r.user_id))].filter((id) => !ids.includes(id));
    for (const part of chunk(gone, 150)) if (callsLeft(calls) > 0) await svc.from("report_card_cache").delete().eq("organization_id", org.id).in("user_id", part);
  }
  if (skippedUnreadable > 0) {
    console.warn(JSON.stringify({ event: "report_card_cache_skipped_unreadable", org_id: org.id, learners: skippedUnreadable }));
  }
  return { learners: done, batches, pending: ids.length - done, skipped_unreadable: skippedUnreadable, old_cards: ids.filter((id) => !age.has(id)).length, stopped, over };
}

/**
 * Organisations that need the cache: any with an L3 mapping in use (the only
 * screen that reads it). Keeps the refresh cheap for tenants without one.
 */
export async function orgsNeedingCache(svc: SupabaseClient): Promise<Array<{ id: string; slug: string }>> {
  // Distinct organisations via a skip scan (one tiny query per org), so a
  // single large org can never fill a row window and hide the others.
  const orgIds: string[] = [];
  let last: string | null = null;
  for (;;) {
    let q = svc
      .from("organization_members")
      .select("organization_id")
      .eq("status", "active")
      .not("l3_manager_id", "is", null)
      .order("organization_id")
      .limit(1);
    if (last) q = q.gt("organization_id", last);
    const { data, error } = await q;
    if (error) throw new Error(`members: ${error.message}`);
    const row = ((data ?? []) as Array<{ organization_id: string }>)[0];
    if (!row) break;
    orgIds.push(row.organization_id);
    last = row.organization_id;
  }
  if (orgIds.length === 0) return [];
  return fetchByIds<{ id: string; slug: string }>(svc, "organizations", "id, slug", "id", orgIds);
}
