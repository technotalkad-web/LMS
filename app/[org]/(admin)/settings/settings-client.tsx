"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { mdToHtml } from "@/lib/notifications/templates";
import { substitute, KNOWN_TOKENS } from "@/lib/notifications/placeholders";
import type { NotificationEvent } from "@/lib/notifications/types";
import { ThumbnailPicker } from "../_components/thumbnail-picker";
import { Settings as SettingsIcon, Mail, Palette, FileText } from "lucide-react";
import { TabStrip, type Tab } from "@/components/admin";
import { LearnerThemeSection } from "./learner-theme-section";
import { DashboardBackgroundsSection } from "./dashboard-backgrounds-section";
import { drainNowWords, type DrainNow } from "../_components/mail-progress";
import type { DashboardBackground } from "@/lib/theme/dashboard-background";

type Settings = {
  smtp_host: string;
  smtp_port: number;
  smtp_user: string;
  smtp_secure: boolean;
  from_email: string;
  from_name: string;
  reply_to: string;
  has_password: boolean;
  logo_url: string;
  favicon_url: string;
  brand_color: string;
  footer_text: string;
  email_paused: boolean;
  event_paused: Record<string, boolean>;
};

type Tpl = {
  event_type: NotificationEvent;
  subject: string;
  body_md: string;
  is_active: boolean;
  cta_label: string;
  customised: boolean;
};

const EVENT_LABELS: Record<NotificationEvent, string> = {
  account_creation: "Account creation",
  asset_assignment: "Course assignment",
  asset_unassignment: "Course unassignment",
  asset_completion: "Course completion",
  asset_reminder: "Course reminder",
  asset_update: "Course / path updated",
  path_assignment: "Path assignment",
  path_unassignment: "Path unassignment",
  path_completion: "Path completion",
  journey_completion: "Journey completion",
  custom_broadcast: "Custom broadcast",
  password_reset: "Password reset code",
  magic_link: "Magic-link sign-in",
  account_invite: "Account invite",
  journey_nudge: "Journey behind-schedule nudge",
  journey_escalation: "Journey manager escalation",
};

export type WorkspaceBranding = {
  name: string;
  logo_url: string;
  favicon_url: string;
  brand_color: string;
  brand_font: string;
  custom_domain: string;
  custom_domain_verified: boolean;
  custom_domain_status: string;
  login_hero_image_url: string;
  login_hero_title: string;
  login_hero_subtitle: string;
  /** "" = default look; else a preset id or "custom" (0060). */
  learner_theme: string;
  learner_theme_custom: Record<string, string> | null;
};

/** The organisation's SMTP reading for the SMTP tab (ADR 0029 section C). */
export type MailState =
  | {
      known: true;
      reading: "not_configured" | "configured" | "healthy" | "failing";
      since: string | null;
      lastErrorClass: string | null;
      lastSuccessAt: string | null;
      sent24h: number;
      limit: number;
      routineStop: number;
    }
  | { known: false; reading: "not_configured" | "configured" | "healthy" | "failing" };

/**
 * The organisation's waiting list for the SMTP tab, from one read of its
 * summary (lib/notifications/outbox.ts, readOutboxSummary): mail waiting to
 * be sent (on hold or not), when a hold ends, and what ended without a send
 * in the last 24 hours. "missing": no waiting list on this database, and the
 * tab shows none of it.
 */
export type WaitingListView =
  | { kind: "missing" }
  | { kind: "unreadable" }
  | { kind: "ok"; waiting: number; onHoldUntil: string | null; notSent24h: number; notConfirmed24h: number };

/** What a Settings test answered (lib/notifications/send.ts, SettingsTestOutcome). */
type TestOutcome = {
  status: "sent" | "not_confirmed" | "not_sent";
  errorClass: string | null;
  attempted: boolean;
  reading: MailState["reading"];
};

const CLASS_WORDS: Record<string, string> = {
  auth: "the mail server refused the sign-in (user name or app password)",
  quota: "the mailbox's own sending limit was reached",
  timeout: "the mail server did not answer in time",
  unreachable: "the mail server could not be reached as configured",
  rejected: "the receiving mailbox refused this message",
  unknown: "the mail server answered with an error",
  not_configured: "the SMTP settings are not complete (host, port and From address)",
  daily_limit: "your organisation reached its daily email limit",
  settings_unreadable: "the settings could not be read; try again",
  no_address: "your account has no email address to send the test to",
  call_limit: "the request reached the platform's limit on outbound calls before the test reached your mail server, so your settings were not tested; try again",
  left: "the request ran out of room before the test could be sent; try again",
};

const READING_WORDS: Record<MailState["reading"], string> = {
  not_configured: "Not configured: no email is sent to your learners until host, port and From address are saved.",
  configured: "Configured: no email has been sent yet. Send a test to check it.",
  healthy: "Working: the latest email was delivered.",
  failing: "Failing: email to your learners is not sent until a test or another email is delivered.",
};

function testWords(t: TestOutcome): { tone: "ok" | "warn" | "bad"; text: string } {
  if (t.status === "sent") return { tone: "ok", text: "Test sent to your own address. Check your inbox." };
  if (t.status === "not_confirmed") return { tone: "warn", text: "Not confirmed: the mail may still arrive." };
  const why = (t.errorClass && CLASS_WORDS[t.errorClass]) || "it could not be sent";
  return { tone: "bad", text: t.attempted ? `Test not sent: ${why}.` : `Test not attempted: ${why}.` };
}

export type SsoConfig = {
  enabled: boolean;
  enforced: boolean;
  providerId: string | null;
  domains: string[];
  serviceProvider: { acsUrl: string; entityId: string; metadataUrl: string };
};

export type LrsConfigView = {
  enabled: boolean;
  endpoint: string;
  auth_key: string;
  has_secret: boolean;
  auth_secret: string;
  xapi_version: string;
  /** 0078 — undefined from an older server build. */
  statement_profile?: "ambak-v1" | "raw";
  backfill_requested_at?: string | null;
  backfill_started_at?: string | null;
  backfill_completed_at?: string | null;
  backfill_stats?: Record<string, unknown> | null;
  last_test_at: string | null;
  last_test_status: string | null;
  last_test_error: string | null;
};

type SettingsTab = "workspace" | "smtp" | "branding" | "templates";
const SETTINGS_TABS: readonly SettingsTab[] = ["workspace", "smtp", "branding", "templates"];

/**
 * The tab Settings opens on, from the page's `?tab=` (ADR 0029 section E:
 * the email banner and its Attention Center item open the SMTP tab). One of
 * the four tabs' keys, else Workspace.
 */
export function settingsTabOf(value: string | null | undefined): SettingsTab {
  return SETTINGS_TABS.find((t) => t === value) ?? "workspace";
}

export function SettingsClient({
  orgSlug,
  settings,
  mailState,
  waitingList = { kind: "missing" },
  templates,
  orgName,
  workspace,
  sso,
  lrs,
  dashboardBackgrounds = [],
  initialTab,
}: {
  orgSlug: string;
  settings: Settings;
  mailState: MailState;
  /** The waiting list's numbers for the SMTP tab; "missing" without the list. */
  waitingList?: WaitingListView;
  templates: Tpl[];
  orgName: string;
  workspace: WorkspaceBranding;
  sso: SsoConfig;
  lrs: LrsConfigView;
  /** 0074 dashboard background themes. */
  dashboardBackgrounds?: DashboardBackground[];
  /** The page's `?tab=`, read through settingsTabOf. */
  initialTab?: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<SettingsTab>(() => settingsTabOf(initialTab));
  // A link to another tab while Settings is already open (the banner's link,
  // say) changes only the query: follow it.
  useEffect(() => {
    if (initialTab !== undefined) setTab(settingsTabOf(initialTab));
  }, [initialTab]);

  const settingsTabs: Tab<SettingsTab>[] = [
    { key: "workspace", label: "Workspace", icon: <SettingsIcon className="w-4 h-4" /> },
    { key: "smtp", label: "SMTP", icon: <Mail className="w-4 h-4" /> },
    { key: "branding", label: "Email branding & pause", icon: <Palette className="w-4 h-4" /> },
    { key: "templates", label: "Templates", icon: <FileText className="w-4 h-4" /> },
  ];

  return (
    <div>
      <TabStrip<SettingsTab>
        tabs={settingsTabs}
        active={tab}
        onChange={(k) => setTab(k)}
      />

      {tab === "workspace" && (
        <div className="space-y-6">
          <WorkspaceForm
            orgSlug={orgSlug}
            initial={workspace}
            onSaved={() => router.refresh()}
          />
          <DashboardBackgroundsSection orgSlug={orgSlug} initial={dashboardBackgrounds} />
          <SsoSection orgSlug={orgSlug} initial={sso} onSaved={() => router.refresh()} />
          <LrsSection orgSlug={orgSlug} initial={lrs} onSaved={() => router.refresh()} />
        </div>
      )}
      {tab === "smtp" && (
        <div className="space-y-6">
          <SmtpForm orgSlug={orgSlug} initial={settings} mailState={mailState} onSaved={() => router.refresh()} />
          {waitingList.kind !== "missing" && (
            <WaitingListBlock orgSlug={orgSlug} view={waitingList} onSent={() => router.refresh()} />
          )}
        </div>
      )}
      {tab === "branding" && (
        <BrandingPauseForm
          orgSlug={orgSlug}
          initial={settings}
          onSaved={() => router.refresh()}
        />
      )}
      {tab === "templates" && (
        <TemplatesEditor
          orgSlug={orgSlug}
          orgName={orgName}
          initial={templates}
          settings={settings}
          onSaved={() => router.refresh()}
        />
      )}
    </div>
  );
}

/* ---------- SMTP: the waiting list ---------- */

/**
 * Mail waiting to be sent through this server: the numbers of one read of
 * the waiting list, and a button that sends some of it now (the
 * administrator's drain, with no batch: the organisation's oldest waiting
 * mail first). The scheduled call sends it anyway; the button only does not
 * wait for it.
 */
function WaitingListBlock({ orgSlug, view, onSent }: { orgSlug: string; view: Exclude<WaitingListView, { kind: "missing" }>; onSent: () => void }) {
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  async function sendNow() {
    setSending(true);
    setSaid(null);
    try {
      const res = await fetch("/api/notifications/outbox/drain", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orgSlug }),
      });
      const j = (await res.json().catch(() => ({}))) as DrainNow & { error?: string };
      setSaid(res.ok ? drainNowWords(j) : (j.error ?? "The waiting email could not be sent now; try again."));
      if (res.ok) onSent();
    } catch {
      setSaid("The waiting email could not be sent now; try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section data-testid="smtp-waiting-list" className="border border-line rounded-lg bg-paper p-6 space-y-3">
      <h2 className="serif text-2xl">Waiting email</h2>
      <p className="text-xs text-muted -mt-1">
        Email to many people waits here and is sent a few at a time through the server above.
      </p>
      {view.kind === "unreadable" ? (
        <p className="text-sm text-amber-900">The waiting email could not be read; try again later.</p>
      ) : (
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div>
            <dt className="text-[11px] uppercase tracking-wider font-semibold text-muted">Waiting to be sent</dt>
            <dd className="text-ink">{view.waiting}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wider font-semibold text-muted">On hold until</dt>
            <dd className="text-ink">{view.onHoldUntil ? new Date(view.onHoldUntil).toLocaleString() : "Not on hold"}</dd>
          </div>
          <div>
            <dt className="text-[11px] uppercase tracking-wider font-semibold text-muted">Not sent in the last 24 hours</dt>
            <dd className="text-ink">
              {view.notSent24h}
              {view.notConfirmed24h > 0 && <span className="text-muted"> (and {view.notConfirmed24h} not confirmed: they may still arrive)</span>}
            </dd>
          </div>
        </dl>
      )}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={sendNow}
          disabled={sending}
          className="px-4 py-2 border border-line rounded-lg text-sm hover:border-ink disabled:opacity-50"
        >
          {sending ? "Sending…" : "Send waiting email now"}
        </button>
        {said && <p role="status" className="text-sm text-ink">{said}</p>}
      </div>
    </section>
  );
}

/* ---------- SMTP ---------- */

function SmtpForm({
  orgSlug,
  initial,
  mailState,
  onSaved,
}: {
  orgSlug: string;
  initial: Settings;
  mailState: MailState;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({ ...initial, smtp_password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [test, setTest] = useState<TestOutcome | null>(null);
  const [testing, setTesting] = useState(false);

  async function sendTest() {
    setTesting(true);
    setError(null);
    setTest(null);
    const res = await fetch("/api/notifications/settings/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ orgSlug }),
    });
    setTesting(false);
    const j = (await res.json().catch(() => ({}))) as { error?: string; test?: TestOutcome };
    if (!res.ok || !j.test) {
      setError(j.error ?? "The test could not be run");
      return;
    }
    setTest(j.test);
    onSaved();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    const payload = {
      orgSlug,
      smtp_host: form.smtp_host,
      smtp_port: form.smtp_port,
      smtp_user: form.smtp_user,
      smtp_password: form.smtp_password,
      smtp_secure: form.smtp_secure,
      from_email: form.from_email,
      from_name: form.from_name,
      reply_to: form.reply_to,
    };
    const res = await fetch("/api/notifications/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    setBusy(false);
    const j = (await res.json().catch(() => ({}))) as { error?: string; test?: TestOutcome | null };
    if (!res.ok) {
      setError(j.error ?? "Save failed");
      return;
    }
    setSaved(true);
    // A save that changed an SMTP field ran the test: show its result.
    setTest(j.test ?? null);
    setForm((f) => ({ ...f, smtp_password: "" }));
    onSaved();
  }

  return (
    <form
      onSubmit={submit}
      className="border border-line rounded-lg bg-paper p-6 space-y-4"
    >
      <h2 className="serif text-2xl">SMTP server</h2>
      <p className="text-xs text-muted -mt-2">
        587 STARTTLS, 465 SSL, 25 unencrypted. Auth via app password recommended.
        Every email to your learners goes through this server only; nothing is sent another way.
      </p>

      <div
        className={`rounded-lg border p-3 text-sm ${
          mailState.reading === "healthy"
            ? "border-emerald-200 bg-emerald-50 text-emerald-900"
            : mailState.reading === "configured"
              ? "border-line bg-canvas text-ink"
              : "border-amber-200 bg-amber-50 text-amber-900"
        }`}
      >
        <div>{READING_WORDS[mailState.reading]}</div>
        {mailState.known ? (
          <div className="mt-1 text-xs opacity-80 space-y-0.5">
            {mailState.since && <div>Since {new Date(mailState.since).toLocaleString()}.</div>}
            {mailState.reading === "failing" && mailState.lastErrorClass && (
              <div>Last error: {CLASS_WORDS[mailState.lastErrorClass] ?? mailState.lastErrorClass}.</div>
            )}
            <div>
              Sent in the last 24 hours: {mailState.sent24h} of the limit of {mailState.limit}.
              {mailState.sent24h >= mailState.limit
                ? " All email has stopped until earlier email is more than 24 hours old."
                : mailState.routineStop === 0
                  ? " At this limit reminders, announcements and assignment email are never sent: the whole limit is kept for reset codes, sign-in links and welcome email. A platform owner sets the limit."
                  : mailState.sent24h >= mailState.routineStop
                  ? " Reminders, announcements and assignment email have stopped; reset codes and welcome email go on until the limit."
                  : ""}
            </div>
          </div>
        ) : (
          <div className="mt-1 text-xs opacity-80">{"The server's last result and today's count are not known yet."}</div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Host">
          <input
            type="text"
            placeholder="smtp.example.com"
            value={form.smtp_host}
            onChange={(e) => setForm({ ...form, smtp_host: e.target.value })}
            className="input"
          />
        </Field>
        <Field label="Port">
          <input
            type="number"
            value={form.smtp_port}
            onChange={(e) =>
              setForm({ ...form, smtp_port: parseInt(e.target.value, 10) || 0 })
            }
            className="input"
          />
        </Field>
        <Field label="Username">
          <input
            type="text"
            value={form.smtp_user}
            onChange={(e) => setForm({ ...form, smtp_user: e.target.value })}
            className="input"
          />
        </Field>
        <Field
          label={
            form.has_password
              ? "Password (leave blank to keep existing)"
              : "Password"
          }
        >
          <input
            type="password"
            value={form.smtp_password}
            placeholder={form.has_password ? "••••••" : ""}
            onChange={(e) =>
              setForm({ ...form, smtp_password: e.target.value })
            }
            className="input"
          />
        </Field>
        <Field label="From email">
          <input
            type="email"
            value={form.from_email}
            onChange={(e) => setForm({ ...form, from_email: e.target.value })}
            className="input"
          />
        </Field>
        <Field label="From name">
          <input
            type="text"
            value={form.from_name}
            onChange={(e) => setForm({ ...form, from_name: e.target.value })}
            className="input"
          />
        </Field>
        <Field label="Reply-to">
          <input
            type="email"
            value={form.reply_to}
            onChange={(e) => setForm({ ...form, reply_to: e.target.value })}
            className="input"
          />
        </Field>
        <Field label="TLS / SSL">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.smtp_secure}
              onChange={(e) =>
                setForm({ ...form, smtp_secure: e.target.checked })
              }
            />
            <span>Enable for port 465; keep on for STARTTLS</span>
          </label>
        </Field>
      </div>

      {error && (
        <div className="border border-red-200 bg-red-50 text-red-900 rounded-lg p-3 text-sm">
          {error}
        </div>
      )}
      {saved && (
        <div className="border border-emerald-200 bg-emerald-50 text-emerald-900 rounded-lg p-3 text-sm">
          Saved.
        </div>
      )}
      {test && (() => {
        const w = testWords(test);
        const tone =
          w.tone === "ok"
            ? "border-emerald-200 bg-emerald-50 text-emerald-900"
            : w.tone === "warn"
              ? "border-amber-200 bg-amber-50 text-amber-900"
              : "border-red-200 bg-red-50 text-red-900";
        return <div className={`border rounded-lg p-3 text-sm ${tone}`}>{w.text}</div>;
      })()}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={sendTest}
          disabled={busy || testing}
          className="px-5 py-2 border border-line rounded-lg font-medium hover:bg-canvas disabled:opacity-50"
        >
          {testing ? "Sending test…" : "Send test"}
        </button>
        <button
          type="submit"
          disabled={busy || testing}
          className="px-5 py-2 bg-ink text-canvas rounded-lg font-medium hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save SMTP"}
        </button>
      </div>

      <style jsx>{`
        :global(.input) {
          width: 100%;
          padding: 0.5rem 0.75rem;
          border: 1px solid var(--color-line);
          border-radius: 0.5rem;
          background: var(--color-canvas);
          outline: none;
          font-size: 0.875rem;
        }
      `}</style>
    </form>
  );
}

/* ---------- Branding + Pause ---------- */

const PAUSE_EVENTS: NotificationEvent[] = [
  "account_creation",
  "asset_assignment",
  "asset_unassignment",
  "asset_completion",
  "asset_reminder",
  "asset_update",
  "path_assignment",
  "path_unassignment",
  "path_completion",
  "journey_completion",
  // ADR 0029, the owner's decision of 2026-11-21: broadcasts, ticket mail
  // and attempt-request mail all go as custom_broadcast, and its pause
  // stops all three.
  "custom_broadcast",
];

/**
 * The pause list's own words for an event whose name alone says too little.
 * The Templates tab keeps EVENT_LABELS.
 */
const PAUSE_LABELS: Partial<Record<NotificationEvent, string>> = {
  custom_broadcast: "Custom broadcast, ticket and attempt-request email",
};

function BrandingPauseForm({
  orgSlug,
  initial,
  onSaved,
}: {
  orgSlug: string;
  initial: Settings;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    favicon_url: initial.favicon_url,
    logo_url: initial.logo_url,
    brand_color: initial.brand_color,
    footer_text: initial.footer_text,
    email_paused: initial.email_paused,
    event_paused: { ...initial.event_paused },
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    const res = await fetch("/api/notifications/settings", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ orgSlug, ...form }),
    });
    setBusy(false);
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(j.error ?? "Save failed");
      return;
    }
    setSaved(true);
    onSaved();
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <section
        className={`border rounded-lg p-5 ${
          form.email_paused
            ? "border-red-300 bg-red-50"
            : "border-line bg-paper"
        }`}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="serif text-2xl">Master pause</h2>
            <p className="text-xs text-muted">
              When on, every email is skipped, broadcasts, ticket and
              attempt-request emails included. Only password reset codes and
              sign-in links still send: the person asked for them.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.email_paused}
              onChange={(e) =>
                setForm({ ...form, email_paused: e.target.checked })
              }
            />
            <span className="font-medium">
              {form.email_paused ? "Paused" : "Live"}
            </span>
          </label>
        </div>
      </section>

      <section className="border border-line rounded-lg bg-paper p-5">
        <h2 className="serif text-2xl mb-3">Pause specific events</h2>
        <p className="text-xs text-muted mb-3">
          Useful when you don&apos;t want to disable everything — just specific
          trigger types (e.g., silence reminders during a holiday).
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm">
          {PAUSE_EVENTS.map((ev) => (
            <label
              key={ev}
              className="flex items-center justify-between gap-2 px-3 py-2 border border-line rounded-lg"
            >
              <span>{PAUSE_LABELS[ev] ?? EVENT_LABELS[ev]}</span>
              <input
                type="checkbox"
                checked={!form.event_paused[ev]}
                onChange={(e) =>
                  setForm({
                    ...form,
                    event_paused: {
                      ...form.event_paused,
                      [ev]: !e.target.checked,
                    },
                  })
                }
              />
            </label>
          ))}
        </div>
        <p className="text-[11px] text-muted mt-2">
          Checked = active, unchecked = paused.
        </p>
      </section>

      <section className="border border-line rounded-lg bg-paper p-5 space-y-3">
        <h2 className="serif text-2xl">Branding</h2>
        <p className="text-xs text-muted -mt-1">
          Applied to the polished HTML shell wrapped around every email.
        </p>
        <Field label="Logo URL">
          <input
            type="url"
            value={form.logo_url}
            onChange={(e) => setForm({ ...form, logo_url: e.target.value })}
            placeholder="https://yourdomain.com/logo.png"
            className="input"
          />
        </Field>
        <div className="flex items-end gap-3">
          <Field label="Brand color">
            <input
              type="text"
              value={form.brand_color}
              onChange={(e) =>
                setForm({ ...form, brand_color: e.target.value })
              }
              placeholder="#3a5a40"
              className="input font-mono"
            />
          </Field>
          <div
            className="w-12 h-10 rounded-lg border border-line"
            style={{ background: form.brand_color || "#1a1816" }}
          />
        </div>
        <Field label="Footer text">
          <textarea
            value={form.footer_text}
            onChange={(e) =>
              setForm({ ...form, footer_text: e.target.value })
            }
            rows={2}
            placeholder="© 2026 Your Company. 123 Main St. Unsubscribe."
            className="input"
          />
        </Field>
      </section>

      {error && (
        <div className="border border-red-200 bg-red-50 text-red-900 rounded-lg p-3 text-sm">
          {error}
        </div>
      )}
      {saved && (
        <div className="border border-emerald-200 bg-emerald-50 text-emerald-900 rounded-lg p-3 text-sm">
          Saved.
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={busy}
          className="px-5 py-2 bg-ink text-canvas rounded-lg font-medium hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>

      <style jsx>{`
        :global(.input) {
          width: 100%;
          padding: 0.5rem 0.75rem;
          border: 1px solid var(--color-line);
          border-radius: 0.5rem;
          background: var(--color-canvas);
          outline: none;
          font-size: 0.875rem;
        }
      `}</style>
    </form>
  );
}

/* ---------- Templates editor ---------- */

function TemplatesEditor({
  orgSlug,
  orgName,
  initial,
  settings,
  onSaved,
}: {
  orgSlug: string;
  orgName: string;
  initial: Tpl[];
  settings: Settings;
  onSaved: () => void;
}) {
  const [active, setActive] = useState<NotificationEvent>(initial[0].event_type);
  const [templates, setTemplates] = useState<Tpl[]>(initial);
  const [busy, setBusy] = useState(false);
  const [savedFor, setSavedFor] = useState<NotificationEvent | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tpl = templates.find((t) => t.event_type === active)!;

  function update(patch: Partial<Tpl>) {
    setTemplates((prev) =>
      prev.map((t) => (t.event_type === active ? { ...t, ...patch } : t))
    );
    setSavedFor(null);
  }

  async function save() {
    setBusy(true);
    setError(null);
    setSavedFor(null);
    const res = await fetch("/api/notifications/templates", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        orgSlug,
        event_type: tpl.event_type,
        subject: tpl.subject,
        body_md: tpl.body_md,
        is_active: tpl.is_active,
        cta_label: tpl.cta_label,
      }),
    });
    setBusy(false);
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(j.error ?? "Save failed");
      return;
    }
    setSavedFor(tpl.event_type);
    onSaved();
  }

  const sampleCtx = useMemo(
    () => ({
      learner_name: "Jane Doe",
      learner_email: "jane@example.com",
      course_name: "Workplace Safety 101",
      path_name: "Onboarding Path",
      journey_name: "First 30 Days",
      username: "jane@example.com",
      login_id: "jane@example.com",
      password: "TempPass-1234",
      org_name: orgName,
      direct_link: "https://lms.example.com/launch/course-123",
      portal_url: "https://lms.example.com",
      due_date: "Due Apr 30, 2026.",
      score: "Final score: 92%.",
    }),
    [orgName]
  );
  const previewSubject = substitute(tpl.subject, sampleCtx);
  const previewBodyHtml = mdToHtml(substitute(tpl.body_md, sampleCtx));
  const previewCtaLabel = tpl.cta_label
    ? substitute(tpl.cta_label, sampleCtx)
    : "";

  return (
    <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-4">
      <aside className="border border-line rounded-lg bg-paper p-2 h-fit">
        <ul className="text-sm">
          {templates.map((t) => (
            <li key={t.event_type}>
              <button
                type="button"
                onClick={() => setActive(t.event_type)}
                className={`w-full text-left px-3 py-2 rounded-md ${
                  active === t.event_type
                    ? "bg-canvas font-medium"
                    : "hover:bg-canvas"
                }`}
              >
                {EVENT_LABELS[t.event_type]}
                {t.customised && (
                  <span className="ml-1 text-[10px] text-emerald-700">●</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <div className="space-y-4">
        <div className="border border-line rounded-lg bg-paper p-5 space-y-3">
          <Field label="Subject">
            <input
              type="text"
              value={tpl.subject}
              onChange={(e) => update({ subject: e.target.value })}
              className="input"
            />
          </Field>
          <Field label="Body (Markdown)">
            <textarea
              value={tpl.body_md}
              onChange={(e) => update({ body_md: e.target.value })}
              rows={12}
              className="input font-mono text-xs"
            />
          </Field>
          <Field label="CTA button label (optional)">
            <input
              type="text"
              value={tpl.cta_label}
              onChange={(e) => update({ cta_label: e.target.value })}
              placeholder="e.g. Continue, Sign in, Open course"
              className="input"
            />
          </Field>
          <p className="text-[11px] text-muted">
            The CTA button links to {`{Direct_Link}`} when the trigger provides
            one, otherwise {`{Portal_URL}`}. Leave blank to omit the button.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={tpl.is_active}
                onChange={(e) => update({ is_active: e.target.checked })}
              />
              <span>Active</span>
            </label>
            <span className="text-muted">Placeholders:</span>
            <span className="font-mono text-[10px] text-muted">
              {KNOWN_TOKENS.map((t) => `{${t}}`).join("  ")}
            </span>
          </div>
          {error && (
            <div className="border border-red-200 bg-red-50 text-red-900 rounded-lg p-3 text-sm">
              {error}
            </div>
          )}
          {savedFor === tpl.event_type && (
            <div className="border border-emerald-200 bg-emerald-50 text-emerald-900 rounded-lg p-3 text-sm">
              Saved.
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={save}
              disabled={busy}
              className="px-5 py-2 bg-ink text-canvas rounded-lg font-medium hover:opacity-90 disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save template"}
            </button>
          </div>
        </div>

        <div className="border border-line rounded-lg bg-paper p-5">
          <div className="text-xs uppercase tracking-wide text-muted mb-2">
            Live preview (rendered through the branded shell)
          </div>
          <div className="text-xs text-muted">Subject</div>
          <div className="font-medium mb-3">{previewSubject}</div>
          <div className="rounded-lg overflow-hidden border border-line">
            <BrandedPreview
              orgName={orgName}
              bodyHtml={previewBodyHtml}
              logoUrl={settings.logo_url}
              brandColor={settings.brand_color}
              footerText={settings.footer_text}
              ctaLabel={previewCtaLabel}
              ctaUrl={previewCtaLabel ? sampleCtx.direct_link : ""}
            />
          </div>
        </div>
      </div>

      <style jsx>{`
        :global(.input) {
          width: 100%;
          padding: 0.5rem 0.75rem;
          border: 1px solid var(--color-line);
          border-radius: 0.5rem;
          background: var(--color-canvas);
          outline: none;
          font-size: 0.875rem;
        }
      `}</style>
    </div>
  );
}

/* ---------- Preview component (small, inline reproduction of layout.ts) ---------- */

function BrandedPreview({
  orgName,
  bodyHtml,
  logoUrl,
  brandColor,
  footerText,
  ctaLabel,
  ctaUrl,
}: {
  orgName: string;
  bodyHtml: string;
  logoUrl: string;
  brandColor: string;
  footerText: string;
  ctaLabel: string;
  ctaUrl: string;
}) {
  const brand = brandColor || "#1a1816";
  const brandTextColor = readableText(brand);
  return (
    <div style={{ background: "#f3eee6", padding: "16px" }}>
      <div
        style={{
          maxWidth: 600,
          margin: "0 auto",
          background: "#ffffff",
          borderRadius: 12,
          overflow: "hidden",
          boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
        }}
      >
        <div
          style={{ padding: "20px 24px", borderBottom: "1px solid #e8e3dc" }}
        >
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoUrl}
              alt={orgName}
              style={{ maxHeight: 40, maxWidth: 180, display: "block" }}
            />
          ) : (
            <div
              style={{
                fontFamily: "Georgia, serif",
                fontSize: 22,
                color: "#1a1816",
              }}
            >
              {orgName}
            </div>
          )}
        </div>
        <div
          style={{
            padding: "20px 24px 8px",
            fontSize: 14,
            lineHeight: 1.55,
            color: "#1a1816",
          }}
          dangerouslySetInnerHTML={{ __html: bodyHtml }}
        />
        {ctaLabel && ctaUrl && (
          <div style={{ padding: "8px 24px 20px" }}>
            <a
              href={ctaUrl}
              style={{
                display: "inline-block",
                padding: "10px 20px",
                background: brand,
                color: brandTextColor,
                textDecoration: "none",
                borderRadius: 6,
                fontWeight: 600,
                fontSize: 14,
              }}
            >
              {ctaLabel} →
            </a>
          </div>
        )}
        <div
          style={{
            padding: "14px 24px",
            borderTop: "1px solid #e8e3dc",
            background: "#faf8f4",
            fontSize: 11,
            color: "#6b6661",
            lineHeight: 1.5,
            whiteSpace: "pre-wrap",
          }}
        >
          {footerText || `Sent by ${orgName}`}
        </div>
      </div>
    </div>
  );
}

function readableText(hex: string): string {
  const m = hex.replace("#", "").match(/^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (!m) return "#ffffff";
  const v = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  const r = parseInt(v.slice(0, 2), 16) / 255;
  const g = parseInt(v.slice(2, 4), 16) / 255;
  const b = parseInt(v.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.55 ? "#1a1816" : "#ffffff";
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="block text-xs uppercase tracking-wide text-muted mb-1">
        {label}
      </span>
      {children}
    </label>
  );
}


/* ---------- Enterprise SAML SSO ---------- */

/* ---------- External LRS Integration (all orgs, standard) ---------- */

function LrsSection({
  orgSlug,
  initial,
  onSaved,
}: {
  orgSlug: string;
  initial: LrsConfigView;
  onSaved: () => void;
}) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [endpoint, setEndpoint] = useState(initial.endpoint);
  const [authKey, setAuthKey] = useState(initial.auth_key);
  // Pre-filled with the mask when a secret exists; only sent if the admin edits it.
  const [authSecret, setAuthSecret] = useState(initial.auth_secret);
  const [version, setVersion] = useState(initial.xapi_version);
  const [profile, setProfile] = useState<"ambak-v1" | "raw">(initial.statement_profile ?? "ambak-v1");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [backfillMsg, setBackfillMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [test, setTest] = useState<
    { status: string; versions?: string[]; error?: string } | null
  >(initial.last_test_status ? { status: initial.last_test_status, error: initial.last_test_error ?? undefined } : null);

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    const res = await fetch("/api/org/lrs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        orgSlug,
        enabled,
        endpoint,
        auth_key: authKey,
        auth_secret: authSecret,
        xapi_version: version,
        statement_profile: profile,
      }),
    });
    setBusy(false);
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(j.error ?? "Save failed");
      return;
    }
    setSaved(true);
    onSaved();
  }

  async function runTest() {
    setTesting(true);
    setError(null);
    const res = await fetch("/api/org/lrs/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        orgSlug,
        endpoint,
        auth_key: authKey,
        auth_secret: authSecret,
        xapi_version: version,
      }),
    });
    setTesting(false);
    const j = (await res.json().catch(() => ({}))) as {
      status?: string;
      versions?: string[];
      error?: string;
    };
    if (!res.ok) {
      setTest({ status: "error", error: j.error });
      return;
    }
    setTest({ status: j.status ?? "error", versions: j.versions, error: j.error });
  }

  const testOk = test?.status === "ok";

  async function requestBackfill() {
    setBackfilling(true);
    setBackfillMsg(null);
    const res = await fetch("/api/org/lrs/backfill", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ orgSlug }),
    });
    setBackfilling(false);
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setBackfillMsg(j.error ?? "Backfill request failed");
      return;
    }
    setBackfillMsg("Backfill requested. History is re-sent in small batches every few minutes; this card shows the progress.");
    onSaved();
  }

  const stats = (initial.backfill_stats ?? null) as Record<string, unknown> | null;
  const statTotal = stats
    ? Object.entries(stats)
        .filter(([k, v]) => typeof v === "number" && !k.endsWith("_error") && k !== "last_run_at")
        .reduce((n, [, v]) => n + (v as number), 0)
    : 0;
  const backfillState = initial.backfill_completed_at
    ? `History sent: ${statTotal.toLocaleString()} statements (finished ${new Date(initial.backfill_completed_at).toLocaleString()}).`
    : initial.backfill_started_at
      ? `Backfill in progress: ${statTotal.toLocaleString()} statements sent so far.`
      : initial.backfill_requested_at
        ? "Backfill requested — starts on the next run (within 5 minutes)."
        : null;

  return (
    <section className="border border-line rounded-2xl bg-paper p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="serif text-2xl">External LRS Integration</h2>
          <p className="text-xs text-muted mt-0.5">
            Send a real-time copy of your learners&apos; xAPI activity to your own
            Learning Record Store. Your reports here keep working — this is an
            additional mirror.
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm shrink-0">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Enabled
        </label>
      </div>

      <Field label="LRS endpoint (xAPI base URL)">
        <input
          type="url"
          value={endpoint}
          onChange={(e) => setEndpoint(e.target.value)}
          placeholder="https://your-lrs.example.com/xapi/"
          className="ws-input"
        />
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Auth key (Basic username)">
          <input type="text" value={authKey} onChange={(e) => setAuthKey(e.target.value)} className="ws-input" />
        </Field>
        <Field label="Auth secret (Basic password)">
          <input
            type="password"
            value={authSecret}
            onChange={(e) => setAuthSecret(e.target.value)}
            placeholder={initial.has_secret ? "•••••• (unchanged)" : ""}
            className="ws-input"
          />
        </Field>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="xAPI version">
          <input type="text" value={version} onChange={(e) => setVersion(e.target.value)} className="ws-input" />
        </Field>
        <Field label="Statement format">
          <select
            value={profile}
            onChange={(e) => setProfile(e.target.value as "ambak-v1" | "raw")}
            className="ws-input"
          >
            <option value="ambak-v1">Analytics profile (recommended)</option>
            <option value="raw">Raw engine statements</option>
          </select>
          <p className="text-[11px] text-muted mt-1">
            The analytics profile adds stable course ids, learner, path and journey
            dimensions to every statement so Veracity, Watershed and similar
            platforms can compare modules, segments and journeys. Raw sends
            statements exactly as the content package emits them.
          </p>
        </Field>
      </div>

      {test && (
        <div
          className={`rounded-lg px-3 py-2 text-xs ${
            testOk
              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
              : "bg-red-50 text-red-700 border border-red-200"
          }`}
        >
          {testOk
            ? `Connection OK${test.versions?.length ? ` — LRS supports xAPI ${test.versions.join(", ")}` : ""}`
            : `Test ${test.status}: ${test.error ?? "failed"}`}
        </div>
      )}

      {error && (
        <div className="border border-red-200 bg-red-50 text-red-900 rounded-xl px-4 py-3 text-sm">
          {error}
        </div>
      )}
      {saved && (
        <div className="border border-emerald-200 bg-emerald-50 text-emerald-900 rounded-xl px-4 py-3 text-sm">
          Saved.
        </div>
      )}

      <p className="text-xs text-muted">
        Enabling this sends a copy of your learners&apos; xAPI activity to the LRS
        you configure.
      </p>

      {initial.enabled && initial.statement_profile !== "raw" && (
        <div className="border border-line rounded-xl px-4 py-3 space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="text-sm">
              <div className="font-medium">History</div>
              <p className="text-xs text-muted">
                {backfillState ??
                  "All past activity is sent automatically the first time forwarding is enabled. Use this after changing LRS or to resend everything."}
              </p>
            </div>
            <button
              type="button"
              onClick={requestBackfill}
              disabled={backfilling}
              className="px-4 py-2 border border-line rounded-lg text-sm hover:border-ink disabled:opacity-50 shrink-0"
            >
              {backfilling ? "Requesting…" : "Resend all history"}
            </button>
          </div>
          {backfillMsg && <p className="text-xs text-muted">{backfillMsg}</p>}
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className="px-5 py-2 bg-ink text-canvas rounded-lg font-medium hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={runTest}
          disabled={testing || !endpoint}
          className="px-4 py-2 border border-line rounded-lg text-sm hover:border-ink disabled:opacity-50"
        >
          {testing ? "Testing…" : "Test connection"}
        </button>
      </div>
    </section>
  );
}

function SsoSection({
  orgSlug,
  initial,
  onSaved,
}: {
  orgSlug: string;
  initial: SsoConfig;
  onSaved: () => void;
}) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [enforced, setEnforced] = useState(initial.enforced);
  const [domains, setDomains] = useState((initial.domains ?? []).join(", "));
  const [metadataUrl, setMetadataUrl] = useState("");
  const [metadataXml, setMetadataXml] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const sp = initial.serviceProvider;

  async function configure() {
    setBusy(true);
    setError(null);
    setSaved(false);
    const res = await fetch("/api/org/sso", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        orgSlug,
        action: "configure",
        domains: domains.split(",").map((d) => d.trim()).filter(Boolean),
        metadataUrl: metadataUrl.trim() || undefined,
        metadataXml: metadataXml.trim() || undefined,
        enforced,
      }),
    });
    setBusy(false);
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(j.error ?? "Could not configure SSO");
      return;
    }
    setEnabled(true);
    setSaved(true);
    onSaved();
  }

  async function disable() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/org/sso", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ orgSlug, action: "disable" }),
    });
    setBusy(false);
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(j.error ?? "Could not disable SSO");
      return;
    }
    setEnabled(false);
    setEnforced(false);
    onSaved();
  }

  return (
    <section className="border border-line rounded-2xl bg-paper p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="serif text-2xl">Single sign-on (SAML)</h2>
          <p className="text-xs text-muted mt-0.5">
            Let your team sign in through your identity provider (Okta, Azure AD,
            Google Workspace). Users must still be provisioned here first.
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium border ${
            enabled
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : "bg-canvas text-muted border-line"
          }`}
        >
          {enabled ? "Enabled" : "Off"}
        </span>
      </div>

      {/* Step 1: SP details to put in the IdP */}
      <div className="border border-line rounded-lg bg-canvas/40 p-4 text-xs leading-relaxed">
        <div className="font-semibold text-ink mb-2">
          1. In your IdP, create a SAML app with these Service Provider values
        </div>
        {[
          ["ACS URL (Reply / Single Sign-On URL)", sp.acsUrl],
          ["Entity ID / Audience", sp.entityId],
        ].map(([label, value]) => (
          <div key={label} className="mb-2">
            <div className="text-muted">{label}</div>
            <code className="block break-all rounded border border-line bg-paper p-2 mt-1 text-[11px]">
              {value}
            </code>
          </div>
        ))}
      </div>

      {/* Step 2: IdP metadata + domains */}
      <div className="text-xs font-semibold text-ink">
        2. Paste your IdP metadata and the email domains it covers
      </div>
      <Field label="IdP metadata URL">
        <input
          type="text"
          value={metadataUrl}
          onChange={(e) => setMetadataUrl(e.target.value)}
          placeholder="https://idp.example.com/app/.../sso/saml/metadata"
          className="ws-input"
        />
      </Field>
      <Field label="…or paste metadata XML">
        <textarea
          value={metadataXml}
          onChange={(e) => setMetadataXml(e.target.value)}
          rows={3}
          placeholder="<EntityDescriptor ...>…</EntityDescriptor>"
          className="ws-input font-mono text-[11px]"
        />
      </Field>
      <Field label="Email domains (comma-separated)">
        <input
          type="text"
          value={domains}
          onChange={(e) => setDomains(e.target.value)}
          placeholder="acme.com, acme.co.uk"
          className="ws-input"
        />
      </Field>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={enforced}
          onChange={(e) => setEnforced(e.target.checked)}
        />
        Require SSO (hide password & magic-link login for this workspace)
      </label>

      {error && (
        <div className="border border-red-200 bg-red-50 text-red-900 rounded-xl px-4 py-3 text-sm">
          {error}
        </div>
      )}
      {saved && (
        <div className="border border-emerald-200 bg-emerald-50 text-emerald-900 rounded-xl px-4 py-3 text-sm">
          SSO configured. Learners on the listed domains can now sign in via your
          IdP at your tenant login page.
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={configure}
          disabled={busy}
          className="px-5 py-2 bg-ink text-canvas rounded-lg font-medium hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Saving…" : enabled ? "Update SSO" : "Enable SSO"}
        </button>
        {enabled && (
          <button
            type="button"
            onClick={disable}
            disabled={busy}
            className="px-4 py-2 border border-line rounded-lg text-sm hover:border-ink disabled:opacity-50"
          >
            Disable SSO
          </button>
        )}
      </div>
    </section>
  );
}

/* ---------- Workspace branding (company name + logo + brand color + font + domain) ---------- */

/**
 * Approved brand-font choices for tenant white-labeling. "inter" is
 * the platform default (matches the global Inter applied at the root
 * layout). The other four are curated alternatives covering modern,
 * corporate, neutral, and academic looks.
 */
const FONT_OPTIONS: Array<{
  value: string;
  label: string;
  description: string;
  sample: string;
}> = [
  {
    value: "inter",
    label: "Inter",
    description: "System default — neutral, highly readable",
    sample: "The quick brown fox jumps over",
  },
  {
    value: "poppins",
    label: "Poppins",
    description: "Modern & friendly geometric sans",
    sample: "The quick brown fox jumps over",
  },
  {
    value: "jakarta",
    label: "Plus Jakarta Sans",
    description: "Premium, corporate feel",
    sample: "The quick brown fox jumps over",
  },
  {
    value: "roboto",
    label: "Roboto",
    description: "Clean & standard, familiar on Android",
    sample: "The quick brown fox jumps over",
  },
  {
    value: "merriweather",
    label: "Merriweather",
    description: "Editorial serif — academic / classic",
    sample: "The quick brown fox jumps over",
  },
];

function WorkspaceForm({
  orgSlug,
  initial,
  onSaved,
}: {
  orgSlug: string;
  initial: WorkspaceBranding;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<WorkspaceBranding>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Custom-domain provisioning state (returned by the branding save +
  // domain-status endpoints).
  type DomainInfo = {
    cnameTarget: string | null;
    validationRecords: Array<{ type: string; name: string; value: string }>;
    status: string;
  };
  const [domainInfo, setDomainInfo] = useState<DomainInfo | null>(null);
  const [domainWarning, setDomainWarning] = useState<string | null>(null);
  const [verified, setVerified] = useState(initial.custom_domain_verified);
  const [statusLabel, setStatusLabel] = useState(initial.custom_domain_status);
  const [checking, setChecking] = useState(false);

  async function checkDomainStatus() {
    setChecking(true);
    setError(null);
    const res = await fetch("/api/org/branding/domain-status", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ orgSlug }),
    });
    setChecking(false);
    const j = (await res.json().catch(() => ({}))) as {
      error?: string;
      status?: string;
      verified?: boolean;
      cnameTarget?: string | null;
      validationRecords?: DomainInfo["validationRecords"];
    };
    if (!res.ok) {
      setError(j.error ?? "Status check failed");
      return;
    }
    setVerified(!!j.verified);
    setStatusLabel(j.status ?? "");
    if (j.cnameTarget || j.validationRecords) {
      setDomainInfo({
        cnameTarget: j.cnameTarget ?? null,
        validationRecords: j.validationRecords ?? [],
        status: j.status ?? "",
      });
    }
  }
  // Gate render to client-only so form-fill browser extensions (LastPass,
  // 1Password, Chrome autofill) can't inject `fdprocessedid` between SSR
  // and hydrate. Skeleton is shown for ~1 frame, no UX impact.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    const res = await fetch("/api/org/branding", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        orgSlug,
        name: form.name,
        logo_url: form.logo_url,
        favicon_url: form.favicon_url,
        brand_color: form.brand_color,
        brand_font: form.brand_font,
        custom_domain: form.custom_domain,
        login_hero_image_url: form.login_hero_image_url,
        login_hero_title: form.login_hero_title,
        login_hero_subtitle: form.login_hero_subtitle,
        learner_theme: form.learner_theme,
        ...(form.learner_theme === "custom"
          ? { learner_theme_custom: form.learner_theme_custom }
          : {}),
      }),
    });
    setBusy(false);
    const j = (await res.json().catch(() => ({}))) as {
      error?: string;
      domain?: DomainInfo;
      warning?: string;
    };
    if (!res.ok) {
      setError(j.error ?? "Save failed");
      return;
    }
    setSaved(true);
    setDomainWarning(j.warning ?? null);
    if (j.domain) {
      setDomainInfo(j.domain);
      setStatusLabel(j.domain.status);
      setVerified(false);
    }
    onSaved();
  }

  if (!mounted) {
    // Lightweight skeleton so the layout doesn't shift when the real
    // form mounts on the next frame.
    return (
      <div className="space-y-6">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="border border-line rounded-2xl bg-paper p-6 h-40 animate-pulse"
          />
        ))}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <section className="border border-line rounded-2xl bg-paper p-6 space-y-4">
        <div>
          <h2 className="serif text-2xl">Identity</h2>
          <p className="text-xs text-muted mt-0.5">
            Visible across the learner experience, on emails, and in the
            browser tab.
          </p>
        </div>

        <Field label="Company name">
          <input
            type="text"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="ws-input"
          />
        </Field>

        <Field label="Brand logo">
          <ThumbnailPicker
            orgSlug={orgSlug}
            kind="logo"
            value={form.logo_url || null}
            onChange={(url) => setForm({ ...form, logo_url: url ?? "" })}
          />
          <p className="text-xs text-muted mt-2">
            Replaces the default book icon in the top nav, sidebar, login
            page, and email shell. Square or wide logos both work; PNG with a
            transparent background recommended.
          </p>
        </Field>

        <Field label="Browser tab icon (favicon)">
          <ThumbnailPicker
            orgSlug={orgSlug}
            kind="logo"
            value={form.favicon_url || null}
            onChange={(url) => setForm({ ...form, favicon_url: url ?? "" })}
          />
          <p className="text-xs text-muted mt-2">
            Square icon shown in the browser tab and bookmarks. If left
            empty, the brand logo above is used (which may look stretched
            for wide logos). Recommended: 64×64 or 128×128 PNG with a
            transparent background.
          </p>
        </Field>
      </section>

      <section className="border border-line rounded-2xl bg-paper p-6 space-y-4">
        <div>
          <h2 className="serif text-2xl">Look & feel</h2>
          <p className="text-xs text-muted mt-0.5">
            Brand color is used for buttons, links, progress bars, and the
            active-state accent. Font sets the default body family.
          </p>
        </div>

        <div className="flex items-end gap-3">
          <Field label="Brand color (hex)">
            <input
              type="text"
              value={form.brand_color}
              onChange={(e) =>
                setForm({ ...form, brand_color: e.target.value })
              }
              placeholder="#4f46e5"
              className="ws-input font-mono"
            />
          </Field>
          <div
            className="w-12 h-10 rounded-lg border border-line"
            style={{ background: form.brand_color || "#4f46e5" }}
            aria-hidden
          />
        </div>

        <Field label="Brand font">
          <select
            value={form.brand_font}
            onChange={(e) => setForm({ ...form, brand_font: e.target.value })}
            className="ws-input"
          >
            {FONT_OPTIONS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label} — {f.description}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted mt-1.5">
            Applies only to this workspace. Choose the typeface that best fits your brand.
          </p>
        </Field>

        {/* Live preview */}
        <div
          className="mt-2 border border-line rounded-lg bg-canvas p-4"
          style={{
            fontFamily: fontStackFor(form.brand_font),
          }}
        >
          <div className="text-[10px] uppercase tracking-wide text-muted mb-2">
            Preview
          </div>
          <div className="text-2xl font-semibold mb-1">{form.name}</div>
          <div className="text-sm text-muted mb-3">
            The quick brown fox jumps over the lazy dog.
          </div>
          <button
            type="button"
            className="px-4 py-2 rounded-lg text-sm font-semibold text-white shadow-sm"
            style={{ background: form.brand_color || "#4f46e5" }}
          >
            Primary action
          </button>
        </div>
      </section>

      <LearnerThemeSection
        value={form.learner_theme}
        custom={form.learner_theme_custom}
        onChange={(patch) => setForm({ ...form, ...patch })}
      />

      <section className="border border-line rounded-2xl bg-paper p-6 space-y-4">
        <div>
          <h2 className="serif text-2xl">Login page</h2>
          <p className="text-xs text-muted mt-0.5">
            Customise the left-panel hero that learners see when they sign in
            via your branded URL <code>/{orgSlug}/login</code>.
          </p>
        </div>

        <Field label="Hero background image">
          <ThumbnailPicker
            orgSlug={orgSlug}
            kind="logo"
            value={form.login_hero_image_url || null}
            onChange={(url) =>
              setForm({ ...form, login_hero_image_url: url ?? "" })
            }
          />
          <p className="text-xs text-muted mt-2">
            Wide images work best (e.g. 1600&times;1200). Sits behind a dark
            gradient so light or dark photos both look fine.
          </p>
        </Field>

        <Field label="Hero headline">
          <input
            type="text"
            value={form.login_hero_title}
            onChange={(e) =>
              setForm({ ...form, login_hero_title: e.target.value })
            }
            placeholder="Build the skills your team needs to ship faster."
            className="ws-input"
          />
        </Field>

        <Field label="Hero subtitle">
          <textarea
            value={form.login_hero_subtitle}
            onChange={(e) =>
              setForm({ ...form, login_hero_subtitle: e.target.value })
            }
            placeholder="Assign courses, track completions, and keep learners on the path."
            rows={3}
            className="ws-input resize-none"
          />
        </Field>

        {/* Preview */}
        <div className="border border-line rounded-lg overflow-hidden h-48 relative bg-slate-900">
          {form.login_hero_image_url && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={form.login_hero_image_url}
              alt=""
              className="absolute inset-0 w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-br from-slate-900/85 via-slate-900/70 to-indigo-900/70" />
          <div className="relative z-10 h-full flex flex-col justify-center p-5 text-white">
            <div className="text-lg font-bold leading-tight mb-1 max-w-md">
              {form.login_hero_title ||
                "Build the skills your team needs to ship faster."}
            </div>
            <div className="text-xs opacity-80 max-w-md">
              {form.login_hero_subtitle ||
                "Assign courses, track completions, and keep learners on the path."}
            </div>
          </div>
        </div>
      </section>

      <section className="border border-line rounded-2xl bg-paper p-6 space-y-4">
        <div>
          <h2 className="serif text-2xl">Custom domain</h2>
          <p className="text-xs text-muted mt-0.5">
            Serve the learner experience from your own domain (e.g.
            <code className="ml-1">learn.acme.com</code>).
          </p>
        </div>

        <Field label="Custom domain">
          <input
            type="text"
            value={form.custom_domain}
            onChange={(e) =>
              setForm({ ...form, custom_domain: e.target.value })
            }
            placeholder="learn.your-company.com"
            className="ws-input"
          />
        </Field>

        {/* Status badge */}
        {form.custom_domain && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted">Status:</span>
            {verified ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 font-medium">
                Active — learners can use this domain
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 font-medium">
                {statusLabel === "unconfigured"
                  ? "Not available on this platform yet"
                  : statusLabel
                    ? `Pending (${statusLabel})`
                    : "Pending verification"}
              </span>
            )}
            <button
              type="button"
              onClick={checkDomainStatus}
              disabled={checking}
              className="ml-auto text-accent hover:underline disabled:opacity-50"
            >
              {checking ? "Checking…" : "Check status"}
            </button>
          </div>
        )}

        {domainWarning && (
          <div className="border border-amber-200 bg-amber-50 text-amber-800 rounded-lg px-3 py-2 text-xs">
            {domainWarning}
          </div>
        )}

        <div className="border border-line rounded-lg bg-canvas/40 p-4 text-xs leading-relaxed">
          <div className="font-semibold text-ink mb-2">
            Setup steps (one-time, ~10 minutes + DNS propagation)
          </div>
          <ol className="list-decimal pl-5 space-y-1 text-muted">
            <li>Enter your domain above and save.</li>
            <li>
              In your DNS provider, add a <strong>CNAME</strong> record from{" "}
              <code>{form.custom_domain || "learn.your-company.com"}</code>{" "}
              pointing to{" "}
              <code>
                {domainInfo?.cnameTarget ?? "the target shown after you save"}
              </code>
              .
            </li>
            {domainInfo && domainInfo.validationRecords.length > 0 && (
              <li>
                Add the certificate-validation record(s) below so we can issue
                HTTPS for your domain:
                <div className="mt-2 space-y-2">
                  {domainInfo.validationRecords.map((r, i) => (
                    <div
                      key={i}
                      className="rounded border border-line bg-paper p-2 font-mono text-[11px] break-all"
                    >
                      <div>
                        <span className="text-muted">type:</span> {r.type}
                      </div>
                      <div>
                        <span className="text-muted">name:</span> {r.name}
                      </div>
                      <div>
                        <span className="text-muted">value:</span> {r.value}
                      </div>
                    </div>
                  ))}
                </div>
              </li>
            )}
            <li>
              Wait for DNS to propagate (5–60 min), then click{" "}
              <strong>Check status</strong>. Once it shows <em>Active</em>,
              learners can sign in at your domain.
            </li>
          </ol>
        </div>
      </section>

      {error && (
        <div className="border border-red-200 bg-red-50 text-red-900 rounded-xl px-4 py-3 text-sm">
          {error}
        </div>
      )}
      {saved && (
        <div className="border border-emerald-200 bg-emerald-50 text-emerald-900 rounded-xl px-4 py-3 text-sm">
          Saved. Reload the page to see the new branding propagate.
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={busy}
          className="px-5 py-2 bg-ink text-canvas rounded-lg font-medium hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Saving…" : "Save workspace settings"}
        </button>
      </div>

      <style jsx>{`
        :global(.ws-input) {
          width: 100%;
          padding: 0.5rem 0.75rem;
          border: 1px solid var(--color-line);
          border-radius: 0.5rem;
          background: var(--color-canvas);
          outline: none;
          font-size: 0.875rem;
        }
        :global(.ws-input:focus) {
          border-color: var(--color-ink);
        }
      `}</style>
    </form>
  );
}

function fontStackFor(name: string): string {
  // Mirror the server-side layouts so the live preview in Settings
  // matches what the real org page will render.
  switch (name) {
    case "inter":
      return "var(--font-inter), Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    case "poppins":
      return "var(--font-poppins), Poppins, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    case "jakarta":
      return "var(--font-jakarta), 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    case "roboto":
      return "var(--font-roboto), Roboto, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    case "merriweather":
      return "var(--font-merriweather), Merriweather, Georgia, 'Times New Roman', serif";
    case "system":
      return "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    case "serif":
      return "var(--font-merriweather), Merriweather, Georgia, serif";
    case "mono":
      return "var(--font-geist-mono), ui-monospace, monospace";
    default:
      return "var(--font-inter), Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  }
}
