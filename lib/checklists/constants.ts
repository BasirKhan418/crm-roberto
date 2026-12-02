/**
 * M05/B3: preparation checklist constants and pure helpers (client-safe, unit tested).
 */
export const CHECKLIST_CATEGORIES = ["materials", "tools", "machinery", "safety", "documents", "instructions", "other"] as const;
export type ChecklistCategory = (typeof CHECKLIST_CATEGORIES)[number];

export const CHECKLIST_ITEM_SOURCES = ["template", "material_requirement", "manual"] as const;
export type ChecklistItemSource = (typeof CHECKLIST_ITEM_SOURCES)[number];

export const CHECKLIST_STATUSES = ["open", "completed"] as const;
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number];

export const CHECKLIST_TEMPLATE_NAME_MAX = 120;
export const CHECKLIST_LABEL_MAX = 300;
export const CHECKLIST_NOTE_MAX = 500;
export const CHECKLIST_TEMPLATE_ITEMS_MAX = 100;

type Labels = { en: string; fr: string };

/** M05 §B3.1: the default "Site preparation" template, one entry per item (category, EN/FR label). */
export const DEFAULT_TEMPLATE_NAME: Labels = { en: "Site preparation", fr: "Préparation chantier" };
export const DEFAULT_TEMPLATE_ITEMS: ReadonlyArray<{ key: string; category: ChecklistCategory; label: Labels }> = [
  { key: "materials-loaded", category: "materials", label: { en: "Materials loaded per list", fr: "Matériaux chargés selon la liste" } },
  { key: "hand-tools", category: "tools", label: { en: "Hand tools", fr: "Outillage à main" } },
  { key: "power-tools", category: "tools", label: { en: "Power tools charged", fr: "Outils électroportatifs chargés" } },
  { key: "machine-checked", category: "machinery", label: { en: "Machine checked/fuelled", fr: "Machine vérifiée / plein fait" } },
  { key: "helmets", category: "safety", label: { en: "Helmets", fr: "Casques" } },
  { key: "gloves", category: "safety", label: { en: "Gloves", fr: "Gants" } },
  { key: "harness", category: "safety", label: { en: "Harness", fr: "Harnais" } },
  { key: "first-aid", category: "safety", label: { en: "First-aid kit", fr: "Trousse de secours" } },
  { key: "signage", category: "safety", label: { en: "Signage", fr: "Signalisation" } },
  { key: "plans", category: "documents", label: { en: "Plans", fr: "Plans" } },
  { key: "safety-plan", category: "documents", label: { en: "Safety plan (PPSPS)", fr: "Plan de sécurité (PPSPS)" } },
  { key: "work-instructions", category: "documents", label: { en: "Work instructions", fr: "Instructions de travail" } },
  { key: "briefing", category: "instructions", label: { en: "Briefing done", fr: "Briefing effectué" } },
];

export type ChecklistTemplateItemDraft = { itemId: string; category: ChecklistCategory; label: string; required: boolean };

/** The default template's name and items in one language (item ids are stable: "default-<key>"). */
export function defaultTemplate(locale: "en" | "fr"): { name: string; items: ChecklistTemplateItemDraft[] } {
  return {
    name: DEFAULT_TEMPLATE_NAME[locale],
    items: DEFAULT_TEMPLATE_ITEMS.map((item) => ({ itemId: `default-${item.key}`, category: item.category, label: item.label[locale], required: true })),
  };
}

export type ChecklistItemState = { itemId: string; label: string; required: boolean; confirmed: boolean };

/** Required items not confirmed yet (completion guard). */
export function missingRequiredItems<T extends ChecklistItemState>(items: readonly T[]): T[] {
  return items.filter((item) => item.required && !item.confirmed);
}

/** "5/12 confirmed" counts. */
export function checklistProgress(items: readonly Pick<ChecklistItemState, "confirmed" | "required">[]): { confirmed: number; total: number; requiredMissing: number } {
  return {
    confirmed: items.filter((item) => item.confirmed).length,
    total: items.length,
    requiredMissing: items.filter((item) => item.required && !item.confirmed).length,
  };
}
