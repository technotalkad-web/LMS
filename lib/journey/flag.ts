/**
 * The Journeys switch (ADR 0033 part 2 and step 1; its note of 2026-12-02).
 * Server only: import it from route handlers, server components and lib/,
 * never from a client component (the name has no NEXT_PUBLIC_ prefix, so
 * its value is never inlined into a browser bundle).
 * Absent means off. Staging and every test build set it on: the top-level
 * [vars] of wrangler.toml, scripts/e2e-in-runner.sh,
 * scripts/lifecycle-nightly.sh and scripts/run-unit-tests.mjs.
 * [env.production.vars] carries no line until a later record turns Journeys
 * on there (tests/unit/release-switches.test.ts holds both).
 * It closes entry points only: the ones on the closed list of
 * tests/unit/release-switch-sites.test.ts. Each page and route reads it after
 * its own sign-in and role check and before any journey read or write, so
 * nobody's access answer changes; the hourly job reads it after its alert
 * step. ADR 0033 step 5 lists the files that never read it.
 */
export const PRODUCT_JOURNEYS_ENV = "PRODUCT_JOURNEYS" as const;
/** True only when PRODUCT_JOURNEYS is "on", "1" or "true" (trimmed, any case). */
export function journeysEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env[PRODUCT_JOURNEYS_ENV] ?? "").trim().toLowerCase();
  return v === "on" || v === "1" || v === "true";
}
