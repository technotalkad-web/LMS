import { redirect } from "next/navigation";
import { requireOrgAccess } from "@/lib/auth/require-org-access";
import { canManage } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_TEMPLATES, DEFAULT_CTAS } from "@/lib/notifications/templates";
import type { NotificationEvent } from "@/lib/notifications/types";
import { SettingsClient } from "./settings-client";
import { serviceProviderDetails } from "@/lib/supabase/sso-admin";
import { maskedConfig } from "@/lib/lrs/config";
import { normalizeBackground, type DashboardBackground } from "@/lib/theme/dashboard-background";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { readTenantMailStatus, readingOf, readingSince, tenantDailyLimit } from "@/lib/notifications/smtp-state";
import { readOutboxSummary } from "@/lib/notifications/outbox";
import type { WaitingListView } from "./settings-client";

export const dynamic = "force-dynamic";

const EVENTS: NotificationEvent[] = [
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
  "custom_broadcast",
];

export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams?: Promise<Record<string, string | undefined>>;
}) {
  const { org: orgSlug } = await params;
  // The tab to open (?tab=smtp from the email banner and its Attention
  // Center item); SettingsClient keeps only one of its four keys.
  const { tab: initialTab } = (await searchParams) ?? {};
  const { org, role } = await requireOrgAccess(orgSlug);
  if (!canManage(role)) {
    redirect(`/${orgSlug}/dashboard?denied=1`);
  }

  const supabase = await createClient();

  // App-level branding lives on the organization row.
  const { data: orgRow } = await supabase
    .from("organizations")
    .select(
      "name, logo_url, favicon_url, brand_color, brand_font, custom_domain, login_hero_image_url, login_hero_title, login_hero_subtitle"
    )
    .eq("id", org.id)
    .maybeSingle();

  // Columns added by migrations 0039 (custom-domain verification) and 0040 (SSO)
  // are read best-effort so this page works even if the code is deployed before
  // the migration is applied (degrades to defaults rather than nulling branding).
  const { data: extraRow } = await supabase
    .from("organizations")
    .select(
      "custom_domain_verified, custom_domain_status, sso_enabled, sso_enforced, sso_provider_id, sso_domains"
    )
    .eq("id", org.id)
    .maybeSingle();

  // Learner-theme columns (0060) read best-effort in their own query so a
  // pre-migration deploy degrades to "no theme" without touching the rest.
  const { data: themeRow } = await supabase
    .from("organizations")
    .select("learner_theme, learner_theme_custom")
    .eq("id", org.id)
    .maybeSingle();

  const workspace = {
    name: (orgRow?.name as string | undefined) ?? org.name,
    logo_url: (orgRow?.logo_url as string | null | undefined) ?? "",
    favicon_url: (orgRow?.favicon_url as string | null | undefined) ?? "",
    brand_color:
      (orgRow?.brand_color as string | null | undefined) ?? "#4f46e5",
    brand_font:
      (orgRow?.brand_font as string | null | undefined) ?? "sans",
    custom_domain:
      (orgRow?.custom_domain as string | null | undefined) ?? "",
    custom_domain_verified:
      (extraRow?.custom_domain_verified as boolean | null | undefined) ?? false,
    custom_domain_status:
      (extraRow?.custom_domain_status as string | null | undefined) ?? "",
    login_hero_image_url:
      (orgRow?.login_hero_image_url as string | null | undefined) ?? "",
    login_hero_title:
      (orgRow?.login_hero_title as string | null | undefined) ?? "",
    login_hero_subtitle:
      (orgRow?.login_hero_subtitle as string | null | undefined) ?? "",
    learner_theme: (themeRow?.learner_theme as string | null | undefined) ?? "",
    learner_theme_custom:
      (themeRow?.learner_theme_custom as Record<string, string> | null | undefined) ??
      null,
  };

  // Dashboard background themes (0074) — fail-soft before the migration.
  let dashboardBackgrounds: DashboardBackground[] = [];
  try {
    const { data: bgRows } = await supabase
      .from("dashboard_backgrounds")
      .select("*")
      .eq("organization_id", org.id)
      .order("updated_at", { ascending: false });
    dashboardBackgrounds = ((bgRows ?? []) as unknown[])
      .map(normalizeBackground)
      .filter((b): b is DashboardBackground => !!b);
  } catch {
    dashboardBackgrounds = [];
  }

  const { data: smtpRow } = await supabase
    .from("notification_settings")
    .select(
      "smtp_host, smtp_port, smtp_user, smtp_secure, from_email, from_name, reply_to, logo_url, brand_color, footer_text, email_paused, event_paused"
    )
    .eq("organization_id", org.id)
    .maybeSingle();

  const { data: tplRows } = await supabase
    .from("notification_templates")
    .select("event_type, subject, body_md, is_active, cta_label")
    .eq("organization_id", org.id);

  const customByEvent = new Map<
    string,
    {
      subject: string;
      body_md: string;
      is_active: boolean;
      cta_label: string | null;
    }
  >();
  for (const r of tplRows ?? []) {
    customByEvent.set(r.event_type as string, {
      subject: r.subject as string,
      body_md: r.body_md as string,
      is_active: r.is_active as boolean,
      cta_label: (r.cta_label as string | null) ?? null,
    });
  }
  const templates = EVENTS.map((ev) => {
    const custom = customByEvent.get(ev);
    const def = DEFAULT_TEMPLATES[ev];
    return {
      event_type: ev,
      subject: custom?.subject ?? def.subject,
      body_md: custom?.body_md ?? def.body_md,
      is_active: custom?.is_active ?? true,
      cta_label: custom?.cta_label ?? DEFAULT_CTAS[ev] ?? "",
      customised: !!custom,
    };
  });

  const settings = {
    smtp_host: (smtpRow?.smtp_host as string | null) ?? "",
    smtp_port: (smtpRow?.smtp_port as number | null) ?? 587,
    smtp_user: (smtpRow?.smtp_user as string | null) ?? "",
    smtp_secure: smtpRow?.smtp_secure ?? true,
    from_email: (smtpRow?.from_email as string | null) ?? "",
    from_name: (smtpRow?.from_name as string | null) ?? org.name,
    reply_to: (smtpRow?.reply_to as string | null) ?? "",
    has_password: !!(smtpRow as { smtp_user?: string } | null)?.smtp_user,
    logo_url: (smtpRow?.logo_url as string | null) ?? "",
    favicon_url: "",
    brand_color: (smtpRow?.brand_color as string | null) ?? "#3a5a40",
    footer_text: (smtpRow?.footer_text as string | null) ?? "",
    email_paused: !!smtpRow?.email_paused,
    event_paused:
      (smtpRow?.event_paused as Record<string, boolean> | null) ?? {},
  };

  // The SMTP tab's reading (ADR 0029 section C): the state row and the
  // 24-hour count in one call (tenant_mail_status). Without migration 0114,
  // or when the call fails, the tab says the state is not known.
  const mailDb = createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const status = await readTenantMailStatus(mailDb, org.id);
  // The waiting list's numbers for the SMTP tab: one call of its summary.
  // Without the list on this database the tab shows none of them.
  const summary = await readOutboxSummary(mailDb, org.id);
  const own = Array.isArray(summary) ? summary.find((r) => r.organization_id === org.id) ?? null : null;
  const waitingList: WaitingListView =
    summary === "missing"
      ? { kind: "missing" }
      : summary === "unreadable"
        ? { kind: "unreadable" }
        : {
            kind: "ok",
            waiting: own ? own.pending + own.on_hold + own.sending : 0,
            onHoldUntil: own && own.on_hold > 0 ? own.hold_ends_at : null,
            notSent24h: own ? own.failed + own.expired + own.cancelled : 0,
            notConfirmed24h: own ? own.unconfirmed : 0,
          };
  const settingsComplete = !!(settings.smtp_host && smtpRow?.smtp_port && settings.from_email);
  const mailState =
    status.kind === "ok"
      ? (() => {
          const limit = tenantDailyLimit(status.row.daily_limit);
          const reading = readingOf({ settingsComplete, deleted: false, state: status.row.state });
          return {
            known: true as const,
            reading,
            // Only a healthy or failing reading has a time (readingSince).
            since: readingSince(reading, status.row.state_changed_at),
            lastErrorClass: status.row.last_error_code,
            lastSuccessAt: status.row.last_success_at,
            sent24h: status.row.sent_24h,
            limit: limit.limit,
            routineStop: limit.routineStop,
          };
        })()
      : { known: false as const, reading: readingOf({ settingsComplete, deleted: false, state: null }) };

  return (
    <div className="max-w-5xl">
      <header className="mb-6 sm:mb-8">
        <h1 className="serif text-3xl sm:text-4xl tracking-tight text-ink leading-none">
          Settings
        </h1>
        <p className="text-muted text-sm mt-2 max-w-2xl">
          Workspace branding, SMTP, email templates and the pause switch for {org.name}.
        </p>
      </header>

      <SettingsClient
        orgSlug={orgSlug}
        settings={settings}
        mailState={mailState}
        waitingList={waitingList}
        templates={templates}
        orgName={org.name}
        workspace={workspace}
        initialTab={initialTab}
        sso={{
          enabled: (extraRow?.sso_enabled as boolean | null | undefined) ?? false,
          enforced: (extraRow?.sso_enforced as boolean | null | undefined) ?? false,
          providerId: (extraRow?.sso_provider_id as string | null | undefined) ?? null,
          domains: (extraRow?.sso_domains as string[] | null | undefined) ?? [],
          serviceProvider: serviceProviderDetails(),
        }}
        lrs={await maskedConfig(org.id)}
        dashboardBackgrounds={dashboardBackgrounds}
      />
    </div>
  );
}
     