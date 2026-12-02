/**
 * M04/F3: pure, client-safe helpers of the structure-aware quote editor (components/quotes/**).
 *
 * M04-D32: a quote whose lines carry no structure (no section/note/subtotal row, no number, no unit, i.e. every
 * quote created before M04) keeps the legacy column layout and keyboard order. The number and unit columns, the
 * section subtotals and the price-to-price Tab only appear when `isStructuredLineList` is true.
 */
import {
  buildStructuredRenderRows,
  computeQuoteLine,
  computeSectionSubtotals,
  deriveUnitPriceFromDiscount,
  normalizeQuoteLineKind,
  type QuoteLineKind,
} from "@/lib/quote-calculations";
import { numberingLevel } from "@/lib/tenders/numbering";

/** The structure fields a quote line may carry (M04 §4.2). Missing kind = "item". */
export type StructuredLineFields = {
  kind?: QuoteLineKind;
  number?: string | null;
  level?: number;
  unit?: string | null;
  sourceRowId?: string | null;
};

export type EditorLine = StructuredLineFields & {
  productId: string | null;
  name: string;
  quantity: number;
  baseUnitPriceExcludingTax: number;
  unitPriceExcludingTax: number;
  discountPercentage: number;
  vatRate: number;
  lineType?: "catalog" | "custom" | "free_text" | "item";
};

/** Legacy grid (unchanged since M00) and the structured grid with the N° and unit columns. */
export const LEGACY_LINE_GRID = "md:grid-cols-[2fr_0.7fr_1.2fr_0.9fr_1.1fr_0.7fr_1fr_1fr_auto]";
export const STRUCTURED_LINE_GRID = "md:grid-cols-[0.6fr_2fr_0.6fr_0.7fr_1.2fr_0.9fr_1.1fr_0.7fr_1fr_1fr_auto]";

/** Copies only the structure fields of an API line (kind normalised, empty strings → null). */
export function structureFieldsOf(line: { kind?: string | null; number?: string | null; level?: number | null; unit?: string | null; sourceRowId?: string | null }): Required<StructuredLineFields> {
  return {
    kind: normalizeQuoteLineKind(line.kind),
    number: typeof line.number === "string" && line.number.trim() !== "" ? line.number : null,
    level: typeof line.level === "number" && Number.isFinite(line.level) ? Math.min(6, Math.max(0, Math.trunc(line.level))) : 0,
    unit: typeof line.unit === "string" && line.unit.trim() !== "" ? line.unit : null,
    sourceRowId: typeof line.sourceRowId === "string" && line.sourceRowId !== "" ? line.sourceRowId : null,
  };
}

export function lineKind(line: { kind?: string | null }): QuoteLineKind {
  return normalizeQuoteLineKind(line.kind);
}

/** A row with a price cell: an item that is not an M00 free-text block. */
export function hasPriceCell(line: { kind?: string | null; lineType?: string }): boolean {
  return lineKind(line) === "item" && line.lineType !== "free_text";
}

/** Index of the next (delta 1) or previous (delta -1) line that has a price cell, or null. */
export function adjacentPriceIndex(lines: readonly { kind?: string | null; lineType?: string }[], index: number, delta: 1 | -1): number | null {
  for (let i = index + delta; i >= 0 && i < lines.length; i += delta) {
    if (hasPriceCell(lines[i])) return i;
  }
  return null;
}

/** New rows added from the editor buttons. Sections and notes never carry money (the server zeroes them too). */
export function newSectionLine(): EditorLine {
  return { kind: "section", number: null, level: 0, unit: null, sourceRowId: null, productId: null, name: "", quantity: 0, baseUnitPriceExcludingTax: 0, unitPriceExcludingTax: 0, discountPercentage: 0, vatRate: 0, lineType: "custom" };
}

export function newNoteLine(): EditorLine {
  return { kind: "note", number: null, level: 0, unit: null, sourceRowId: null, productId: null, name: "", quantity: 0, baseUnitPriceExcludingTax: 0, unitPriceExcludingTax: 0, discountPercentage: 0, vatRate: 0, lineType: "custom" };
}

/** Editing a section's number also sets its level ("2.3" → 1), so subtotals nest like the tender numbering. */
export function sectionNumberPatch(number: string): { number: string | null; level: number } {
  const trimmed = number.trim();
  return { number: trimmed === "" ? null : number, level: numberingLevel(trimmed) };
}

/**
 * Amount shown on each section row (its computed subtotal) and on each stored subtotal row (its parent section's
 * subtotal), keyed by line index, in cents excl. VAT. Uses the same maths as the PDF (buildStructuredRenderRows).
 */
export function editorSubtotals(lines: readonly EditorLine[]): Map<number, number> {
  const computed = lines.map((line) => ({
    kind: line.kind,
    level: line.level,
    number: line.number,
    totalExcludingTax: computeQuoteLine({
      kind: line.kind,
      quantity: line.quantity,
      unitPriceExcludingTax: line.unitPriceExcludingTax,
      baseUnitPriceExcludingTax: line.baseUnitPriceExcludingTax,
      discountPercentage: line.discountPercentage,
      vatRate: line.vatRate,
    }).totalExcludingTax,
  }));
  const amounts = new Map<number, number>(computeSectionSubtotals(computed));
  for (const row of buildStructuredRenderRows(computed)) {
    if (row.type === "storedSubtotal") amounts.set(row.index, row.amount);
  }
  return amounts;
}

// ── "Apply catalogue price" (M04/F3) ─────────────────────────────────────────

export type CatalogueOption = { _id: string; name: string; priceExcludingTax: number };

export type CatalogueMatch = {
  index: number;
  productId: string;
  catalogueName: string;
  currentCents: number;
  catalogueCents: number;
};

/** Whitespace-collapsed, case-insensitive comparison key (accents are kept: "Béton" ≠ "Beton"). */
export function catalogueMatchKey(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("fr");
}

/**
 * M04-D33: item lines whose description equals a catalogue item's name (whitespace and case ignored). The catalogue
 * has no reference field, so the name is the only key. A name used by two catalogue items is ambiguous and never
 * matched. Lines whose price already equals the catalogue price are left out (nothing would change).
 */
export function matchCatalogueLines(lines: readonly EditorLine[], catalogue: readonly CatalogueOption[]): CatalogueMatch[] {
  const byKey = new Map<string, CatalogueOption | null>();
  for (const item of catalogue) {
    const key = catalogueMatchKey(item.name);
    if (!key) continue;
    byKey.set(key, byKey.has(key) ? null : item);
  }
  const matches: CatalogueMatch[] = [];
  lines.forEach((line, index) => {
    if (!hasPriceCell(line)) return;
    const found = byKey.get(catalogueMatchKey(line.name));
    if (!found || !Number.isFinite(found.priceExcludingTax) || found.priceExcludingTax < 0) return;
    const currentCents = Math.round(line.baseUnitPriceExcludingTax > 0 ? line.baseUnitPriceExcludingTax : line.unitPriceExcludingTax);
    const catalogueCents = Math.round(found.priceExcludingTax);
    if (currentCents === catalogueCents) return;
    matches.push({ index, productId: found._id, catalogueName: found.name, currentCents, catalogueCents });
  });
  return matches;
}

/** Applies the confirmed matches: the catalogue price becomes the base price; the line's discount % is kept. */
export function applyCatalogueMatches<T extends EditorLine>(lines: readonly T[], matches: readonly CatalogueMatch[]): T[] {
  const byIndex = new Map(matches.map((match) => [match.index, match]));
  return lines.map((line, index) => {
    const match = byIndex.get(index);
    if (!match) return line;
    const discount = Math.min(100, Math.max(0, Number(line.discountPercentage) || 0));
    return {
      ...line,
      productId: match.productId,
      baseUnitPriceExcludingTax: match.catalogueCents,
      unitPriceExcludingTax: deriveUnitPriceFromDiscount(match.catalogueCents, discount),
      discountPercentage: discount,
    };
  });
}
