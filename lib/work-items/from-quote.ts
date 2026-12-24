/**
 * M04/B6: quote lines → work items (pure). One work item per quote line in quote order; subtotal rows are
 * display-only and skipped; a missing kind is "item" (legacy lines). Parents: the innermost open section of a
 * lower level (same rule as the tender review). Money in cents (M04-D27): the net total of the line and the net price
 * of one unit (netUnitPrice), so the work items add up to the quote total exactly.
 */
import { roundToDecimals } from "@/lib/money";
import { applyGlobalDiscountToLines, normalizeQuoteLineKind } from "@/lib/quote-calculations";
import type { WorkItemKind } from "@/lib/work-items/constants";

export type QuoteLineForWorkItem = {
  _id: { toString(): string } | string;
  kind?: string | null;
  number?: string | null;
  level?: number | null;
  name: string;
  unit?: string | null;
  quantity: number;
  unitPriceExcludingTax: number;
  vatRate: number;
  totalExcludingTax: number;
};

export type WorkItemDraft<Id> = {
  _id: Id;
  sourceQuoteLineId: string;
  kind: WorkItemKind;
  number: string | null;
  level: number;
  parentId: Id | null;
  order: number;
  description: string;
  unit: string | null;
  contractQuantity: number;
  unitPriceExcludingTax: number;
  vatRate: number;
  contractAmountExcludingTax: number;
};

/**
 * Client report I7: a quote typed without line numbers gave work items an empty « N° » column. When NO line carries a
 * number, sections and items are numbered by position (1, 1.1, 1.2, 2, 2.1…); notes stay unnumbered. A quote with
 * its own numbering keeps it untouched.
 */
export function autoNumbersOf(lines: ReadonlyArray<Pick<QuoteLineForWorkItem, "kind" | "number" | "level">>): Array<string | null> {
  if (lines.some((line) => (line.number ?? "").trim() !== "")) return lines.map((line) => line.number ?? null);
  const counters: number[] = [];
  const sectionLevels: number[] = [];
  return lines.map((line) => {
    const kind = normalizeQuoteLineKind(line.kind);
    if (kind === "subtotal" || kind === "note") return null;
    const level = typeof line.level === "number" && Number.isFinite(line.level) ? Math.min(6, Math.max(0, Math.trunc(line.level))) : 0;
    // A section closes the sections at its level or deeper; an item belongs to the latest section unless it is
    // shallower (hand-typed quotes keep every line at level 0: « Section, item, item » → 1, 1.1, 1.2).
    const closes = kind === "section" ? (top: number) => top >= level : (top: number) => top > level;
    while (sectionLevels.length > 0 && closes(sectionLevels[sectionLevels.length - 1])) sectionLevels.pop();
    const depth = sectionLevels.length;
    counters.length = depth + 1;
    counters[depth] = (counters[depth] ?? 0) + 1;
    if (kind === "section") sectionLevels.push(level);
    return counters.slice(0, depth + 1).join(".");
  });
}

/**
 * Client report 24 Dec 2026 P1-01: the net price of one unit so that quantity × price gives the net amount of the
 * line to the cent (960,30 € ÷ 450 = 213,4 cents). A project bills quantity × price (lib/construction/project-finance.ts
 * lineValue): with the price rounded to the cent it billed 958,50 €. A price that already gives the amount is kept.
 */
export function netUnitPrice(amountExcludingTax: number, quantity: number, unitPriceExcludingTax: number): number {
  const units = roundQuantity(quantity);
  if (!(units > 0) || Math.round(roundToDecimals(units * unitPriceExcludingTax, 4)) === amountExcludingTax) return unitPriceExcludingTax;
  return roundToDecimals(amountExcludingTax / units, 6);
}

/**
 * Client report 17 Dec 2026 B3/B4: a quote with an overall discount gives work items at the NET price, so the project
 * contract equals the quote's total excl. VAT after the discount. The discount is spread over the articles to the cent
 * exactly as the quote prints it (applyGlobalDiscountToLines). Mutates the drafts; 0 % changes nothing.
 */
export function applyGlobalDiscountToWorkItems<Id>(drafts: WorkItemDraft<Id>[], globalDiscountPercent: number | null | undefined): void {
  const percent = typeof globalDiscountPercent === "number" && Number.isFinite(globalDiscountPercent) ? Math.min(100, Math.max(0, globalDiscountPercent)) : 0;
  if (percent <= 0) return;
  const items = drafts.filter((draft) => draft.kind === "item");
  const lines = items.map((draft) => ({
    quantity: draft.contractQuantity,
    unitPriceExcludingTax: draft.unitPriceExcludingTax,
    baseUnitPriceExcludingTax: draft.unitPriceExcludingTax,
    discountPercentage: 0,
    totalExcludingTaxBeforeDiscount: draft.contractAmountExcludingTax,
    discountAmountExcludingTax: 0,
    totalExcludingTax: draft.contractAmountExcludingTax,
    vatRate: draft.vatRate,
    vatAmount: 0,
    totalIncludingTax: draft.contractAmountExcludingTax,
  }));
  applyGlobalDiscountToLines(lines, percent).forEach((line, index) => {
    const draft = items[index];
    draft.unitPriceExcludingTax = netUnitPrice(line.totalExcludingTax, draft.contractQuantity, draft.unitPriceExcludingTax);
    draft.contractAmountExcludingTax = line.totalExcludingTax;
  });
}

function roundQuantity(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function buildWorkItemsFromQuoteLines<Id>(lines: readonly QuoteLineForWorkItem[], newId: () => Id, globalDiscountPercent: number | null = null): WorkItemDraft<Id>[] {
  const open: Array<{ level: number; id: Id }> = [];
  const drafts: WorkItemDraft<Id>[] = [];
  const numbers = autoNumbersOf(lines);
  let lineIndex = -1;
  for (const line of lines) {
    lineIndex += 1;
    const kind = normalizeQuoteLineKind(line.kind);
    if (kind === "subtotal") continue;
    const level = typeof line.level === "number" && Number.isFinite(line.level) ? Math.min(6, Math.max(0, Math.trunc(line.level))) : 0;
    while (open.length > 0 && open[open.length - 1].level >= level) open.pop();
    const id = newId();
    const parentId = open.length > 0 ? open[open.length - 1].id : null;
    if (kind === "section") open.push({ level, id });
    const item = kind === "item";
    drafts.push({
      _id: id,
      sourceQuoteLineId: String(line._id),
      kind,
      number: numbers[lineIndex] ?? null,
      level,
      parentId,
      order: drafts.length,
      description: line.name.slice(0, 4000),
      unit: line.unit ? line.unit.slice(0, 20) : null,
      contractQuantity: item ? line.quantity : 0,
      unitPriceExcludingTax: item ? netUnitPrice(line.totalExcludingTax, line.quantity, line.unitPriceExcludingTax) : 0,
      vatRate: item ? line.vatRate : 0,
      contractAmountExcludingTax: item ? line.totalExcludingTax : 0,
    });
  }
  applyGlobalDiscountToWorkItems(drafts, globalDiscountPercent);
  return drafts;
}

/** Materials plan from the quote: item lines that reference a catalogue PRODUCT (services are labour). */
export function materialsPlanFromQuoteLines(
  lines: ReadonlyArray<QuoteLineForWorkItem & { productId?: { toString(): string } | string | null }>,
  productIds: ReadonlySet<string>
): Array<{ description: string; unit: string; quantity: number; note: string }> {
  return lines
    .filter((line) => normalizeQuoteLineKind(line.kind) === "item" && line.productId && productIds.has(String(line.productId)))
    .map((line) => ({ description: line.name.slice(0, 4000), unit: line.unit ?? "", quantity: line.quantity, note: line.number ?? "" }));
}
