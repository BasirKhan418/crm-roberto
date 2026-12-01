import { z } from "zod";

import {
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_KEY_PATTERN,
  CUSTOM_FIELD_PDF_ENTITIES,
  CUSTOM_FIELD_TYPES,
} from "@/lib/custom-fields/constants";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "customFields.invalidId");

const requiredLabel = z.string().trim().min(1, "customFields.labelRequired").max(80, "customFields.labelTooLong");

export const localizedLabelSchema = z.object({ en: requiredLabel, fr: requiredLabel });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value ? value : null));

const helpTextSchema = z.object({ en: optionalText(200), fr: optionalText(200) });

const unitSchema = z.string().trim().min(1).max(16);

export const customFieldOptionSchema = z.object({
  value: z.string().trim().min(1, "customFields.optionValueRequired").max(80),
  label: localizedLabelSchema,
  archived: z.boolean().optional().default(false),
});

const flagFields = {
  required: z.boolean().optional(),
  showInForm: z.boolean().optional(),
  showInList: z.boolean().optional(),
  filterable: z.boolean().optional(),
  showOnPdf: z.boolean().optional(),
  includeInExport: z.boolean().optional(),
};

type DefinitionDraft = {
  entity?: string;
  type?: string;
  options?: Array<{ value: string }>;
  unit?: string | null;
  allowedUnits?: string[];
  required?: boolean;
  showInForm?: boolean;
  showOnPdf?: boolean;
};

export type DefinitionRuleIssue = { path: string; message: string };

/** Cross-field rules shared by create and (merged) update. Returns the broken rules (empty = valid). */
export function checkDefinitionRules(draft: DefinitionDraft): DefinitionRuleIssue[] {
  const issues: DefinitionRuleIssue[] = [];
  if (draft.type === "list") {
    const options = draft.options ?? [];
    if (options.length === 0) issues.push({ path: "options", message: "customFields.optionsRequired" });
    const values = options.map((option) => option.value);
    if (new Set(values).size !== values.length) issues.push({ path: "options", message: "customFields.duplicateOptionValue" });
  }
  if (draft.type === "amount_unit" && !draft.unit) {
    issues.push({ path: "unit", message: "customFields.unitRequired" });
  }
  if (draft.allowedUnits && new Set(draft.allowedUnits).size !== draft.allowedUnits.length) {
    issues.push({ path: "allowedUnits", message: "customFields.duplicateUnit" });
  }
  if (draft.showOnPdf && draft.entity && !(CUSTOM_FIELD_PDF_ENTITIES as readonly string[]).includes(draft.entity)) {
    issues.push({ path: "showOnPdf", message: "customFields.pdfNotAvailable" });
  }
  // A required field hidden from the form could never be filled in.
  if (draft.required && draft.showInForm === false) {
    issues.push({ path: "required", message: "customFields.requiredMustShowInForm" });
  }
  return issues;
}

export const createCustomFieldSchema = z
  .object({
    entity: z.enum(CUSTOM_FIELD_ENTITIES),
    key: z.string().trim().regex(CUSTOM_FIELD_KEY_PATTERN, "customFields.invalidKey"),
    label: localizedLabelSchema,
    type: z.enum(CUSTOM_FIELD_TYPES),
    options: z.array(customFieldOptionSchema).max(100).optional(),
    multiple: z.boolean().optional(),
    unit: unitSchema.nullish(),
    allowedUnits: z.array(unitSchema).max(20).optional(),
    decimals: z.number().int().min(0).max(3).optional(),
    helpText: helpTextSchema.optional(),
    ...flagFields,
  })
  .superRefine((value, ctx) => {
    for (const issue of checkDefinitionRules(value)) ctx.addIssue({ code: "custom", path: [issue.path], message: issue.message });
  });

/**
 * PATCH body. `entity`, `key`, `type` and `multiple` are NOT updatable: they are not part of this
 * schema, so a body that sends them has them stripped (ignored) and the stored values stay.
 * Options can be added, relabelled and archived; removing a used option is refused in the repository.
 */
export const updateCustomFieldSchema = z
  .object({
    label: localizedLabelSchema.optional(),
    options: z.array(customFieldOptionSchema).max(100).optional(),
    unit: unitSchema.nullish(),
    allowedUnits: z.array(unitSchema).max(20).optional(),
    decimals: z.number().int().min(0).max(3).optional(),
    helpText: helpTextSchema.optional(),
    ...flagFields,
  })
  .refine((value) => Object.keys(value).length > 0, { message: "validation.updateAtLeastOneField" });

export const reorderCustomFieldsSchema = z.object({
  entity: z.enum(CUSTOM_FIELD_ENTITIES),
  orderedIds: z.array(objectId).min(1).max(200),
});

export const listCustomFieldsQuerySchema = z.object({
  entity: z.enum(CUSTOM_FIELD_ENTITIES).optional(),
  includeArchived: z
    .enum(["true", "false", "1", "0"])
    .optional()
    .transform((value) => value === "true" || value === "1"),
});

export const customFieldIdParamsSchema = z.object({ id: objectId });

export type CreateCustomFieldInput = z.infer<typeof createCustomFieldSchema>;
export type UpdateCustomFieldInput = z.infer<typeof updateCustomFieldSchema>;
export type ReorderCustomFieldsInput = z.infer<typeof reorderCustomFieldsSchema>;

/**
 * M02/B3: raw `customFields` accepted on record create/update bodies. Values are validated against the
 * company's definitions server-side (lib/custom-fields/server.ts validateRecordCustomFields) before storing.
 */
export const customFieldsInputSchema = z.record(z.string(), z.unknown()).optional();
