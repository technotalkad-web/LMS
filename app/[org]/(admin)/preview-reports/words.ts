/** The words Preview Reports use for counts, selections and times. Free of React, so the tests run them. */

const KINDS: Array<[key: string, label: string]> = [
  ["attempts", "Previews"],
  ["test_runs", "Test runs"],
  ["statements", "Statements"],
  ["state", "Saved places"],
  ["launch_tokens", "Launch records"],
  ["sessions", "Sessions"],
  ["outbox", "Messages waiting for the learning record store"],
];

/** One line for each kind of record there is; the previews always. */
export function countLines(counts: Record<string, number>): Array<{ label: string; n: number }> {
  return KINDS.map(([key, label]) => ({ key, label, n: counts[key] ?? 0 }))
    .filter((l) => l.key === "attempts" || l.n > 0)
    .map(({ label, n }) => ({ label, n }));
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "2 previews, 14 records in all". */
export const countWords = (counts: Record<string, number>) =>
  [
    plural(counts.attempts ?? 0, "preview"),
    ...(counts.test_runs ? [plural(counts.test_runs, "test run")] : []),
    `${plural(counts.total ?? 0, "record")} in all`,
  ].join(", ");

export const keptWords = (n: number) => `${n} kept for review`;

type Names = { course: (id: string) => string; tester: (id: string) => string };
/** What a deletion selected. */
export function scopeWords(reason: "manual" | "product_delete", scope: Record<string, unknown>, names: Names): string {
  const id = (key: string) => (typeof scope[key] === "string" ? (scope[key] as string) : null);
  const course = id("course_id");
  const tester = id("user_id");
  if (reason === "product_delete") {
    return course ? "Previews of a course, when the course was deleted" : "Preview data of a learning path or journey, when it was deleted";
  }
  if (scope.organization === true) return "All preview data of this organisation";
  if (course) return `All previews of ${names.course(course)}`;
  if (id("attempt_id")) return "One preview";
  if (tester) return `All previews by ${names.tester(tester)}`;
  return "Other preview data";
}

/** "2027-01-01 10:20 UTC". */
export const timeWords = (iso: string) => `${new Date(iso).toISOString().slice(0, 16).replace("T", " ")} UTC`;

export function secondsWords(sec: number | null): string {
  if (sec === null) return "-";
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  return m < 60 ? `${m}m ${sec % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

export const scoreWords = (score: number | null) => (score === null ? "-" : `${Number((score * 100).toFixed(2))}%`);
