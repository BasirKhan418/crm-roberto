/**
 * M04/F3: pure, client-safe helpers of the structure-aware quote editor (components/quotes/**).
 *
 * M04-D32: a quote whose lines carry no structure (no section/note/subtotal row, no number, no unit, i.e. every
 * quote created before M04) keeps the legacy keyboard order. The number column, the section subtotals and the
 * price-to-price Tab only appear when `isStructuredLineList` is true (the unit column is always shown, C6).
 */
import {
  buildStructuredRenderRows,
  computeQuoteLine,
  computeSectionSubtotals,
  deriveUnitPriceFromDiscount,
  lineMentionOf,
  normalizeQuoteLineKind,
  type LineMention,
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
  /** Client report 18 Dec 2026 B3: « PM » / « Inclus » printed instead of a price (articles at 0 € only). */
  mention?: LineMention | null;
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

/**
 * Test report C7: from md up an item line is a 12-column grid on two levels, so it always fits the width of the page
 * (no sideways scroll, "Total TTC" never cut off). The header uses the same grid and spans, so each label sits over
 * its cell.
 *  - level 1: [N°] · description · unit · quantity · unit price
 *  - level 2: discount % · discount · VAT % · total excl. VAT · total incl. VAT · delete
 * Test report C6: the unit cell is shown on every quote and invoice (it used to need a structured quote). The N°
 * column and the price-to-price Tab still only appear when `isStructuredLineList` is true (M04-D32).
 * Client report 16 Dec 2026: the header and the lines use the same grid, so each label sits over its cell
 * (one row from xl, see lineGridClass).
 */
export const LINE_GRID = "md:grid-cols-12";

/**
 * Client report 17 Dec 2026 (R3): on a desktop screen the header (and each line) still wrapped onto two rows below
 * 1680 px. From xl (1280 px) up, the line is now one row with a column per cell, sized to its content (narrow N°,
 * unit, %, VAT; wider prices and totals; the description takes the rest). Equal-width columns could not fit the
 * prices on one row below 1680 px; at lg (1024 px) the page is too narrow for the eleven cells, so the two-level grid
 * stays there. The tracks follow the order of `lineLevels(structured).flat()`.
 */
const SINGLE_ROW_GRID_STRUCTURED =
  "xl:grid-cols-[3.5rem_minmax(6rem,1fr)_4rem_4rem_5.5rem_3.5rem_5rem_3.5rem_6rem_6.5rem_2.25rem]";
const SINGLE_ROW_GRID_PLAIN =
  "xl:grid-cols-[minmax(7rem,1fr)_4rem_4rem_5.5rem_3.5rem_5rem_3.5rem_6rem_6.5rem_2.25rem]";

/** Grid classes of the lines header and of each line (two levels from md, one row from xl). */
export function lineGridClass(structured: boolean): string {
  return `${LINE_GRID} ${structured ? SINGLE_ROW_GRID_STRUCTURED : SINGLE_ROW_GRID_PLAIN}`;
}

export type LineCell = "number" | "product" | "unit" | "quantity" | "unitPrice" | "discountPercent" | "discountAmount" | "vat" | "totalExclTax" | "totalInclTax" | "remove";

const LINE_CELL_SPANS: Record<LineCell, number> = {
  number: 1,
  product: 5,
  unit: 2,
  quantity: 2,
  unitPrice: 2,
  discountPercent: 2,
  discountAmount: 2,
  vat: 2,
  totalExclTax: 2,
  totalInclTax: 3,
  remove: 1,
};

/** Literal class names (Tailwind only generates the classes it finds written out). */
const MD_COL_SPAN: Record<number, string> = {
  1: "md:col-span-1",
  2: "md:col-span-2",
  3: "md:col-span-3",
  5: "md:col-span-5",
  6: "md:col-span-6",
};

/** md+ column span of a cell; without the N° column the description takes its place. */
export function lineCellSpan(cell: LineCell, structured: boolean): number {
  if (cell === "product" && !structured) return LINE_CELL_SPANS.product + LINE_CELL_SPANS.number;
  return LINE_CELL_SPANS[cell];
}

export function lineCellClass(cell: LineCell, structured: boolean): string {
  // Client report 17 Dec 2026 (R3): one track per cell on the single-row xl grid.
  return `${MD_COL_SPAN[lineCellSpan(cell, structured)]} xl:col-span-1`;
}

/** The cells of each level, in order (the N° cell only on a structured list). */
export function lineLevels(structured: boolean): [LineCell[], LineCell[]] {
  return [
    [...(structured ? (["number"] as LineCell[]) : []), "product", "unit", "quantity", "unitPrice"],
    ["discountPercent", "discountAmount", "vat", "totalExclTax", "totalInclTax", "remove"],
  ];
}

/** Copies only the structure fields of an API line (kind normalised, empty strings → null). */
export function structureFieldsOf(line: {
  kind?: string | null;
  number?: string | null;
  level?: number | null;
  unit?: string | null;
  sourceRowId?: string | null;
  mention?: string | null;
  unitPriceExcludingTax?: number | null;
  baseUnitPriceExcludingTax?: number | null;
}): Required<Omit<StructuredLineFields, "mention">> & Pick<StructuredLineFields, "mention"> {
  // Client report 18 Dec 2026 B3: the mention travels through an edit (only on lines that have one).
  const mention = lineMentionOf(line);
  return {
    ...(mention ? { mention } : {}),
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

// ── Order of the lines (client report 27 Dec 2026, UX-23) ─────────────────────

type OrderLine = { kind?: string | null; level?: number | null };

function sectionLevelOf(line: OrderLine): number {
  return Math.min(6, Math.max(0, Math.trunc(Number(line.level) || 0)));
}

/**
 * The lines that move together, as [start, end): a section takes the lines under it along (same nesting rule as its
 * subtotal), so its amount never changes by moving it; every other line moves alone.
 */
export function movedBlock(lines: readonly OrderLine[], index: number): [number, number] {
  if (lineKind(lines[index]) !== "section") return [index, index + 1];
  const level = sectionLevelOf(lines[index]);
  let end = index + 1;
  while (end < lines.length && !(lineKind(lines[end]) === "section" && sectionLevelOf(lines[end]) <= level)) end += 1;
  return [index, end];
}

/** The new order (old indexes) with the block [start, end) placed before the old position `before`; null = no change. */
function orderWithBlockAt(length: number, [start, end]: [number, number], before: number): number[] | null {
  if (before >= start && before <= end) return null;
  const block = Array.from({ length: end - start }, (_, offset) => start + offset);
  const rest = Array.from({ length }, (_, index) => index).filter((index) => index < start || index >= end);
  const at = rest.findIndex((index) => index >= before);
  return at === -1 ? [...rest, ...block] : [...rest.slice(0, at), ...block, ...rest.slice(at)];
}

/** Drag and drop: the dragged line takes the place of the line it is dropped on (null = nothing to change). */
export function dragOrder(lines: readonly OrderLine[], from: number, over: number): number[] | null {
  if (from === over || !lines[from] || !lines[over]) return null;
  const block = movedBlock(lines, from);
  if (over < from) return orderWithBlockAt(lines.length, block, over);
  if (over < block[1]) return null;
  // A section dropped on the title of a section of its rank goes after that whole section, never inside it.
  const [, overEnd] = lineKind(lines[from]) === "section" && lineKind(lines[over]) === "section" && sectionLevelOf(lines[over]) <= sectionLevelOf(lines[from]) ? movedBlock(lines, over) : [over, over + 1];
  return orderWithBlockAt(lines.length, block, overEnd);
}

/** « Monter » / « Descendre »: a line by one position, a section past the section before / after it. */
export function stepOrder(lines: readonly OrderLine[], index: number, delta: 1 | -1): number[] | null {
  if (!lines[index]) return null;
  const block = movedBlock(lines, index);
  if (lineKind(lines[index]) !== "section") {
    if (delta === -1) return index === 0 ? null : orderWithBlockAt(lines.length, block, index - 1);
    return index === lines.length - 1 ? null : orderWithBlockAt(lines.length, block, index + 2);
  }
  const level = sectionLevelOf(lines[index]);
  if (delta === 1) {
    if (block[1] >= lines.length) return null;
    const next = block[1];
    return orderWithBlockAt(lines.length, block, sectionLevelOf(lines[next]) === level ? movedBlock(lines, next)[1] : next + 1);
  }
  if (index === 0) return null;
  let previous = index - 1;
  while (previous >= 0 && !(lineKind(lines[previous]) === "section" && sectionLevelOf(lines[previous]) <= level)) previous -= 1;
  if (previous < 0) return orderWithBlockAt(lines.length, block, 0);
  // A sub-section first moves up to its parent's title, then above it.
  const before = sectionLevelOf(lines[previous]) === level || previous === index - 1 ? previous : previous + 1;
  return orderWithBlockAt(lines.length, block, before);
}

export function applyOrder<T>(items: readonly T[], order: readonly number[]): T[] {
  return order.map((index) => items[index]);
}

/** Inserts one line before the position `at` (the end when out of range). */
export function insertAt<T>(items: readonly T[], at: number, item: T): T[] {
  const position = Math.min(items.length, Math.max(0, Math.trunc(at)));
  return [...items.slice(0, position), item, ...items.slice(position)];
}

/** Editing a section's number also sets its level ("2.3" → 1), so subtotals nest like the tender numbering. */
export function sectionNumberPatch(number: string): { number: string | null; level: number } {
  const trimmed = number.trim();
  return { number: trimmed === "" ? null : number, level: numberingLevel(trimmed) };
}

/**
 * Amount shown on each section row (its computed subtotal) and on each stored subtotal row (its parent section's
 * subtotal), keyed by line index, in cents excl. VAT. Uses the same maths as the PDF (buildStructuredRenderRows).
 * Client report 16 Dec 2026: a section without any article under it (nothing to add up yet) has no entry, so the
 * editor shows no amount instead of "0,00 €"; the same for a stored subtotal outside a section or in such a section.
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
  const withItems = sectionsWithItems(computed);
  const amounts = new Map<number, number>();
  for (const [index, amount] of computeSectionSubtotals(computed)) {
    if (withItems.has(index)) amounts.set(index, amount);
  }
  for (const row of buildStructuredRenderRows(computed)) {
    if (row.type === "storedSubtotal" && row.sectionIndex !== null && withItems.has(row.sectionIndex)) amounts.set(row.index, row.amount);
  }
  return amounts;
}

/** Indexes of the sections that cover at least one article (same nesting rule as computeSectionSubtotals). */
function sectionsWithItems(lines: readonly { kind?: string | null; level?: number | null }[]): Set<number> {
  const result = new Set<number>();
  const open: Array<{ index: number; level: number }> = [];
  lines.forEach((line, index) => {
    const kind = normalizeQuoteLineKind(line.kind);
    if (kind === "section") {
      const level = Math.min(6, Math.max(0, Math.trunc(Number(line.level) || 0)));
      while (open.length > 0 && open[open.length - 1].level >= level) open.pop();
      open.push({ index, level });
      return;
    }
    if (kind === "item") for (const section of open) result.add(section.index);
  });
  return result;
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
