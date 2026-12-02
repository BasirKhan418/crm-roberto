import { describe, expect, it } from "vitest";

import { checklistProgress, DEFAULT_TEMPLATE_ITEMS, defaultTemplate, missingRequiredItems } from "@/lib/checklists/constants";
import { checklistTemplateSchema, updateChecklistItemSchema } from "@/validators/checklist.schema";

describe("default template", () => {
  it.each([
    ["en", "Site preparation", ["Materials loaded per list", "Hand tools", "Power tools charged", "Machine checked/fuelled", "Helmets", "Gloves", "Harness", "First-aid kit", "Signage", "Plans", "Safety plan (PPSPS)", "Work instructions", "Briefing done"]],
    ["fr", "Préparation chantier", ["Matériaux chargés selon la liste", "Outillage à main", "Outils électroportatifs chargés", "Machine vérifiée / plein fait", "Casques", "Gants", "Harnais", "Trousse de secours", "Signalisation", "Plans", "Plan de sécurité (PPSPS)", "Instructions de travail", "Briefing effectué"]],
  ] as const)("%s labels", (locale, name, labels) => {
    const template = defaultTemplate(locale);
    expect(template.name).toBe(name);
    expect(template.items.map((item) => item.label)).toEqual(labels);
    expect(template.items.every((item) => item.required)).toBe(true);
  });

  it("has stable item ids, identical in both languages, and the categories of M05 §B3", () => {
    expect(defaultTemplate("en").items.map((item) => item.itemId)).toEqual(defaultTemplate("fr").items.map((item) => item.itemId));
    expect(new Set(defaultTemplate("en").items.map((item) => item.itemId)).size).toBe(DEFAULT_TEMPLATE_ITEMS.length);
    expect(defaultTemplate("en").items.map((item) => item.category)).toEqual(["materials", "tools", "tools", "machinery", "safety", "safety", "safety", "safety", "safety", "documents", "documents", "documents", "instructions"]);
  });
});

describe("completion helpers", () => {
  const items = [
    { itemId: "a", label: "A", required: true, confirmed: true },
    { itemId: "b", label: "B", required: true, confirmed: false },
    { itemId: "c", label: "C", required: false, confirmed: false },
  ];
  it("lists the required items not confirmed", () => {
    expect(missingRequiredItems(items).map((item) => item.itemId)).toEqual(["b"]);
    expect(missingRequiredItems([])).toEqual([]);
  });
  it("counts confirmed / total / required missing", () => {
    expect(checklistProgress(items)).toEqual({ confirmed: 1, total: 3, requiredMissing: 1 });
  });
});

describe("validators", () => {
  it("strips confirmedBy / confirmedAt from an item update and needs at least one field", () => {
    expect(updateChecklistItemSchema.parse({ confirmed: true, confirmedBy: "x", confirmedAt: "y" })).toEqual({ confirmed: true });
    expect(updateChecklistItemSchema.safeParse({}).success).toBe(false);
    expect(updateChecklistItemSchema.safeParse({ note: "x".repeat(501) }).success).toBe(false);
    expect(updateChecklistItemSchema.safeParse({ photo: { storageKey: "k", fileName: "a.gif", mimeType: "image/gif" } }).success).toBe(false);
  });
  it("needs a template name and 1–100 labelled items with a known category", () => {
    expect(checklistTemplateSchema.safeParse({ name: "", items: [{ category: "tools", label: "x" }] }).success).toBe(false);
    expect(checklistTemplateSchema.safeParse({ name: "T", items: [] }).success).toBe(false);
    expect(checklistTemplateSchema.safeParse({ name: "T", items: [{ category: "food", label: "x" }] }).success).toBe(false);
    expect(checklistTemplateSchema.safeParse({ name: "T", items: Array.from({ length: 101 }, () => ({ category: "tools", label: "x" })) }).success).toBe(false);
    expect(checklistTemplateSchema.safeParse({ name: "T", items: [{ category: "tools", label: "x" }] }).success).toBe(true);
  });
});
