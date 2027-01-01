import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { Eye } from "lucide-react";
import { AdminPageHeader, Card, EmptyState, StatusPill } from "@/components/admin";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import { listCoursePreviews, PREVIEWS_PER_PAGE, type CoursePreview } from "@/lib/preview/runs";
import { resolveEmailsStrict } from "@/lib/users/emails";
import { mayDeletePreviews, maySeePreviewReports } from "./access";
import { DeletePreviewButton } from "./delete-client";
import { idFrom, NotAvailable, NotRead, NOT_OFFICIAL, pageNumber, Pager, personName, PreviewMark, Th, THEAD } from "./parts";
import { scoreWords, secondsWords, timeWords } from "./words";

/**
 * Preview Reports: the course previews of every tester of the organisation
 * (ADR 0024 step 84, the course part; readings R9 and R25). Nothing here is an
 * official record, nothing links to an official report, and no official report
 * links here.
 *
 * Calls beside the page guard's: 2 (one page of previews, the testers'
 * addresses), 3 when the page asked for no longer exists. Held by
 * tests/unit/preview-reports-pages.test.ts.
 */
export const dynamic = "force-dynamic";

export default async function PreviewReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<{ page?: string; course?: string; tester?: string }>;
}) {
  const { org: orgSlug } = await params;
  const sp = await searchParams;
  const access = await requireOrgAccess(orgSlug);
  if (!maySeePreviewReports(access.role)) redirect(`/${orgSlug}/dashboard?denied=1`);
  const mayDelete = await mayDeletePreviews(access);
  const { org } = access;
  const base = `/${orgSlug}/preview-reports`;

  // The service role after the role check above: row security shows an analyst
  // no one else's attempt. Each read names the organisation.
  const svc = createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const courseId = idFrom(sp.course);
  const userId = idFrom(sp.tester);
  const list = await listCoursePreviews(svc, org.id, { page: pageNumber(sp.page), courseId, userId });
  const emails = list.state === "ok" ? await resolveEmailsStrict(svc, list.previews.map((p) => p.userId)) : new Map<string, string>();
  const filtered = !!(courseId || userId);
  const address = (o: { page?: number; course?: string | null; tester?: string | null }) => {
    const q = new URLSearchParams();
    if (o.course) q.set("course", o.course);
    if (o.tester) q.set("tester", o.tester);
    if (o.page && o.page > 1) q.set("page", String(o.page));
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };

  return (
    <div>
      <AdminPageHeader
        title="Preview Reports"
        description={`${NOT_OFFICIAL}. Each row is one time a staff member opened a course with Preview.`}
        action={
          list.state !== "unavailable" && (
            <Link href={`${base}/delete`} className="text-sm underline hover:text-ink text-muted">
              {mayDelete ? "Delete preview data" : "Preview data and history"}
            </Link>
          )
        }
      />
      {list.state === "unavailable" && <NotAvailable />}
      {list.state === "failed" && <NotRead what="The previews" />}
      {list.state === "ok" && (
        <>
          {filtered && (
            <p className="mb-3 text-sm text-muted">
              Showing {courseId ? "one course" : "every course"}, {userId ? "one tester" : "every tester"}.{" "}
              <Link href={base} className="underline hover:text-ink">Show all</Link>
            </p>
          )}
          {list.previews.length === 0 ? (
            <Card>
              <EmptyState
                icon={<Eye className="w-5 h-5" />}
                title="No previews"
                description={filtered ? "Nobody has a preview that matches." : "When a staff member opens a course with Preview, it shows here."}
              />
            </Card>
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="preview-list">
                <thead className={THEAD}>
                  <tr>
                    <Th>Course</Th>
                    <Th>Tester</Th>
                    <Th>Started</Th>
                    <Th>Last activity</Th>
                    <Th>Status</Th>
                    <Th>Result</Th>
                    <Th right>Score</Th>
                    <Th right>Start to end</Th>
                    <Th>Course rule met</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {list.previews.map((p) => {
                    const tester = personName(emails, p.userId, "Unknown person");
                    return (
                      <tr key={p.id} className="hover:bg-canvas/50" data-testid="preview-row" data-preview={p.id}>
                        <td className="px-4 py-3">
                          <Link href={address({ course: p.courseId, tester: userId })} className="hover:underline">{p.courseTitle}</Link>
                          <span className="ml-2 text-xs text-muted">v{p.version}</span>
                          <div className="mt-1"><PreviewMark /></div>
                        </td>
                        <td className="px-4 py-3 break-all">
                          <Link href={address({ course: courseId, tester: p.userId })} className="hover:underline">{tester}</Link>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">{timeWords(p.startedAt)}</td>
                        <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">{timeWords(p.lastActivityAt)}</td>
                        <td className="px-4 py-3"><ProgressPill progress={p.progress} /></td>
                        <td className="px-4 py-3">{p.result === "passed" ? "Passed" : p.result === "failed" ? "Failed" : "-"}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{scoreWords(p.score)}</td>
                        <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">{secondsWords(p.seconds)}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{ruleWords(p)}</td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <Link href={`${base}/${p.id}`} className="text-xs underline">Answers</Link>
                          {mayDelete && (
                            <span className="ml-3">
                              <DeletePreviewButton orgSlug={orgSlug} attemptId={p.id} what={`One preview of ${p.courseTitle} by ${tester}, started ${timeWords(p.startedAt)}`} />
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}
          <Pager page={list.page} total={list.total} size={PREVIEWS_PER_PAGE} href={(page) => address({ page, course: courseId, tester: userId })} />
        </>
      )}
    </div>
  );
}

function ProgressPill({ progress }: { progress: CoursePreview["progress"] }) {
  if (progress === "completed") return <StatusPill tone="success">Completed</StatusPill>;
  if (progress === "closed") return <StatusPill tone="neutral">Closed</StatusPill>;
  return <StatusPill tone="warning">In progress</StatusPill>;
}

/** Whether this preview would finish the course under its own rule. */
function ruleWords(p: CoursePreview): string {
  if (p.meetsRule === null) return "-";
  return p.meetsRule ? "Yes" : "No, a pass is needed";
}
