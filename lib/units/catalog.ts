/**
 * Test report v3 (I6, I15, I23): ONE list of units offered by every unit field (quote lines, tender review,
 * materials). The field stays free text (a company may write its own unit); the list only suggests. The label is
 * what gets stored and printed. Codes match lib/tenders/units.ts. Pure and client-safe.
 */
import type { UnitCode } from "@/lib/tenders/units";

export type UnitOption = { code: UnitCode; fr: string; en: string };

export const UNIT_OPTIONS: readonly UnitOption[] = [
  { code: "fft", fr: "forfait", en: "lump sum" },
  { code: "u", fr: "pièce", en: "piece" },
  { code: "m2", fr: "m²", en: "m²" },
  { code: "m3", fr: "m³", en: "m³" },
  { code: "ml", fr: "ml", en: "lin. m" },
  { code: "m", fr: "m", en: "m" },
  { code: "kg", fr: "kg", en: "kg" },
  { code: "t", fr: "t", en: "t" },
  { code: "l", fr: "l", en: "l" },
  { code: "h", fr: "heure", en: "hour" },
  { code: "j", fr: "jour", en: "day" },
  { code: "ens", fr: "ensemble", en: "set" },
  { code: "voy", fr: "camion", en: "truckload" },
  { code: "sac", fr: "sac", en: "bag" },
  { code: "rlx", fr: "rouleau", en: "roll" },
];

/**
 * Garage QA report 18 Dec 2026 (G9): the units of a garage (parts, labour hours, packages, fluids); the building
 * units (m², m³, truckload, bag, roll…) are not offered. The field stays free text.
 */
export const GARAGE_UNIT_OPTIONS: readonly UnitOption[] = [
  { code: "u", fr: "pièce", en: "piece" },
  { code: "h", fr: "heure", en: "hour" },
  { code: "fft", fr: "forfait", en: "lump sum" },
  { code: "l", fr: "litre", en: "litre" },
  { code: "kg", fr: "kg", en: "kg" },
  { code: "ens", fr: "jeu", en: "set" },
  { code: "m", fr: "m", en: "m" },
];

export function unitLabels(locale: "en" | "fr", trade: "building" | "garage" = "building"): string[] {
  return (trade === "garage" ? GARAGE_UNIT_OPTIONS : UNIT_OPTIONS).map((option) => option[locale]);
}

/** True when the text looks like a quantity typed in the unit field ("30", "12,5"): v3 I6. */
export function looksLikeQuantity(text: string | null | undefined): boolean {
  return typeof text === "string" && /^\s*\d+(?:[.,]\d+)?\s*$/.test(text);
}
