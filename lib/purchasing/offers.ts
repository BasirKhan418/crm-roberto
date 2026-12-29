/**
 * Client spec 21 Dec 2026 §5.3 (pure, client-safe): the side-by-side comparison of the supplier offers of a price
 * request. Automatic badges on the cards that have an offer:
 *  - « Le plus rapide » (green): the earliest delivery date (every card that shares it);
 *  - « Le moins cher » (blue): the lowest total excl. VAT (every card that shares it);
 *  - « Trop tard » (red): delivery after « Besoin pour le ».
 * Only offers that quote every requested line compete for « Le moins cher » (a partial offer is not cheaper, it is
 * incomplete). The CRM never chooses: badges only inform, accepting stays the user's click.
 */

import { roundMoney } from "@/lib/money";

export type OfferInput = {
  supplierId: string;
  status: string;
  offer: { unitPrices: Array<number | null>; totalExclTax: number | null; deliveryDate: string | null } | null;
};

export type OfferBadges = { fastest: boolean; cheapest: boolean; tooLate: boolean; complete: boolean; total: number | null };

/** Σ quantity × unit price of the priced lines (each line rounded like the order's), and whether every line has a price. */
function pricedLines(unitPrices: ReadonlyArray<number | null | undefined>, quantities: readonly number[]): { total: number | null; complete: boolean } {
  let sum = 0;
  let priced = 0;
  quantities.forEach((quantity, index) => {
    const price = unitPrices[index];
    if (typeof price !== "number") return;
    sum += roundMoney(price * quantity);
    priced += 1;
  });
  return { total: priced > 0 ? roundMoney(sum) : null, complete: quantities.length > 0 && priced === quantities.length };
}

/** Total calculated from the unit prices, only when every requested line has one (else null: it would be too low). */
export function computedOfferTotal(unitPrices: ReadonlyArray<number | null | undefined>, quantities: readonly number[]): number | null {
  const lines = pricedLines(unitPrices, quantities);
  return lines.complete ? lines.total : null;
}

/**
 * Client report 27 Dec 2026 BUG-06: a total typed (or read) that is not quantity × unit price, e.g. 9,00 € for 100 m² at
 * 9,00 €/m². Null when they agree (a few cents of rounding are accepted) or when there is nothing to compare.
 */
export function offerTotalMismatch(offer: { unitPrices?: ReadonlyArray<number | null | undefined>; totalExclTax?: number | null } | null | undefined, quantities: readonly number[]): { typed: number; computed: number } | null {
  if (!offer || typeof offer.totalExclTax !== "number") return null;
  const computed = computedOfferTotal(offer.unitPrices ?? [], quantities);
  if (computed === null) return null;
  const tolerance = Math.max(0.05, quantities.length * 0.01);
  return Math.abs(offer.totalExclTax - computed) > tolerance + 1e-9 ? { typed: offer.totalExclTax, computed } : null;
}

/**
 * Total of an offer (euros, 2 decimals): what the order would cost. BUG-06: quantity × unit price as soon as every line
 * is priced (the purchase order is made from the unit prices), else the total typed, else the lines priced so far.
 */
export function offerTotal(offer: OfferInput["offer"], quantities: readonly number[]): number | null {
  if (!offer) return null;
  const lines = pricedLines(offer.unitPrices, quantities);
  if (lines.complete) return lines.total;
  return typeof offer.totalExclTax === "number" ? offer.totalExclTax : lines.total;
}

export function offerComplete(offer: OfferInput["offer"], quantities: readonly number[]): boolean {
  if (!offer) return false;
  if (quantities.length <= 1 && typeof offer.totalExclTax === "number") return true;
  return quantities.every((_, index) => typeof offer.unitPrices[index] === "number");
}

export function offerBadges(entries: readonly OfferInput[], quantities: readonly number[], neededBy: string | null): Map<string, OfferBadges> {
  // Every card keeps its own figures (a refused offer still shows its price); only the comparison
  // badges leave refused offers out.
  const withOffer = entries.filter((entry) => entry.offer);
  const answered = withOffer.filter((entry) => entry.status !== "declined");
  const totals = new Map(withOffer.map((entry) => [entry.supplierId, offerTotal(entry.offer, quantities)]));
  const complete = new Map(withOffer.map((entry) => [entry.supplierId, offerComplete(entry.offer, quantities)]));
  const priced = answered.filter((entry) => typeof totals.get(entry.supplierId) === "number" && complete.get(entry.supplierId));
  const dated = answered.filter((entry) => entry.offer?.deliveryDate);
  // Badges need a comparison: one offer alone is neither « le plus rapide » nor « le moins cher ».
  const cheapest = priced.length >= 2 ? Math.min(...priced.map((entry) => totals.get(entry.supplierId) as number)) : null;
  const earliest = dated.length >= 2 ? dated.map((entry) => entry.offer!.deliveryDate as string).sort()[0] : null;
  const out = new Map<string, OfferBadges>();
  for (const entry of entries) {
    const total = totals.get(entry.supplierId) ?? null;
    const date = entry.offer?.deliveryDate ?? null;
    out.set(entry.supplierId, {
      total,
      complete: complete.get(entry.supplierId) ?? false,
      cheapest: cheapest !== null && total === cheapest && complete.get(entry.supplierId) === true && entry.status !== "declined",
      fastest: earliest !== null && date === earliest && entry.status !== "declined",
      tooLate: Boolean(neededBy && date && date > neededBy),
    });
  }
  return out;
}

/** « Envoyée (1/3 réponses) »: a supplier has answered when its card holds an offer (PDF read or typed in). */
export function answeredCount(entries: ReadonlyArray<{ offer?: unknown }>): number {
  return entries.filter((entry) => Boolean(entry.offer)).length;
}

/** Days between two YYYY-MM-DD days (delivery lead time from the request day). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
