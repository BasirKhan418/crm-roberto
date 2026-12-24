/**
 * Client spec 21 Dec 2026 §5.2 (pure, client-safe): stock is counted in the base unit (tube, m², pièce…); a pack
 * (palette, rouleau, seau…) holds `contentQty` base units.
 *  - « 3 palettes » received with 24 per palette → 72 tubes (packsToBase).
 *  - Display « 50 tubes · 2 palettes + 2 tubes » (formatPackBreakdown); 22 tubes → « 22 tubes · 0 palette + 22 tubes ».
 *  - Quote → purchase: packs to order = ceil(quote quantity × (1 + wastage %) / pack content); 250 m² + 10 % in rolls
 *    of 10 m² → 28 rolls (280 m²) (purchaseQuantity).
 *  - Under the minimum: suggested quantity brings the stock back to the minimum, rounded up to whole packs
 *    (suggestedRefill).
 */

import { unitText } from "@/lib/units/display";

export type Packaging = { label: string; contentQty: number } | null | undefined;

const EPSILON = 1e-9;

/** Quantities keep at most 3 decimals (same rule as the stock ledger). */
export function roundQty3(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

export function hasPack(packaging: Packaging): packaging is { label: string; contentQty: number } {
  return Boolean(packaging && packaging.label && packaging.contentQty > 0);
}

/** « 3 palettes » → base units. */
export function packsToBase(packs: number, packaging: Packaging): number {
  if (!hasPack(packaging)) return roundQty3(packs);
  return roundQty3(packs * packaging.contentQty);
}

/** Whole packs and the rest (both ≥ 0) of a base quantity; negative stock shows 0 packs and the negative rest. */
export function splitPacks(quantity: number, packaging: Packaging): { packs: number; rest: number } | null {
  if (!hasPack(packaging)) return null;
  if (quantity <= 0) return { packs: 0, rest: roundQty3(quantity) };
  const packs = Math.floor(quantity / packaging.contentQty + EPSILON);
  return { packs, rest: roundQty3(quantity - packs * packaging.contentQty) };
}

/** Rounds up to whole packs (base units). Without a pack, the quantity itself. */
export function roundUpToPacks(quantity: number, packaging: Packaging): number {
  if (!hasPack(packaging) || quantity <= 0) return roundQty3(Math.max(0, quantity));
  return roundQty3(Math.ceil(quantity / packaging.contentQty - EPSILON) * packaging.contentQty);
}

/** §5.2 conversion: what to order for a quote quantity (wastage included), in packs and in base units. */
export function purchaseQuantity(quoteQuantity: number, wastagePercent: number | null | undefined, packaging: Packaging): { packs: number | null; baseQty: number } {
  const needed = quoteQuantity * (1 + Math.max(0, wastagePercent ?? 0) / 100);
  if (!hasPack(packaging)) return { packs: null, baseQty: roundQty3(needed) };
  const packs = Math.ceil(roundQty3(needed) / packaging.contentQty - EPSILON);
  return { packs, baseQty: roundQty3(packs * packaging.contentQty) };
}

/** Quantity to order when the available stock is under the minimum: back to the minimum, in whole packs. */
export function suggestedRefill(material: { available: number; reorderLevel: number; packaging?: Packaging }): number {
  const missing = material.reorderLevel - material.available;
  if (!(material.reorderLevel > 0) || missing <= 0) return hasPack(material.packaging) ? material.packaging.contentQty : 0;
  return roundUpToPacks(missing, material.packaging);
}

/** « tube » → « tubes » from 2 in French (from 0 in English); symbols and abbreviations (m², ml, kg, ft) never change. */
export function pluralUnit(word: string, count: number, locale: "en" | "fr"): string {
  const trimmed = unitText(word);
  // French: 0 and 1 stay singular; English: only 1. Symbols and abbreviations (m², ml, kg, u., ft) never change.
  const many = locale === "fr" ? Math.abs(count) >= 2 : Math.abs(count) !== 1;
  if (!many || !/^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'-]*[A-Za-zÀ-ÿ]$/.test(trimmed) || trimmed.length < 3) return trimmed;
  if (/[sxz]$/i.test(trimmed)) return trimmed;
  if (locale === "fr" && /(eau|au|eu)$/i.test(trimmed)) return `${trimmed}x`;
  return `${trimmed}s`;
}

function numberText(value: number, locale: "en" | "fr"): string {
  const rounded = roundQty3(value);
  return locale === "fr" ? String(rounded).replace(".", ",") : String(rounded);
}

/** « 22 tubes » — the quantity with its unit, the unit in the plural when it is a word. */
export function quantityWithUnit(quantity: number, unit: string | null | undefined, locale: "en" | "fr"): string {
  const label = (unit ?? "").trim();
  return label ? `${numberText(quantity, locale)} ${pluralUnit(label, quantity, locale)}` : numberText(quantity, locale);
}

/** « 3 palettes » */
export function packsText(packs: number, packaging: Packaging, locale: "en" | "fr"): string {
  if (!hasPack(packaging)) return numberText(packs, locale);
  return `${numberText(packs, locale)} ${pluralUnit(packaging.label, packs, locale)}`;
}

/** « 50 tubes · 2 palettes + 2 tubes »; without a pack only « 50 tubes ». */
export function formatPackBreakdown(quantity: number, unit: string | null | undefined, packaging: Packaging, locale: "en" | "fr"): string {
  const base = quantityWithUnit(quantity, unit, locale);
  const split = splitPacks(quantity, packaging);
  if (!split || !hasPack(packaging)) return base;
  return `${base} · ${packsText(split.packs, packaging, locale)} + ${quantityWithUnit(split.rest, unit, locale)}`;
}
