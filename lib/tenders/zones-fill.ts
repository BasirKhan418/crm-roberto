/**
 * Client list 23 Dec 2026 §1: a price position for EVERY article of the original. The extraction finds the dotted
 * fields and the printed price columns (zones-detect.ts); an article it could not place (a bordereau without price
 * columns, a scan, a photo, a tender imported before the zones existed) gets its position here, on its own line:
 *  1. in the printed « Prix unitaire » / « Montant » columns when the document has them;
 *  2. else under the dotted fields of the other articles, when the document has some (client report 24 Dec 2026 P1-03:
 *     nothing is added to such a document);
 *  3. else in two columns right of the last one when the page has room;
 *  4. else in two columns outside the page: the stamping widens the exported page (lib/tenders/priced-file.ts), like
 *     the Word and Excel exports, which add their two price columns.
 * Never moves or removes an existing zone. Pure, client-safe.
 */
import type { TenderZone } from "@/lib/tenders/zones";

export type FillRow = {
  rowId: string;
  kind: string;
  hidden?: boolean;
  option?: boolean;
  addedByUser?: boolean;
  description?: string;
  subtotalKind?: string | null;
  unitPriceExcludingTax?: number | null;
  sourceRef?: { page?: number | null; bbox?: number[] | null } | null;
};
type PageSize = { page: number; width: number; height: number };
type Box = [number, number, number, number];
type Span = { left: number; right: number | null; textRight?: number };

const UNIT_WIDTH = 64;
const TOTAL_WIDTH = 74;
const GAP = 6;
const MARGIN = 10;
/** Room taken by the header drawn over the two added columns. */
const HEADER_HEIGHT = 12;

/** Points per unit of the stored boxes: OCR boxes of a scanned PDF are in pixels at 200 DPI, all others in page units. */
export function zoneUnitScale(sourceType: string): number {
  return sourceType === "pdf_scan" ? 72 / 200 : 1;
}

/** A photo's page is measured in pixels: sizes meant for an A4 page grow with it. */
export function pageUnit(width: number, sourceType: string): number {
  return sourceType === "image" ? Math.max(1, width / 595) : 1;
}

/** Right edge of a price written in a printed column: just past its heading, so the table's borders stay visible. */
export function priceColumnRight(left: number, right: number | null | undefined, textRight: number | undefined, pageWidth: number): number {
  const limit = Math.min(right ?? pageWidth - 20, pageWidth - 2);
  return typeof textRight === "number" ? Math.min(limit, Math.max(textRight + 4, left + 52)) : limit;
}

export function hasPriceZone(zones: readonly TenderZone[], rowId: string): boolean {
  return zones.some((zone) => zone.rowId === rowId && (zone.kind === "unit_price" || zone.kind === "line_total"));
}

function columnsOf(columnMap: unknown): Map<string, Span> {
  const result = new Map<string, Span>();
  const columns = columnMap && typeof columnMap === "object" ? (columnMap as { columns?: unknown }).columns : null;
  if (!Array.isArray(columns)) return result;
  for (const column of columns as Array<{ role?: unknown; left?: unknown; right?: unknown; textRight?: unknown }>) {
    if (typeof column?.role !== "string") continue;
    result.set(column.role, {
      left: typeof column.left === "number" && Number.isFinite(column.left) ? column.left : 0,
      right: typeof column.right === "number" && Number.isFinite(column.right) ? column.right : null,
      ...(typeof column.textRight === "number" ? { textRight: column.textRight } : {}),
    });
  }
  return result;
}

export function fillMissingZones(params: {
  rows: readonly FillRow[];
  zones: readonly TenderZone[];
  columnMap: unknown;
  /** Sizes in the units of the zones (PDF points; pixels for a photo). */
  pages: readonly PageSize[];
  sourceType: string;
  /** Articles whose price is already printed on the original (priced options): nothing to write. */
  printedRowIds?: ReadonlySet<string>;
  /** Other text of the table lines (source units), so the added columns never cover it. */
  occupied?: ReadonlyArray<{ page?: number | null; bbox?: number[] | null }>;
  /** The document prints its own « TOTAL » line (lib/tenders/zones-labels.ts): no other one is added. */
  totalPrinted?: boolean;
  makeId: () => string;
}): TenderZone[] {
  const { rows, zones, pages, sourceType, makeId } = params;
  const scale = zoneUnitScale(sourceType);
  const pageOf = new Map(pages.map((page) => [page.page, page]));
  const boxOf = (ref: FillRow["sourceRef"]): { page: number; box: Box } | null => {
    if (!ref?.page || !pageOf.has(ref.page) || !Array.isArray(ref.bbox) || ref.bbox.length < 4) return null;
    return { page: ref.page, box: ref.bbox.slice(0, 4).map((value) => value * scale) as Box };
  };
  const missing = rows.flatMap((row) => {
    if (row.kind !== "item" || row.hidden || row.addedByUser || params.printedRowIds?.has(row.rowId) || hasPriceZone(zones, row.rowId)) return [];
    const place = boxOf(row.sourceRef);
    return place ? [{ row, ...place }] : [];
  });
  if (missing.length === 0) return [];

  const added: TenderZone[] = [];
  const add = (kind: TenderZone["kind"], rowId: string | null, page: number, bbox: Box, text: string | null = null, fontSize: number | null = null) =>
    added.push({ zoneId: makeId(), rowId, kind, page, bbox: bbox.map((value) => Math.round(value * 100) / 100) as Box, userPlaced: false, fontSize, text });

  // 1. The printed price columns.
  const columns = columnsOf(params.columnMap);
  const unitColumn = columns.get("unitPrice");
  const totalColumn = columns.get("total");
  if (unitColumn || totalColumn) {
    for (const { row, page, box } of missing) {
      const width = pageOf.get(page)!.width;
      const minHeight = 8 * pageUnit(width, sourceType);
      for (const [kind, span] of [["unit_price", unitColumn], ["line_total", totalColumn]] as const) {
        if (!span) continue;
        const left = span.left * scale + 1;
        const right = priceColumnRight(left, span.right === null ? null : span.right * scale, span.textRight === undefined ? undefined : span.textRight * scale, width) - 1;
        if (right - left > 12) add(kind, row.rowId, page, [left, box[1], right - left, Math.max(box[3], minHeight)]);
      }
    }
    return added;
  }

  // 2. The dotted fields found for the other articles.
  const fieldOf = (kind: TenderZone["kind"]) => {
    const found = zones.filter((zone) => zone.kind === kind && !zone.userPlaced).sort((a, b) => a.bbox[0] - b.bbox[0]);
    return found.length > 0 ? found[Math.floor(found.length / 2)].bbox : null;
  };
  const unitField = fieldOf("unit_price");
  const totalField = fieldOf("line_total");
  if (unitField || totalField) {
    for (const { row, page, box } of missing) {
      if (unitField) add("unit_price", row.rowId, page, [unitField[0], box[1], unitField[2], unitField[3]]);
      if (totalField) add("line_total", row.rowId, page, [totalField[0], box[1], totalField[2], totalField[3]]);
    }
    return added;
  }

  // 3 / 4. Two columns right of the table, at the same place on every page.
  const lastColumnLeft = Math.max(0, ...[...columns.values()].map((span) => span.left * scale));
  const placedPages = [...new Set(missing.map((entry) => entry.page))];
  const everything = [...rows.map((row) => boxOf(row.sourceRef)), ...(params.occupied ?? []).map((entry) => boxOf(entry))].filter((entry): entry is { page: number; box: Box } => entry !== null);
  const sameLine = (a: Box, b: Box) => a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
  for (const pageNumber of placedPages) {
    const { width } = pageOf.get(pageNumber)!;
    const unit = pageUnit(width, sourceType);
    const contentRight = Math.max(
      lastColumnLeft + 45 * unit,
      ...missing.map((entry) => entry.box[0] + entry.box[2]),
      ...everything.filter((entry) => missing.some((item) => item.page === entry.page && sameLine(item.box, entry.box))).map((entry) => entry.box[0] + entry.box[2])
    );
    const needed = (UNIT_WIDTH + GAP + TOTAL_WIDTH + MARGIN) * unit;
    const inside = contentRight + 2 * MARGIN * unit + needed <= width;
    const start = inside ? contentRight + 2 * MARGIN * unit : width + MARGIN * unit;
    const unitLeft = start;
    const totalLeft = start + (UNIT_WIDTH + GAP) * unit;
    const lines = missing.filter((entry) => entry.page === pageNumber);
    const top = Math.min(...lines.map((entry) => entry.box[1]));
    const headerTop = Math.max(0, top - (HEADER_HEIGHT + 4) * unit);
    const headerFont = Math.min(24, 8 * unit);
    add("free_text", null, pageNumber, [unitLeft, headerTop, UNIT_WIDTH * unit, HEADER_HEIGHT * unit], "P.U. HT", headerFont);
    add("free_text", null, pageNumber, [totalLeft, headerTop, TOTAL_WIDTH * unit, HEADER_HEIGHT * unit], "Montant HT", headerFont);
    for (const { row, box } of lines) {
      const height = Math.max(box[3], 9 * unit);
      add("unit_price", row.rowId, pageNumber, [unitLeft, box[1], UNIT_WIDTH * unit, height]);
      add("line_total", row.rowId, pageNumber, [totalLeft, box[1], TOTAL_WIDTH * unit, height]);
    }
    // The bordereau's total under the last article, when the document has no place for it.
    if (pageNumber === placedPages[placedPages.length - 1] && !params.totalPrinted && !zones.some((zone) => zone.kind === "total")) {
      const last = Math.max(...lines.map((entry) => entry.box[1] + entry.box[3]));
      const box: Box = [totalLeft, last + 8 * unit, TOTAL_WIDTH * unit, 11 * unit];
      const free = box[1] + box[3] <= pageOf.get(pageNumber)!.height && (!inside || !everything.some((entry) => entry.page === pageNumber && sameLine(entry.box, box) && entry.box[0] + entry.box[2] > unitLeft));
      if (free) {
        add("free_text", null, pageNumber, [unitLeft, box[1], UNIT_WIDTH * unit, box[3]], "TOTAL HT", headerFont);
        add("total", null, pageNumber, box);
      }
    }
  }
  return added;
}
