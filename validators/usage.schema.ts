import { z } from "zod";
import { createI18nKey } from "@/lib/i18n/messages";

/**
 * M06/B7: Super Admin quota + paid-option controls (PATCH /api/admin/companies/[id]/quotas). Strict objects: unknown
 * keys (companyId, usage counters, other flags…) are rejected, so nothing else can be mass-assigned through this route.
 */
const gb = z.number().finite().min(0).max(100_000).multipleOf(0.01);
const minutes = z.number().int().min(0).max(10_000_000);

export const companyQuotasPatchSchema = z
  .object({
    storageGb: gb.optional(),
    voiceMinutesPerMonth: minutes.optional(),
    videoGbPerMonth: gb.optional(),
    transcriptionMinutesPerMonth: minutes.optional(),
  })
  .strict();

export const companyPaidOptionsPatchSchema = z
  .object({
    voiceMessages: z.boolean().optional(),
    videoMessages: z.boolean().optional(),
    aiTranscription: z.boolean().optional(),
  })
  .strict();

export const updateCompanyQuotasSchema = z
  .object({
    quotas: companyQuotasPatchSchema.optional(),
    featureFlags: companyPaidOptionsPatchSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value.quotas ?? {}).length + Object.keys(value.featureFlags ?? {}).length > 0, {
    message: createI18nKey("serverMessages.nothingToUpdate"),
    path: ["quotas"],
  });

export type UpdateCompanyQuotasInput = z.infer<typeof updateCompanyQuotasSchema>;
