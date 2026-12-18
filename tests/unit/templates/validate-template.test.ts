/**
 * M09/B6 (T1): lib/templates/validate-template.ts — a template goes through the SAME M02 Zod schemas as the company
 * routes (createCustomFieldSchema / createWorkflowSchema), plus the template-only rules; the seeded templates
 * validate; stored documents round-trip through templateDocumentToInput.
 */
import { describe, expect, it } from "vitest";

import {
  adminApplyTemplateSchema,
  applyTemplateSchema,
  checkTemplateRules,
  duplicateTemplateSchema,
  importTemplateSchema,
  industryTemplateSchema,
  previewTemplateSchema,
  templateDocumentToInput,
  updateIndustryTemplateSchema,
  validateTemplate,
} from "@/lib/templates/validate-template";
import { INDUSTRY_TEMPLATE_SEEDS, validatedIndustryTemplateSeeds } from "@/scripts/seed-industry-templates";

const L = (en: string, fr: string) => ({ en, fr });
const steps = [
  { key: "open", label: L("Open", "Ouvert"), order: 0, isInitial: true },
  { key: "done", label: L("Done", "Fait"), order: 1, isFinal: true },
];
const base = { key: "renovation", name: L("Renovation", "Rénovation") };
const messages = (input: unknown) => {
  const result = validateTemplate(input);
  return result.ok ? [] : result.issues.map((issue) => `${issue.path}:${issue.message}`);
};

describe("validateTemplate", () => {
  it("accepts a minimal template and fills the defaults", () => {
    const result = validateTemplate(base);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({
      key: "renovation",
      description: { en: "", fr: "" },
      icon: "Briefcase",
      sortOrder: 0,
      suggestedPlanKey: null,
      moduleKeys: [],
      terminology: {},
      customFields: [],
      workflows: [],
      productUnits: [],
      dashboardWidgets: [],
      defaults: { paymentTermsDays: null, defaultVatRate: null, legalMentions: null },
    });
  });

  it("custom fields use the M02 rules: list without options, amount_unit without unit, bad key, unknown entity", () => {
    expect(messages({ ...base, customFields: [{ entity: "project", key: "kind", type: "list", label: L("Kind", "Type") }] })).toEqual(["customFields.0.options:customFields.optionsRequired"]);
    expect(messages({ ...base, customFields: [{ entity: "project", key: "area", type: "amount_unit", label: L("Area", "Surface") }] })).toEqual(["customFields.0.unit:customFields.unitRequired"]);
    expect(messages({ ...base, customFields: [{ entity: "project", key: "BadKey", type: "text", label: L("A", "A") }] })).toEqual(["customFields.0.key:customFields.invalidKey"]);
    expect(messages({ ...base, customFields: [{ entity: "workItem", key: "lot", type: "text", label: L("A", "A") }] })[0]).toMatch(/^customFields\.0\.entity:/);
    expect(messages({ ...base, customFields: [{ entity: "client", key: "pdf", type: "text", label: L("A", "A"), showOnPdf: true }] })).toEqual(["customFields.0.showOnPdf:customFields.pdfNotAvailable"]);
  });

  it("workflows use the M02 rules (initial / final steps, unknown transition step)", () => {
    const issues = messages({ ...base, workflows: [{ entity: "project", name: L("Flow", "Flux"), steps: [{ ...steps[0] }, { ...steps[1], isFinal: false }], transitions: [{ from: "open", to: "nowhere" }] }] });
    expect(issues).toContain("workflows.0.steps:workflow.finalStepRequired");
    expect(issues).toContain("workflows.0.transitions.0:workflow.unknownStep");
  });

  it("template-only rules: duplicates, company-specific automations", () => {
    const field = { entity: "project", key: "code", type: "text", label: L("Code", "Code") };
    const flow = { entity: "task", name: L("Flow", "Flux"), steps, transitions: [{ from: "open", to: "done" }] };
    const issues = messages({
      ...base,
      moduleKeys: ["construction", "construction"],
      customFields: [field, field],
      workflows: [
        flow,
        { ...flow, name: L("FLOW", "Autre") },
        { ...flow, entity: "project", automations: [{ trigger: { onEnterStep: "done" }, action: { type: "notify_users", userIds: ["64b000000000000000000001"] } }] },
        { ...flow, entity: "quote", automations: [{ trigger: { onEnterStep: "done" }, action: { type: "create_task", taskTitle: L("T", "T"), taskAssigneeId: "64b000000000000000000001" } }] },
        { ...flow, entity: "client", automations: [{ trigger: { onEnterStep: "done" }, action: { type: "notify_roles", roles: ["administrator"] } }] },
      ],
      productUnits: [{ code: "m2", label: L("m²", "m²") }, { code: "m2", label: L("m²", "m²") }],
      dashboardWidgets: [{ key: "a.b", order: 0 }, { key: "a.b", order: 1 }],
    });
    expect(issues.sort()).toEqual(
      [
        "customFields.1:__i18n__:templates.errors.duplicateField",
        "workflows.1:__i18n__:templates.errors.duplicateWorkflow",
        "workflows.2.automations.0.action:__i18n__:templates.errors.companySpecificAutomation",
        "workflows.3.automations.0.action:__i18n__:templates.errors.companySpecificAutomation",
        "productUnits.1:__i18n__:templates.errors.duplicateUnit",
        "dashboardWidgets.1:__i18n__:templates.errors.duplicateWidget",
        "moduleKeys.1:__i18n__:templates.errors.duplicateModule",
      ].sort()
    );
    expect(checkTemplateRules({})).toEqual([]);
  });

  it("rejects bad keys (incl. the reserved route segment), unknown properties, bad terms / units / widgets / icon", () => {
    expect(messages({ ...base, key: "Bad-Key" })).toEqual(["key:__i18n__:templates.errors.invalidKey"]);
    expect(messages({ ...base, key: "import" })).toEqual(["key:__i18n__:templates.errors.invalidKey"]);
    expect(messages({ ...base, extra: true })[0]).toMatch(/^:/);
    expect(messages({ ...base, terminology: { "a.b": L("x", "y") } })[0]).toMatch(/^terminology/);
    expect(messages({ ...base, terminology: { project: { en: "Job", fr: "" } } })).toEqual(["terminology.project.fr:__i18n__:templates.errors.nameRequired"]);
    expect(messages({ ...base, productUnits: [{ code: " ", label: L("x", "y") }] })).toEqual(["productUnits.0.code:__i18n__:templates.errors.invalidUnit"]);
    expect(messages({ ...base, dashboardWidgets: [{ key: "1x", order: 0 }] })).toEqual(["dashboardWidgets.0.key:__i18n__:templates.errors.invalidWidget"]);
    expect(messages({ ...base, icon: "<svg>" })).toEqual(["icon:__i18n__:templates.errors.invalidIcon"]);
    expect(messages({ ...base, name: L("", "x") })).toEqual(["name.en:__i18n__:templates.errors.nameRequired"]);
    const many = Object.fromEntries(Array.from({ length: 61 }, (_, index) => [`t${index}`, L("a", "b")]));
    expect(messages({ ...base, terminology: many })).toEqual(["terminology:__i18n__:templates.errors.tooManyItems"]);
    expect(messages({ ...base, defaults: { paymentTermsDays: 400 } })[0]).toMatch(/^defaults\.paymentTermsDays/);
  });

  it("every seeded template validates against the M02 schemas", () => {
    expect(INDUSTRY_TEMPLATE_SEEDS).toHaveLength(13);
    const templates = validatedIndustryTemplateSeeds();
    expect(templates.map((template) => template.key)).toEqual([
      "construction",
      "retail",
      "graphic_design",
      "it_services",
      "cleaning",
      "professional_services",
      "electrician",
      "plumber",
      "painter",
      "garage",
      "carpenter",
      "gardener",
      "architecture",
    ]);
    const construction = templates[0];
    expect(construction.terminology.project).toEqual({ en: "Job site", fr: "Chantier" });
    expect(construction.customFields.map((field) => `${field.entity}.${field.key}:${field.type}`)).toEqual([
      "project.permit_number:text",
      "project.work_type:list",
      "project.surface_m2:number",
      "project.substrate:list",
      "project.waterproofing_system:list",
      "project.guarantee:list",
      "task.lot_code:text",
    ]);
    expect(construction.workflows[0].steps.map((step) => step.key)).toEqual(["prospect", "signed", "preparation", "in_progress", "acceptance", "closed"]);
    for (const template of templates) {
      expect(template.name.en && template.name.fr, template.key).toBeTruthy();
      expect(template.description.en && template.description.fr, template.key).toBeTruthy();
    }
  });
});

describe("route body schemas", () => {
  it("update needs at least one field, accepts isPublished alone, re-checks the template rules", () => {
    expect(updateIndustryTemplateSchema.safeParse({}).success).toBe(false);
    expect(updateIndustryTemplateSchema.safeParse({ isPublished: true }).success).toBe(true);
    expect(updateIndustryTemplateSchema.safeParse({ key: "x" }).success).toBe(false);
    expect(updateIndustryTemplateSchema.safeParse({ productUnits: [{ code: "u", label: L("u", "u") }, { code: "u", label: L("u", "u") }] }).success).toBe(false);
  });

  it("duplicate / import / preview / apply / admin apply", () => {
    expect(duplicateTemplateSchema.safeParse({ key: "renovation" }).success).toBe(true);
    expect(duplicateTemplateSchema.safeParse({ key: "import" }).success).toBe(false);
    expect(importTemplateSchema.safeParse({ template: { format: "roby-industry-template", formatVersion: 1, key: "x" } }).success).toBe(true);
    expect(importTemplateSchema.safeParse({ template: { format: "other" } }).success).toBe(false);
    expect(importTemplateSchema.safeParse({ template: {}, extra: 1 }).success).toBe(false);
    expect(previewTemplateSchema.safeParse({ key: "construction" }).success).toBe(true);
    expect(previewTemplateSchema.safeParse({ key: { $gt: "" } }).success).toBe(false);
    expect(applyTemplateSchema.safeParse({ key: "construction", planHash: "a".repeat(64) }).success).toBe(true);
    expect(applyTemplateSchema.safeParse({ key: "construction" }).success).toBe(false);
    expect(applyTemplateSchema.safeParse({ key: "construction", planHash: "A".repeat(64) }).success).toBe(false);
    expect(adminApplyTemplateSchema.parse({ key: "construction" })).toEqual({ key: "construction", dryRun: true });
    expect(adminApplyTemplateSchema.safeParse({ key: "construction", dryRun: false, companyId: "x" }).success).toBe(false);
  });
});

describe("templateDocumentToInput", () => {
  it("turns a stored document (Map terminology, workflow isActive, sparse fields) back into a valid input", () => {
    const input = templateDocumentToInput({
      key: "cleaning",
      name: L("Cleaning", "Nettoyage"),
      terminology: new Map([["project", { en: "Site", fr: "Site" }]]),
      workflows: [{ entity: "task", name: L("Flow", "Flux"), steps, transitions: [{ from: "open", to: "done" }], automations: [], isActive: false }],
      productUnits: [{ code: "h" }],
      dashboardWidgets: [{ key: "w.k" }],
      defaults: { legalMentions: { en: "EN" } },
      _id: "ignored",
      createdAt: new Date(),
    });
    expect(input).toMatchObject({
      terminology: { project: { en: "Site", fr: "Site" } },
      productUnits: [{ code: "h", label: { en: "", fr: "" } }],
      dashboardWidgets: [{ key: "w.k", order: 0 }],
      defaults: { paymentTermsDays: null, defaultVatRate: null, legalMentions: { en: "EN", fr: "" } },
      description: { en: "", fr: "" },
      icon: "Briefcase",
    });
    expect((input.workflows as Array<Record<string, unknown>>)[0]).not.toHaveProperty("isActive");
    expect(industryTemplateSchema.safeParse({ ...input, productUnits: [] }).success).toBe(true);
    const empty = templateDocumentToInput({ key: "x" });
    expect(empty).toMatchObject({ name: { en: "", fr: "" }, terminology: {}, customFields: [], workflows: [], defaults: { legalMentions: null } });
    expect(templateDocumentToInput({ key: "y", terminology: { a: null } }).terminology).toEqual({ a: { en: "", fr: "" } });
  });
});
