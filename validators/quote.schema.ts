import { z } from 'zod';

import { createI18nKey as i18nKey } from '@/lib/i18n/messages';
import { PAYMENT_STEP_TYPES, PAYMENT_STEPS_MAX, QUOTE_RETENTION_MAX, QUOTE_RETENTION_MONTHS_MAX, QUOTE_VALIDITY_MAX_DAYS } from '@/lib/quotes/terms';
import { customFieldsInputSchema } from "@/validators/custom-field.schema";
import { vehicleLinkInputSchema } from "@/validators/vehicle.schema";

const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, i18nKey('validation.invalidId'));

const emptyToUndefined = (val: unknown) =>
  typeof val === 'string' && val.trim() === '' ? undefined : val;

const emptyToNull = (val: unknown) =>
  typeof val === 'string' && val.trim() === '' ? null : val;

const toNumber = (val: unknown) => {
  if (typeof val === 'number') {
    return val;
  }

  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) {
      return undefined;
    }

    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : val;
  }

  return val;
};

/** M04/B1: at most 3 decimals (tolerant to binary floating point, e.g. 0.1 + 0.2). */
export function hasAtMostThreeDecimals(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  return Math.abs(value * 1000 - Math.round(value * 1000)) < 1e-6;
}

/** M04 §4.2: optional structure fields shared by quote and invoice lines (missing kind = "item"). */
export const structuredLineFields = {
  kind: z.enum(['item', 'section', 'note', 'subtotal']).optional(),
  number: z.preprocess(emptyToNull, z.string().trim().max(40).nullable().optional()),
  level: z.preprocess(toNumber, z.number().int().min(0).max(6).optional()),
  unit: z.preprocess(emptyToNull, z.string().trim().max(20).nullable().optional()),
  sourceRowId: z.preprocess(emptyToNull, z.string().trim().max(64).nullable().optional()),
  // Client report 18 Dec 2026 B3: « PM » / « Inclus » printed instead of a price (articles at 0 € only).
  mention: z.preprocess(emptyToNull, z.enum(['pm', 'included']).nullable().optional()),
};

/**
 * M04/B1: an item needs a quantity > 0 with at most 3 decimals. Section / note / subtotal rows never carry
 * money: their quantity, prices and discount are normalised to 0 by `zeroNonItemLine`.
 */
export function refineStructuredQuantity(
  item: { kind?: string | null; quantity?: unknown },
  ctx: z.RefinementCtx
): void {
  const kind = item.kind ?? 'item';
  if (kind !== 'item') return;
  const quantity = item.quantity;
  if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) {
    ctx.addIssue({ code: 'custom', path: ['quantity'], message: i18nKey('quoteStructure.validation.quantityPositive') });
    return;
  }
  if (!hasAtMostThreeDecimals(quantity)) {
    ctx.addIssue({ code: 'custom', path: ['quantity'], message: i18nKey('quoteStructure.validation.quantityDecimals') });
  }
}

export function zeroNonItemLine<T extends { kind?: string | null }>(item: T): T {
  if ((item.kind ?? 'item') === 'item') return item;
  return { ...item, quantity: 0, unitPriceExcludingTax: 0, baseUnitPriceExcludingTax: 0, discountPercentage: 0 };
}

const lineItemSchema = z.object({
  productId: objectIdSchema.optional().nullable(),
  productImageUrl: z.preprocess(
    emptyToNull,
    z.string().trim().url(i18nKey('validation.lineItemImageUrlInvalid')).nullable().optional()
  ),
  name: z.string().trim().min(1, i18nKey('validation.lineItemNameRequired')),
  // M04/B1: min 0 here; > 0 for items (refineStructuredQuantity). Legacy payloads (integers ≥ 1) are unchanged.
  quantity: z.preprocess(toNumber, z.number().min(0, i18nKey('validation.quantityMin'))),
  baseUnitPriceExcludingTax: z.preprocess(
    toNumber,
    z.number().min(0, i18nKey('validation.baseUnitPriceNonNegative')).optional()
  ),
  unitPriceExcludingTax: z.preprocess(
    toNumber,
    z.number().min(0, i18nKey('validation.unitPriceNonNegative'))
  ),
  discountPercentage: z.preprocess(
    toNumber,
    z.number().min(0, i18nKey('validation.discountNonNegative')).max(100, i18nKey('validation.discountMax')).optional()
  ),
  vatRate: z.preprocess(
    toNumber,
    z.number().min(0, i18nKey('validation.vatRateNonNegative')).max(100, i18nKey('validation.vatRateMax'))
  ),
  ...structuredLineFields,
}).superRefine(refineStructuredQuantity).transform((item) => zeroNonItemLine({
  ...item,
  // Ensure baseUnitPriceExcludingTax is always a positive number — fall back to unitPrice
  baseUnitPriceExcludingTax:
    typeof item.baseUnitPriceExcludingTax === 'number' && item.baseUnitPriceExcludingTax > 0
      ? item.baseUnitPriceExcludingTax
      : item.unitPriceExcludingTax,
  // Ensure discountPercentage is always a number
  discountPercentage:
    typeof item.discountPercentage === 'number' && item.discountPercentage >= 0
      ? item.discountPercentage
      : 0,
}));

const dateFieldSchema = z.preprocess(emptyToUndefined, z.coerce.date().optional());
const nullableDateSchema = z.preprocess((value) => (value === '' ? null : value), z.coerce.date().nullable().optional());

/** v3 I14: one step of the payment schedule; the steps add up to 100 % (checked by refinePaymentSchedule). */
const paymentStepSchema = z.object({
  label: z.string().trim().max(120).default(''),
  // Client spec 21 Dec 2026 §4.1: Acompte / Situation / Solde (omitted on older clients: guessed from the label).
  type: z.enum(PAYMENT_STEP_TYPES).optional(),
  percent: z.preprocess(toNumber, z.number().gt(0, i18nKey('quoteTerms.validation.schedulePercent')).max(100, i18nKey('quoteTerms.validation.schedulePercent'))),
});

/** v3 I14 / C6 / I22 / I23: terms shared by create and update (all optional). */
export const quoteTermsFields = {
  leadTime: z.preprocess(emptyToNull, z.string().trim().max(300, i18nKey('quoteTerms.validation.leadTimeMax')).nullable().optional()),
  siteAddress: z.preprocess(emptyToNull, z.string().trim().max(300, i18nKey('quoteTerms.validation.siteAddressMax')).nullable().optional()),
  // Client list 23 Dec 2026 §2: references of the tender, printed on the PDF.
  tenderReference: z.preprocess(emptyToNull, z.string().trim().max(120, i18nKey('tenderResponse.validation.textTooLong')).nullable().optional()),
  tenderLot: z.preprocess(emptyToNull, z.string().trim().max(120, i18nKey('tenderResponse.validation.textTooLong')).nullable().optional()),
  plannedStartDate: nullableDateSchema,
  plannedEndDate: nullableDateSchema,
  paymentSchedule: z.array(paymentStepSchema).max(PAYMENT_STEPS_MAX).optional(),
  retentionPercent: z.preprocess(toNumber, z.number().min(0, i18nKey('quoteTerms.validation.retentionRange')).max(QUOTE_RETENTION_MAX, i18nKey('quoteTerms.validation.retentionRange')).optional()),
  retentionMonths: z.preprocess(toNumber, z.number().int(i18nKey('quoteTerms.validation.retentionMonthsRange')).min(0, i18nKey('quoteTerms.validation.retentionMonthsRange')).max(QUOTE_RETENTION_MONTHS_MAX, i18nKey('quoteTerms.validation.retentionMonthsRange')).optional()),
  billToClientId: z.preprocess(emptyToNull, objectIdSchema.nullable().optional()),
  // Client report 17 Dec 2026 B3/B4: overall quote discount (0–100 %, 2 decimals), applied after the line discounts.
  globalDiscountPercent: z.preprocess(
    toNumber,
    z
      .number()
      .min(0, i18nKey('quoteTerms.validation.globalDiscountRange'))
      .max(100, i18nKey('quoteTerms.validation.globalDiscountRange'))
      .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, i18nKey('quoteTerms.validation.globalDiscountRange'))
      .optional()
  ),
};

export function refineQuoteTerms(
  data: { paymentSchedule?: Array<{ percent: number }>; plannedStartDate?: Date | null; plannedEndDate?: Date | null },
  ctx: z.RefinementCtx
): void {
  const steps = data.paymentSchedule ?? [];
  if (steps.length > 0) {
    const total = steps.reduce((sum, step) => sum + step.percent, 0);
    if (Math.abs(total - 100) > 0.01) ctx.addIssue({ code: 'custom', path: ['paymentSchedule'], message: i18nKey('quoteTerms.validation.scheduleTotal') });
  }
  if (data.plannedStartDate && data.plannedEndDate && data.plannedEndDate < data.plannedStartDate) {
    ctx.addIssue({ code: 'custom', path: ['plannedEndDate'], message: i18nKey('quoteTerms.validation.endBeforeStart') });
  }
}

export const createQuoteSchema = z.object({
  customFields: customFieldsInputSchema,
  // Garage sector: the client's vehicle and the mileage read for this quote; the repair order (project) it is for.
  ...vehicleLinkInputSchema,
  projectId: z.preprocess(emptyToNull, objectIdSchema.nullable().optional()),
  clientId: objectIdSchema,
  date: dateFieldSchema,
  subject: z.preprocess(emptyToNull, z.string().trim().max(200, i18nKey("serverMessages.subjectCannotExceed200Characters")).nullable().optional()),
  lineItems: z.array(lineItemSchema).min(1, i18nKey('validation.lineItemsRequired')),
  notes: z.preprocess(emptyToNull, z.string().trim().max(2000, i18nKey('validation.notesMax2000')).nullable().optional()),
  paymentTerms: z.preprocess(emptyToNull, z.string().trim().max(500, i18nKey('validation.paymentTermsMax500')).nullable().optional()),
  validityDays: z.preprocess(toNumber, z.number().min(1, i18nKey('validation.validityMin')).max(QUOTE_VALIDITY_MAX_DAYS).optional()),
  ...quoteTermsFields,
}).superRefine(refineQuoteTerms);

export const updateQuoteSchema = z
  .object({
    customFields: customFieldsInputSchema,
    ...vehicleLinkInputSchema,
    clientId: objectIdSchema.optional(),
    date: dateFieldSchema,
    subject: z.preprocess(emptyToNull, z.string().trim().max(200, i18nKey("serverMessages.subjectCannotExceed200Characters")).nullable().optional()),
    lineItems: z.array(lineItemSchema).min(1, i18nKey('validation.lineItemsRequired')).optional(),
    notes: z.preprocess(emptyToNull, z.string().trim().max(2000, i18nKey('validation.notesMax2000')).nullable().optional()),
    paymentTerms: z.preprocess(emptyToNull, z.string().trim().max(500, i18nKey('validation.paymentTermsMax500')).nullable().optional()),
    validityDays: z.preprocess(toNumber, z.number().min(1, i18nKey('validation.validityMin')).max(QUOTE_VALIDITY_MAX_DAYS).optional()),
    ...quoteTermsFields,
  })
  .superRefine(refineQuoteTerms)
  .refine(
    (data) => Object.keys(data).length > 0,
    { message: i18nKey('validation.updateAtLeastOneField') }
  );

const quoteStatusSchema = z.enum(['draft', 'sent', 'accepted', 'refused', 'rejected']);

export const updateQuoteStatusSchema = z
  .object({
    to: quoteStatusSchema.optional(),
    status: quoteStatusSchema.optional(),
  })
  .refine((data) => Boolean(data.to || data.status), {
    message: i18nKey('validation.statusRequired'),
    path: ['to'],
  })
  .transform((data) => ({
    to: data.to ?? data.status!,
  }));

export type CreateQuoteDTO = z.infer<typeof createQuoteSchema>;
export type UpdateQuoteDTO = z.infer<typeof updateQuoteSchema>;
export type UpdateQuoteStatusDTO = z.infer<typeof updateQuoteStatusSchema>;
