/**
 * M09/B6: validation of an industry template (Super Admin create / edit / import, seed, apply).
 *
 * Custom fields and workflows go through the SAME M02 Zod schemas the company routes use (createCustomFieldSchema,
 * createWorkflowSchema → checkDefinitionRules / validateDefinition), so a template can never contain something the app
 * cannot render. Template-only rules on top:
 *   - (entity, key) unique among the template's custom fields; (entity, name.en) unique among its workflows;
 *   - workflow automations must not point at company records (notify_users userIds, taskAssigneeId): a template is
 *     platform-level and has no users; notify_roles / create_task without assignee are fine;
 *   - term keys are identifiers (TERM_KEY_PATTERN), unit codes and widget keys unique.
 * Pure (no mongoose): usable by the seed, the repository, the routes and unit tests.
 */
import { z } from "zod";

import { createI18nKey } from "@/lib/i18n/messages";
import { TERM_KEY_PATTERN } from "@/lib/terminology";
import { createCustomFieldSchema } from "@/validators/custom-field.schema";
import { createWorkflowSchema } from "@/validators/workflow.schema";

export const TEMPLATE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
const MODULE_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{1,39}$/;
const ICON_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
const UNIT_CODE_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}²³_./-]{0,15}$/u;
const WIDGET_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_.-]{1,59}$/;

export const TEMPLATE_LIMITS = {
  customFields: 100,
  workflows: 12,
  terminology: 60,
  productUnits: 60,
  dashboardWidgets: 30,
  moduleKeys: 40,
} as const;

const key = (message: string) => createI18nKey(`templates.errors.${message}`);

/** "import" is a route segment (/api/admin/templates/import): never a template key. */
const RESERVED_TEMPLATE_KEYS = new Set(["import"]);
const newTemplateKeySchema = z
  .string()
  .trim()
  .regex(TEMPLATE_KEY_PATTERN, key("invalidKey"))
  .refine((value) => !RESERVED_TEMPLATE_KEYS.has(value), key("invalidKey"));

const requiredText = (max: number) => z.string().trim().min(1, key("nameRequired")).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional().default("");

export const templateNameSchema = z.object({ en: requiredText(80), fr: requiredText(80) }).strict();
const descriptionSchema = z.object({ en: optionalText(500), fr: optionalText(500) }).strict();
const termLabelSchema = z.object({ en: requiredText(60), fr: requiredText(60) }).strict();

const terminologySchema = z
  .record(z.string().regex(TERM_KEY_PATTERN, key("invalidTermKey")), termLabelSchema)
  .refine((value) => Object.keys(value).length <= TEMPLATE_LIMITS.terminology, key("tooManyItems"));

const productUnitSchema = z
  .object({ code: z.string().trim().regex(UNIT_CODE_PATTERN, key("invalidUnit")), label: z.object({ en: requiredText(40), fr: requiredText(40) }).strict() })
  .strict();
const dashboardWidgetSchema = z
  .object({ key: z.string().trim().regex(WIDGET_KEY_PATTERN, key("invalidWidget")), order: z.number().int().min(0).max(1000) })
  .strict();

const defaultsSchema = z
  .object({
    paymentTermsDays: z.number().int().min(0).max(365).nullable().optional().default(null),
    defaultVatRate: z.number().min(0).max(100).nullable().optional().default(null),
    legalMentions: z.object({ en: optionalText(4000), fr: optionalText(4000) }).strict().nullable().optional().default(null),
  })
  .strict();

/** Template content (everything but the key / publication state). */
const contentShape = {
  name: templateNameSchema,
  description: descriptionSchema.optional().default({ en: "", fr: "" }),
  icon: z.string().trim().regex(ICON_PATTERN, key("invalidIcon")).optional().default("Briefcase"),
  sortOrder: z.number().int().min(0).max(100_000).optional().default(0),
  suggestedPlanKey: z.string().trim().regex(TEMPLATE_KEY_PATTERN, key("invalidPlanKey")).nullable().optional().default(null),
  moduleKeys: z.array(z.string().trim().regex(MODULE_KEY_PATTERN, key("invalidModuleKey"))).max(TEMPLATE_LIMITS.moduleKeys).optional().default([]),
  terminology: terminologySchema.optional().default({}),
  customFields: z.array(createCustomFieldSchema).max(TEMPLATE_LIMITS.customFields).optional().default([]),
  workflows: z.array(createWorkflowSchema).max(TEMPLATE_LIMITS.workflows).optional().default([]),
  productUnits: z.array(productUnitSchema).max(TEMPLATE_LIMITS.productUnits).optional().default([]),
  dashboardWidgets: z.array(dashboardWidgetSchema).max(TEMPLATE_LIMITS.dashboardWidgets).optional().default([]),
  defaults: defaultsSchema.optional().default({ paymentTermsDays: null, defaultVatRate: null, legalMentions: null }),
};

type ContentDraft = {
  moduleKeys?: string[];
  customFields?: Array<{ entity: string; key: string }>;
  workflows?: Array<{ entity: string; name: { en: string }; automations?: Array<{ action: { userIds?: unknown[]; taskAssigneeId?: unknown } }> }>;
  productUnits?: Array<{ code: string }>;
  dashboardWidgets?: Array<{ key: string }>;
};

/** Template-only cross rules (the M02 schemas already checked each field / workflow on its own). */
export function checkTemplateRules(draft: ContentDraft): Array<{ path: Array<string | number>; message: string }> {
  const issues: Array<{ path: Array<string | number>; message: string }> = [];
  const duplicates = <T>(rows: T[] | undefined, id: (row: T) => string, path: string, message: string) => {
    const seen = new Set<string>();
    (rows ?? []).forEach((row, index) => {
      const value = id(row);
      if (seen.has(value)) issues.push({ path: [path, index], message: key(message) });
      seen.add(value);
    });
  };
  duplicates(draft.customFields, (field) => `${field.entity}.${field.key}`, "customFields", "duplicateField");
  duplicates(draft.workflows, (workflow) => `${workflow.entity}.${workflow.name.en.toLowerCase()}`, "workflows", "duplicateWorkflow");
  duplicates(draft.productUnits, (unit) => unit.code, "productUnits", "duplicateUnit");
  duplicates(draft.dashboardWidgets, (widget) => widget.key, "dashboardWidgets", "duplicateWidget");
  duplicates(draft.moduleKeys, (moduleKey) => moduleKey, "moduleKeys", "duplicateModule");
  (draft.workflows ?? []).forEach((workflow, workflowIndex) => {
    (workflow.automations ?? []).forEach((automation, automationIndex) => {
      if ((automation.action.userIds?.length ?? 0) > 0 || automation.action.taskAssigneeId) {
        issues.push({ path: ["workflows", workflowIndex, "automations", automationIndex, "action"], message: key("companySpecificAutomation") });
      }
    });
  });
  return issues;
}

const addRules = (value: ContentDraft, ctx: z.RefinementCtx) => {
  for (const issue of checkTemplateRules(value)) ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
};

/** POST /api/admin/templates and import: a full template (unpublished on create). */
export const industryTemplateSchema = z
  .object({ key: newTemplateKeySchema, ...contentShape })
  .strict()
  .superRefine(addRules);

/** PATCH /api/admin/templates/[key]: any content part and/or isPublished (the key never changes). */
export const updateIndustryTemplateSchema = z
  .object({
    name: contentShape.name.optional(),
    description: descriptionSchema.optional(),
    icon: z.string().trim().regex(ICON_PATTERN, key("invalidIcon")).optional(),
    sortOrder: z.number().int().min(0).max(100_000).optional(),
    suggestedPlanKey: z.string().trim().regex(TEMPLATE_KEY_PATTERN, key("invalidPlanKey")).nullable().optional(),
    moduleKeys: z.array(z.string().trim().regex(MODULE_KEY_PATTERN, key("invalidModuleKey"))).max(TEMPLATE_LIMITS.moduleKeys).optional(),
    terminology: terminologySchema.optional(),
    customFields: z.array(createCustomFieldSchema).max(TEMPLATE_LIMITS.customFields).optional(),
    workflows: z.array(createWorkflowSchema).max(TEMPLATE_LIMITS.workflows).optional(),
    productUnits: z.array(productUnitSchema).max(TEMPLATE_LIMITS.productUnits).optional(),
    dashboardWidgets: z.array(dashboardWidgetSchema).max(TEMPLATE_LIMITS.dashboardWidgets).optional(),
    defaults: defaultsSchema.optional(),
    isPublished: z.boolean().optional(),
  })
  .strict()
  .superRefine(addRules)
  .refine((value) => Object.keys(value).length > 0, { message: createI18nKey("validation.updateAtLeastOneField") });

export const templateKeyParamsSchema = z.object({ key: z.string().trim().regex(TEMPLATE_KEY_PATTERN, key("invalidKey")) });

/** POST /api/admin/templates/[key]/duplicate */
export const duplicateTemplateSchema = z
  .object({ key: newTemplateKeySchema, name: templateNameSchema.optional() })
  .strict();

/** The JSON document of GET /api/admin/templates/[key]/export (and accepted by import). */
export const TEMPLATE_EXPORT_FORMAT = "roby-industry-template";
export const TEMPLATE_EXPORT_FORMAT_VERSION = 1;

/** POST /api/admin/templates/import { template: <exported JSON>, key? } — `key` imports under another key. */
export const importTemplateSchema = z
  .object({
    template: z
      .object({
        format: z.literal(TEMPLATE_EXPORT_FORMAT).optional(),
        formatVersion: z.literal(TEMPLATE_EXPORT_FORMAT_VERSION).optional(),
        version: z.number().int().min(1).optional(),
        isPublished: z.boolean().optional(),
      })
      .passthrough(),
    key: newTemplateKeySchema.optional(),
  })
  .strict();

/** POST /api/settings/templates/preview { key } */
export const previewTemplateSchema = z.object({ key: z.string().trim().regex(TEMPLATE_KEY_PATTERN, key("invalidKey")) }).strict();

/** POST /api/settings/templates/apply { key, planHash } */
export const applyTemplateSchema = z
  .object({ key: z.string().trim().regex(TEMPLATE_KEY_PATTERN, key("invalidKey")), planHash: z.string().regex(/^[a-f0-9]{64}$/, key("invalidPlanHash")) })
  .strict();

/** POST /api/admin/companies/[id]/apply-template { key, dryRun, planHash? } */
export const adminApplyTemplateSchema = z
  .object({
    key: z.string().trim().regex(TEMPLATE_KEY_PATTERN, key("invalidKey")),
    dryRun: z.boolean().optional().default(true),
    planHash: z.string().regex(/^[a-f0-9]{64}$/, key("invalidPlanHash")).optional(),
  })
  .strict();

export type IndustryTemplateInput = z.infer<typeof industryTemplateSchema>;
export type UpdateIndustryTemplateInput = z.infer<typeof updateIndustryTemplateSchema>;

/** Validated template content (what is stored on IndustryTemplate and what the planner reads). */
export type TemplateContent = Omit<IndustryTemplateInput, "key">;

export type TemplateValidation = { ok: true; data: IndustryTemplateInput } | { ok: false; issues: Array<{ path: string; message: string }> };

/** Validates a whole template (seed, import, stored document before apply). */
export function validateTemplate(input: unknown): TemplateValidation {
  const parsed = industryTemplateSchema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })) };
}

/**
 * Content of a stored template document (lean) as the validator's input shape: Maps → objects, stored workflow
 * extras (isActive) dropped, Mongoose-only fields ignored.
 */
export function templateDocumentToInput(doc: Record<string, unknown>): Record<string, unknown> {
  const terminology = doc.terminology instanceof Map ? Object.fromEntries(doc.terminology) : (doc.terminology ?? {});
  const plainTerminology = Object.fromEntries(
    Object.entries(terminology as Record<string, { en?: string; fr?: string }>).map(([term, label]) => [term, { en: label?.en ?? "", fr: label?.fr ?? "" }])
  );
  const defaults = (doc.defaults ?? {}) as { paymentTermsDays?: number | null; defaultVatRate?: number | null; legalMentions?: { en?: string | null; fr?: string | null } | null };
  return {
    key: doc.key,
    name: { en: (doc.name as { en?: string })?.en ?? "", fr: (doc.name as { fr?: string })?.fr ?? "" },
    description: { en: (doc.description as { en?: string })?.en ?? "", fr: (doc.description as { fr?: string })?.fr ?? "" },
    icon: doc.icon ?? "Briefcase",
    sortOrder: doc.sortOrder ?? 0,
    suggestedPlanKey: doc.suggestedPlanKey ?? null,
    moduleKeys: doc.moduleKeys ?? [],
    terminology: plainTerminology,
    customFields: doc.customFields ?? [],
    workflows: ((doc.workflows ?? []) as Array<Record<string, unknown>>).map((workflow) => {
      const copy = { ...workflow };
      delete copy.isActive;
      return copy;
    }),
    productUnits: ((doc.productUnits ?? []) as Array<{ code: string; label?: { en?: string; fr?: string } }>).map((unit) => ({ code: unit.code, label: { en: unit.label?.en ?? "", fr: unit.label?.fr ?? "" } })),
    dashboardWidgets: ((doc.dashboardWidgets ?? []) as Array<{ key: string; order?: number }>).map((widget) => ({ key: widget.key, order: widget.order ?? 0 })),
    defaults: {
      paymentTermsDays: defaults.paymentTermsDays ?? null,
      defaultVatRate: defaults.defaultVatRate ?? null,
      legalMentions: defaults.legalMentions ? { en: defaults.legalMentions.en ?? "", fr: defaults.legalMentions.fr ?? "" } : null,
    },
  };
}
