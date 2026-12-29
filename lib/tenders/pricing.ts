/**
 * Client spec 21 Dec 2026 §2.4: the figures of the answer to a tender, computed from the prices the user types (the
 * CRM never prices anything). Pure, client-safe, all amounts in integer cents.
 *
 *  - line total = quantity × unit price (rounded to the cent); « PM » / « Inclus » lines are 0;
 *  - options and variants keep their own price and total but stay OUT of every total;
 *  - page carry-over: the sum of the priced positions up to the end of a page (« À reporter » at the bottom of page p,
 *    « Report » at the top of page p + 1);
 *  - TOTAL HT (the bordereau's, before the global percentage) → global percentage (negative = discount, positive =
 *    mark-up) → total HT of the offer → VAT (17 % by default) → TTC (cover letter).
 */
import { amountCentsToWords } from "@/lib/reminders/amount-in-words";
import { productText, type TenderZone } from "@/lib/tenders/zones";

export type PricingRow = {
  rowId: string;
  kind: "section" | "item" | "note" | "subtotal";
  number?: string | null;
  description?: string;
  unit?: string | null;
  quantity: number | null;
  unitPriceExcludingTax: number | null;
  option?: boolean;
  variant?: boolean;
  mention?: "pm" | "included" | null;
  hidden?: boolean;
  subtotalKind?: string | null;
  proposedProduct?: string | null;
  addedByUser?: boolean;
  sourceRef?: { page?: number | null; quantityPage?: number | null } | null;
  /** « user_deleted »: taken out of the offer (lib/tenders/zones.ts USER_DELETED). */
  hiddenReason?: string | null;
};

export type PricingSettings = { adjustmentPercent?: number | null; vatRate?: number | null };

export type TenderPricing = {
  lineTotals: Record<string, number | null>;
  /** Cumulative total of the priced positions at the end of each page (carry-over). */
  carryByPage: Record<number, number>;
  totalExclTax: number;
  optionsExclTax: number;
  adjustmentPercent: number;
  adjustmentCents: number;
  offerExclTax: number;
  vatRate: number;
  vatCents: number;
  offerInclTax: number;
  itemCount: number;
  pricedCount: number;
  /** Positions in the total without a price yet (to check before sending). */
  missingPriceRowIds: string[];
};

/** A position that counts in the totals (an article, not an option / variant, not hidden, not a carry-over). */
export function countsInTotal(row: PricingRow): boolean {
  return row.kind === "item" && !row.hidden && !row.option && !row.variant;
}

export function lineTotalCents(row: PricingRow): number | null {
  if (row.kind !== "item") return null;
  if (row.mention === "pm" || row.mention === "included") return 0;
  if (typeof row.unitPriceExcludingTax !== "number") return null;
  const quantity = typeof row.quantity === "number" ? row.quantity : 1;
  return roundHalfAway(quantity * row.unitPriceExcludingTax);
}

/** Cents rounded half away from zero (a discount of -157,495 € is -157,50 €, like a positive amount). */
export function roundHalfAway(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value) + 1e-9);
}

/** Page of a position on the original: its price zone, else the page of its quantity (client report 24 Dec 2026 P1-03), else where it starts. */
export function rowPage(row: PricingRow, zones: readonly TenderZone[]): number | null {
  const zone = zones.find((entry) => entry.rowId === row.rowId && (entry.kind === "unit_price" || entry.kind === "line_total"));
  return zone?.page ?? row.sourceRef?.quantityPage ?? row.sourceRef?.page ?? null;
}

export function computeTenderPricing(rows: readonly PricingRow[], zones: readonly TenderZone[], settings: PricingSettings = {}): TenderPricing {
  const lineTotals: Record<string, number | null> = {};
  const pageSums = new Map<number, number>();
  let totalExclTax = 0;
  let optionsExclTax = 0;
  let itemCount = 0;
  let pricedCount = 0;
  const missingPriceRowIds: string[] = [];
  for (const row of rows) {
    if (row.kind !== "item" || row.hidden) continue;
    const total = lineTotalCents(row);
    lineTotals[row.rowId] = total;
    if (!countsInTotal(row)) {
      if (total !== null) optionsExclTax += total;
      continue;
    }
    itemCount += 1;
    if (total === null) {
      missingPriceRowIds.push(row.rowId);
      continue;
    }
    pricedCount += 1;
    totalExclTax += total;
    const page = rowPage(row, zones);
    if (page !== null) pageSums.set(page, (pageSums.get(page) ?? 0) + total);
  }
  const pages = new Set<number>([...pageSums.keys(), ...zones.map((zone) => zone.page)]);
  const carryByPage: Record<number, number> = {};
  let running = 0;
  for (const page of [...pages].sort((a, b) => a - b)) {
    running += pageSums.get(page) ?? 0;
    carryByPage[page] = running;
  }
  const adjustmentPercent = Number.isFinite(settings.adjustmentPercent) ? Number(settings.adjustmentPercent) : 0;
  const adjustmentCents = roundHalfAway((totalExclTax * adjustmentPercent) / 100);
  const offerExclTax = totalExclTax + adjustmentCents;
  const vatRate = Number.isFinite(settings.vatRate) ? Number(settings.vatRate) : 17;
  const vatCents = roundHalfAway((offerExclTax * vatRate) / 100);
  return {
    lineTotals,
    carryByPage,
    totalExclTax,
    optionsExclTax,
    adjustmentPercent,
    adjustmentCents,
    offerExclTax,
    vatRate,
    vatCents,
    offerInclTax: offerExclTax + vatCents,
    itemCount,
    pricedCount,
    missingPriceRowIds,
  };
}

/** « 1 234,56 € » with plain spaces (the PDF fonts have no narrow no-break space). */
export function formatEuros(cents: number): string {
  const value = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100).replace(/[\u00a0\u202f]/g, " ");
  return `${value} €`;
}

/** P.u.e.t.l. in the spec's wording (§2.3): 24,50 → « vingt-quatre euros cinquante centimes » (no « et », unlike reminder letters). */
export function priceInWords(cents: number): string {
  return amountCentsToWords(cents, "fr").replace(/ (euros?) et /, " $1 ");
}

/** The text written in a zone, or null when there is nothing to write yet (no price typed). */
export function zoneText(zone: TenderZone, rowById: ReadonlyMap<string, PricingRow>, pricing: TenderPricing): string | null {
  if (zone.kind === "free_text") return zone.text?.trim() || null;
  if (zone.kind === "carry_forward") return formatEuros(pricing.carryByPage[zone.page] ?? 0);
  if (zone.kind === "carried") {
    const previous = Object.keys(pricing.carryByPage)
      .map(Number)
      .filter((page) => page < zone.page)
      .sort((a, b) => b - a)[0];
    return formatEuros(previous === undefined ? 0 : pricing.carryByPage[previous] ?? 0);
  }
  if (zone.kind === "total") return formatEuros(pricing.totalExclTax);
  const row = zone.rowId ? rowById.get(zone.rowId) : undefined;
  // Client report 24 Dec 2026 §3: nothing is written for a line that was taken out of the offer.
  if (!row || row.hidden) return null;
  if (zone.kind === "proposed_product") return productText(row.proposedProduct);
  const mention = row.mention === "pm" ? "PM" : row.mention === "included" ? "Inclus" : null;
  if (zone.kind === "unit_price") return mention ?? (typeof row.unitPriceExcludingTax === "number" ? formatEuros(row.unitPriceExcludingTax) : null);
  if (zone.kind === "line_total") {
    if (mention) return mention;
    const total = pricing.lineTotals[row.rowId];
    return typeof total === "number" ? formatEuros(total) : null;
  }
  if (zone.kind === "price_in_words") {
    if (mention) return mention === "PM" ? "pour mémoire" : "inclus";
    return typeof row.unitPriceExcludingTax === "number" ? priceInWords(row.unitPriceExcludingTax) || null : null;
  }
  return null;
}
