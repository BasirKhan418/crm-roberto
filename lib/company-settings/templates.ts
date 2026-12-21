/**
 * M02/B6: company email templates and document texts (pure, client-safe).
 * Variables: {{clientName}} {{documentNumber}} {{amount}} {{dueDate}} {{companyName}} {{link}}.
 * Unknown variables are rejected by the validator; substitution never evaluates anything.
 */

export const EMAIL_TEMPLATE_VARIABLES = ["clientName", "documentNumber", "amount", "dueDate", "companyName", "link", "supplierName", "projectName"] as const;
export type EmailTemplateVariable = (typeof EMAIL_TEMPLATE_VARIABLES)[number];
export type EmailTemplateValues = Partial<Record<EmailTemplateVariable, string | null | undefined>>;

/**
 * Client spec 21 Dec 2026 §5.3: the purchasing e-mails are editable too — price request to the suppliers, offer
 * accepted (with the purchase order PDF), offer declined (short), purchase order sent.
 */
export const EMAIL_TEMPLATE_KINDS = ["quoteSend", "invoiceSend", "priceRequest", "offerAccepted", "offerDeclined", "purchaseOrder"] as const;
export const PURCHASING_TEMPLATE_KINDS = ["priceRequest", "offerAccepted", "offerDeclined", "purchaseOrder"] as const;
export type PurchasingTemplateKind = (typeof PURCHASING_TEMPLATE_KINDS)[number];
export type EmailTemplateKind = (typeof EMAIL_TEMPLATE_KINDS)[number];

const VARIABLE_PATTERN = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Names used in `{{…}}` that are not allowed (unique, in order of appearance). */
export function findUnknownVariables(text: string | null | undefined): string[] {
  if (!text) return [];
  const unknown: string[] = [];
  for (const match of text.matchAll(VARIABLE_PATTERN)) {
    const name = match[1];
    if (!(EMAIL_TEMPLATE_VARIABLES as readonly string[]).includes(name) && !unknown.includes(name)) unknown.push(name);
  }
  return unknown;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Replaces the allowed variables. `html: true` escapes the values (for HTML output); the email
 * pipeline renders plain text, which lib/email.ts / emails/* escape as a whole afterwards.
 * Unknown variables are left untouched (they never pass the validator).
 */
export function substituteTemplate(template: string, values: EmailTemplateValues, options: { html?: boolean } = {}): string {
  return template.replace(VARIABLE_PATTERN, (whole, name: string) => {
    if (!(EMAIL_TEMPLATE_VARIABLES as readonly string[]).includes(name)) return whole;
    const raw = values[name as EmailTemplateVariable] ?? "";
    return options.html ? escapeHtml(String(raw)) : String(raw);
  });
}

export function templateIncludesLink(template: string | null | undefined): boolean {
  return /\{\{\s*link\s*\}\}/.test(template ?? "");
}

/**
 * The signing / payment link is always kept: when the rendered body doesn't contain it, a link
 * paragraph is appended (same idea as ensureReminderBodyHasPaymentLink).
 */
export function ensureBodyHasLink(params: { body: string; link: string | null | undefined; kind: EmailTemplateKind; locale: "en" | "fr" }): string {
  const link = params.link?.trim();
  if (!link || params.body.includes(link)) return params.body;
  const label =
    params.kind === "quoteSend"
      ? params.locale === "fr" ? "Lien de signature" : "Signing link"
      : params.locale === "fr" ? "Lien de paiement" : "Payment link";
  const suffix = params.locale === "fr" ? `${label} : ${link}` : `${label}: ${link}`;
  const trimmed = params.body.trim();
  return trimmed ? `${trimmed}\n\n${suffix}` : suffix;
}

/** Plain text with line breaks: HTML tags are removed, entities stay literal, line endings normalized. */
export function toPlainText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
}

/** Trimmed text of a localized value in that locale, or null when empty (no cross-language fallback). */
export function localizedOrNull(value: { en?: string | null; fr?: string | null } | null | undefined, locale: "en" | "fr"): string | null {
  const text = value?.[locale]?.trim();
  return text ? text : null;
}
