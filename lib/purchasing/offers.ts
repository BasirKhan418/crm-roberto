/**
 * Client spec 21 Dec 2026 §5.3 (pure, client-safe): the side-by-side comparison of the supplier offers of a price
 * request. Automatic badges on the cards that have an offer:
 *  - « Le plus rapide » (green): the earliest delivery date (every card that shares it);
 *  - « Le moins cher » (blue): the lowest total excl. VAT (every card that shares it);
 *  - « Trop tard » (red): delivery after « Besoin pour le ».
 * Only offers that quote every requested line compete for « Le moins cher » (a partial offer is not cheaper, it is
 * incomplete). The CRM never chooses: badges only inform, accepting stays the user's click.
 */

export type OfferInput = {
  supplierId: string;
  status: string;
  offer: { unitPrices: Array<number | null>; totalExclTax: number | null; deliveryDate: string | null } | null;
};

export type OfferBadges = { fastest: boolean; cheapest: boolean; tooLate: boolean; complete: boolean; total: number | null };

/** Total of an offer: the typed total, else Σ unit price × quantity (euros, 2 decimals). */
export function offerTotal(offer: OfferInput["offer"], quantities: readonly number[]): number | null {
  if (!offer) return null;
  if (typeof offer.totalExclTax === "number") return offer.totalExclTax;
  let sum = 0;
  let any = false;
  quantities.forEach((quantity, index) => {
    const price = offer.unitPrices[index];
    if (typeof price === "number") {
      sum += Math.round(price * quantity * 100) / 100;
      any = true;
    }
  });
  return any ? Math.round(sum * 100) / 100 : null;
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
