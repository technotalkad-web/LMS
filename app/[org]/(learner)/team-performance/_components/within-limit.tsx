import { Users } from "lucide-react";
import { createClient as createServiceClient, type SupabaseClient } from "@supabase/supabase-js";
import { PAGE_CALLS, callsUpTo, limitedFetch, type Calls } from "@/lib/manager/call-limit";

/**
 * A Report Card page within one request's calls. `render` gets the database
 * client to read with. When a call was refused, what it made of the rest is not
 * shown, an error or a "not found" included: the page says it is too large.
 */
export async function withinLimit(render: (svc: SupabaseClient) => Promise<React.ReactElement>, calls: Calls = callsUpTo(PAGE_CALLS)) {
  const svc = createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
    global: { fetch: limitedFetch(calls, { page: true }) },
  });
  try {
    const page = await render(svc);
    if (!calls.refused) return page;
  } catch (e) {
    if (!calls.refused) throw e;
  }
  console.warn(JSON.stringify({ event: "report_card_page_over_limit", calls: calls.made }));
  return <TooLarge />;
}

export const TOO_LARGE = "This team is too large to show on one page right now. Please tell your administrator.";

function TooLarge() {
  return (
    <div className="max-w-2xl mx-auto text-center py-16">
      <Users className="w-10 h-10 mx-auto text-muted opacity-50" />
      <h1 className="mt-4 text-2xl font-semibold">Team Performance</h1>
      <p className="text-muted text-sm mt-2 max-w-md mx-auto">{TOO_LARGE}</p>
    </div>
  );
}
