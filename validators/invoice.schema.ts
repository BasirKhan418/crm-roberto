import { z } from 'zod';

import { refineStructuredQuantity, structuredLineFields, zeroNonItemLine } from '@/validators/quote.schema';
import { customFieldsInputSchema } from "@/validators/custom-field.schema";
import { createI18nKey } from "@/lib/i18n/messages";
import { vehicleLinkInputSchema } from "@/validators/vehicle.schema";

const emptyToNull = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? null : value;

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const toNumber = (value: unknown) => {
  if (typeof value === 'number') {
    return value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return undefined;
    }

    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : value;
  }

  return value;
};

function getTodayStart(): Date {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

const legalRecoveryCourtLocationSchema = z.enum(['luxembourg', 'esch_sur_alzette', 'diekirch']).nullable();

const invoiceLineItemSchema = z.object({
  lineType: z.enum(['catalog', 'custom', 'free_text', 'item']).optional(),
  productId: z.string().regex(/^[0-9a-fA-F]{24}$/, createI18nKey("serverMessages.invalidProductId")).nullable().optional(),
  productImageUrl: z.preprocess(emptyToNull, z.string().trim().url().nullable().optional()),
  name: z.string().trim().min(1),
  // M04/B1: structured invoice lines (copied from a structured quote) keep their kind; > 0 for items.
  quantity: z.preprocess(toNumber, z.number().min(0)),
  unitPriceExcludingTax: z.preprocess(toNumber, z.number().min(0)),
  baseUnitPriceExcludingTax: z.preprocess(toNumber, z.number().min(0).optional()),
  discountPercentage: z.preprocess(toNumber, z.number().min(0).max(100).optional()),
  vatRate: z.preprocess(toNumber, z.number().min(0).max(100)),
  ...structuredLineFields,
}).superRefine(refineStructuredQuantity).transform(zeroNonItemLine);

export const updateInvoiceSchema = z.object({
  customFields: customFieldsInputSchema,
  // Garage sector: the client's vehicle (only while the invoice is an unsent manual invoice: it is printed).
  ...vehicleLinkInputSchema,
  subject: z.preprocess(emptyToNull, z.string().trim().max(200).nullable().optional()),
  notes: z.preprocess(emptyToNull, z.string().trim().max(2000).nullable().optional()),
  lineItems: z.array(invoiceLineItemSchema).min(1).optional(),
  dueDate: z
    .preprocess(emptyToUndefined, z.coerce.date().optional())
    .refine((value) => value === undefined || value >= getTodayStart(), {
      message: createI18nKey("serverMessages.dueDateCannotBeEarlierThanToday"),
    }),
  legalRecoveryCourtLocation: z.preprocess(emptyToNull, legalRecoveryCourtLocationSchema.optional()),
}).refine(
  (value) =>
    value.subject !== undefined ||
    value.notes !== undefined ||
    value.lineItems !== undefined ||
    value.dueDate !== undefined ||
    value.legalRecoveryCourtLocation !== undefined ||
    value.customFields !== undefined ||
    value.vehicleId !== undefined ||
    value.vehicleMileageKm !== undefined,
  {
    message: createI18nKey("serverMessages.atLeastOneFieldMustBeProvided2"),
    path: ['general'],
  }
);


export type UpdateInvoiceDTO = z.infer<typeof updateInvoiceSchema>;
