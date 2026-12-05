import { z } from "zod";

import { createI18nKey } from "@/lib/i18n/messages";
const objectIdPattern = /^[0-9a-fA-F]{24}$/;

export const accountantExportFormatSchema = z.enum(["csv", "xlsx"]);
export const accountantExportTypeSchema = z.enum(["all", "purchase", "sale"]);
export const accountantExportLocaleSchema = z.enum(["en", "fr"]);

export const accountantExportQuerySchema = z.object({
  format: accountantExportFormatSchema.optional(),
  type: accountantExportTypeSchema.optional(),
  locale: accountantExportLocaleSchema.optional(),
  status: z.string().trim().max(40).optional(),
  categoryId: z.string().trim().regex(objectIdPattern, createI18nKey("serverMessages.invalidCategoryId")).optional(),
});

export const accountantAttachmentZipSchema = z.object({
  expenseIds: z.array(z.string().trim().regex(objectIdPattern, createI18nKey("serverMessages.invalidExpenseId"))).min(1).max(50),
});

export type AccountantExportQueryDTO = z.infer<typeof accountantExportQuerySchema>;
export type AccountantAttachmentZipDTO = z.infer<typeof accountantAttachmentZipSchema>;