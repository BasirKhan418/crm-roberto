/**
 * Client spec 21 Dec 2026 §5.3: the purchasing e-mails (price request, offer accepted, offer declined, purchase order)
 * use the company's template from Settings › Textes et e-mails when one is filled in, else the standard text. Variables
 * {{supplierName}} {{documentNumber}} {{dueDate}} {{projectName}} {{companyName}} are replaced (plain text). Server-only.
 */
import mongoose from "mongoose";

import { getCompanySettingsView } from "@/db/repository/company-settings";
import { localizedOrNull, substituteTemplate, type EmailTemplateValues, type PurchasingTemplateKind } from "@/lib/company-settings/templates";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";

type IdLike = string | mongoose.Types.ObjectId;

/** The raw template (company text or standard text), variables not replaced yet. */
export async function purchasingTemplate(companyId: IdLike, kind: PurchasingTemplateKind, locale: TranslationLocale): Promise<{ subject: string; body: string; custom: boolean }> {
  const lang = locale === "en" ? "en" : "fr";
  let subject: string | null = null;
  let body: string | null = null;
  try {
    const settings = await getCompanySettingsView(companyId);
    const template = (settings.emailTemplates as Record<string, { subject?: { en?: string | null; fr?: string | null }; body?: { en?: string | null; fr?: string | null } } | undefined>)[kind];
    subject = localizedOrNull(template?.subject, lang);
    body = localizedOrNull(template?.body, lang);
  } catch (error) {
    console.error("[purchasing-email] settings unreadable, standard text used", error);
  }
  return {
    subject: subject ?? translate(lang, `purchasing.emails.${kind}.subject`),
    body: (body ?? translate(lang, `purchasing.emails.${kind}.body`)).replace(/\\n/g, "\n"),
    custom: Boolean(subject || body),
  };
}

/** The e-mail ready to send: template + values. */
export async function purchasingEmail(companyId: IdLike, kind: PurchasingTemplateKind, locale: TranslationLocale, values: EmailTemplateValues): Promise<{ subject: string; body: string }> {
  const template = await purchasingTemplate(companyId, kind, locale);
  return { subject: substituteTemplate(template.subject, values).trim(), body: substituteTemplate(template.body, values).trim() };
}
