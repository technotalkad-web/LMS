import { notFound, redirect } from "next/navigation";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { AdminPageHeader, Card } from "@/components/admin";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import { crmEnabled } from "@/lib/integrations/flag";
import { hasCompletionWebhook, readCoursePreview, type PreviewDetail } from "@/lib/preview/runs";
import { resolveEmailsStrict } from "@/lib/users/emails";
import { mayDeletePreviews, maySeePreviewReports } from "../access";
import { DeletePreviewButton } from "../delete-client";
import { idFrom, NotAvailable, NotRead, NOT_OFFICIAL, personName, PreviewMark, Th, THEAD } from "../parts";
import { scoreWords, secondsWords, timeWords } from "../words";

/**
 * One course preview: what it stored, question by question, so a tester can
 * see that the course's data arrives (ADR 0024 step 84). An earlier staff
 * attempt has no page here.
 *
 * Calls beside the page guard's: at most 5 (the preview, its statements'
 * count, its answers, the tester's address, the CRM setting).
 */
export const dynamic = "force-dynamic";

export default async function PreviewPage({ params }: { params: Promise<{ org: string; attemptId: string }> }) {
  const { org: orgSlug, attemptId } = await params;
  const access = await requireOrgAccess(orgSlug);
  if (!maySeePreviewReports(access.role)) redirect(`/${orgSlug}/dashboard?denied=1`);
  const id = idFrom(attemptId);
  if (!id) notFound();

  const svc = createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const read = await readCoursePreview(svc, access.org.id, id);
  if (read.state === "unavailable") return <NotAvailable />;
  if (read.state === "failed") return <NotRead what="This preview" />;
  if (!read.detail) notFound();
  const { preview: p } = read.detail;
  const done = p.progress === "completed";
  const [mayDelete, emails, webhook] = await Promise.all([
    mayDeletePreviews(access),
    resolveEmailsStrict(svc, [p.userId]),
    done && crmEnabled() ? hasCompletionWebhook(svc, access.org.id) : Promise.resolve(false),
  ]);
  const tester = personName(emails, p.userId, "Unknown person");

  return (
    <div className="max-w-5xl">
      <AdminPageHeader
        title={p.courseTitle}
        description={`${NOT_OFFICIAL}. Previewed by ${tester}, version ${p.version}.`}
        action={
          mayDelete && (
            <DeletePreviewButton
              orgSlug={orgSlug}
              attemptId={p.id}
              what={`One preview of ${p.courseTitle} by ${tester}, started ${timeWords(p.startedAt)}`}
              afterHref={`/${orgSlug}/preview-reports`}
            />
          )
        }
      />
      <Facts detail={read.detail} />
      <Answers detail={read.detail} />
      {done && <WouldHaveDone webhook={webhook} />}
    </div>
  );
}

function Facts({ detail: { preview: p, statements, answerCount } }: { detail: PreviewDetail }) {
  const facts: Array<[string, string]> = [
    ["Started", timeWords(p.startedAt)],
    ["Last activity", timeWords(p.lastActivityAt)],
    ["Status", p.progress === "completed" ? "Completed" : p.progress === "closed" ? "Closed" : "In progress"],
    ["Result", p.result === "passed" ? "Passed" : p.result === "failed" ? "Failed" : "-"],
    ["Score", scoreWords(p.score)],
    ["Start to end", secondsWords(p.seconds)],
    ["Course rule met", p.meetsRule === null ? "-" : p.meetsRule ? "Yes" : "No, a pass is needed"],
    ["Answers stored", String(answerCount)],
    ...(statements === null ? [] : [["Statements stored", String(statements)] as [string, string]]),
  ];
  return (
    <Card className="p-5 mb-8">
      <PreviewMark />
      <dl className="mt-1 -mx-2 grid grid-cols-2 sm:grid-cols-3 text-sm" data-testid="preview-facts">
        {facts.map(([label, value]) => (
          <div key={label} className="p-2">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="mt-0.5">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** SCORM writes matching answers as "a[.]1[,]b[.]2". */
const answerWords = (s: string | undefined) => (s ? s.replace(/\[,\]/g, ", ").replace(/\[\.\]/g, " - ").replace(/\[:\]/g, ": ") : "-");

function Answers({ detail: { answers, answerCount } }: { detail: PreviewDetail }) {
  return (
    <section className="mb-8">
      <h2 className="serif text-xl text-ink mb-3">Answers</h2>
      {answers.length === 0 ? (
        <Card className="p-5 text-sm text-muted">No answers are stored for this preview. Some courses send only a score.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="preview-answers">
            <thead className={THEAD}>
              <tr>
                <Th>#</Th>
                <Th>Question</Th>
                <Th>Type</Th>
                <Th>Answer</Th>
                <Th>Correct answer</Th>
                <Th>Result</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {answers.map((a, i) => (
                <tr key={`${a.id}-${i}`} className="align-top">
                  <td className="px-4 py-3 text-xs text-muted tabular-nums">{i + 1}</td>
                  <td className="px-4 py-3">
                    <div>{a.name ?? a.id}</div>
                    {a.description && <div className="text-xs text-muted mt-0.5">{a.description}</div>}
                  </td>
                  <td className="px-4 py-3 text-xs">{a.type}</td>
                  <td className="px-4 py-3 text-xs font-mono break-all">{answerWords(a.response)}</td>
                  <td className="px-4 py-3 text-xs font-mono break-all">{answerWords(a.correctResponse)}</td>
                  <td className="px-4 py-3 text-xs">{a.success === true ? "Correct" : a.success === false ? "Wrong" : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {answerCount > answers.length && answers.length > 0 && (
        <p className="mt-2 text-xs text-muted">Showing the first {answers.length} of {answerCount} answers.</p>
      )}
    </section>
  );
}

/** What a learner's first completion of this course would set off. Labels only: nothing is sent or written. */
function WouldHaveDone({ webhook }: { webhook: boolean | null }) {
  return (
    <section>
      <h2 className="serif text-xl text-ink mb-1">What a learner&apos;s completion would do</h2>
      <p className="text-sm text-muted mb-3">This preview did none of it.</p>
      <ul className="text-sm list-disc pl-5 space-y-1" data-testid="preview-would-do">
        <li>Email: the course completion message, if this organisation has its email set up.</li>
        <li>
          CRM:{" "}
          {webhook === null ? "the setting could not be read." : webhook ? "one completion message." : "no message, as the CRM connection is not set up."}
        </li>
        <li>Points: counted under this organisation&apos;s rules.</li>
      </ul>
    </section>
  );
}
