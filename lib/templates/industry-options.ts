/**
 * M09/F6: workspace setup "Your business" step helpers (pure, client-safe).
 *
 * - parsePublicTemplates(json): GET /api/public/templates → the options (key, localized name / description, icon);
 *   malformed rows are dropped, keys must match the workspace-setup schema (validators/auth.schema.ts industryKey).
 * - INDUSTRY_SKIP: the "Other / skip" radio value; industryKeyForSubmit() turns it into null (no template applied).
 * - industryIconName(): the seeded lucide icon names (scripts/seed-industry-templates.ts); anything else → Briefcase.
 * - nextRadioIndex(): arrow-key movement of the radio-card grid (wraps, like a native radio group).
 */
export type IndustryOption = {
  key: string;
  name: { en: string; fr: string };
  description: { en: string; fr: string };
  icon: IndustryIconName;
};

export const INDUSTRY_SKIP = "__skip__";
export const INDUSTRY_KEY_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

export const INDUSTRY_ICON_NAMES = ["HardHat", "Store", "Palette", "Monitor", "Sparkles", "Briefcase", "Zap", "Wrench", "PaintRoller", "Car", "Hammer", "Trees"] as const;
export type IndustryIconName = (typeof INDUSTRY_ICON_NAMES)[number];

export function industryIconName(icon: unknown): IndustryIconName {
  return (INDUSTRY_ICON_NAMES as ReadonlyArray<string>).includes(String(icon)) ? (icon as IndustryIconName) : "Briefcase";
}

function localized(value: unknown): { en: string; fr: string } {
  const source = value && typeof value === "object" ? (value as { en?: unknown; fr?: unknown }) : {};
  const en = typeof source.en === "string" ? source.en.trim() : "";
  const fr = typeof source.fr === "string" ? source.fr.trim() : "";
  return { en: en || fr, fr: fr || en };
}

export function parsePublicTemplates(payload: unknown): IndustryOption[] {
  const items = payload && typeof payload === "object" ? (payload as { items?: unknown }).items : null;
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const options: IndustryOption[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const row = item as { key?: unknown; name?: unknown; description?: unknown; icon?: unknown };
    if (typeof row.key !== "string" || !INDUSTRY_KEY_PATTERN.test(row.key) || seen.has(row.key)) continue;
    const name = localized(row.name);
    if (!name.en) continue;
    seen.add(row.key);
    options.push({ key: row.key, name, description: localized(row.description), icon: industryIconName(row.icon) });
  }
  return options;
}

/** The workspace-setup body value: a template key, or null for "Other / skip" / nothing chosen. */
export function industryKeyForSubmit(selection: string | null | undefined): string | null {
  if (!selection || selection === INDUSTRY_SKIP) return null;
  return INDUSTRY_KEY_PATTERN.test(selection) ? selection : null;
}

/**
 * Arrow-key movement in the radio-card grid: Right/Down → next, Left/Up → previous (wrapping), Home / End → first /
 * last. Returns null for any other key (the caller lets the event through).
 */
export function nextRadioIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  const from = current < 0 || current >= count ? 0 : current;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return (from + 1) % count;
    case "ArrowLeft":
    case "ArrowUp":
      return (from - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
