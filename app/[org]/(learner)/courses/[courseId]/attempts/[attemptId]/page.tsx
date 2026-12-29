import Link from "next/link";
import { redirect } from "next/navigation";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import { createClient } from "@/lib/supabase/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { extractInteractionsFromXapi } from "@/lib/interactions/extract-xapi";
import { extractInteractionsFromCmi } from "@/lib/interactions/extract-cmi";
import type { Interaction } from "@/lib/interactions/types";
import type { CmiData } from "@/lib/scorm/types";
import type { XapiStatement } from "@/lib/xapi/types";
import { officialFailedAttemptId } from "@/lib/scoring/attempt-kind";
import {
  NOT_APPLIED_CHIP,
  REMEDY_ADMIN_LINE,
  attemptBlockModel,
  ignoredPassStatementIds,
  notAppliedNotice,
  readIgnoredRecord,
} from "@/lib/xapi/ignored-pass";

type Attempt = {
  id: string;
  user_id: string;
  organization_id: string;
  course_version_id: string;
  completion_status: "in_progress" | "completed";
  success_status: "unknown" | "passed" | "failed";
  status: string;
  score: number | null;
  started_at: string;
  completed_at: string | null;
  cmi_data: CmiData;
  /** 0104 (ADR 0017); undefined on a database without it. */
  ignored_pass?: unknown;
  /** The path the attempt was made in; null for an Individual or a journey attempt. */
  learning_path_id?: string | null;
};

type Version = {
  id: string;
  course_id: string;
  manifest_type: "scorm12" | "cmi5" | "xapi";
  version_number: number;
};

type Course = {
  id: string;
  title: string;
  organization_id: string;
  is_active?: boolean;
};

export default async function AttemptDetailPage({
  params,
}: {
  params: Promise<{ org: string; courseId: string; attemptId: string }>;
}) {
  const { org: orgSlug, courseId, attemptId } = await params;
  const { org, role, user } = await requireOrgAccess(orgSlug);
  const isAdmin = role === "super_owner" || role === "admin";

  const supabase = await createClient();
  // select("*") for 0104 deploy safety (ignored_pass): this read already takes
  // cmi_data, so the column is all it adds.
  const { data: attemptRow } = await supabase
    .from("course_attempts")
    .select("*")
    .eq("id", attemptId)
    .maybeSingle();

  if (!attemptRow) redirect(`/${orgSlug}/courses/${courseId}`);
  const a = attemptRow as Attempt;

  // Non-admins can only see their own attempts.
  if (!isAdmin && a.user_id !== user.id) {
    redirect(`/${orgSlug}/courses/${courseId}`);
  }
  if (a.organization_id !== org.id) {
    redirect(`/${orgSlug}/dashboard`);
  }

  // Load course + version for context.
  const { data: versionRow } = await supabase
    .from("course_versions")
    .select("id, course_id, manifest_type, version_number")
    .eq("id", a.course_version_id)
    .maybeSingle();
  const v = (versionRow ?? null) as Version | null;
  if (!v) redirect(`/${orgSlug}/courses/${courseId}`);

  // The attempt's own course, never the address's: the rules below (0072's
  // hidden history, the inactive course) would otherwise be read from any
  // other course named in the address.
  // select("*") for 0072 deploy safety (show_attempts_history).
  const { data: courseRow } = await supabase
    .from("courses")
    .select("*")
    .eq("id", v.course_id)
    .eq("organization_id", org.id)
    .maybeSingle();
  const c = (courseRow ?? null) as Course | null;
  if (!c) redirect(`/${orgSlug}/courses/${courseId}`);

  // ADR 0024 O5-d (the owner's O5 answer): an inactive course, or an attempt
  // of an inactive path, is closed to the learner, completed or in progress,
  // until an admin makes it active again. Nothing is deleted, and an admin
  // still opens the record from the reports. An attempt with a path costs one
  // read more; a path that could not be read is not taken for active.
  if (!isAdmin) {
    if (c.is_active === false) redirect(`/${orgSlug}/dashboard`);
    if (a.learning_path_id) {
      const { data: pathRow, error: pathErr } = await supabase
        .from("learning_paths")
        .select("is_active")
        .eq("id", a.learning_path_id)
        .eq("organization_id", org.id)
        .maybeSingle();
      if (pathErr || !pathRow || (pathRow as { is_active?: boolean | null }).is_active === false) {
        redirect(`/${orgSlug}/dashboard`);
      }
    }
  }

  // 0072: when the admin hid the attempts history for this course, the
  // per-attempt breakdown is off-limits to learners too (no deep links).
  if (
    !isAdmin &&
    (c as { show_attempts_history?: boolean }).show_attempts_history === false
  ) {
    redirect(`/${orgSlug}/courses/${courseId}`);
  }

  // Pull statements (cmi5 / xAPI) and extract interactions.
  let interactions: Interaction[] = [];
  let rawStatements: XapiStatement[] = [];
  const usesXapi = v.manifest_type === "cmi5" || v.manifest_type === "xapi";
  if (usesXapi) {
    const { data: stmts } = await supabase
      .from("xapi_statements")
      .select("raw, stored")
      .eq("attempt_id", a.id)
      .order("stored", { ascending: true });
    rawStatements = ((stmts ?? []) as Array<{ raw: XapiStatement }>).map(
      (r) => r.raw
    );
    interactions = extractInteractionsFromXapi(rawStatements);
  } else {
    interactions = extractInteractionsFromCmi(a.cmi_data ?? {});
  }

  // Look up the learner email (admins only).
  let learnerEmail: string | null = null;
  if (isAdmin) {
    const svc = createServiceClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } }
    );
    const { data: u } = await svc.auth.admin.getUserById(a.user_id);
    learnerEmail = u?.user?.email ?? null;
  } else {
    learnerEmail = user.email ?? null;
  }

  // ADR 0017 step 15: the guard's record, under its heading; the chip on each ignored pass.
  const ignoredBlock = attemptBlockModel(a.ignored_pass);
  const ignoredRecord = readIgnoredRecord(a.ignored_pass);
  const ignoredPassIds = new Set(ignoredPassStatementIds(a.ignored_pass));
  // The block's sentence names the official result, so it shows only on the official
  // attempt, by the course page's own condition. A failed or empty read leaves it
  // absent. Three subrequests, on a row with an ignored pass only.
  const officialSentence =
    ignoredBlock?.showNotice === true && (await officialFailedAttemptId(supabase, a.user_id, v.course_id)) === a.id;

  const correctCount = interactions.filter((i) => i.success === true).length;
  const wrongCount = interactions.filter((i) => i.success === false).length;
  const ungradedCount = interactions.filter((i) => i.success === null).length;

  const durationMs =
    a.completed_at && a.started_at
      ? new Date(a.completed_at).getTime() - new Date(a.started_at).getTime()
      : null;

  // ADR 0004 step 10: an abandoned attempt is a neutral, terminal "reset",
  // never "In progress" (same rule and wording as the course page's pill).
  const isReset = a.status === "abandoned" && a.completion_status !== "completed";
  const completionLabel = isReset
    ? "Reset — module updated"
    : a.completion_status === "completed"
      ? "Completed"
      : "In progress";

  // A learner's own attempt of a path goes back to the path, whose page links
  // here; everyone else to the course. The course's name, which is the link's
  // text otherwise, then stands with the other facts.
  const toPath = a.user_id === user.id && !!a.learning_path_id;
  const back = toPath
    ? { href: `/${orgSlug}/paths/${a.learning_path_id}`, label: "Back to path" }
    : { href: `/${orgSlug}/courses/${c.id}`, label: c.title };

  return (
    <div className="max-w-5xl">
      <Link
        href={back.href}
        className="text-muted text-sm hover:text-ink transition-colors"
      >
        {back.label}
      </Link>

      <div className="mt-2 mb-8">
        <h1 className="serif text-4xl mb-2">Attempt detail</h1>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
          {toPath && (
            <span>
              Course: <span className="text-ink">{c.title}</span>
            </span>
          )}
          <span>
            Learner:{" "}
            <span className="text-ink">{learnerEmail ?? a.user_id.slice(0, 8)}</span>
          </span>
          <span>
            Standard: <span className="text-ink">{v.manifest_type}</span>
          </span>
          <span>
            Version: <span className="text-ink">v{v.version_number}</span>
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8 text-sm">
        <Stat
          label="Completion"
          value={completionLabel}
          tone={a.completion_status === "completed" ? "ink" : "muted"}
          testId="attempt-completion"
        />
        <Stat
          label="Result"
          value={
            a.success_status === "passed"
              ? "Passed"
              : a.success_status === "failed"
              ? "Failed"
              : "Not graded"
          }
          tone={
            a.success_status === "passed"
              ? "green"
              : a.success_status === "failed"
              ? "red"
              : "muted"
          }
        />
        <Stat
          label="Score"
          value={a.score === null ? "-" : `${(a.score * 100).toFixed(2)}%`}
        />
        <Stat label="Time on course" value={fmtDuration(durationMs)} />
      </div>

      {ignoredBlock && (
        <div className="border border-line rounded-lg bg-paper p-5 mb-8 text-sm" data-testid="ignored-pass-block">
          <h2 className="serif text-xl mb-2" data-testid="ignored-pass-heading">
            {ignoredBlock.heading}
          </h2>
          {officialSentence && ignoredRecord && (
            <p className="mb-3" data-testid="ignored-pass-notice">
              {notAppliedNotice(ignoredRecord.failed)}
            </p>
          )}
          <div className="text-xs text-muted space-y-1">
            <div>{ignoredBlock.engineLine}</div>
            <div>{ignoredBlock.failedLine}</div>
            {ignoredBlock.countLine && <div data-testid="ignored-pass-count">{ignoredBlock.countLine}</div>}
          </div>
          <ul className="mt-3 space-y-1 text-xs">
            {ignoredBlock.entries.map((e) => (
              <li key={e.key} data-testid="ignored-pass-entry">
                <div>{e.line}</div>
                {isAdmin && e.adminNote && <div className="text-[10px] text-muted">{e.adminNote}</div>}
              </li>
            ))}
          </ul>
          {isAdmin && ignoredBlock.showNotice && (
            <p className="mt-3 text-xs text-muted" data-testid="ignored-pass-remedy">
              {REMEDY_ADMIN_LINE}
            </p>
          )}
        </div>
      )}

      <div className="flex items-baseline justify-between mb-3">
        <h2 className="serif text-2xl">Interactions</h2>
        <div className="text-xs text-muted">
          <span className="text-emerald-700">{correctCount} correct</span>
          {" · "}
          <span className="text-red-700">{wrongCount} wrong</span>
          {ungradedCount > 0 && (
            <>
              {" · "}
              <span>{ungradedCount} ungraded</span>
            </>
          )}
        </div>
      </div>

      {interactions.length === 0 ? (
        <div className="border border-line rounded-lg bg-paper p-6 text-muted text-sm">
          No interaction data captured for this attempt. Some courses only
          track aggregate completion; per-question detail is only available
          if the package itself reports it (cmi5 <code>answered</code>{" "}
          statements or SCORM <code>cmi.interactions.*</code>).
        </div>
      ) : (
        <div className="border border-line rounded-lg bg-paper overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-canvas text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="text-left px-4 py-2 font-medium w-8">#</th>
                <th className="text-left px-4 py-2 font-medium">Question</th>
                <th className="text-left px-4 py-2 font-medium">Type</th>
                <th className="text-left px-4 py-2 font-medium">Response</th>
                <th className="text-left px-4 py-2 font-medium">Correct answer</th>
                <th className="text-left px-4 py-2 font-medium">Result</th>
                <th className="text-right px-4 py-2 font-medium">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {interactions.map((it, i) => (
                <tr key={`${it.id}-${i}`} className="align-top">
                  <td className="px-4 py-3 text-muted text-xs tabular-nums">
                    {i + 1}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium">
                      {it.name ?? it.id ?? "(unnamed)"}
                    </div>
                    {it.description && (
                      <div className="text-xs text-muted mt-0.5">
                        {it.description}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 text-[10px] uppercase tracking-wide bg-canvas border border-line rounded-full">
                      {it.type}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs font-mono break-all">
                    {fmtAnswer(it.response) || "-"}
                  </td>
                  <td className="px-4 py-3 text-xs font-mono break-all">
                    {fmtAnswer(it.correctResponse) || "-"}
                  </td>
                  <td className="px-4 py-3">
                    <ResultPill success={it.success} />
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-muted whitespace-nowrap">
                    {fmtIsoDuration(it.duration)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {usesXapi && rawStatements.length > 0 && (
        <details className="mt-10 border border-line rounded-lg bg-paper">
          <summary className="px-5 py-3 cursor-pointer text-sm font-medium">
            Raw xAPI statements ({rawStatements.length})
          </summary>
          <div className="px-5 pb-4">
            <ol className="space-y-2 text-xs">
              {rawStatements.map((s, i) => (
                <li
                  key={i}
                  className="border-t border-line pt-2 grid grid-cols-[auto_1fr] gap-x-4"
                >
                  <span className="text-muted tabular-nums">{i + 1}</span>
                  <div className="min-w-0">
                    <div className="font-medium">
                      {(s.verb?.id ?? "").split("/").pop()}
                      {s.id && ignoredPassIds.has(s.id) && (
                        <span
                          className="ml-2 px-2 py-0.5 rounded-full text-[10px] bg-red-100 text-red-800 border border-red-200"
                          data-testid="ignored-pass-chip"
                        >
                          {NOT_APPLIED_CHIP}
                        </span>
                      )}
                    </div>
                    <pre className="text-[10px] whitespace-pre-wrap break-all bg-canvas p-2 rounded mt-1 max-h-40 overflow-auto">
                      {JSON.stringify(s, null, 2)}
                    </pre>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </details>
      )}
    </div>
  );
}

function ResultPill({ success }: { success: boolean | null }) {
  if (success === true) {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-emerald-100 text-emerald-800 border border-emerald-200">
        Correct
      </span>
    );
  }
  if (success === false) {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-red-100 text-red-800 border border-red-200">
        Wrong
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wide bg-canvas text-muted border border-line">
      -
    </span>
  );
}

function Stat({
  label,
  value,
  tone = "ink",
  testId,
}: {
  label: string;
  value: string;
  tone?: "ink" | "muted" | "green" | "red";
  testId?: string;
}) {
  const toneCls =
    tone === "green"
      ? "text-emerald-700"
      : tone === "red"
      ? "text-red-700"
      : tone === "muted"
      ? "text-muted"
      : "text-ink";
  return (
    <div className="border border-line rounded-lg bg-paper p-4">
      <div className="text-xs text-muted uppercase tracking-wide">{label}</div>
      <div className={`serif text-2xl mt-1 ${toneCls}`} data-testid={testId}>
        {value}
      </div>
    </div>
  );
}

function fmtAnswer(s: string | undefined): string {
  if (!s) return "";
  // SCORM packs matching/sequencing responses as "a[.]1[,]b[.]2"; cmi5
  // uses simpler comma-separated lists. Light prettify either way.
  return s
    .replace(/\[,\]/g, ", ")
    .replace(/\[\.\]/g, " - ")
    .replace(/\[:\]/g, ": ");
}

function fmtIsoDuration(s: string | undefined): string {
  if (!s) return "-";
  // Accept ISO 8601 (PT5.2S) and SCORM (00:00:05.20)
  const m = s.match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (m) {
    const h = parseFloat(m[1] ?? "0");
    const min = parseFloat(m[2] ?? "0");
    const sec = parseFloat(m[3] ?? "0");
    const total = Math.round(h * 3600 + min * 60 + sec);
    return formatSeconds(total);
  }
  const c = s.match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/);
  if (c) {
    const total = Math.round(
      parseInt(c[1], 10) * 3600 + parseInt(c[2], 10) * 60 + parseFloat(c[3])
    );
    return formatSeconds(total);
  }
  return s;
}

function formatSeconds(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function fmtDuration(ms: number | null): string {
  if (ms === null) return "-";
  return formatSeconds(Math.round(ms / 1000));
}
