/**
 * Client report 24 Dec 2026 P3-29: a unit as it is SHOWN: « m2 » / « M3 » read « m² » / « m³ » everywhere, whatever was
 * typed or imported (the stored text does not change). Client-safe, no dependency.
 */
export function unitText(unit: string | null | undefined): string {
  return (unit ?? "").trim().replace(/^m\s?([23])(?=$|[.\s/x×*])/iu, (_match, power: string) => (power === "2" ? "m²" : "m³"));
}
