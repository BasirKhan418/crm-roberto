/**
 * Test report v3 I6: category suggestions of the material form. The categories the company already uses come first
 * (most used first), then common building-trade ones it has not used yet. The field stays free text. Pure.
 */
const COMMON_CATEGORIES: Record<"en" | "fr", readonly string[]> = {
  fr: ["Étanchéité", "Isolation", "Couverture", "Gros œuvre", "Maçonnerie", "Bois", "Quincaillerie", "Fixations", "Consommables", "Outillage", "Location"],
  en: ["Waterproofing", "Insulation", "Roofing", "Structural work", "Masonry", "Timber", "Hardware", "Fixings", "Consumables", "Tools", "Hire"],
};

export function materialCategoryOptions(locale: "en" | "fr", used: ReadonlyArray<string | null | undefined>): string[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const raw of used) {
    const label = typeof raw === "string" ? raw.trim() : "";
    if (!label) continue;
    const key = label.toLocaleLowerCase(locale);
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { label, count: 1 });
  }
  const known = [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, locale)).map((entry) => entry.label);
  const common = COMMON_CATEGORIES[locale].filter((label) => !counts.has(label.toLocaleLowerCase(locale)));
  return [...known, ...common];
}
