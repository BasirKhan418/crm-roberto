/**
 * M09/B6 (T1): the pure template planner lib/templates/apply-template.ts — non-destructive merge rules and planHash
 * (100 % branches; the lead adds the vitest threshold). Spec list: empty company (all create), existing field of the
 * same key/type (skip-existing), different type (conflict), existing workflow (skip), terminology never overwritten,
 * defaults only filled when empty, planHash stable for the same inputs.
 */
import { describe, expect, it } from "vitest";

import { MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY } from "@/lib/custom-fields/constants";
import {
  canonicalJson,
  planHash,
  planSummary,
  planTemplateApplication,
  type CompanyTemplateState,
  type TemplateForPlan,
} from "@/lib/templates/apply-template";
import { validateTemplate } from "@/lib/templates/validate-template";

const L = (en: string, fr: string) => ({ en, fr });

function template(overrides: Record<string, unknown> = {}): TemplateForPlan {
  const result = validateTemplate({
    key: "construction",
    name: L("Construction", "Construction"),
    terminology: { project: L("Job site", "Chantier"), task: L("Work order", "Ordre de travail") },
    customFields: [
      { entity: "project", key: "permit_number", type: "text", label: L("Permit", "Permis") },
      { entity: "project", key: "surface", type: "amount_unit", unit: "m²", label: L("Surface", "Surface") },
      { entity: "quote", key: "validity_days", type: "number", label: L("Validity", "Validité") },
    ],
    workflows: [
      {
        entity: "project",
        name: L("Job site", "Chantier"),
        steps: [
          { key: "prospect", label: L("Prospect", "Prospect"), order: 0, isInitial: true },
          { key: "closed", label: L("Closed", "Clôturé"), order: 1, isFinal: true },
        ],
        transitions: [{ from: "prospect", to: "closed" }],
      },
    ],
    productUnits: [
      { code: "m2", label: L("m²", "m²") },
      { code: "h", label: L("h", "h") },
    ],
    dashboardWidgets: [
      { key: "construction.alerts", order: 1 },
      { key: "construction.kpis", order: 0 },
    ],
    moduleKeys: ["businessCenter", "construction"],
    defaults: { paymentTermsDays: 45, defaultVatRate: 8, legalMentions: { en: "Legal EN", fr: "Mentions FR" } },
    ...overrides,
  });
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return { ...result.data, version: 1 };
}

function emptyCompany(overrides: Partial<CompanyTemplateState> = {}): CompanyTemplateState {
  return {
    customFields: [],
    workflows: [],
    terminologyKeys: [],
    productUnitCodes: [],
    dashboardWidgetKeys: [],
    defaults: { paymentTermsDays: undefined, defaultVatRate: undefined, legalMentions: undefined },
    appliedTemplates: [],
    ...overrides,
  };
}

const actions = <T extends { action: string }>(rows: T[]) => rows.map((row) => row.action);

describe("planTemplateApplication", () => {
  it("plans every addition for an empty company", () => {
    const plan = planTemplateApplication({ template: template(), company: emptyCompany() });
    expect(plan).toMatchObject({ templateKey: "construction", templateVersion: 1, mode: "merge", alreadyApplied: false });
    expect(actions(plan.customFields)).toEqual(["create", "create", "create"]);
    expect(plan.customFields.every((row) => row.reason === "new" && row.existingType === null)).toBe(true);
    expect(plan.workflows).toMatchObject([{ entity: "project", action: "create", reason: "new", name: { en: "Job site", fr: "Chantier" } }]);
    expect(plan.terminology).toEqual([
      { key: "project", action: "create", label: { en: "Job site", fr: "Chantier" } },
      { key: "task", action: "create", label: { en: "Work order", fr: "Ordre de travail" } },
    ]);
    expect(actions(plan.productUnits)).toEqual(["create", "create"]);
    // Widgets ordered by `order`.
    expect(plan.dashboardWidgets).toEqual({ action: "create", widgets: [{ key: "construction.kpis", order: 0 }, { key: "construction.alerts", order: 1 }] });
    expect(plan.modules).toEqual({ suggested: ["businessCenter", "construction"] });
    expect(plan.defaults).toEqual([
      { field: "paymentTermsDays", action: "create", value: 45 },
      { field: "defaultVatRate", action: "create", value: 8 },
      { field: "legalMentions.en", action: "create", value: "Legal EN" },
      { field: "legalMentions.fr", action: "create", value: "Mentions FR" },
    ]);
    expect(plan.summary).toEqual({ create: 3 + 1 + 2 + 2 + 1 + 4, skip: 0, conflict: 0 });
  });

  it("custom fields: same key + type → skip-existing (archived ones count), other type → conflict, never modified", () => {
    const company = emptyCompany({
      customFields: [
        { entity: "project", key: "permit_number", type: "text", archivedAt: null },
        { entity: "project", key: "surface", type: "number", archivedAt: "2026-01-01T00:00:00.000Z" },
        // Same key on another entity does not count.
        { entity: "client", key: "validity_days", type: "text" },
      ],
    });
    const plan = planTemplateApplication({ template: template(), company });
    expect(plan.customFields.map((row) => [row.entity, row.key, row.action, row.reason, row.existingType])).toEqual([
      ["project", "permit_number", "skip-existing", "exists", "text"],
      ["project", "surface", "conflict", "typeMismatch", "number"],
      ["quote", "validity_days", "create", "new", null],
    ]);
    expect(plan.summary.conflict).toBe(1);
  });

  it("custom fields: an entity at the active-field limit → conflict limitReached (archived fields do not count)", () => {
    const full = Array.from({ length: MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY }, (_, index) => ({ entity: "project", key: `f_${index}`, type: "text" }));
    const plan = planTemplateApplication({ template: template(), company: emptyCompany({ customFields: [...full, { entity: "quote", key: "old", type: "text", archivedAt: new Date() }] }) });
    expect(plan.customFields.map((row) => [row.key, row.action, row.reason])).toEqual([
      ["permit_number", "conflict", "limitReached"],
      ["surface", "conflict", "limitReached"],
      ["validity_days", "create", "new"],
    ]);
    // One slot left: the first planned field takes it, the next one hits the limit.
    const almost = full.slice(1);
    const second = planTemplateApplication({ template: template(), company: emptyCompany({ customFields: almost }) });
    expect(second.customFields.map((row) => row.action)).toEqual(["create", "conflict", "create"]);
  });

  it("workflows: an existing workflow (same name EN or FR, or an active one) is never changed: skip-existing", () => {
    const byEnglishName = planTemplateApplication({ template: template(), company: emptyCompany({ workflows: [{ entity: "project", name: { en: " job SITE ", fr: null }, isActive: false }] }) });
    expect(byEnglishName.workflows).toMatchObject([{ action: "skip-existing", reason: "sameName" }]);
    const byFrenchName = planTemplateApplication({ template: template(), company: emptyCompany({ workflows: [{ entity: "project", name: { en: "", fr: "Chantier" }, isActive: false }] }) });
    expect(byFrenchName.workflows).toMatchObject([{ action: "skip-existing", reason: "sameName" }]);
    const active = planTemplateApplication({ template: template(), company: emptyCompany({ workflows: [{ entity: "project", name: { en: "Mine", fr: "Le mien" }, isActive: true }] }) });
    expect(active.workflows).toMatchObject([{ action: "skip-existing", reason: "activeWorkflow" }]);
    // An inactive workflow with another name, or a workflow of another entity: the template workflow is created.
    const other = planTemplateApplication({
      template: template(),
      company: emptyCompany({
        workflows: [
          { entity: "project", name: { en: "Old", fr: "Ancien" }, isActive: false },
          { entity: "quote", name: { en: "Job site", fr: "Chantier" }, isActive: true },
          { entity: "task", name: undefined as unknown as { en: null; fr: null }, isActive: false },
        ],
      }),
    });
    expect(other.workflows).toMatchObject([{ action: "create", reason: "new" }]);
  });

  it("workflows: a second template workflow on the same entity is skipped (one active workflow per entity)", () => {
    const steps = [
      { key: "a1", label: L("A", "A"), order: 0, isInitial: true },
      { key: "b1", label: L("B", "B"), order: 1, isFinal: true },
    ];
    const plan = planTemplateApplication({
      template: template({
        workflows: [
          { entity: "task", name: L("First", "Premier"), steps, transitions: [{ from: "a1", to: "b1" }] },
          { entity: "task", name: L("Second", "Second"), steps, transitions: [{ from: "a1", to: "b1" }] },
        ],
      }),
      company: emptyCompany(),
    });
    expect(plan.workflows.map((row) => [row.name.en, row.action, row.reason])).toEqual([
      ["First", "create", "new"],
      ["Second", "skip-existing", "activeWorkflow"],
    ]);
  });

  it("terminology: a key the company already set is never overwritten", () => {
    const plan = planTemplateApplication({ template: template(), company: emptyCompany({ terminologyKeys: ["project", "custom"] }) });
    expect(plan.terminology.map((row) => [row.key, row.action])).toEqual([
      ["project", "skip-existing"],
      ["task", "create"],
    ]);
  });

  it("product units: missing codes only (a code repeated by the template is added once)", () => {
    const plan = planTemplateApplication({
      template: { ...template(), productUnits: [{ code: "m2", label: L("m²", "m²") }, { code: "kg", label: L("kg", "kg") }, { code: "kg", label: L("kg", "kg") }] },
      company: emptyCompany({ productUnitCodes: ["m2"] }),
    });
    expect(plan.productUnits.map((row) => [row.code, row.action])).toEqual([
      ["m2", "skip-existing"],
      ["kg", "create"],
      ["kg", "skip-existing"],
    ]);
  });

  it("dashboard widgets: set only when the company has none; ties on order sort by key; none in the template → nothing counted", () => {
    const has = planTemplateApplication({ template: template(), company: emptyCompany({ dashboardWidgetKeys: ["financial.overview"] }) });
    expect(has.dashboardWidgets.action).toBe("skip-existing");
    const tie = planTemplateApplication({
      template: { ...template(), dashboardWidgets: [{ key: "zeta", order: 0 }, { key: "alpha", order: 0 }] },
      company: emptyCompany(),
    });
    expect(tie.dashboardWidgets.widgets.map((widget) => widget.key)).toEqual(["alpha", "zeta"]);
    const none = planTemplateApplication({ template: { ...template(), dashboardWidgets: [] }, company: emptyCompany() });
    expect(none.dashboardWidgets).toEqual({ action: "skip-existing", widgets: [] });
    const all = planTemplateApplication({ template: template(), company: emptyCompany() });
    expect(none.summary.create).toBe(all.summary.create - 1);
    expect(none.summary.skip).toBe(0);
  });

  it("defaults: only values the company never stored are filled", () => {
    const stored = planTemplateApplication({
      template: template(),
      company: emptyCompany({ defaults: { paymentTermsDays: 30, defaultVatRate: 0, legalMentions: { en: "Ours", fr: "  " } } }),
    });
    expect(stored.defaults).toEqual([
      { field: "paymentTermsDays", action: "skip-existing", value: 45 },
      { field: "defaultVatRate", action: "skip-existing", value: 8 },
      { field: "legalMentions.en", action: "skip-existing", value: "Legal EN" },
      { field: "legalMentions.fr", action: "create", value: "Mentions FR" },
    ]);
    const nulls = planTemplateApplication({ template: template(), company: emptyCompany({ defaults: { paymentTermsDays: null, defaultVatRate: null, legalMentions: null } }) });
    expect(actions(nulls.defaults)).toEqual(["create", "create", "create", "create"]);
    // A template without defaults (or with a blank mention) plans nothing for them.
    const none = planTemplateApplication({
      template: { ...template(), defaults: { paymentTermsDays: null, defaultVatRate: null, legalMentions: { en: " ", fr: "" } } },
      company: emptyCompany(),
    });
    expect(none.defaults).toEqual([]);
    const missing = planTemplateApplication({
      template: { ...template(), defaults: { paymentTermsDays: undefined, defaultVatRate: undefined, legalMentions: null } as unknown as TemplateForPlan["defaults"] },
      company: emptyCompany(),
    });
    expect(missing.defaults).toEqual([]);
  });

  it("alreadyApplied only for the same key AND version", () => {
    expect(planTemplateApplication({ template: template(), company: emptyCompany({ appliedTemplates: [{ key: "construction", version: 1 }] }) }).alreadyApplied).toBe(true);
    expect(planTemplateApplication({ template: template(), company: emptyCompany({ appliedTemplates: [{ key: "construction", version: 2 }, { key: "retail", version: 1 }] }) }).alreadyApplied).toBe(false);
  });
});

describe("planHash / canonicalJson", () => {
  it("is stable for the same inputs and independent of object key order", () => {
    const first = planTemplateApplication({ template: template(), company: emptyCompany() });
    const second = planTemplateApplication({ template: template(), company: emptyCompany() });
    expect(planHash(first)).toMatch(/^[a-f0-9]{64}$/);
    expect(planHash(second)).toBe(planHash(first));
    // The same plan with every object's keys in reverse order.
    const reverseKeys = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(reverseKeys)
        : value && typeof value === "object"
          ? Object.fromEntries(Object.entries(value).reverse().map(([entryKey, item]) => [entryKey, reverseKeys(item)]))
          : value;
    const reordered = reverseKeys(JSON.parse(JSON.stringify(first))) as typeof first;
    expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(first));
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
    expect(planHash(reordered)).toBe(planHash(first));
  });

  it("changes when the company state or the template changes", () => {
    const base = planHash(planTemplateApplication({ template: template(), company: emptyCompany() }));
    expect(planHash(planTemplateApplication({ template: template(), company: emptyCompany({ terminologyKeys: ["task"] }) }))).not.toBe(base);
    expect(planHash(planTemplateApplication({ template: { ...template(), version: 2 }, company: emptyCompany() }))).not.toBe(base);
  });

  it("canonicalJson: primitives, null / undefined, dates, arrays with holes, undefined object values dropped", () => {
    expect(canonicalJson(null)).toBe("null");
    expect(canonicalJson(undefined)).toBe("null");
    expect(canonicalJson("a")).toBe('"a"');
    expect(canonicalJson(1.5)).toBe("1.5");
    expect(canonicalJson(new Date("2026-12-01T00:00:00.000Z"))).toBe('"2026-12-01T00:00:00.000Z"');
    expect(canonicalJson([1, undefined, { b: undefined, a: [true] }])).toBe('[1,null,{"a":[true]}]');
  });
});

describe("planSummary", () => {
  it("lists what is created, the conflicts and the suggested modules", () => {
    const plan = planTemplateApplication({
      template: template(),
      company: emptyCompany({ customFields: [{ entity: "project", key: "surface", type: "text" }], terminologyKeys: ["task"], dashboardWidgetKeys: ["x"] }),
    });
    expect(planSummary(plan)).toEqual({
      ...plan.summary,
      customFields: ["project.permit_number", "quote.validity_days"],
      conflicts: ["project.surface"],
      workflows: ["project.Job site"],
      terminology: ["project"],
      productUnits: ["m2", "h"],
      dashboardWidgets: [],
      defaults: ["paymentTermsDays", "defaultVatRate", "legalMentions.en", "legalMentions.fr"],
      suggestedModules: ["businessCenter", "construction"],
    });
    expect(planSummary(planTemplateApplication({ template: template(), company: emptyCompany() })).dashboardWidgets).toEqual(["construction.kpis", "construction.alerts"]);
  });
});
