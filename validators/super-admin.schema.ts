import { z } from "zod";

import { createI18nKey } from "@/lib/i18n/messages";
const objectIdPattern = /^[0-9a-fA-F]{24}$/;

export const companyFeatureFlagsSchema = z.object({
  expenses: z.boolean(),
  tickets: z.boolean(),
  financialDashboard: z.boolean(),
  accountantPortal: z.boolean(),
  exports: z.boolean(),
  advancedRoles: z.boolean(),
  // M02: optional so older admin clients that only send the first six keys keep validating;
  // a missing key resolves to the default (true) in normalizeFeatureFlags.
  customFields: z.boolean().optional(),
  workflows: z.boolean().optional(),
  // M03: optional like the M02 keys (missing → default true).
  businessCenter: z.boolean().optional(),
  // M04: optional; missing construction → false, missing aiTenderImport → follows construction.
  construction: z.boolean().optional(),
  aiTenderImport: z.boolean().optional(),
  // M06: paid project-chat options; optional, missing → false.
  voiceMessages: z.boolean().optional(),
  videoMessages: z.boolean().optional(),
  aiTranscription: z.boolean().optional(),
  // Garage sector (§19): AI step of scans and assisted reports; optional, missing → false.
  aiGarageAssist: z.boolean().optional(),
});

export const listCompaniesQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(["all", "active", "suspended"]).optional(),
  page: z.coerce.number().int().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const companyIdParamsSchema = z.object({
  id: z.string().trim().regex(objectIdPattern, createI18nKey("serverMessages.invalidCompanyId")),
});

export const companyDetailQuerySchema = z.object({
  auditPage: z.coerce.number().int().min(1).max(200).optional(),
  auditLimit: z.coerce.number().int().min(1).max(100).optional(),
  connectionPage: z.coerce.number().int().min(1).max(200).optional(),
  connectionLimit: z.coerce.number().int().min(1).max(100).optional(),
});

export const createCompanySchema = z.object({
  name: z.string().trim().min(2).max(140),
  slug: z.string().trim().min(2).max(140).regex(/^[a-z0-9-]+$/, createI18nKey("serverMessages.slugFormat")),
  ownerUserId: z.string().trim().regex(objectIdPattern, createI18nKey("serverMessages.invalidOwnerUserId")),
  featureFlags: companyFeatureFlagsSchema.partial().optional(),
});

export const updateCompanyStatusSchema = z.object({
  status: z.enum(["active", "suspended"]),
});

export const updateCompanyFeatureFlagsSchema = z.object({
  featureFlags: companyFeatureFlagsSchema,
});

export const connectionLogsQuerySchema = z.object({
  companyId: z.string().trim().regex(objectIdPattern, createI18nKey("serverMessages.invalidCompanyId")).optional(),
  search: z.string().trim().max(120).optional(),
  period: z.enum(["all", "24h", "7d", "30d"]).optional(),
  eventType: z.enum([
    "all",
    "login_success",
    "login_failed",
    "logout",
    "portal_login_success",
    "portal_login_failed",
    "force_logout",
    "revoke_access",
    "impersonation_start",
    "impersonation_stop",
  ]).optional(),
  page: z.coerce.number().int().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const auditLogsQuerySchema = z.object({
  companyId: z.string().trim().regex(objectIdPattern, createI18nKey("serverMessages.invalidCompanyId")).optional(),
  entityType: z.enum(["all", "expense", "invoice", "supplier", "user", "ticket", "report"]).optional(),
  period: z.enum(["all", "24h", "7d", "30d"]).optional(),
  page: z.coerce.number().int().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export type CompanyFeatureFlagsDTO = z.infer<typeof companyFeatureFlagsSchema>;