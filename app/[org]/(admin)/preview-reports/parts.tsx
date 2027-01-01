import Link from "next/link";
import type { ReactNode } from "react";
import { AlertTriangle, EyeOff } from "lucide-react";
import { Card, EmptyState } from "@/components/admin";

/** The line under every title of the section (ADR 0024 step 84). */
export const NOT_OFFICIAL = "Not official records";

/** The mark on each row: preview data is always named as such. */
export function PreviewMark() {
  return (
    <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold border bg-amber-50 text-amber-800 border-amber-200">
      Preview
    </span>
  );
}

/** A database without the preview tables (0107): said plainly, never an error page and never an empty list. */
export function NotAvailable() {
  return (
    <Card>
      <EmptyState icon={<EyeOff className="w-5 h-5" />} title="Not available yet" description="Preview Reports are not available here yet. Nothing is wrong, and nothing was lost." />
    </Card>
  );
}

/** A read that did not work: never an empty list. */
export function NotRead({ what }: { what: string }) {
  return (
    <Card>
      <EmptyState icon={<AlertTriangle className="w-5 h-5" />} title="Could not be read" description={`${what} could not be read. Refresh the page to try again.`} />
    </Card>
  );
}

/** "Page 2 of 5" with its links; nothing for a single page. */
export function Pager({ page, total, size, href }: { page: number; total: number; size: number; href: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages === 1) return null;
  const link = (to: number, label: string) =>
    to < 1 || to > pages ? <span className="text-muted/50">{label}</span> : <Link href={href(to)} className="hover:text-ink underline">{label}</Link>;
  return (
    <nav className="mt-3 flex items-center space-x-4 text-xs text-muted" aria-label="Pages">
      {link(page - 1, "Newer")}
      <span>Page {page} of {pages}</span>
      {link(page + 1, "Older")}
    </nav>
  );
}

export const Th = ({ children, right }: { children?: ReactNode; right?: boolean }) => (
  <th className={`${right ? "text-right" : "text-left"} px-4 py-2 font-medium whitespace-nowrap`}>{children}</th>
);
export const THEAD = "bg-canvas text-xs uppercase tracking-wide text-muted";

/** A page number from the address; anything else is the first page. */
export function pageNumber(v: string | string[] | undefined): number {
  const n = typeof v === "string" && /^\d{1,6}$/.test(v) ? Number(v) : 1;
  return Math.max(1, n);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An id from the address; anything else is none. */
export const idFrom = (v: string | string[] | undefined): string | null => (typeof v === "string" && UUID.test(v) ? v : null);

/** How a person is named: the address, or what is known of a person without one. */
export const personName = (emails: Map<string, string> | "unreadable", id: string, gone: string): string =>
  emails === "unreadable" ? `Name not read (${id.slice(0, 8)})` : (emails.get(id) ?? gone);
