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

export function buildWorkItemsFromQuoteLines<Id>(lines: readonly QuoteLineForWorkItem[], newId: () => Id): WorkItemDraft<Id>[] {
  const open: Array<{ level: number; id: Id }> = [];
  const drafts: WorkItemDraft<Id>[] = [];
  for (const line of lines) {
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
      number: line.number ?? null,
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
