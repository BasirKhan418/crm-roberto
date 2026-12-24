/**
 * Client report 24 Dec 2026 P1-05: the prices of the offer AS SENT to the general contractor, kept on the tender at
 * each send, and what changed since. Pure, client-safe; amounts in integer cents.
 */
import { lineTotalCents, type PricingRow, type TenderPricing } from "@/lib/tenders/pricing";

export type SentOfferRow = {
  rowId: string;
  number: string | null;
  description: string;
  unit: string | null;
  quantity: number | null;
  unitPriceExcludingTax: number | null;
  mention: "pm" | "included" | null;
  option: boolean;
};

export type SentOffer = {
  at: Date | string;
  sendId?: string | null;
  rows: SentOfferRow[];
  adjustmentPercent: number;
  /** Total excl. VAT of the offer after the overall percentage. */
  offerExclTax: number;
};

const isOption = (row: Pick<PricingRow, "option" | "variant">) => Boolean(row.option || row.variant);

export function sentOfferRows(rows: readonly PricingRow[]): SentOfferRow[] {
  return rows
    .filter((row) => row.kind === "item" && !row.hidden)
    .map((row) => ({
      rowId: row.rowId,
      number: row.number ?? null,
      description: (row.description ?? "").slice(0, 200),
      unit: row.unit ?? null,
      quantity: row.quantity ?? null,
      unitPriceExcludingTax: row.unitPriceExcludingTax ?? null,
      mention: row.mention ?? null,
      option: isOption(row),
    }));
}

export function buildSentOffer(rows: readonly PricingRow[], pricing: Pick<TenderPricing, "adjustmentPercent" | "offerExclTax">, at: Date, sendId: string | null): SentOffer {
  return { at, sendId, rows: sentOfferRows(rows), adjustmentPercent: pricing.adjustmentPercent, offerExclTax: pricing.offerExclTax };
}

/** What the amounts of an offer depend on: two equal values = nothing the general contractor would read differently. */
export function offerKey(rows: readonly PricingRow[]): string {
  return JSON.stringify(sentOfferRows(rows).map((row) => [row.rowId, row.quantity, row.unitPriceExcludingTax, row.mention, row.option]));
}

export type OfferChange = {
  rowId: string;
  number: string | null;
  description: string;
  /** Unit prices; null = no price. */
  sentUnitCents: number | null;
  currentUnitCents: number | null;
  sentTotalCents: number;
  currentTotalCents: number;
  state: "changed" | "removed" | "added";
};

const totalOf = (row: SentOfferRow | undefined) =>
  row ? (lineTotalCents({ rowId: row.rowId, kind: "item", quantity: row.quantity, unitPriceExcludingTax: row.unitPriceExcludingTax, mention: row.mention }) ?? 0) : 0;

/** The positions whose price, quantity or presence differs between the offer sent and the tender as it is now. */
export function offerChanges(sent: Pick<SentOffer, "rows">, rows: readonly PricingRow[]): OfferChange[] {
  const current = sentOfferRows(rows);
  const before = new Map(sent.rows.map((row) => [row.rowId, row]));
  const after = new Map(current.map((row) => [row.rowId, row]));
  const ids = [...new Set([...sent.rows.map((row) => row.rowId), ...current.map((row) => row.rowId)])];
  return ids.flatMap((rowId): OfferChange[] => {
    const old = before.get(rowId);
    const now = after.get(rowId);
    const same = old && now && old.unitPriceExcludingTax === now.unitPriceExcludingTax && old.quantity === now.quantity && old.mention === now.mention && old.option === now.option;
    if (same) return [];
    const row = (now ?? old)!;
    return [
      {
        rowId,
        number: row.number,
        description: row.description,
        sentUnitCents: old?.unitPriceExcludingTax ?? null,
        currentUnitCents: now?.unitPriceExcludingTax ?? null,
        sentTotalCents: totalOf(old),
        currentTotalCents: totalOf(now),
        state: !now ? "removed" : !old ? "added" : "changed",
      },
    ];
  });
}
