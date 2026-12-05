/**
 * M09/B5 (agent A): company module settings + module requests (company side) and the Super Admin module-request list.
 */
import { z } from "zod";

import { createI18nKey } from "@/lib/i18n/messages";
const moduleKey = z.string().trim().regex(/^[a-z][a-zA-Z0-9_]{1,40}$/, createI18nKey("serverMessages.invalidModuleKey"));
const objectId = /^[a-f0-9]{24}$/i;

/** PATCH /api/settings/modules (administrator): the full list of hidden modules (replaces the previous one). */
export const updateHiddenModulesSchema = z
  .object({
    hiddenModuleKeys: z
      .array(moduleKey)
      .max(50)
      .refine((keys) => new Set(keys).size === keys.length, "Duplicate module keys"),
  })
  .strict();
export type UpdateHiddenModulesInput = z.infer<typeof updateHiddenModulesSchema>;

/** POST /api/settings/modules/request: ask the platform team for a module (M11: Stripe add-on checkout). */
export const moduleRequestSchema = z
  .object({
    moduleKey,
    message: z.string().trim().max(1000).optional(),
  })
  .strict();
export type ModuleRequestInput = z.infer<typeof moduleRequestSchema>;

/** GET /api/admin/module-requests. */
export const moduleRequestsQuerySchema = z
  .object({
    companyId: z.string().trim().regex(objectId, createI18nKey("serverMessages.invalidCompanyId")).optional(),
    moduleKey: moduleKey.optional(),
    page: z.coerce.number().int().min(1).max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();
export type ModuleRequestsQuery = z.infer<typeof moduleRequestsQuerySchema>;
