import { NextResponse } from "next/server";
import { originFromRequest } from "@/lib/http/origin";
import { crmEnabled } from "@/lib/integrations/flag";

/** The LMS's own address, from the live Host / x-forwarded-proto headers:
 *  behind a proxy (Cloud Run) request.url is the listening address
 *  (https://0.0.0.0:8080). */
async function ownOrigin(request: Request): Promise<string> {
  return (await originFromRequest()) || new URL(request.url).origin;
}

/** Clears the embed cookies and sends the browser to `to`. */
function leaveTo(to: string): NextResponse {
  const res = NextResponse.redirect(to);
  res.cookies.set("crm_embed", "", { path: "/", maxAge: 0 });
  res.cookies.set("crm_return", "", { path: "/", maxAge: 0 });
  return res;
}

/**
 * Embedded-mode exit — the "Back to CRM" button. Clears the embed cookies
 * and sends the browser back to the CRM page it came from (validated https).
 *
 * With the CRM switched off (ADR 0033 part 2) it clears the cookies and goes
 * to the LMS's own address; `to` is not read.
 */
export async function GET(request: Request) {
  if (!crmEnabled()) return leaveTo(await ownOrigin(request));
  const returnUrl = new URL(request.url).searchParams.get("to") ?? "";
  const safe =
    /^https:\/\//i.test(returnUrl) ||
    /^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(returnUrl)
      ? returnUrl
      : await ownOrigin(request);
  return leaveTo(safe);
}
