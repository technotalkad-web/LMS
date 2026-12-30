export type NotificationEvent =
  | "account_creation"
  | "asset_assignment"
  | "asset_unassignment"
  | "asset_completion"
  | "asset_reminder"
  | "asset_update"
  | "custom_broadcast"
  | "path_assignment"
  | "path_unassignment"
  | "path_completion"
  | "journey_completion"
  | "password_reset"
  | "magic_link"
  | "account_invite"
  | "journey_nudge"
  | "journey_escalation";

export type NotificationContext = {
  learner_name?: string;
  learner_email?: string;
  course_name?: string;
  course_id?: string;
  path_name?: string;
  path_id?: string;
  login_id?: string;
  username?: string;
  password?: string;
  org_name?: string;
  direct_link?: string;
  portal_url?: string;
  due_date?: string;
  score?: string;
  otp_code?: string;
  otp_minutes?: string;
  [k: string]: string | undefined;
};

export type SmtpConfig = {
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_user: string | null;
  smtp_password: string | null;
  smtp_secure: boolean;
  from_email: string | null;
  from_name: string | null;
  reply_to: string | null;
};

export type NotificationSettings = SmtpConfig & {
  email_paused: boolean;
  event_paused: Record<string, boolean>;
  logo_url: string | null;
  brand_color: string | null;
  footer_text: string | null;
};

export type TemplateRow = {
  organization_id: string;
  event_type: NotificationEvent;
  subject: string;
  body_md: string;
  is_active: boolean;
  cta_label?: string | null;
};

/*
 * An announcement's limits, each in bytes of UTF-8 (a Hindi letter is three
 * bytes). The broadcast route refuses above them and its page counts against
 * them. This file imports nothing, so a page may read them.
 */
/** The announcement's text. */
export const BROADCAST_BODY_MAX_BYTES = 8000;
/** The announcement's subject. */
export const BROADCAST_SUBJECT_MAX_BYTES = 300;
/** A custom button's link. */
export const BROADCAST_LINK_MAX_BYTES = 2000;

/** A text's size in bytes of UTF-8, as the limits above measure it (the route and the page alike). */
export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
