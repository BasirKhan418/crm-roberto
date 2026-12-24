/**
 * M06/F1–F2: pure, client-safe helpers of the materials and purchase-order screens: decimal inputs typed the French or
 * the English way ("12,5" and "12.5"), quantity formatting, requirement progress and stock badges.
 * Quantities carry at most 3 decimals (roundQty), money at most 2 (euros).
 */
import { unitText } from "@/lib/units/display";
import { pluralUnit } from "@/lib/materials/packs";
import { roundQty } from "@/lib/money";
import { parseDecimalInput } from "@/lib/tenders/review-editor";
import { looksLikeQuantity } from "@/lib/units/catalog";

export type UiLocale = "en" | "fr";

const intlLocale = (locale: UiLocale) => (locale === "fr" ? "fr-FR" : "en-GB");

/** "12,5" / "12.5" / "1 234,5" → 12.5; "" → null; anything else (letters, a 4th decimal, a sign) → undefined. */
export function parseQuantityText(text: string): number | null | undefined {
  return parseDecimalInput(text, 3);
}

/** Like parseQuantityText with an optional leading "+" / "-" (stock adjustments). "-0" → undefined (never 0). */
export function parseSignedQuantityText(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const sign = trimmed[0] === "-" ? -1 : 1;
  const body = trimmed[0] === "-" || trimmed[0] === "+" ? trimmed.slice(1) : trimmed;
  const value = parseDecimalInput(body, 3);
  if (value === null || value === undefined || value === 0) return undefined;
  return sign * value;
}

/** Euros with at most 2 decimals ("12,50" → 12.5); "" → null; invalid → undefined. */
export function parseEuroText(text: string): number | null | undefined {
  return parseDecimalInput(text, 2);
}

/** VAT rate 0–100 with at most 2 decimals; "" → null; invalid or above 100 → undefined. */
export function parseVatText(text: string): number | null | undefined {
  const value = parseDecimalInput(text, 2);
  return value === null || value === undefined ? value : value > 100 ? undefined : value;
}

/** A number back into an input value in the user's decimal style ("12,5" in French). */
export function toDecimalText(value: number | null | undefined, locale: UiLocale): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  const text = String(value);
  return locale === "fr" ? text.replace(".", ",") : text;
}

/** A price in a field: always two decimals, « 18,50 » (client report 24 Dec 2026 P3-07). */
export function toPriceText(value: number | null | undefined, locale: UiLocale): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  const text = value.toFixed(2);
  return locale === "fr" ? text.replace(".", ",") : text;
}

/** What was typed in a price field, once it is left: « 8.9 » → « 8,90 ». Anything that is not a price is left as typed. */
export function normalizedPriceText(text: string, locale: UiLocale): string {
  const compact = text.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  return /^\d+(\.\d{0,2})?$/.test(compact) ? toPriceText(Number(compact), locale) : text;
}

/** "1 234,5" / "1,234.5": at most 3 decimals, no trailing zeros. */
export function formatQuantity(locale: UiLocale, value: number | null | undefined): string {
  const number = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 3 }).format(number);
}

/**
 * The unit of a material as shown next to a quantity: "" when the stored unit is really a quantity typed in the unit
 * field ("30", older materials, test report v3 I6), so a chip never reads « Nécessaire 30 30 » (client report 16 Dec 2026).
 */
export function displayUnit(unit: string | null | undefined): string {
  if (typeof unit !== "string" || looksLikeQuantity(unit)) return "";
  return unitText(unit);
}

/** "12,5 m²": quantity and unit. */
export function formatQuantityWithUnit(locale: UiLocale, value: number | null | undefined, unit: string | null | undefined): string {
  const quantity = formatQuantity(locale, value);
  // « 48 tubes », not « 48 tube » (client spec 21 Dec 2026 re-test); m², ml, kg… never change.
  return unit ? `${quantity} ${pluralUnit(unit, Number(value) || 0, locale)}` : quantity;
}

/** Remaining quantity of a purchase-order line (never negative; an over-delivery leaves 0). */
export function remainingLineQty(line: { quantity: number; receivedQty: number }): number {
  return Math.max(0, roundQty(line.quantity - line.receivedQty));
}

/** Low stock as the API defines it: a reorder level is set and the available stock is below it. */
export function isLowStock(material: { available: number; reorderLevel: number }): boolean {
  return material.reorderLevel > 0 && material.available < material.reorderLevel;
}

export const REQUIREMENT_PROGRESS_KEYS = ["requiredQty", "reservedQty", "orderedQty", "receivedQty", "onSiteQty", "consumedQty"] as const;
export type RequirementProgressKey = (typeof REQUIREMENT_PROGRESS_KEYS)[number];

export type RequirementQuantities = Record<Exclude<RequirementProgressKey, "onSiteQty">, number> & { /** Client report 24 Dec 2026 P1-09: on the site now (missing = 0). */ onSiteQty?: number; shortage: number };

/**
 * The five progress chips of a requirement, in order, and how much of the requirement is covered
 * (reserved + consumed, capped at the required quantity) in percent (0–100, rounded down).
 */
export function requirementProgress(requirement: RequirementQuantities): { chips: Array<{ key: RequirementProgressKey; value: number }>; coveredPercent: number } {
  const chips = REQUIREMENT_PROGRESS_KEYS.map((key) => ({ key, value: requirement[key] ?? 0 }));
  // Covered: reserved, taken from the depot, or already delivered on the site.
  const covered = Math.min(requirement.requiredQty, roundQty(Math.max((requirement.reservedQty ?? 0) + (requirement.consumedQty ?? 0), (requirement.reservedQty ?? 0) + (requirement.receivedQty ?? 0))));
  const coveredPercent = requirement.requiredQty > 0 ? Math.floor((covered / requirement.requiredQty) * 100) : 0;
  return { chips, coveredPercent: Math.max(0, Math.min(100, coveredPercent)) };
}

/** Default quantity offered by the Reserve dialog: what the requirement still needs, limited by the free stock. */
export function suggestedReserveQty(requirement: { requiredQty: number; reservedQty: number; consumedQty: number; available: number }): number {
  const need = Math.max(0, roundQty(requirement.requiredQty - requirement.reservedQty - requirement.consumedQty));
  return Math.max(0, roundQty(Math.min(need, Math.max(0, requirement.available))));
}

/**
 * What a ledger movement did to the stock ON HAND: + for receipts / returns, − for consumptions, the signed quantity of
 * an adjustment, null for reservations and releases (they only move stock between free and reserved).
 */
export function movementOnHandDelta(movement: { type: string; quantity: number }): number | null {
  if (movement.type === "receipt" || movement.type === "return") return Math.abs(movement.quantity);
  if (movement.type === "consumption") return -Math.abs(movement.quantity);
  if (movement.type === "adjustment") return movement.quantity;
  return null;
}

/** "+12,5 m²" / "−3 m²" / "4 m²" (no sign when the stock on hand did not move). */
export function formatMovementQuantity(locale: UiLocale, movement: { type: string; quantity: number }, unit: string): string {
  const delta = movementOnHandDelta(movement);
  const text = formatQuantityWithUnit(locale, Math.abs(movement.quantity), unit);
  if (delta === null) return text;
  return delta < 0 ? `−${text}` : `+${text}`;
}

/** Default quantity offered by the Consume dialog: the reservation when there is one, else what is still needed. */
export function suggestedConsumeQty(requirement: { requiredQty: number; reservedQty: number; consumedQty: number }): number {
  if (requirement.reservedQty > 0) return roundQty(requirement.reservedQty);
  return Math.max(0, roundQty(requirement.requiredQty - requirement.consumedQty));
}
