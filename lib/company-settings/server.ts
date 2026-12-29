/**
 * M02/B6: applies the company defaults server-side (only where the client did not send a value).
 * Reads are cached per request (React cache), like lib/custom-fields/server.ts.
 */
import { cache } from "react";

import { getCompanySettingsView } from "@/db/repository/company-settings";

import { defaultNotesText, DOCUMENT_NOTES_FIELD, type DocumentNotesKind } from "./document-notes";
import {
  ensureBodyHasLink,
  localizedOrNull,
  substituteTemplate,
  type EmailTemplateKind,
  type EmailTemplateValues,
} from "./templates";

type Locale = "en" | "fr";

export const loadCompanySettingsView = cache((companyId: string) => getCompanySettingsView(companyId));

const DAY_MS = 24 * 60 * 60 * 1000;

/** paymentTerms / validityDays of a NEW quote: the sent value wins; otherwise the company default. */
export async function newQuoteDefaults(params: {
  companyId: string;
  locale: Locale;
  paymentTerms: string | null | undefined;
  validityDays: number | undefined;
}): Promise<{ paymentTerms: string | null | undefined; validityDays: number | undefined }> {
  if (params.paymentTerms !== undefined && params.validityDays !== undefined) {
    return { paymentTerms: params.paymentTerms, validityDays: params.validityDays };
  }
  const { defaults } = await loadCompanySettingsView(params.companyId);
  return {
    paymentTerms: params.paymentTerms !== undefined ? params.paymentTerms : localizedOrNull(defaults.paymentTermsText, params.locale),
    validityDays: params.validityDays ?? defaults.quoteValidityDays,
  };
}

/** Client report 27 Dec 2026: the notes a NEW quote / invoice / credit note starts with (null = none). */
export async function defaultDocumentNotes(params: { companyId: string; kind: DocumentNotesKind; locale: Locale }): Promise<string | null> {
  const { documentTexts } = await loadCompanySettingsView(params.companyId);
  return defaultNotesText(documentTexts[DOCUMENT_NOTES_FIELD[params.kind]], params.locale);
}

/** Due date of a NEW invoice without one: document date + paymentTermsDays. */
export async function defaultInvoiceDueDate(params: { companyId: string; date: Date }): Promise<Date> {
  const { defaults } = await loadCompanySettingsView(params.companyId);
  return new Date(params.date.getTime() + defaults.paymentTermsDays * DAY_MS);
}

/**
 * Legal block and footer of a quote / invoice PDF. Invoices print the legal mentions and the terms together; a quote
 * gets its terms apart (v3 I27: "Conditions générales de vente", and the CGV sentence above the signature only then).
 */
export async function documentTextExtras(params: {
  companyId: string;
  entity: "quote" | "invoice";
  locale: Locale;
}): Promise<{ legalMentions?: string; footerText?: string; introText?: string; termsText?: string }> {
  const { documentTexts } = await loadCompanySettingsView(params.companyId);
  const mentions = localizedOrNull(documentTexts.legalMentions, params.locale);
  const terms = localizedOrNull(documentTexts.termsAndConditions, params.locale);
  const legal = params.entity === "quote" ? mentions : [mentions, terms].filter(Boolean).join("\n\n");
  const footer = localizedOrNull(params.entity === "quote" ? documentTexts.quoteFooter : documentTexts.invoiceFooter, params.locale);
  const intro = params.entity === "quote" ? localizedOrNull(documentTexts.quoteIntro, params.locale) : null;
  return {
    ...(legal ? { legalMentions: legal } : {}),
    ...(footer ? { footerText: footer } : {}),
    ...(intro ? { introText: intro } : {}),
    ...(params.entity === "quote" && terms ? { termsText: terms } : {}),
  };
}

/**
 * Subject / body of the company's send template for that locale, rendered (plain text; the email
 * templates escape it). The body always keeps the signing / payment link. Null parts = no template.
 */
export async function renderSendEmailTemplate(params: {
  companyId: string;
  kind: EmailTemplateKind;
  locale: Locale;
  values: EmailTemplateValues;
}): Promise<{ subject: string | null; body: string | null }> {
  const { emailTemplates } = await loadCompanySettingsView(params.companyId);
  const template = emailTemplates[params.kind];
  const subject = localizedOrNull(template?.subject, params.locale);
  const body = localizedOrNull(template?.body, params.locale);
  return {
    subject: subject ? substituteTemplate(subject, params.values).replace(/\s*\n\s*/g, " ").trim() : null,
    body: body
      ? ensureBodyHasLink({ body: substituteTemplate(body, params.values), link: params.values.link, kind: params.kind, locale: params.locale })
      : null,
  };
}

/**
 * Subject / message actually sent by the quote or invoice "send" routes:
 * - a subject or message typed by the user wins (its {{variables}}, e.g. {{link}} kept by the
 *   prefilled template, are substituted);
 * - an empty one falls back to the company template for that locale (body always keeps the link);
 * - otherwise undefined, so lib/email.ts keeps its current default texts.
 */
export async function resolveSendMessage(params: {
  companyId: string;
  kind: EmailTemplateKind;
  locale: Locale;
  subject: string | null | undefined;
  message: string | null | undefined;
  values: EmailTemplateValues;
}): Promise<{ subject: string | undefined; messageBody: string | undefined }> {
  const typedSubject = params.subject?.trim() ? substituteTemplate(params.subject.trim(), params.values) : undefined;
  const typedMessage = params.message?.trim() ? substituteTemplate(params.message.trim(), params.values) : undefined;
  if (typedSubject && typedMessage) return { subject: typedSubject, messageBody: typedMessage };

  const template = await renderSendEmailTemplate(params);
  return {
    subject: typedSubject ?? template.subject ?? undefined,
    messageBody: typedMessage ?? template.body ?? undefined,
  };
}

/** Variables of a send template preview: everything except {{link}}, which exists only at send time. */
export async function previewSendEmailTemplate(params: {
  companyId: string;
  kind: EmailTemplateKind;
  locale: Locale;
  values: Omit<EmailTemplateValues, "link">;
}): Promise<{ subject: string | null; body: string | null }> {
  const { emailTemplates } = await loadCompanySettingsView(params.companyId);
  const template = emailTemplates[params.kind];
  const subject = localizedOrNull(template?.subject, params.locale);
  const body = localizedOrNull(template?.body, params.locale);
  const values = { ...params.values, link: "{{link}}" };
  return {
    subject: subject ? substituteTemplate(subject, values).replace(/\s*\n\s*/g, " ").trim() : null,
    body: body ? substituteTemplate(body, values) : null,
  };
}
