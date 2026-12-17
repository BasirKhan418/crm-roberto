/**
 * Platform emails (ROBY-HUB to prospects, companies and Super Admins): registration code, registration decisions,
 * new-registration and subscription-request notices, trial reminders / expiry / deletion warning. Texts come from the
 * `platformEmail` i18n namespace (lib/i18n/platform-messages.ts), EN / FR.
 */
import ConnectEmailClient from "@/emails/connectEmailClient";
import { authEmailLayout } from "@/emails/auth/authEmailLayout";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";

type Params = Record<string, string | number | null | undefined>;

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function sender(): string {
  return `"ROBY-HUB" <${process.env.EMAIL_USER_V2 || process.env.EMAIL_USER}>`;
}

export function appBaseUrlFromEnv(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
}

type PlatformEmail = {
  to: string | string[];
  locale: TranslationLocale;
  /** Key prefix in platformEmail (subject / heading / body are read under it). */
  kind: string;
  params?: Params;
  /** Big code box (registration code). */
  code?: string | null;
  /** Label / value rows. */
  details?: Array<{ label: string; value: string }>;
  cta?: { url: string } | null;
  /** Free text shown as typed (line breaks kept), after the details. */
  message?: string | null;
  replyTo?: string | null;
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string }>;
};

/** Sends one platform email. Throws when the transport is unavailable (callers decide whether to swallow). */
export async function sendPlatformEmail(email: PlatformEmail): Promise<void> {
  const t = (key: string) => translate(email.locale, `platformEmail.${email.kind}.${key}`, email.params);
  const subject = t("subject");
  const heading = t("heading");
  const body = t("body");
  const ctaLabel = email.cta ? t("cta") : "";
  const paragraphs = body
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => `<p style="margin:0 0 14px;font-size:14px;color:#374151;line-height:1.6;">${escapeHtml(line)}</p>`)
    .join("");
  const codeBox = email.code
    ? `<table width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f9;border:1px solid #e2e5e9;margin:8px 0 24px;"><tr><td style="padding:20px;text-align:center;"><p style="margin:0;font-size:32px;font-weight:700;letter-spacing:6px;color:#1a2e44;">${escapeHtml(email.code)}</p></td></tr></table>`
    : "";
  const details = (email.details ?? []).length
    ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 20px;border:1px solid #e2e5e9;">${(email.details ?? [])
        .map(
          (detail) =>
            `<tr><td style="padding:8px 12px;font-size:12px;color:#6b7280;width:40%;border-bottom:1px solid #f0f1f3;">${escapeHtml(detail.label)}</td><td style="padding:8px 12px;font-size:13px;color:#111827;border-bottom:1px solid #f0f1f3;">${escapeHtml(detail.value)}</td></tr>`
        )
        .join("")}</table>`
    : "";
  const cta = email.cta
    ? `<table cellpadding="0" cellspacing="0" style="margin:8px 0 8px;"><tr><td style="background:#1a2e44;"><a href="${escapeHtml(email.cta.url)}" class="cta-button" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:600;color:#ffffff !important;text-decoration:none;">${escapeHtml(ctaLabel)}</a></td></tr></table>`
    : "";
  const message = email.message
    ? `<div style="margin:0 0 20px;padding:14px 16px;border:1px solid #e2e5e9;background:#fafbfc;font-size:14px;color:#111827;line-height:1.6;white-space:pre-wrap;">${escapeHtml(email.message)}</div>`
    : "";
  const html = authEmailLayout({
    title: subject,
    locale: email.locale,
    content: `<h2 style="margin:0 0 6px;font-size:18px;font-weight:700;color:#1a2e44;">${escapeHtml(heading)}</h2><div style="height:1px;background:#e2e5e9;margin:16px 0;"></div>${paragraphs}${codeBox}${details}${message}${cta}`,
  });
  const text = [
    heading,
    "",
    body,
    ...(email.code ? ["", email.code] : []),
    ...(email.details ?? []).map((detail) => `${detail.label}: ${detail.value}`),
    ...(email.message ? ["", email.message] : []),
    ...(email.cta ? ["", `${ctaLabel}: ${email.cta.url}`] : []),
  ].join("\n");
  const transporter = await ConnectEmailClient();
  if (!transporter) throw new Error("Failed to connect to email service");
  await transporter.sendMail({
    from: sender(),
    to: email.to,
    subject,
    html,
    text,
    ...(email.replyTo ? { replyTo: email.replyTo } : {}),
    ...(email.attachments?.length ? { attachments: email.attachments } : {}),
  });
}
