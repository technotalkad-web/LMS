/**
 * The CRM integration switch (ADR 0033 part 2 and step 1).
 * Server only: import it from route handlers, server components and lib/,
 * never from a client component (the name has no NEXT_PUBLIC_ prefix, so
 * its value is never inlined into a browser bundle).
 * Absent means off. Staging and every test build set it on, in the same
 * places as the Journeys switch (lib/journey/flag.ts); [env.production.vars]
 * carries no line until a later record turns the CRM on there
 * (tests/unit/release-switches.test.ts holds both).
 * It closes entry points only (ADR 0033 step 3); step 5 lists the files that
 * never read it. The completion webhook (lib/integrations/webhook.ts) does not
 * read it yet: that row of step 3 follows in its own change.
 */
export const CRM_INTEGRATION_ENV = "CRM_INTEGRATION" as const;
/** True only when CRM_INTEGRATION is "on", "1" or "true" (trimmed, any case). */
export function crmEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env[CRM_INTEGRATION_ENV] ?? "").trim().toLowerCase();
  return v === "on" || v === "1" || v === "true";
}
