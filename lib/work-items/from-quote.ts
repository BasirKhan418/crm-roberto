/**
 * M04/B6: quote lines → work items (pure). One work item per quote line in quote order; subtotal rows are
 * display-only and skipped; a missing kind is "item" (legacy lines). Parents: the innermost open section of a
 * lower level (same rule as the tender review). Money in cents (M04-D27): the net unit price of the line and its
 * total, never recomputed, so the work items add up to the quote total exactly.
 */
import { normalizeQuoteLineKind } from "@/lib/quote-calculations";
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
 * Client report 17 Dec 2026 B3/B4: a quote with an overall discount gives work items at the NET price, so the project
 * contract equals the quote's total excl. VAT after the discount. Each article's unit price loses the percentage
 * (rounded to the cent); the rounding left over is put on the largest article of quantity 1 (a lump sum), when there
 * is one, so the contract adds up to the quote's net total exactly. Mutates the drafts; 0 % changes nothing.
 */
export function applyGlobalDiscountToWorkItems<Id>(drafts: WorkItemDraft<Id>[], globalDiscountPercent: number | null | undefined): void {
  const percent = typeof globalDiscountPercent === "number" && Number.isFinite(globalDiscountPercent) ? Math.min(100, Math.max(0, globalDiscountPercent)) : 0;
  if (percent <= 0) return;
  const items = drafts.filter((draft) => draft.kind === "item");
  const gross = items.reduce((sum, draft) => sum + draft.contractAmountExcludingTax, 0);
  if (gross <= 0) return;
  const target = gross - Math.round((gross * percent) / 100);
  for (const draft of items) {
    draft.unitPriceExcludingTax = Math.max(0, Math.round(draft.unitPriceExcludingTax * (1 - percent / 100)));
    draft.contractAmountExcludingTax = Math.round(roundQuantity(draft.contractQuantity) * draft.unitPriceExcludingTax);
  }
  const residual = target - items.reduce((sum, draft) => sum + draft.contractAmountExcludingTax, 0);
  if (residual === 0) return;
  const lumpSum = items
    .filter((draft) => draft.contractQuantity === 1 && draft.unitPriceExcludingTax + residual >= 0 && draft.unitPriceExcludingTax > 0)
    .sort((a, b) => b.unitPriceExcludingTax - a.unitPriceExcludingTax)[0];
  if (!lumpSum) return;
  lumpSum.unitPriceExcludingTax += residual;
  lumpSum.contractAmountExcludingTax = lumpSum.unitPriceExcludingTax;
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
      unitPriceExcludingTax: item ? line.unitPriceExcludingTax : 0,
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
