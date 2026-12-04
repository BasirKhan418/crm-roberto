/**
 * M09/F2 + F5 (Wave 2 agent C): pure helpers of the template UIs (lib/templates/template-editor.ts), every branch.
 */
import { describe, expect, it } from "vitest";

import {
  canApplyPreview,
  draftFromTemplate,
  draftToUpdate,
  EDITOR_TERM_KEYS,
  fillPlaceholders,
  KNOWN_DASHBOARD_WIDGETS,
  moveRow,
  parseOptionalNumber,
  parseTemplateFile,
  previewGroups,
  rowsToTerminology,
  rowsToUnits,
  rowsToWidgets,
  suggestDuplicateKey,
  tabOfIssuePath,
  terminologyToRows,
  toggleKey,
  unitsToRows,
  widgetsToRows,
  type PlanLike,
} from "@/lib/templates/template-editor";

const label = (en: string, fr = en) => ({ en, fr });

const plan: PlanLike = {
  alreadyApplied: false,
  customFields: [
    { entity: "project", key: "permit", type: "text", action: "create", reason: "new", existingType: null, definition: { label: label("Permit", "Permis") } },
    { entity: "project", key: "access", type: "text", action: "skip-existing", reason: "exists", existingType: "text", definition: { label: label("Access") } },
    { entity: "project", key: "system", type: "list", action: "conflict", reason: "typeMismatch", existingType: "text", definition: { label: label("System") } },
  ],
  workflows: [
    { entity: "project", name: label("Site flow"), action: "create", reason: "new" },
    { entity: "quote", name: label("Quote flow"), action: "skip-existing", reason: "activeWorkflow" },
  ],
  terminology: [
    { key: "project", action: "create", label: label("Job site", "Chantier") },
    { key: "client", action: "skip-existing", label: label("Client") },
  ],
  productUnits: [
    { code: "m2", action: "create", label: label("m²") },
    { code: "h", action: "skip-existing", label: label("h") },
  ],
  dashboardWidgets: { action: "create", widgets: [{ key: "construction.kpis", order: 0 }, { key: "construction.alerts", order: 1 }] },
  modules: { suggested: ["construction"] },
  defaults: [
    { field: "paymentTermsDays", action: "create", value: 30 },
    { field: "defaultVatRate", action: "skip-existing", value: 17 },
  ],
};

describe("previewGroups", () => {
  it("splits every plan section into create / skip / conflict lines", () => {
    const groups = previewGroups(plan);
    expect(groups.create.map((line) => line.id)).toEqual(["cf:project.permit", "wf:project.Site flow", "term:project", "unit:m2", "widgets", "default:paymentTermsDays"]);
    expect(groups.skip.map((line) => [line.id, line.reason])).toEqual([
      ["cf:project.access", "exists"],
      ["wf:quote.Quote flow", "activeWorkflow"],
      ["term:client", "exists"],
      ["unit:h", "exists"],
      ["default:defaultVatRate", "exists"],
    ]);
    expect(groups.conflict).toEqual([
      { id: "cf:project.system", kind: "customField", code: "project.system", label: label("System"), reason: "typeMismatch", existingType: "text", type: "list" },
    ]);
    expect(groups.create[0]).toMatchObject({ reason: null, label: label("Permit", "Permis"), type: "text" });
    expect(groups.create[4]).toMatchObject({ code: "construction.kpis, construction.alerts", label: null });
    expect(groups.create[5]).toMatchObject({ value: 30 });
    expect(groups.suggestedModules).toEqual(["construction"]);
  });

  it("skipped widgets are listed as skip; no widgets → no line", () => {
    expect(previewGroups({ ...plan, dashboardWidgets: { action: "skip-existing", widgets: [{ key: "a", order: 0 }] } }).skip.some((line) => line.id === "widgets")).toBe(true);
    const none = previewGroups({ ...plan, dashboardWidgets: { action: "create", widgets: [] } });
    expect([...none.create, ...none.skip].some((line) => line.id === "widgets")).toBe(false);
  });
});

describe("canApplyPreview", () => {
  it("needs something to create and a version not applied yet", () => {
    expect(canApplyPreview({ alreadyApplied: false }, { create: [{ id: "a", kind: "term", code: "a", label: null, reason: null }] })).toBe(true);
    expect(canApplyPreview({ alreadyApplied: false }, { create: [] })).toBe(false);
    expect(canApplyPreview({ alreadyApplied: true }, { create: [{ id: "a", kind: "term", code: "a", label: null, reason: null }] })).toBe(false);
  });
});

describe("terminology rows", () => {
  it("lists every default key and plural, then other keys alphabetically", () => {
    expect(EDITOR_TERM_KEYS.slice(0, 4)).toEqual(["project", "projects", "task", "tasks"]);
    const rows = terminologyToRows({ zone: label("Zone"), alpha: { en: "A", fr: null }, project: label("Job site", "Chantier") });
    expect(rows[0]).toEqual({ key: "project", en: "Job site", fr: "Chantier" });
    expect(rows[1]).toEqual({ key: "projects", en: "", fr: "" });
    expect(rows.slice(EDITOR_TERM_KEYS.length)).toEqual([
      { key: "alpha", en: "A", fr: "" },
      { key: "zone", en: "Zone", fr: "Zone" },
    ]);
    expect(terminologyToRows(null)).toHaveLength(EDITOR_TERM_KEYS.length);
  });

  it("rows → map drops keyless and fully blank rows, trims, keeps half-filled rows for the schema", () => {
    expect(
      rowsToTerminology([
        { key: " project ", en: " Job site ", fr: "Chantier" },
        { key: "", en: "x", fr: "y" },
        { key: "task", en: " ", fr: "" },
        { key: "client", en: "Customer", fr: "" },
      ])
    ).toEqual({ project: label("Job site", "Chantier"), client: { en: "Customer", fr: "" } });
  });
});

describe("unit rows", () => {
  it("round-trips and drops blank rows", () => {
    expect(unitsToRows([{ code: "m2", label: { en: "m²", fr: null } }])).toEqual([{ code: "m2", en: "m²", fr: "" }]);
    expect(unitsToRows(undefined)).toEqual([]);
    expect(unitsToRows([{ code: "h", label: { en: null, fr: "h" } }])).toEqual([{ code: "h", en: "", fr: "h" }]);
    expect(rowsToUnits([{ code: " m2 ", en: " m² ", fr: "m²" }, { code: "", en: "", fr: " " }, { code: "", en: "x", fr: "" }])).toEqual([
      { code: "m2", label: label("m²") },
      { code: "", label: { en: "x", fr: "" } },
    ]);
  });
});

describe("widget rows", () => {
  it("template widgets first in order, then the unused known widgets", () => {
    const rows = widgetsToRows([{ key: "custom.one", order: 5 }, { key: "construction.alerts", order: 1 }]);
    expect(rows.slice(0, 2)).toEqual([
      { key: "construction.alerts", enabled: true },
      { key: "custom.one", enabled: true },
    ]);
    expect(rows).toHaveLength(2 + KNOWN_DASHBOARD_WIDGETS.length - 1);
    expect(rows.slice(2).every((row) => !row.enabled)).toBe(true);
    expect(widgetsToRows(null)).toHaveLength(KNOWN_DASHBOARD_WIDGETS.length);
  });

  it("rows → enabled widgets renumbered", () => {
    expect(rowsToWidgets([{ key: "b", enabled: true }, { key: "x", enabled: false }, { key: "a", enabled: true }])).toEqual([
      { key: "b", order: 0 },
      { key: "a", order: 1 },
    ]);
  });
});

describe("moveRow", () => {
  it("moves, ignores out-of-range and no-op moves", () => {
    expect(moveRow(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveRow(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveRow(["a", "b"], 1, 1)).toEqual(["a", "b"]);
    expect(moveRow(["a", "b"], -1, 0)).toEqual(["a", "b"]);
    expect(moveRow(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(moveRow(["a", "b"], 2, 0)).toEqual(["a", "b"]);
    expect(moveRow(["a", "b"], 0, 2)).toEqual(["a", "b"]);
  });
});

describe("toggleKey", () => {
  it("adds once and removes", () => {
    expect(toggleKey(["a"], "b", true)).toEqual(["a", "b"]);
    expect(toggleKey(["a", "b"], "a", true)).toEqual(["b", "a"]);
    expect(toggleKey(["a", "b"], "a", false)).toEqual(["b"]);
  });
});

describe("suggestDuplicateKey", () => {
  it("_copy, then _copy_2…, truncated to 40 characters", () => {
    expect(suggestDuplicateKey("construction", [])).toBe("construction_copy");
    expect(suggestDuplicateKey("construction", ["construction_copy"])).toBe("construction_copy_2");
    expect(suggestDuplicateKey("construction", ["construction_copy", "construction_copy_2"])).toBe("construction_copy_3");
    const long = "a".repeat(40);
    expect(suggestDuplicateKey(long, [])).toHaveLength(40);
    const first = suggestDuplicateKey(long, []);
    const second = suggestDuplicateKey(long, [first]);
    expect(second).toHaveLength(40);
    expect(second.endsWith("_2")).toBe(true);
  });

  it("falls back to the base key when every suffix is taken", () => {
    const taken = ["k_copy", ...Array.from({ length: 998 }, (_, index) => `k_copy_${index + 2}`)];
    expect(suggestDuplicateKey("k", taken)).toBe("k_copy");
  });
});

describe("parseTemplateFile", () => {
  it("returns the object and its key", () => {
    expect(parseTemplateFile('{"key":"retail","name":{"en":"R","fr":"R"}}')).toEqual({ ok: true, template: { key: "retail", name: { en: "R", fr: "R" } }, key: "retail" });
    expect(parseTemplateFile('{"name":"x"}')).toEqual({ ok: true, template: { name: "x" }, key: null });
  });
  it("rejects invalid JSON and non-objects", () => {
    expect(parseTemplateFile("{nope")).toEqual({ ok: false, error: "invalidJson" });
    expect(parseTemplateFile("[1]")).toEqual({ ok: false, error: "notAnObject" });
    expect(parseTemplateFile("null")).toEqual({ ok: false, error: "notAnObject" });
    expect(parseTemplateFile("3")).toEqual({ ok: false, error: "notAnObject" });
  });
});

describe("tabOfIssuePath", () => {
  it("maps paths (string or array) to editor tabs", () => {
    expect(tabOfIssuePath("terminology.project.en")).toBe("terminology");
    expect(tabOfIssuePath(["customFields", 0, "key"])).toBe("customFields");
    expect(tabOfIssuePath("workflows.1")).toBe("workflows");
    expect(tabOfIssuePath("productUnits.0.code")).toBe("units");
    expect(tabOfIssuePath(["dashboardWidgets"])).toBe("widgets");
    expect(tabOfIssuePath("moduleKeys.2")).toBe("modules");
    expect(tabOfIssuePath("name.en")).toBe("general");
    expect(tabOfIssuePath([])).toBe("general");
  });
});

describe("fillPlaceholders", () => {
  it("fills known placeholders and leaves unknown ones", () => {
    expect(fillPlaceholders("{count} steps of {name}", { count: 4, name: "Flow" })).toBe("4 steps of Flow");
    expect(fillPlaceholders("{missing} {toString}", {})).toBe("{missing} {toString}");
    expect(fillPlaceholders("no placeholder", { a: 1 })).toBe("no placeholder");
  });
});

describe("editor draft", () => {
  const record = {
    name: label("Construction", "Construction"),
    description: { en: "Builders", fr: null },
    icon: "HardHat",
    sortOrder: 10,
    suggestedPlanKey: "business",
    moduleKeys: ["construction"],
    terminology: { project: label("Job site", "Chantier") },
    customFields: [{ entity: "project", key: "permit", type: "text", label: label("Permit") }],
    workflows: [{ entity: "project", name: label("Flow"), steps: [] }],
    productUnits: [{ code: "m2", label: label("m²") }],
    dashboardWidgets: [{ key: "construction.kpis", order: 0 }],
    defaults: { paymentTermsDays: 30, defaultVatRate: 17, legalMentions: { en: "Legal", fr: null } },
  };

  it("round-trips a full template", () => {
    const draft = draftFromTemplate(record);
    expect(draft.sortOrder).toBe("10");
    expect(draft.paymentTermsDays).toBe("30");
    expect(draft.description).toEqual({ en: "Builders", fr: "" });
    expect(draftToUpdate(draft)).toEqual({
      name: label("Construction"),
      description: { en: "Builders", fr: "" },
      icon: "HardHat",
      sortOrder: 10,
      suggestedPlanKey: "business",
      moduleKeys: ["construction"],
      terminology: { project: label("Job site", "Chantier") },
      customFields: record.customFields,
      workflows: record.workflows,
      productUnits: [{ code: "m2", label: label("m²") }],
      dashboardWidgets: [{ key: "construction.kpis", order: 0 }],
      defaults: { paymentTermsDays: 30, defaultVatRate: 17, legalMentions: { en: "Legal", fr: "" } },
    });
  });

  it("fills empty values for a minimal template and maps them back to defaults", () => {
    const draft = draftFromTemplate({ name: label("X") });
    expect(draft).toMatchObject({ icon: "", sortOrder: "", suggestedPlanKey: null, paymentTermsDays: "", defaultVatRate: "", legalMentions: { en: "", fr: "" }, customFields: [], workflows: [], units: [], moduleKeys: [] });
    expect(draftFromTemplate({ name: label("X"), defaults: null }).legalMentions).toEqual({ en: "", fr: "" });
    const update = draftToUpdate(draft);
    expect(update.icon).toBe("Briefcase");
    expect(update.sortOrder).toBe(0);
    expect(update.defaults).toEqual({ paymentTermsDays: null, defaultVatRate: null, legalMentions: null });
    expect(update.description).toEqual({ en: "", fr: "" });
  });

  it("keeps a French-only legal mention", () => {
    const draft = { ...draftFromTemplate({ name: label("X") }), legalMentions: { en: " ", fr: "Mentions" } };
    expect(draftToUpdate(draft).defaults.legalMentions).toEqual({ en: "", fr: "Mentions" });
  });
});

describe("parseOptionalNumber", () => {
  it("empty → null, comma or dot decimals, garbage → NaN", () => {
    expect(parseOptionalNumber("  ")).toBeNull();
    expect(parseOptionalNumber("17,5")).toBe(17.5);
    expect(parseOptionalNumber("30")).toBe(30);
    expect(parseOptionalNumber("-2")).toBe(-2);
    expect(parseOptionalNumber("1e3")).toBeNaN();
    expect(parseOptionalNumber("abc")).toBeNaN();
  });
});
