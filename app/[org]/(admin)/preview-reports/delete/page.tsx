import { redirect } from "next/navigation";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { AdminPageHeader, Card, EmptyState } from "@/components/admin";
import { History } from "lucide-react";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import {
  courseTitles,
  DELETIONS_PER_PAGE,
  KEPT_PER_PAGE,
  listKeptStaffAttempts,
  listPreviewDeletions,
  readPreviewChoices,
  type PreviewDeletion,
} from "@/lib/preview/runs";
import { resolveEmailsStrict } from "@/lib/users/emails";
import { CsvButton } from "../../reports/_components/csv-button";
import { mayDeletePreviews, maySeePreviewReports } from "../access";
import { DeleteChoices } from "../delete-client";
import { NotAvailable, NotRead, NOT_OFFICIAL, pageNumber, Pager, personName, PreviewMark, Th, THEAD } from "../parts";
import { countWords, keptWords, plural, scopeWords, timeWords } from "../words";

/**
 * "Delete preview data" (ADR 0024 step 99): the organisation's totals, the
 * selections with their summary and confirmation, the deletion history, and
 * the read-only list of earlier staff attempts (step 82). A data analyst sees
 * it without the selections.
 *
 * Calls beside the page guard's: 5 reads (the newest previews, the oldest, the
 * history, the kept attempts, the history's course titles), one more for each
 * of the two lists whose page no longer exists, and one for every 150 people
 * named. At most 14: the lists are made from one read of CHOICE_ROWS previews.
 * Held by tests/unit/preview-reports-pages.test.ts.
 */
export const dynamic = "force-dynamic";

const text = (v: unknown) => (typeof v === "string" ? v : null);

export default async function DeletePreviewDataPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<{ history?: string; kept?: string }>;
}) {
  const { org: orgSlug } = await params;
  const sp = await searchParams;
  const access = await requireOrgAccess(orgSlug);
  if (!maySeePreviewReports(access.role)) redirect(`/${orgSlug}/dashboard?denied=1`);
  const mayDelete = await mayDeletePreviews(access);
  const { org, user } = access;

  const svc = createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const [choices, history, kept] = await Promise.all([
    readPreviewChoices(svc, org.id),
    listPreviewDeletions(svc, org.id, pageNumber(sp.history)),
    listKeptStaffAttempts(svc, org.id, pageNumber(sp.kept)),
  ]);
  const title = mayDelete ? "Delete preview data" : "Preview data";
  if ([choices, history, kept].some((r) => r.state === "unavailable")) {
    return (
      <div>
        <AdminPageHeader title={title} description={`${NOT_OFFICIAL}.`} />
        <NotAvailable />
      </div>
    );
  }

  const deletions = history.state === "ok" ? history.deletions : [];
  const [emails, titles] = await Promise.all([
    resolveEmailsStrict(svc, [
      ...(choices.state === "ok" && mayDelete ? choices.testers.map((t) => t.userId) : []),
      ...deletions.flatMap((d) => [d.actorId, text(d.scope.user_id) ?? ""]),
      ...(kept.state === "ok" ? kept.attempts.map((a) => a.userId) : []),
    ]),
    courseTitles(svc, org.id, [...new Set(deletions.flatMap((d) => (d.reason === "manual" && text(d.scope.course_id)) || []))]),
  ]);
  const names = {
    course: (id: string) => (titles === "unreadable" ? "a course (name not read)" : (titles.get(id) ?? "a course that was deleted")),
    tester: (id: string) => personName(emails, id, "a former member"),
  };
  const href = (o: { history?: number; kept?: number }) => {
    const at = { history: history.state === "ok" ? history.page : 1, kept: kept.state === "ok" ? kept.page : 1, ...o };
    return `/${orgSlug}/preview-reports/delete?history=${at.history}&kept=${at.kept}`;
  };

  return (
    <div className="max-w-5xl">
      <AdminPageHeader title={title} description={`${NOT_OFFICIAL}. Nothing here is deleted unless an admin deletes it.`} />

      <section className="mb-10">
        {choices.state !== "ok" ? (
          <NotRead what="The preview data" />
        ) : (
          <>
            <p className="text-sm mb-5" data-testid="preview-totals">
              {choices.total === 0
                ? "This organisation has no preview data."
                : `This organisation has ${plural(choices.total, "preview")}. The oldest is from ${choices.oldestAt ? timeWords(choices.oldestAt) : "an unknown date"}.`}
            </p>
            {mayDelete && choices.total > 0 && (
              <Card className="p-5">
                <DeleteChoices
                  orgSlug={orgSlug}
                  total={choices.total}
                  // The admin's own previews are offered first (step 99).
                  testers={choices.testers
                    .map((t) => ({ id: t.userId, label: `${personName(emails, t.userId, "Unknown person")}${t.userId === user.id ? " (you)" : ""}` }))
                    .sort((a, b) => Number(b.id === user.id) - Number(a.id === user.id) || a.label.localeCompare(b.label))}
                  courses={choices.courses.map((c) => ({ id: c.courseId, label: c.title }))}
                />
                {choices.more && (
                  <p className="mt-4 text-xs text-muted">
                    The two lists come from the newest previews only. A single older preview can be deleted in Preview Reports.
                  </p>
                )}
              </Card>
            )}
          </>
        )}
      </section>

      <section className="mb-10">
        <h2 className="serif text-xl text-ink mb-3">Deletion history</h2>
        {history.state !== "ok" ? (
          <NotRead what="The deletion history" />
        ) : deletions.length === 0 ? (
          <Card>
            <EmptyState icon={<History className="w-5 h-5" />} title="Nothing was deleted yet" />
          </Card>
        ) : (
          <>
            <Card className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="deletion-history">
                <thead className={THEAD}>
                  <tr>
                    <Th>When</Th>
                    <Th>Who</Th>
                    <Th>What</Th>
                    <Th>How many</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {deletions.map((d) => (
                    <tr key={d.id} data-testid="deletion-row" data-deletion={d.id}>
                      <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">{timeWords(d.at)}</td>
                      <td className="px-4 py-3 break-all">{personName(emails, d.actorId, "Former member")}</td>
                      <td className="px-4 py-3">{scopeWords(d.reason, d.scope, names)}</td>
                      <td className="px-4 py-3">
                        {countWords(d.counts)}
                        {d.keptIds.length > 0 && <div className="text-xs text-muted">{keptWords(d.keptIds.length)}</div>}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <CsvButton filename={`deleted-previews-${d.at.slice(0, 10)}-${d.id.slice(0, 8)}.csv`} header={["kind", "id"]} rows={deletedIds(d)} label="Download ids" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Pager page={history.page} total={history.total} size={DELETIONS_PER_PAGE} href={(page) => href({ history: page })} />
          </>
        )}
      </section>

      {kept.state !== "ok" ? (
        <section>
          <h2 className="serif text-xl text-ink mb-3">Kept earlier staff attempts</h2>
          <NotRead what="The earlier staff attempts" />
        </section>
      ) : (
        kept.total > 0 && (
          <section data-testid="kept-attempts">
            <h2 className="serif text-xl text-ink">Kept earlier staff attempts</h2>
            <p className="text-sm text-muted mt-1 mb-3">These are kept and cannot be deleted.</p>
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className={THEAD}>
                  <tr>
                    <Th>Course</Th>
                    <Th>Person</Th>
                    <Th>Started</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {kept.attempts.map((a) => (
                    <tr key={a.id} data-testid="kept-row" data-attempt={a.id}>
                      <td className="px-4 py-3">
                        {a.courseTitle} <span className="ml-2"><PreviewMark /></span>
                      </td>
                      <td className="px-4 py-3 break-all">{personName(emails, a.userId, "Unknown person")}</td>
                      <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">{timeWords(a.startedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Pager page={kept.page} total={kept.total} size={KEPT_PER_PAGE} href={(page) => href({ kept: page })} />
          </section>
        )
      )}
    </div>
  );
}

const deletedIds = (d: PreviewDeletion): string[][] => [...d.attemptIds.map((id) => ["preview", id]), ...d.runIds.map((id) => ["test run", id])];
