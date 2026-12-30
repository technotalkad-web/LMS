/**
 * The course cards of the dashboard and the Library (ADR 0024 step 42, phase
 * 6): a card is the course on its own.
 *
 *   (a) individualReleaseAt: when the course opens as an Individual course
 *       (lib/learner/release.ts), P2-Q2's own-date rule included;
 *   (b) individualCardOf: one case per row of the accepted wording table, from
 *       attempt rows and grants through individualResultOf, and a result that
 *       could not be read;
 *   (c) what the card then says: its words, its button and where that goes,
 *       rendered through DashboardGrid; an unreadable card counts under "All"
 *       only.
 *
 * The pages that feed them: path-surfaces.test.ts (dashboard) and
 * inactive-content.test.ts (Library). No database, no network.
 *
 * Run:  npx tsx tests/unit/individual-cards.test.ts   (or npm run test:unit)
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { individualReleaseAt } from "../../lib/learner/release";
import { individualCardOf, individualResultOf, type IndividualCard } from "../../lib/scoring/context-read";
import { DashboardGrid, type GridCard } from "../../app/[org]/(learner)/dashboard/dashboard-grid";

let pass = 0, fail = 0;
const eq = (n: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ✓ ${n}`); } else { fail++; console.log(`  ✗ ${n} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};
// tsx compiles the grid's JSX to React.createElement.
(globalThis as { React?: unknown }).React = React;

const PATH_KEY = "path:11111111-1111-4111-8111-111111111111";
const NOW = "2026-03-01T00:00:00Z";
const FUTURE = "2999-01-01T00:00:00Z";
type Outcome = "passed" | "failed" | "completed" | "open";
type Row = { id: string; course_version_id: string } & Record<string, unknown>;
const row = (id: string, outcome: Outcome, day: number, o: Record<string, unknown> = {}): Row => ({
  id, course_version_id: "v1", status: outcome === "open" ? "in_progress" : outcome,
  completion_status: outcome === "open" ? "in_progress" : "completed",
  success_status: outcome === "passed" || outcome === "failed" ? outcome : "unknown",
  score: { passed: 0.9, failed: 0.4, completed: 0.7, open: null }[outcome],
  started_at: `2026-02-0${day}T09:00:00Z`, completed_at: outcome === "open" ? null : `2026-02-0${day}T09:30:00Z`,
  is_revision: false, context_kind: "individual", context_key: "individual", learning_path_id: null, progress_pct: null, ...o,
});
const inPath = { context_kind: "path", context_key: PATH_KEY, learning_path_id: PATH_KEY.slice(5) };
const grant = (o: Record<string, unknown> = {}) => ({ id: "g1", context_key: "individual", used_attempt_id: null, used_at: null, expires_at: null, created_at: "2026-02-02T08:00:00Z", ...o });
const card = (attempts: Row[] | null, grants: ReturnType<typeof grant>[] | null = [], releaseAt: string | null = null): IndividualCard =>
  individualCardOf(individualResultOf({ attempts, grants, passRequired: false, now: NOW }), releaseAt);

console.log("\n(a) individualReleaseAt");
{
  const now = Date.parse(NOW);
  const user = (release_at: string | null) => ({ assignee_type: "user", release_at });
  const team = (release_at: string | null) => ({ assignee_type: "team", release_at });
  const PAST = "2020-01-01T00:00:00Z", LATER = "2999-06-01T00:00:00Z";
  eq("no row, or a row without a date: open", [individualReleaseAt([], false, now), individualReleaseAt([user(null)], false, now)], [null, null]);
  eq("a past date: open", individualReleaseAt([user(PAST)], false, now), null);
  eq("only future dates: the earliest, whatever its kind and the order", [individualReleaseAt([user(LATER), team(FUTURE)], false, now), individualReleaseAt([team(FUTURE), user(LATER)], false, now)], [FUTURE, FUTURE]);
  eq("a released row of another kind beside a future own date: open", individualReleaseAt([user(FUTURE), team(null)], false, now), null);
  eq("an \"Everyone\" course, the learner's own future date: held back until it", individualReleaseAt([user(LATER), team(FUTURE)], true, now), LATER);
  eq("…a team's future date only: open", individualReleaseAt([team(FUTURE)], true, now), null);
  eq("…a released row beside the own future date: open", individualReleaseAt([user(FUTURE), team(PAST)], true, now), null);
}

console.log("\n(b) individualCardOf, one case per state");
const S: Record<string, IndividualCard> = {
  notStarted: card([]),
  inProgress: card([row("a1", "open", 1, { progress_pct: 40 })]),
  passed: card([row("a1", "passed", 1)]),
  completed: card([row("a1", "completed", 1)]),
  failed: card([row("a1", "failed", 1)]),
  revisionOpen: card([row("a1", "passed", 1), row("r1", "open", 2, { is_revision: true, progress_pct: 10 })]),
  granted: card([row("a1", "failed", 1)], [grant()]),
  retake: card([row("a1", "passed", 1), row("a2", "open", 3, { progress_pct: 25 })], [grant({ used_attempt_id: "a2", used_at: "2026-02-03T08:00:00Z" })]),
  upcoming: card([], [], FUTURE),
  unreadable: card(null),
};
{
  const NONE = { bestScore: null, progressPct: null, retakeRunning: false, attemptGranted: false };
  eq("not started", S.notStarted, { status: "not_started", ...NONE });
  eq("in progress, with the open attempt's percent", S.inProgress, { status: "in_progress", ...NONE, progressPct: 40 });
  eq("passed, with the official score", S.passed, { status: "passed", ...NONE, bestScore: 0.9 });
  eq("completed without a pass mark", S.completed, { status: "completed", ...NONE, bestScore: 0.7 });
  eq("not passed", S.failed, { status: "failed", ...NONE, bestScore: 0.4 });
  eq("a revision visit open: the standing result, no progress", S.revisionOpen, S.passed);
  eq("an extra attempt granted beside the standing result", S.granted, { ...S.failed, attemptGranted: true });
  eq("a granted retake running: in progress with the retake's percent", S.retake, { status: "in_progress", bestScore: 0.9, progressPct: 25, retakeRunning: true, attemptGranted: false });
  eq("not released: upcoming", S.upcoming, { status: "upcoming", ...NONE });
  eq("…a completed or passed course never goes back to it; a failed one does, and shows no grant",
    [card([row("a1", "completed", 1)], [], FUTURE).status, card([row("a1", "passed", 1)], [], FUTURE).status, card([row("a1", "failed", 1)], [grant()], FUTURE)],
    ["completed", "passed", { ...S.failed, status: "upcoming" }]);
  eq("the attempts or the grants unreadable: no status, never not started", [S.unreadable, card([row("a1", "passed", 1)], null)], [{ status: "unreadable", ...NONE }, { status: "unreadable", ...NONE }]);
  eq("a path's rows change nothing, before or beside the course's own",
    [card([row("p1", "passed", 1, inPath)]), card([row("p1", "passed", 1, inPath), row("a1", "open", 2, { progress_pct: 40 })])], [S.notStarted, S.inProgress]);
  eq("a path's grant, an expired one and one without a result are not \"another attempt\"",
    [card([row("a1", "failed", 1)], [grant({ context_key: PATH_KEY })]), card([row("a1", "failed", 1)], [grant({ expires_at: "2026-02-10T00:00:00Z" })]), card([], [grant()])].map((c) => c.attemptGranted), [false, false, false]);
  eq("the newest open attempt gives the percent", card([row("a2", "open", 3, { progress_pct: 60 }), row("a1", "open", 1, { progress_pct: 40 })]).progressPct, 60);
}

console.log("\n(c) what the card says");
{
  const render = (state: IndividualCard, o: Partial<GridCard> = {}) => {
    const c: GridCard = { course_id: "c1", title: "Alpha", description: null, source: "user", isRevised: false, dueAt: null, ...state, ...o };
    const html = renderToStaticMarkup(React.createElement(DashboardGrid, { cards: [c], orgSlug: "o" }));
    const at = html.indexOf("aspect-video");
    const body = html.slice(html.lastIndexOf("<div", at));
    const text = body.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replace(/&#x27;/g, "'").split("|").map((s) => s.trim()).filter((s) => s !== "" && s !== "Alpha");
    const links = [...body.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
    return { text, button: links.at(-1) ?? null, counts: [...html.matchAll(/text-3xl[^>]*>(\d+)</g)].map((m) => Number(m[1])) };
  };
  const LAUNCH = "/o/courses/c1/launch?back=dashboard", PAGE = "/o/courses/c1";
  const said = (state: IndividualCard, o?: Partial<GridCard>) => { const r = render(state, o); return [r.text, r.button]; };
  eq("not started", said(S.notStarted), [["Not started", "Not started", "Start"], LAUNCH]);
  eq("in progress", said(S.inProgress), [["In progress", "40% complete", "Resume"], LAUNCH]);
  eq("passed", said(S.passed), [["Passed", "Passed", "· official", "90%", "Review"], PAGE]);
  eq("completed, no pass mark", said(S.completed), [["Completed", "Completed", "· official", "70%", "Review"], PAGE]);
  eq("not passed", said(S.failed), [["Not passed", "Not passed", "· official", "40%", "Review"], LAUNCH]);
  eq("another attempt granted: said under the result, and Review goes to the course page", said(S.granted), [["Not passed", "Not passed", "· official", "40%", "Another attempt granted", "Review"], PAGE]);
  eq("a granted retake running", said(S.retake), [["In progress", "In progress · 25%", "Resume"], LAUNCH]);
  eq("…with no percent known", said({ ...S.retake, progressPct: null })[0], ["In progress", "In progress", "Resume"]);
  const soon = render(S.upcoming, { releaseAt: FUTURE });
  eq("not released: the date, no link at all", [soon.text[0], soon.text.at(-1), soon.text.some((t) => t.startsWith("Unlocks")), soon.button], ["Coming soon", "Coming soon", true, null]);
  eq("not readable: no status word, a way to the course page, never late", said(S.unreadable, { dueAt: "2020-01-01T00:00:00Z" }), [["View details"], PAGE]);
  eq("…counted under All, in no other filter (assigned, in progress, not started, completed)", render(S.unreadable).counts, [1, 0, 0, 0]);
  eq("…a passed one counts as completed", render(S.passed).counts, [1, 0, 0, 1]);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
