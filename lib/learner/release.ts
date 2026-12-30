/**
 * Scheduled-release semantics, in one place: a NULL or past release_at means
 * "released". Both gates (course_assignments.release_at and
 * learning_path_courses.release_at) are compared at request time — no cron.
 */

/** True when the content is available (null/invalid/past timestamps release). */
export function isReleased(releaseAt: string | null | undefined, now = Date.now()): boolean {
  if (!releaseAt) return true;
  const t = new Date(releaseAt).getTime();
  return Number.isNaN(t) || t <= now;
}

/**
 * When the course opens for a learner as an Individual course: null when it is
 * open now, else its date. One rule for the course cards and the course page,
 * the rule the launch's resolver applies.
 *   - A released assignment row of any kind opens it.
 *   - Otherwise the earliest future date among the rows that reach the learner.
 *   - An "Everyone" course is open without a row, so a team's, a group's or
 *     the whole organisation's future date holds nobody back there; the
 *     learner's OWN future date does (ADR 0024, P2-Q2: own direct date wins).
 * A Learning Path's step dates are not its business: they hold back the path's
 * step only (ADR 0024 D2).
 */
export function individualReleaseAt(
  /** The course's assignment rows that reach the learner. */
  rows: ReadonlyArray<{ assignee_type: string; release_at: string | null }>,
  courseIsEveryone: boolean,
  now = Date.now()
): string | null {
  if (rows.some((r) => isReleased(r.release_at, now))) return null;
  const holding = courseIsEveryone ? rows.filter((r) => r.assignee_type === "user") : rows;
  return holding
    .map((r) => r.release_at as string)
    .reduce<string | null>((first, d) => (first === null || new Date(d).getTime() < new Date(first).getTime() ? d : first), null);
}

/** The later of two release timestamps; null only when both gates are open. */
export function laterOf(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}
