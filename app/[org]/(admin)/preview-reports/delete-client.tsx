"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { previewDeleteFlow, type FlowEnd, type Scope, type Summary } from "./delete-flow";
import { countLines, countWords, keptWords, timeWords } from "./words";

type Stage =
  | { at: "checking"; what: string }
  | { at: "ask"; what: string; summary: Summary; settle: (yes: boolean) => void }
  | { at: "deleting"; what: string }
  | { at: "end"; what: string; end: Exclude<FlowEnd, { is: "cancelled" }> };

/**
 * The delete with its dialog (ADR 0024 step 99): the summary, the question,
 * the result. The page is read again when the result is closed, so the row
 * that was deleted does not take its own result away.
 */
function usePreviewDelete(orgSlug: string, afterHref?: string) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage | null>(null);

  async function start(scope: Scope, what: string) {
    if (stage) return;
    setStage({ at: "checking", what });
    const end = await previewDeleteFlow(orgSlug, scope, {
      ask: (summary) =>
        new Promise<boolean>((resolve) =>
          setStage({
            at: "ask",
            what,
            summary,
            settle: (yes) => {
              setStage(yes ? { at: "deleting", what } : null);
              resolve(yes);
            },
          })
        ),
      send: async (body) => {
        try {
          const res = await fetch("/api/preview/purge", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          return { status: res.status, answer: await res.json().catch(() => ({})) };
        } catch {
          return { status: 0, answer: {} };
        }
      },
    });
    setStage(end.is === "cancelled" ? null : { at: "end", what, end });
  }

  function close(end: Exclude<FlowEnd, { is: "cancelled" }>) {
    setStage(null);
    if (end.is === "deleted" && afterHref) router.push(afterHref);
    else router.refresh();
  }

  const dialog = stage && <DeleteDialog orgSlug={orgSlug} stage={stage} onClose={close} />;
  return { start, busy: stage !== null, dialog };
}

const QUIET = "px-4 py-2 rounded-lg border border-line text-sm text-muted hover:text-ink hover:border-ink transition-colors";
const RED = "px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700 transition-colors";

function DeleteDialog({
  orgSlug,
  stage,
  onClose,
}: {
  orgSlug: string;
  stage: Stage;
  onClose: (end: Exclude<FlowEnd, { is: "cancelled" }>) => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const waiting = stage.at === "checking" || stage.at === "deleting";
  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (stage.at === "ask") stage.settle(false);
      if (stage.at === "end") onClose(stage.end);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stage, onClose]);

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 text-left whitespace-normal" role="dialog" aria-modal="true" aria-labelledby="preview-delete-title" data-testid="preview-delete-dialog">
      <div className="absolute inset-0 bg-ink/40" />
      <div className="relative w-full max-w-md max-h-full overflow-y-auto rounded-2xl border border-line bg-paper p-6 shadow-2xl">
        <h2 id="preview-delete-title" className="serif text-lg text-ink">
          {stage.at === "end" ? (stage.end.is === "deleted" ? "Deleted" : stage.end.is === "nothing" ? "Nothing to delete" : "Not done") : "Delete preview data"}
        </h2>
        <p className="mt-1 text-sm text-muted" data-testid="preview-delete-what">{stage.what}</p>

        {waiting && (
          <p className="mt-4 text-sm text-ink" role="status">
            {stage.at === "checking" ? "Counting what would be deleted…" : "Deleting…"}
          </p>
        )}

        {stage.at === "ask" && (
          <>
            {stage.summary.changed && (
              <p className="mt-4 text-sm text-amber-800" data-testid="preview-delete-changed">
                The selection changed. Nothing was deleted yet. This is the new summary.
              </p>
            )}
            <CountTable counts={stage.summary.counts} />
            <KeptLine orgSlug={orgSlug} n={stage.summary.kept} ids={stage.summary.keptIds} />
            <p className="mt-4 text-sm text-ink flex items-start">
              <AlertTriangle className="w-4 h-4 mr-2 mt-0.5 shrink-0 text-red-600" aria-hidden />
              This cannot be undone. Official learner records are not affected.
            </p>
            <div className="mt-6 flex justify-end space-x-2">
              <button ref={first} type="button" className={QUIET} onClick={() => stage.settle(false)}>Cancel</button>
              <button type="button" className={RED} onClick={() => stage.settle(true)} data-testid="preview-delete-confirm">Delete</button>
            </div>
          </>
        )}

        {stage.at === "end" && (
          <>
            {stage.end.is === "deleted" && (
              <p className="mt-4 text-sm text-ink" data-testid="preview-delete-result">
                {countWords(stage.end.result.counts)}
                {stage.end.result.at ? `, ${timeWords(stage.end.result.at)}` : ""}
                {stage.end.result.by ? `, by ${stage.end.result.by}` : ""}.
                {stage.end.result.kept > 0 ? ` ${keptWords(stage.end.result.kept)}.` : ""}
              </p>
            )}
            {stage.end.is === "nothing" && (
              <p className="mt-4 text-sm text-ink">
                {stage.end.kept > 0 ? `${keptWords(stage.end.kept)}. Nothing else is in this selection.` : "There is no preview data in this selection."}
              </p>
            )}
            {stage.end.is === "error" && <p className="mt-4 text-sm text-red-700" role="alert">{stage.end.message}</p>}
            <div className="mt-6 flex justify-end">
              <button ref={first} type="button" className={QUIET} onClick={() => stage.at === "end" && onClose(stage.end)}>Close</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function CountTable({ counts }: { counts: Record<string, number> }) {
  return (
    <dl className="mt-4 text-sm divide-y divide-line border-y border-line" data-testid="preview-delete-counts">
      {countLines(counts).map((l) => (
        <div key={l.label} className="flex justify-between py-1.5">
          <dt className="text-muted">{l.label}</dt>
          <dd className="tabular-nums">{l.n}</dd>
        </div>
      ))}
      <div className="flex justify-between py-1.5 font-semibold">
        <dt>Records in all</dt>
        <dd className="tabular-nums">{counts.total ?? 0}</dd>
      </div>
    </dl>
  );
}

/** The previews set aside: an official record points at each, so they stay. */
function KeptLine({ orgSlug, n, ids }: { orgSlug: string; n: number; ids: string[] }) {
  if (n === 0) return null;
  return (
    <div className="mt-4 text-sm text-ink" data-testid="preview-delete-kept">
      {keptWords(n)}: an official record points at {n === 1 ? "it" : "them"}, so {n === 1 ? "it stays" : "they stay"}.
      <ul className="text-xs">
        {ids.slice(0, 10).map((id) => (
          <li key={id}>
            <Link href={`/${orgSlug}/preview-reports/${id}`} className="underline">Preview {id.slice(0, 8)}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The "Delete" of one preview. */
export function DeletePreviewButton({
  orgSlug,
  attemptId,
  what,
  afterHref,
}: {
  orgSlug: string;
  attemptId: string;
  what: string;
  afterHref?: string;
}) {
  const { start, busy, dialog } = usePreviewDelete(orgSlug, afterHref);
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => start({ attempt_id: attemptId }, what)}
        className="text-xs text-red-700 hover:underline disabled:opacity-40"
        data-testid="preview-delete-one"
      >
        Delete
      </button>
      {dialog}
    </>
  );
}

export type Choice = { id: string; label: string };
const SELECT = "w-full border border-line rounded-lg bg-paper px-3 py-2 text-sm";
const PICK = "shrink-0 ml-2 px-3 py-2 rounded-lg border border-red-200 text-sm text-red-700 hover:border-red-600 disabled:opacity-40";

/** The wider selections: one tester's previews, one course's, or all of the organisation's. */
export function DeleteChoices({ orgSlug, testers, courses, total }: { orgSlug: string; testers: Choice[]; courses: Choice[]; total: number }) {
  const { start, busy, dialog } = usePreviewDelete(orgSlug);
  const [tester, setTester] = useState(testers[0]?.id ?? "");
  const [course, setCourse] = useState(courses[0]?.id ?? "");
  // A list that lost its chosen entry (it was deleted) goes back to its first.
  const testerNow = testers.find((t) => t.id === tester) ?? testers[0];
  const courseNow = courses.find((c) => c.id === course) ?? courses[0];
  return (
    <div className="space-y-5 max-w-2xl" data-testid="preview-delete-choices">
      <div>
        <label htmlFor="preview-tester" className="block text-sm font-medium mb-1">One tester&apos;s previews</label>
        <div className="flex">
          <select id="preview-tester" className={SELECT} value={testerNow?.id ?? ""} onChange={(e) => setTester(e.target.value)}>
            {testers.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <button type="button" className={PICK} disabled={busy || !testerNow} onClick={() => testerNow && start({ user_id: testerNow.id }, `All previews by ${testerNow.label}`)}>
            Delete…
          </button>
        </div>
      </div>
      <div>
        <label htmlFor="preview-course" className="block text-sm font-medium mb-1">One course&apos;s previews</label>
        <div className="flex">
          <select id="preview-course" className={SELECT} value={courseNow?.id ?? ""} onChange={(e) => setCourse(e.target.value)}>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <button type="button" className={PICK} disabled={busy || !courseNow} onClick={() => courseNow && start({ course_id: courseNow.id }, `All previews of ${courseNow.label}`)}>
            Delete…
          </button>
        </div>
      </div>
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium">All preview data of this organisation</div>
        <button type="button" className={PICK} disabled={busy || total === 0} onClick={() => start({ organization: true }, "All preview data of this organisation")}>
          Delete…
        </button>
      </div>
      {dialog}
    </div>
  );
}
