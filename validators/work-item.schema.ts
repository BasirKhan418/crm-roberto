/**
 * M04/B6: "create project from accepted quote" and work item validators (API + forms). Messages are i18n keys
 * (quoteProject.validation.*, workItems.validation.*). companyId, sourceQuoteId, budget, numbers, quantities and
 * the quote lines are never accepted: the server derives them from the quote.
 */
import { z } from "zod";

import { countryCodeOf } from "@/lib/countries";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { WORK_ITEM_INSTRUCTIONS_MAX, WORK_ITEM_STATUSES } from "@/lib/work-items/constants";
import { customFieldsInputSchema } from "@/validators/custom-field.schema";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("quoteProject.validation.invalidId"));
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const nullableText = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable().optional());
const nullableDate = z.preprocess((value) => (value === "" ? null : value), z.coerce.date({ message: i18nKey("quoteProject.validation.invalidDate") }).nullable().optional());

/**
 * Statuses a project may start with when created from a quote. Client report 17 Dec 2026 (R14): the quote is
 * accepted / signed, so « Prospect » (draft) is no longer offered nor accepted.
 */
export const QUOTE_PROJECT_START_STATUSES = ["planned", "in_progress"] as const;

/** Client report 17 Dec 2026 (R15): a country name (FR / EN, any case or accents) becomes its ISO code. */
const countryInput = (value: unknown) => {
  const text = emptyToNull(value);
  return typeof text === "string" ? (countryCodeOf(text) ?? text) : text;
};

export const createProjectFromQuoteSchema = z
  .object({
    name: z.preprocess(emptyToNull, z.string().trim().min(1).max(140, i18nKey("quoteProject.validation.nameTooLong")).nullable().optional()),
    siteAddress: z
      .object({
        street: nullableText(200),
        postalCode: nullableText(20),
        city: nullableText(120),
        country: z.preprocess(countryInput, z.string().trim().max(2, i18nKey("quoteProject.validation.countryCode")).nullable().optional()),
        notes: nullableText(1000),
      })
      .strip()
      .optional(),
    startDate: nullableDate,
    endDate: nullableDate,
    supervisorId: z.preprocess(emptyToNull, objectId.nullable().optional()),
    teamUserIds: z.array(objectId).max(50, i18nKey("quoteProject.validation.teamTooLarge")).optional(),
    status: z.enum(QUOTE_PROJECT_START_STATUSES, { message: i18nKey("quoteProject.validation.invalidStatus") }).optional(),
    /** Client report B8: a trade with project steps picks the step itself (its status follows). */
    workflowStep: z.preprocess(emptyToNull, z.string().trim().min(1).max(60).nullable().optional()),
    includeMaterialsFromQuote: z.boolean().optional(),
    customFields: customFieldsInputSchema,
  })
  .strip()
  .superRefine((value, context) => {
    if (value.startDate && value.endDate && value.startDate.getTime() > value.endDate.getTime()) {
      context.addIssue({ code: "custom", path: ["endDate"], message: i18nKey("quoteProject.validation.endBeforeStart") });
    }
  });

/** PATCH /api/work-items/[id]. Money in cents; dropped unless the caller may write project financials (M03-D66). */
export const updateWorkItemSchema = z
  .object({
    instructions: z.preprocess(emptyToNull, z.string().max(WORK_ITEM_INSTRUCTIONS_MAX, i18nKey("workItems.validation.instructionsTooLong")).nullable().optional()),
    status: z.enum(WORK_ITEM_STATUSES, { message: i18nKey("workItems.validation.invalidStatus") }).optional(),
    description: z
      .string()
      .trim()
      .min(1, i18nKey("workItems.validation.descriptionRequired"))
      .max(4000, i18nKey("workItems.validation.descriptionTooLong"))
      .optional(),
    unitPriceExcludingTax: z
      .number({ message: i18nKey("workItems.validation.priceInvalid") })
      .int(i18nKey("workItems.validation.priceInvalid"))
      .min(0, i18nKey("workItems.validation.priceInvalid"))
      .optional(),
    vatRate: z.number({ message: i18nKey("workItems.validation.vatInvalid") }).min(0, i18nKey("workItems.validation.vatInvalid")).max(100, i18nKey("workItems.validation.vatInvalid")).optional(),
  })
  .strip()
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), { message: i18nKey("workItems.validation.nothingToUpdate") });

/**
 * Test report C4: POST /api/projects/[id]/work-items, a work item added by hand to a project created without a
 * quote. Quantity is the contract quantity; money in cents (unit price, net) and dropped unless the caller may
 * write project financials. A section only takes its description.
 */
export const WORK_ITEM_MANUAL_KINDS = ["item", "section"] as const;
export const createWorkItemSchema = z
  .object({
    kind: z.enum(WORK_ITEM_MANUAL_KINDS, { message: i18nKey("workItems.validation.invalidKind") }).optional().default("item"),
    description: z
      .string({ message: i18nKey("workItems.validation.descriptionRequired") })
      .trim()
      .min(1, i18nKey("workItems.validation.descriptionRequired"))
      .max(4000, i18nKey("workItems.validation.descriptionTooLong")),
    unit: z.preprocess(emptyToNull, z.string().trim().max(20, i18nKey("workItems.validation.unitTooLong")).nullable().optional()),
    contractQuantity: z
      .number({ message: i18nKey("workItems.validation.quantityInvalid") })
      .min(0, i18nKey("workItems.validation.quantityInvalid"))
      .max(1_000_000_000, i18nKey("workItems.validation.quantityInvalid"))
      .refine((value) => Math.abs(Math.round(value * 1000) - value * 1000) < 1e-6, { message: i18nKey("workItems.validation.quantityInvalid") })
      .optional(),
    unitPriceExcludingTax: z
      .number({ message: i18nKey("workItems.validation.priceInvalid") })
      .int(i18nKey("workItems.validation.priceInvalid"))
      .min(0, i18nKey("workItems.validation.priceInvalid"))
      .optional(),
    vatRate: z.number({ message: i18nKey("workItems.validation.vatInvalid") }).min(0, i18nKey("workItems.validation.vatInvalid")).max(100, i18nKey("workItems.validation.vatInvalid")).optional(),
    instructions: z.preprocess(emptyToNull, z.string().max(WORK_ITEM_INSTRUCTIONS_MAX, i18nKey("workItems.validation.instructionsTooLong")).nullable().optional()),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.kind === "item" && (value.contractQuantity === undefined || value.contractQuantity <= 0)) {
      context.addIssue({ code: "custom", path: ["contractQuantity"], message: i18nKey("workItems.validation.quantityInvalid") });
    }
  });

export type CreateProjectFromQuoteInput = z.infer<typeof createProjectFromQuoteSchema>;
export type CreateWorkItemInput = z.infer<typeof createWorkItemSchema>;
export type UpdateWorkItemInput = z.infer<typeof updateWorkItemSchema>;
