/**
 * Client report 27 Dec 2026 UX-19: other ways of writing the same standard unit, read the same way on every screen and
 * every PDF (« T » / « tonnes » = tonne, « KG » = kg). « u », « ens »… stay as the tender wrote them.
 */
const SAME_UNIT: Readonly<Record<string, string>> = {
  "m^2": "m²",
  "m^3": "m³",
  ml: "ml",
  "m.l": "ml",
  "m.l.": "ml",
  mlin: "ml",
  kg: "kg",
  kgs: "kg",
  t: "tonne",
  tonne: "tonne",
  tonnes: "tonne",
  pièces: "pièce",
  heures: "heure",
  jours: "jour",
  forfaits: "forfait",
};

/**
 * Client report 24 Dec 2026 P3-29: a unit as it is SHOWN: « m2 » / « M3 » read « m² » / « m³ » everywhere, whatever was
 * typed or imported (the stored text does not change). Client-safe, no dependency.
 */
export function unitText(unit: string | null | undefined): string {
  const text = (unit ?? "").trim();
  const same = SAME_UNIT[text.toLowerCase()];
  if (same) return same;
  return text.replace(/^m\s?([23])(?=$|[.\s/x×*])/iu, (_match, power: string) => (power === "2" ? "m²" : "m³"));
}
