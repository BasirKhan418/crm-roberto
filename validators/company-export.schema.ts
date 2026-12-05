import { z } from "zod";

import { createI18nKey } from "@/lib/i18n/messages";
const objectIdPattern = /^[0-9a-fA-F]{24}$/;

/** M10/B4: POST /api/admin/companies/[id]/exports body (strict: unknown keys → 400). */
export const requestCompanyExportSchema = z.object({ includeFiles: z.boolean() }).strict();

/** M10/B4: /api/admin/companies/[id]/exports/[exportId]/download params. */
export const companyExportParamsSchema = z.object({
  id: z.string().trim().regex(objectIdPattern, createI18nKey("serverMessages.invalidCompanyId")),
  exportId: z.string().trim().regex(objectIdPattern, createI18nKey("serverMessages.invalidExportId")),
});
