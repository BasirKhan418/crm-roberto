/**
 * M09/B6: industry template planner (pure: no I/O, no clock). planTemplateApplication() turns a validated template and
 * the company's CURRENT state into a plan; db/repository/industry-templates.ts loads that state and executes the plan
 * in one MongoDB transaction (applyTemplatePlan).
 *
 * Non-destructive merge (M09 §5 B6, §9): a plan only ever ADDS.
 *   - custom fields: "create" when the company has no definition with the same (entity, key) (archived ones count:
 *     definitions are never hard-deleted), "skip-existing" when it has one of the same type, "conflict" when the type
 *     differs (skipped and reported), "conflict" with reason "limitReached" when the entity already has the maximum of
 *     active fields (M02 MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY);
 *   - workflows: "skip-existing" when the entity already has a workflow with the same name (EN or FR, any state) or an
 *     ACTIVE workflow; else "create" (created active: it is the entity's only active workflow);
 *   - terminology: keys the company has not set ("create"); a set key is never overwritten ("skip-existing");
 *   - product units: missing codes are added;
 *   - dashboard widgets: set only when the company has none;
 *   - modules: suggestions only (enabling a module needs the Super Admin or, from M11, a purchase);
 *   - defaults (payment terms, VAT, legal mentions): only fill values the company has never stored.
 * Idempotent per template version: `alreadyApplied` is true when Company.appliedTemplates holds the same key + version;
 * the executor then writes nothing.
 *
 * planHash = SHA-256 (hex) of a canonical JSON of the plan (object keys sorted), so the preview the user confirmed
 * and the plan executed must be identical (M09 §5 B6: 409 "Template changed, preview again" otherwise).
 */
import { createHash } from "crypto";

import { MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY } from "@/lib/custom-fields/constants";
import type { TemplateContent } from "@/lib/templates/validate-template";

export type PlanAction = "create" | "skip-existing" | "conflict";

type Localized = { en: string; fr: string };

export type CompanyTemplateState = {
  /** Every custom field definition of the company (archived included). */
  customFields: Array<{ entity: string; key: string; type: string; archivedAt?: Date | string | null }>;
  /** Every workflow of the company. */
  workflows: Array<{ entity: string; name: { en?: string | null; fr?: string | null }; isActive: boolean }>;
  /** CompanySettings.terminology keys already set (any value). */
  terminologyKeys: string[];
  productUnitCodes: string[];
  dashboardWidgetKeys: string[];
  /**
   * The stored CompanySettings values (null / undefined = never stored: no settings document yet or field absent).
   * legalMentions per locale: null / "" = empty.
   */
  defaults: {
    paymentTermsDays: number | null | undefined;
    defaultVatRate: number | null | undefined;
    legalMentions: { en?: string | null; fr?: string | null } | null | undefined;
  };
  appliedTemplates: Array<{ key: string; version: number }>;
};

export type TemplateForPlan = { key: string; version: number } & Pick<
  TemplateContent,
  "customFields" | "workflows" | "terminology" | "productUnits" | "dashboardWidgets" | "moduleKeys" | "defaults"
>;

export type PlannedCustomField = {
  entity: string;
  key: string;
  type: string;
  action: PlanAction;
  reason: "new" | "exists" | "typeMismatch" | "limitReached";
  existingType: string | null;
  definition: TemplateContent["customFields"][number];
};

export type PlannedWorkflow = {
  entity: string;
  name: Localized;
  action: Exclude<PlanAction, "conflict">;
  reason: "new" | "sameName" | "activeWorkflow";
  definition: TemplateContent["workflows"][number];
};

export type PlannedTerm = { key: string; action: Exclude<PlanAction, "conflict">; label: Localized };
export type PlannedUnit = { code: string; action: Exclude<PlanAction, "conflict">; label: Localized };
export type PlannedDefault = {
  field: "paymentTermsDays" | "defaultVatRate" | "legalMentions.en" | "legalMentions.fr";
  action: Exclude<PlanAction, "conflict">;
  value: number | string;
};

export type TemplatePlan = {
  templateKey: string;
  templateVersion: number;
  mode: "merge";
  alreadyApplied: boolean;
  customFields: PlannedCustomField[];
  workflows: PlannedWorkflow[];
  terminology: PlannedTerm[];
  productUnits: PlannedUnit[];
  dashboardWidgets: { action: Exclude<PlanAction, "conflict">; widgets: Array<{ key: string; order: number }> };
  modules: { suggested: string[] };
  defaults: PlannedDefault[];
  summary: { create: number; skip: number; conflict: number };
};

const isBlank = (value: string | null | undefined) => !value || !value.trim();

function planCustomFields(template: TemplateForPlan, state: CompanyTemplateState): PlannedCustomField[] {
  const existing = new Map(state.customFields.map((field) => [`${field.entity}.${field.key}`, field]));
  const active = new Map<string, number>();
  for (const field of state.customFields) {
    if (!field.archivedAt) active.set(field.entity, (active.get(field.entity) ?? 0) + 1);
  }
  return template.customFields.map((definition) => {
    const base = { entity: definition.entity, key: definition.key, type: definition.type, definition };
    const found = existing.get(`${definition.entity}.${definition.key}`);
    if (found) {
      return found.type === definition.type
        ? { ...base, action: "skip-existing" as const, reason: "exists" as const, existingType: found.type }
        : { ...base, action: "conflict" as const, reason: "typeMismatch" as const, existingType: found.type };
    }
    const count = active.get(definition.entity) ?? 0;
    if (count >= MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY) {
      return { ...base, action: "conflict" as const, reason: "limitReached" as const, existingType: null };
    }
    active.set(definition.entity, count + 1);
    return { ...base, action: "create" as const, reason: "new" as const, existingType: null };
  });
}

function planWorkflows(template: TemplateForPlan, state: CompanyTemplateState): PlannedWorkflow[] {
  const names = new Set<string>();
  const activeEntities = new Set<string>();
  for (const workflow of state.workflows) {
    for (const label of [workflow.name?.en, workflow.name?.fr]) if (!isBlank(label)) names.add(`${workflow.entity}.${label!.trim().toLowerCase()}`);
    if (workflow.isActive) activeEntities.add(workflow.entity);
  }
  return template.workflows.map((definition) => {
    const base = { entity: definition.entity, name: { en: definition.name.en, fr: definition.name.fr }, definition };
    const sameName = [definition.name.en, definition.name.fr].some((label) => names.has(`${definition.entity}.${label.trim().toLowerCase()}`));
    if (sameName) return { ...base, action: "skip-existing" as const, reason: "sameName" as const };
    if (activeEntities.has(definition.entity)) return { ...base, action: "skip-existing" as const, reason: "activeWorkflow" as const };
    // The created workflow becomes the entity's active one: a second template workflow on the same entity is skipped.
    activeEntities.add(definition.entity);
    return { ...base, action: "create" as const, reason: "new" as const };
  });
}

function planDefaults(template: TemplateForPlan, state: CompanyTemplateState): PlannedDefault[] {
  const planned: PlannedDefault[] = [];
  const { defaults } = template;
  const stored = state.defaults;
  if (defaults.paymentTermsDays !== null && defaults.paymentTermsDays !== undefined) {
    const empty = stored.paymentTermsDays === null || stored.paymentTermsDays === undefined;
    planned.push({ field: "paymentTermsDays", action: empty ? "create" : "skip-existing", value: defaults.paymentTermsDays });
  }
  if (defaults.defaultVatRate !== null && defaults.defaultVatRate !== undefined) {
    const empty = stored.defaultVatRate === null || stored.defaultVatRate === undefined;
    planned.push({ field: "defaultVatRate", action: empty ? "create" : "skip-existing", value: defaults.defaultVatRate });
  }
  for (const locale of ["en", "fr"] as const) {
    const value = defaults.legalMentions?.[locale];
    if (isBlank(value)) continue;
    const empty = isBlank(stored.legalMentions?.[locale]);
    planned.push({ field: `legalMentions.${locale}`, action: empty ? "create" : "skip-existing", value: value!.trim() });
  }
  return planned;
}

/** Builds the plan (no writes). Same inputs → same plan → same planHash. */
export function planTemplateApplication(params: { template: TemplateForPlan; company: CompanyTemplateState; mode?: "merge" }): TemplatePlan {
  const { template, company } = params;
  const customFields = planCustomFields(template, company);
  const workflows = planWorkflows(template, company);

  const setTerms = new Set(company.terminologyKeys);
  const terminology: PlannedTerm[] = Object.keys(template.terminology)
    .sort()
    .map((termKey) => ({
      key: termKey,
      action: setTerms.has(termKey) ? ("skip-existing" as const) : ("create" as const),
      label: { en: template.terminology[termKey].en, fr: template.terminology[termKey].fr },
    }));

  const units = new Set(company.productUnitCodes);
  const productUnits: PlannedUnit[] = template.productUnits.map((unit) => {
    const action = units.has(unit.code) ? ("skip-existing" as const) : ("create" as const);
    units.add(unit.code);
    return { code: unit.code, action, label: { en: unit.label.en, fr: unit.label.fr } };
  });

  const widgets = [...template.dashboardWidgets].sort((a, b) => a.order - b.order || a.key.localeCompare(b.key)).map((widget) => ({ key: widget.key, order: widget.order }));
  const dashboardWidgets = {
    action: widgets.length > 0 && company.dashboardWidgetKeys.length === 0 ? ("create" as const) : ("skip-existing" as const),
    widgets,
  };

  const defaults = planDefaults(template, company);

  const actions: PlanAction[] = [
    ...customFields.map((row) => row.action),
    ...workflows.map((row) => row.action),
    ...terminology.map((row) => row.action),
    ...productUnits.map((row) => row.action),
    ...(widgets.length > 0 ? [dashboardWidgets.action] : []),
    ...defaults.map((row) => row.action),
  ];

  return {
    templateKey: template.key,
    templateVersion: template.version,
    mode: "merge",
    alreadyApplied: company.appliedTemplates.some((applied) => applied.key === template.key && applied.version === template.version),
    customFields,
    workflows,
    terminology,
    productUnits,
    dashboardWidgets,
    modules: { suggested: [...template.moduleKeys] },
    defaults,
    summary: {
      create: actions.filter((action) => action === "create").length,
      skip: actions.filter((action) => action === "skip-existing").length,
      conflict: actions.filter((action) => action === "conflict").length,
    },
  };
}

/** Canonical JSON: object keys sorted at every level, arrays kept in order, undefined dropped (like JSON.stringify). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    // Object keys are unique: the comparator never sees two equal keys.
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([entryKey, item]) => `${JSON.stringify(entryKey)}:${canonicalJson(item)}`).join(",")}}`;
}

/** Stable SHA-256 (hex) of the plan. */
export function planHash(plan: TemplatePlan): string {
  return createHash("sha256").update(canonicalJson(plan)).digest("hex");
}

/** What Company.appliedTemplates[].summary and the AuditLog record (counts + the created keys). */
export function planSummary(plan: TemplatePlan) {
  const created = <T extends { action: PlanAction }>(rows: T[], id: (row: T) => string) => rows.filter((row) => row.action === "create").map(id);
  return {
    ...plan.summary,
    customFields: created(plan.customFields, (row) => `${row.entity}.${row.key}`),
    conflicts: plan.customFields.filter((row) => row.action === "conflict").map((row) => `${row.entity}.${row.key}`),
    workflows: created(plan.workflows, (row) => `${row.entity}.${row.name.en}`),
    terminology: created(plan.terminology, (row) => row.key),
    productUnits: created(plan.productUnits, (row) => row.code),
    dashboardWidgets: plan.dashboardWidgets.action === "create" ? plan.dashboardWidgets.widgets.map((widget) => widget.key) : [],
    defaults: created(plan.defaults, (row) => row.field),
    suggestedModules: plan.modules.suggested,
  };
}
