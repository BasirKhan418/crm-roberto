/**
 * M09/B4: strict validators of the Super Admin commercial APIs (modules, plans, subscriptions). Spec limits:
 * - prices: integer cents 0 … 10_000_000 (or null = no price yet); currency EUR only (M11 adds Stripe);
 * - trialDays 0–365, graceDays 0–90, maxUsers 1–10_000 or null, storageGb 1–10_000 or null;
 * - visibility public | private | company_specific; company_specific REQUIRES a non-empty allowedCompanyIds;
 * - keys /^[a-z][a-zA-Z0-9_]{1,40}$/.
 * Every object is strict: unknown keys (key on PATCH, companyId, priceHistory, stripe ids, history…) → 400.
 */
import { z } from "zod";

import { createI18nKey } from "@/lib/i18n/messages";

// Same values as db/models/{CompanySubscription,ModuleDefinition}.ts (kept here so the client can import this file
// without mongoose; tests/unit/modules/m09-admin-commercial-schema.test.ts checks the parity).
export const SUBSCRIPTION_STATUSES = ["trialing", "active", "past_due", "grace", "cancelled", "suspended"] as const;
export const BILLING_CYCLES = ["monthly", "yearly", "custom"] as const;
export const CATALOGUE_VISIBILITIES = ["public", "private", "company_specific"] as const;

export const COMMERCIAL_KEY_PATTERN = /^[a-z][a-zA-Z0-9_]{1,40}$/;
const objectIdPattern = /^[0-9a-fA-F]{24}$/;

export const MAX_PRICE_CENTS = 10_000_000;

export const commercialKeySchema = z.string().regex(COMMERCIAL_KEY_PATTERN, createI18nKey("adminCommercial.validation.key"));
const objectIdSchema = z.string().regex(objectIdPattern, createI18nKey("adminCommercial.validation.objectId"));
const centsSchema = z.number().int().min(0).max(MAX_PRICE_CENTS).nullable();
const localizedSchema = z.strictObject({ en: z.string().trim().max(200), fr: z.string().trim().max(200) });
const localizedRequiredSchema = z.strictObject({ en: z.string().trim().min(1).max(200), fr: z.string().trim().min(1).max(200) });
const localizedDescriptionSchema = z.strictObject({ en: z.string().trim().max(2000), fr: z.string().trim().max(2000) });
const trialDaysSchema = z.number().int().min(0).max(365);
const graceDaysSchema = z.number().int().min(0).max(90);
const maxUsersSchema = z.number().int().min(1).max(10_000).nullable();
const storageGbSchema = z.number().int().min(1).max(10_000).nullable();
const minutesQuotaSchema = z.number().int().min(0).max(10_000_000).nullable();
const sortOrderSchema = z.number().int().min(0).max(100_000);
const visibilitySchema = z.enum(CATALOGUE_VISIBILITIES);
const allowedCompanyIdsSchema = z.array(objectIdSchema).max(1000);
const keyListSchema = z.array(commercialKeySchema).max(100);

export const pricesSchema = z.strictObject({
  monthlyCents: centsSchema.optional(),
  yearlyCents: centsSchema.optional(),
  currency: z.literal("EUR").optional(),
});

const moduleQuotaSchema = z.strictObject({
  storageGb: storageGbSchema.optional(),
  voiceMinutes: minutesQuotaSchema.optional(),
  videoMinutes: minutesQuotaSchema.optional(),
  aiTranscriptionMinutes: minutesQuotaSchema.optional(),
});

/** company_specific needs at least one company (in the same body, when the body sets the visibility). */
function requireAllowedCompanies(value: { visibility?: string; allowedCompanyIds?: string[] }, context: z.RefinementCtx) {
  if (value.visibility === "company_specific" && (!value.allowedCompanyIds || value.allowedCompanyIds.length === 0)) {
    context.addIssue({ code: "custom", path: ["allowedCompanyIds"], message: createI18nKey("adminCommercial.validation.allowedCompanyIdsRequired") });
  }
}

function requireSomething(value: Record<string, unknown>, context: z.RefinementCtx) {
  if (Object.keys(value).length === 0) context.addIssue({ code: "custom", path: [], message: createI18nKey("adminCommercial.validation.emptyPatch") });
}

// ── modules ──────────────────────────────────────────────────────────────────
const moduleFields = {
  name: localizedSchema,
  description: localizedDescriptionSchema,
  dependsOn: keyListSchema,
  visibility: visibilitySchema,
  allowedCompanyIds: allowedCompanyIdsSchema,
  isActive: z.boolean(),
  sortOrder: sortOrderSchema,
  prices: pricesSchema,
  trialDays: trialDaysSchema,
  quota: moduleQuotaSchema,
};

/** POST /api/admin/modules: a new sellable module (core modules come from the code catalogue only). */
export const createModuleSchema = z
  .strictObject({
    key: commercialKeySchema,
    name: localizedRequiredSchema,
    description: localizedDescriptionSchema.optional(),
    category: z.enum(["addon", "premium"]),
    dependsOn: moduleFields.dependsOn.optional(),
    visibility: moduleFields.visibility.optional(),
    allowedCompanyIds: moduleFields.allowedCompanyIds.optional(),
    isActive: moduleFields.isActive.optional(),
    sortOrder: moduleFields.sortOrder.optional(),
    prices: moduleFields.prices.optional(),
    trialDays: moduleFields.trialDays.optional(),
    quota: moduleFields.quota.optional(),
  })
  .superRefine(requireAllowedCompanies);

/** PATCH /api/admin/modules/[key]: no `key` (immutable); category only addon ↔ premium (core is locked). */
export const updateModuleSchema = z
  .strictObject({
    name: moduleFields.name.optional(),
    description: moduleFields.description.optional(),
    category: z.enum(["addon", "premium"]).optional(),
    dependsOn: moduleFields.dependsOn.optional(),
    visibility: moduleFields.visibility.optional(),
    allowedCompanyIds: moduleFields.allowedCompanyIds.optional(),
    isActive: moduleFields.isActive.optional(),
    sortOrder: moduleFields.sortOrder.optional(),
    prices: moduleFields.prices.optional(),
    trialDays: moduleFields.trialDays.optional(),
    quota: moduleFields.quota.optional(),
  })
  .superRefine((value, context) => {
    requireSomething(value, context);
    requireAllowedCompanies(value, context);
  });

export const moduleKeyParamsSchema = z.strictObject({ key: commercialKeySchema });

// ── plans ────────────────────────────────────────────────────────────────────
const limitsSchema = z.strictObject({ maxUsers: maxUsersSchema.optional(), storageGb: storageGbSchema.optional() });

export const createPlanSchema = z
  .strictObject({
    key: commercialKeySchema,
    name: localizedRequiredSchema,
    description: localizedDescriptionSchema.optional(),
    includedModuleKeys: keyListSchema.optional(),
    limits: limitsSchema.optional(),
    prices: pricesSchema.optional(),
    trialDays: trialDaysSchema.optional(),
    visibility: visibilitySchema.optional(),
    allowedCompanyIds: allowedCompanyIdsSchema.optional(),
    isActive: z.boolean().optional(),
    sortOrder: sortOrderSchema.optional(),
    highlight: z.boolean().optional(),
  })
  .superRefine(requireAllowedCompanies);

export const updatePlanSchema = z
  .strictObject({
    name: localizedSchema.optional(),
    description: localizedDescriptionSchema.optional(),
    includedModuleKeys: keyListSchema.optional(),
    limits: limitsSchema.optional(),
    prices: pricesSchema.optional(),
    trialDays: trialDaysSchema.optional(),
    visibility: visibilitySchema.optional(),
    allowedCompanyIds: allowedCompanyIdsSchema.optional(),
    isActive: z.boolean().optional(),
    sortOrder: sortOrderSchema.optional(),
    highlight: z.boolean().optional(),
  })
  .superRefine((value, context) => {
    requireSomething(value, context);
    requireAllowedCompanies(value, context);
  });

export const planKeyParamsSchema = z.strictObject({ key: commercialKeySchema });

// ── subscriptions ────────────────────────────────────────────────────────────
const dateSchema = z.iso.datetime({ offset: true }).transform((value) => new Date(value)).nullable();
const reasonSchema = z.string().trim().min(1).max(500);

/**
 * PATCH /api/admin/subscriptions/[companyId] (and POST …/preview, same body): every key optional, at least one.
 * Add-ons / overrides are edited by key (add / remove lists), so a stale client never overwrites the whole array.
 * `cancel` = status "cancelled" with an optional end date (null = ends now) and a reason.
 */
export const subscriptionChangeSchema = z
  .strictObject({
    planKey: commercialKeySchema.nullable().optional(),
    billingCycle: z.enum(BILLING_CYCLES).optional(),
    status: z.enum(SUBSCRIPTION_STATUSES).optional(),
    statusReason: reasonSchema.optional(),
    trialEndsAt: dateSchema.optional(),
    currentPeriodStart: dateSchema.optional(),
    currentPeriodEnd: dateSchema.optional(),
    renewalDate: dateSchema.optional(),
    graceDays: graceDaysSchema.optional(),
    extraUsers: z.number().int().min(0).max(10_000).optional(),
    extraStorageGb: z.number().int().min(0).max(10_000).optional(),
    addAddons: z.array(z.strictObject({ moduleKey: commercialKeySchema, quantity: z.number().int().min(1).max(1000).optional() })).max(50).optional(),
    removeAddons: keyListSchema.optional(),
    setOverrides: z.array(z.strictObject({ moduleKey: commercialKeySchema, enabled: z.boolean(), reason: reasonSchema })).max(50).optional(),
    removeOverrides: keyListSchema.optional(),
    cancel: z.strictObject({ cancelAt: dateSchema, reason: reasonSchema }).optional(),
  })
  .superRefine((value, context) => {
    requireSomething(value, context);
    if (value.cancel && value.status && value.status !== "cancelled") {
      context.addIssue({ code: "custom", path: ["status"], message: createI18nKey("adminCommercial.validation.cancelStatusConflict") });
    }
    const added = new Set((value.addAddons ?? []).map((addon) => addon.moduleKey));
    if (added.size !== (value.addAddons ?? []).length) context.addIssue({ code: "custom", path: ["addAddons"], message: createI18nKey("adminCommercial.validation.duplicateKey") });
    if ((value.removeAddons ?? []).some((key) => added.has(key))) context.addIssue({ code: "custom", path: ["removeAddons"], message: createI18nKey("adminCommercial.validation.addAndRemove") });
    const overridden = new Set((value.setOverrides ?? []).map((override) => override.moduleKey));
    if (overridden.size !== (value.setOverrides ?? []).length) context.addIssue({ code: "custom", path: ["setOverrides"], message: createI18nKey("adminCommercial.validation.duplicateKey") });
    if ((value.removeOverrides ?? []).some((key) => overridden.has(key))) context.addIssue({ code: "custom", path: ["removeOverrides"], message: createI18nKey("adminCommercial.validation.addAndRemove") });
  });

export type SubscriptionChange = z.infer<typeof subscriptionChangeSchema>;

export const companyIdParamsSchema = z.strictObject({ companyId: objectIdSchema });

export const SUBSCRIPTION_LIST_SORTS = ["name", "status", "planKey", "trialEndsAt", "renewalDate", "currentPeriodEnd", "createdAt"] as const;
export const SUBSCRIPTION_LIST_STATUSES = ["all", "legacy", ...SUBSCRIPTION_STATUSES] as const;

/** GET /api/admin/subscriptions query (unknown keys → 400). */
export const subscriptionListQuerySchema = z.strictObject({
  status: z.enum(SUBSCRIPTION_LIST_STATUSES).optional(),
  planKey: commercialKeySchema.optional(),
  search: z.string().trim().max(120).optional(),
  expiringWithinDays: z.coerce.number().int().min(1).max(365).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  sort: z.enum(SUBSCRIPTION_LIST_SORTS).optional(),
  order: z.enum(["asc", "desc"]).optional(),
  format: z.enum(["json", "csv"]).optional(),
  locale: z.enum(["en", "fr"]).optional(),
});

export type SubscriptionListQuery = z.infer<typeof subscriptionListQuerySchema>;
export type CreateModuleInput = z.infer<typeof createModuleSchema>;
export type UpdateModuleInput = z.infer<typeof updateModuleSchema>;
export type CreatePlanInput = z.infer<typeof createPlanSchema>;
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;
