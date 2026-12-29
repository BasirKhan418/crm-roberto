import { z } from "zod";

import { EMAIL_TEMPLATE_KINDS, findUnknownVariables, toPlainText } from "@/lib/company-settings/templates";
import { createI18nKey } from "@/lib/i18n/messages";

/**
 * M02/B6: PUT /api/settings/company-defaults body. Every section and every field is optional (partial
 * update); unknown keys (companyId, numbering, updatedBy…) are stripped. Texts are plain text with line
 * breaks: HTML tags are removed before storing.
 */
const key = (name: string) => createI18nKey(`companySettings.${name}`);

const optionalText = (max: number, tooLong: string) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((value) => (typeof value === "string" ? toPlainText(value).trim() || null : value))
    .refine((value) => value == null || value.length <= max, { message: key(tooLong) });

const localized = (max: number, tooLong: string) =>
  z.object({ en: optionalText(max, tooLong), fr: optionalText(max, tooLong) });

const vatRate = z
  .number({ message: key("invalidVatRate") })
  .min(0, { message: key("invalidVatRate") })
  .max(100, { message: key("invalidVatRate") });

export const companyDefaultsSchema = z
  .object({
    paymentTermsDays: z
      .number({ message: key("invalidPaymentTermsDays") })
      .int({ message: key("invalidPaymentTermsDays") })
      .min(0, { message: key("invalidPaymentTermsDays") })
      .max(365, { message: key("invalidPaymentTermsDays") })
      .optional(),
    paymentTermsText: localized(500, "paymentTermsTextTooLong").optional(),
    quoteValidityDays: z
      .number({ message: key("invalidValidityDays") })
      .int({ message: key("invalidValidityDays") })
      .min(1, { message: key("invalidValidityDays") })
      .max(365, { message: key("invalidValidityDays") })
      .optional(),
    defaultVatRate: vatRate.optional(),
    allowedVatRates: z
      .array(vatRate)
      .min(1, { message: key("vatRatesRequired") })
      .max(10, { message: key("tooManyVatRates") })
      .refine((rates) => new Set(rates).size === rates.length, { message: key("duplicateVatRate") })
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.defaultVatRate !== undefined && value.allowedVatRates && !value.allowedVatRates.includes(value.defaultVatRate)) {
      ctx.addIssue({ code: "custom", path: ["defaultVatRate"], message: key("defaultVatNotAllowed") });
    }
  });

export const documentTextsSchema = z.object({
  quoteIntro: localized(4000, "textTooLong").optional(),
  quoteFooter: localized(4000, "textTooLong").optional(),
  invoiceFooter: localized(4000, "textTooLong").optional(),
  legalMentions: localized(4000, "textTooLong").optional(),
  termsAndConditions: localized(4000, "textTooLong").optional(),
  quoteNotes: localized(2000, "notesTooLong").optional(),
  invoiceNotes: localized(2000, "notesTooLong").optional(),
  creditNoteNotes: localized(2000, "notesTooLong").optional(),
});

const templateText = (max: number, tooLong: string) =>
  optionalText(max, tooLong).superRefine((value, ctx) => {
    const unknown = findUnknownVariables(value);
    if (unknown.length > 0) {
      ctx.addIssue({ code: "custom", message: key("unknownVariables") });
    }
  });

const emailTemplateSchema = z.object({
  subject: z.object({ en: templateText(200, "subjectTooLong"), fr: templateText(200, "subjectTooLong") }).optional(),
  body: z.object({ en: templateText(5000, "bodyTooLong"), fr: templateText(5000, "bodyTooLong") }).optional(),
});

export const emailTemplatesSchema = z.object({
  quoteSend: emailTemplateSchema.optional(),
  invoiceSend: emailTemplateSchema.optional(),
  priceRequest: emailTemplateSchema.optional(),
  offerAccepted: emailTemplateSchema.optional(),
  offerDeclined: emailTemplateSchema.optional(),
  purchaseOrder: emailTemplateSchema.optional(),
});

export const updateCompanySettingsSchema = z
  .object({
    defaults: companyDefaultsSchema.optional(),
    documentTexts: documentTextsSchema.optional(),
    emailTemplates: emailTemplatesSchema.optional(),
  })
  .refine((value) => Boolean(value.defaults || value.documentTexts || value.emailTemplates), {
    message: key("nothingToUpdate"),
    path: ["general"],
  });

export type CompanyDefaultsInput = z.infer<typeof companyDefaultsSchema>;
export type DocumentTextsInput = z.infer<typeof documentTextsSchema>;
export type EmailTemplatesInput = z.infer<typeof emailTemplatesSchema>;
export type UpdateCompanySettingsInput = z.infer<typeof updateCompanySettingsSchema>;

/**
 * Unknown {{variables}} per template field of a raw body (e.g. { "emailTemplates.quoteSend.body.fr":
 * ["clientEmail"] }), returned next to the 400 so the UI can list them.
 */
export function collectUnknownTemplateVariables(body: unknown): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const templates = (body as { emailTemplates?: Record<string, unknown> } | null)?.emailTemplates;
  if (!templates || typeof templates !== "object") return result;
  for (const kind of EMAIL_TEMPLATE_KINDS) {
    const template = templates[kind] as Record<string, Record<string, unknown> | undefined> | undefined;
    for (const part of ["subject", "body"] as const) {
      for (const locale of ["en", "fr"] as const) {
        const text = template?.[part]?.[locale];
        const unknown = typeof text === "string" ? findUnknownVariables(text) : [];
        if (unknown.length > 0) result[`emailTemplates.${kind}.${part}.${locale}`] = unknown;
      }
    }
  }
  return result;
}
