/**
 * Client spec 21 Dec 2026 §2.3: price zones of a « Bordereau de soumission » read from the PDF text layer. Pure.
 *
 *  - a position (item row): the dotted fields of its line in the « Prix unitaire » and « Montant » columns → unit_price
 *    and line_total zones; when the cell is blank (no dots) but the columns are known, the column itself on that line;
 *  - « P.u.e.t.l. : …… » under it → price_in_words; « Marque et produit proposé : …… » → proposed_product;
 *  - « À REPORTER : …… » (bottom of a page) → carry_forward; « REPORT : …… » (top of the next page) → carried;
 *    « TOTAL … : …… » → total.
 *
 * Zones are in the units of `pages`, top-left origin (scans: pixels, converted by the pipeline). An article without a
 * dotted field nor a price column gets its position from zones-fill.ts. Every zone can be moved by the user afterwards.
 */
import type { DraftRow } from "@/lib/tenders/classify";
import type { RawLine } from "@/lib/tenders/extract/types";
import { clampZoneBox, isDottedField, subtotalKindOf, type TenderZone, type TenderZoneKind } from "@/lib/tenders/zones";
import { priceColumnRight } from "@/lib/tenders/zones-fill";

type Box = [number, number, number, number];
type Page = { page: number; width: number; height: number };

const PAD = 1;

function union(boxes: readonly Box[]): Box {
  const left = Math.min(...boxes.map((box) => box[0]));
  const top = Math.min(...boxes.map((box) => box[1]));
  const right = Math.max(...boxes.map((box) => box[0] + box[2]));
  const bottom = Math.max(...boxes.map((box) => box[1] + box[3]));
  return [left, top, right - left, bottom - top];
}

/** Cells of a line with their box (physical PDF lines only). */
function cellsOf(line: RawLine): Array<{ text: string; box: Box }> {
  const cells = line.cells ?? [];
  const boxes = line.cellBoxes ?? [];
  return cells.map((text, index) => ({ text, box: (boxes[index] as Box | undefined) ?? null })).filter((cell): cell is { text: string; box: Box } => Boolean(cell.box));
}

/** The part of a cell after its label (« P.u.e.t.l. : ……… » in one cell): estimated from the character count. */
function afterLabel(cell: { text: string; box: Box }, labelLength: number, endLength = cell.text.length): Box {
  const perChar = cell.box[2] / Math.max(1, cell.text.length);
  const x = cell.box[0] + perChar * labelLength;
  return [x, cell.box[1], Math.max(perChar * (endLength - labelLength), 12), cell.box[3]];
}

/** Dotted area of a « label : …… » line: separate dotted cells, else the dots inside the label cell. */
function dottedArea(line: RawLine, label: RegExp): Box | null {
  const cells = cellsOf(line);
  const dotted = cells.filter((cell) => isDottedField(cell.text));
  if (dotted.length > 0) return union(dotted.map((cell) => cell.box));
  const first = cells.find((cell) => label.test(cell.text));
  if (!first) return null;
  const labelMatch = first.text.match(label);
  const dots = first.text.match(/[.…_·]{3,}/u);
  if (!labelMatch || !dots || dots.index === undefined) return null;
  return afterLabel(first, dots.index, dots.index + dots[0].length);
}

function zoneFromColumn(line: RawLine, role: "unitPrice" | "total", page: Page): Box | null {
  const span = line.roleSpans?.[role];
  const bbox = line.sourceRef.bbox;
  if (!span || !bbox) return null;
  const left = span[0];
  const right = priceColumnRight(left, span[1], line.roleTextRights?.[role], page.width);
  if (!(right > left)) return null;
  return [left + PAD, bbox[1], right - left - 2 * PAD, Math.max(bbox[3], 8)];
}

/** « TOTAL HT » printed with an empty amount cell: a place for the total (a TTC, VAT or lot total is not). */
function isBlankTotal(line: RawLine): boolean {
  return Boolean(line.roleSpans?.total) && /^total(\s+(g[ée]n[ée]ral|h\.?\s*t\.?(v\.?a\.?)?|hors\s+(taxes?|tva)|du\s+bordereau))*\s*:?$/iu.test(line.text.trim());
}

/** The line of a position that carries its quantity (wrapped designations: the line with the numbers). */
export function quantityLine(draft: DraftRow, lines: readonly RawLine[]): RawLine | null {
  const own = draft.sourceLineIndexes.map((index) => lines[index]).filter(Boolean);
  return own.find((line) => line.columns?.quantity || line.columns?.unit) ?? own.find((line) => cellsOf(line).some((cell) => isDottedField(cell.text))) ?? own[0] ?? null;
}

export function detectZones(params: { lines: readonly RawLine[]; drafts: readonly DraftRow[]; rowIds: readonly string[]; pages: readonly Page[]; makeId: () => string }): TenderZone[] {
  const { lines, drafts, rowIds, pages, makeId } = params;
  const pageOf = new Map(pages.map((page) => [page.page, page]));
  const zones: TenderZone[] = [];
  const add = (kind: TenderZoneKind, rowId: string | null, pageNumber: number | null | undefined, box: Box | null) => {
    if (!box || !pageNumber) return;
    const page = pageOf.get(pageNumber);
    if (!page) return;
    zones.push({ zoneId: makeId(), rowId, kind, page: pageNumber, bbox: clampZoneBox(box, page), userPlaced: false, fontSize: null, text: null });
  };

  drafts.forEach((draft, index) => {
    const rowId = rowIds[index] ?? null;
    if (draft.kind === "item" && !draft.option) {
      const line = quantityLine(draft, lines);
      const pageNumber = line?.sourceRef.page ?? null;
      const page = pageNumber ? pageOf.get(pageNumber) : undefined;
      if (line && page) {
        const cells = cellsOf(line);
        const dotted = cells.filter((cell) => isDottedField(cell.text));
        const inRole = (cell: { box: Box }, role: "unitPrice" | "total") => {
          const span = line.roleSpans?.[role];
          if (!span) return false;
          const right = span[1] ?? Number.POSITIVE_INFINITY;
          const middle = cell.box[0] + cell.box[2] / 2;
          return middle >= span[0] && middle <= right;
        };
        let unit = dotted.find((cell) => inRole(cell, "unitPrice"))?.box ?? null;
        let total = dotted.find((cell) => inRole(cell, "total"))?.box ?? null;
        if (!line.roleSpans?.unitPrice && !line.roleSpans?.total && dotted.length > 0) {
          // No header: the dotted cells after the numbers, left to right (price, then amount).
          const sorted = [...dotted].sort((a, b) => a.box[0] - b.box[0]);
          unit = sorted.length >= 2 ? sorted[sorted.length - 2].box : sorted[0].box;
          total = sorted.length >= 2 ? sorted[sorted.length - 1].box : null;
        }
        // The quantity must be printed for a blank price cell to be a price zone (a title row has none).
        const priced = draft.quantity !== null || Boolean(draft.mention);
        add("unit_price", rowId, pageNumber, unit ?? (priced ? zoneFromColumn(line, "unitPrice", page) : null));
        add("line_total", rowId, pageNumber, total ?? (priced ? zoneFromColumn(line, "total", page) : null));
      }
      for (const extra of draft.zoneLines ?? []) {
        const extraLine = lines[extra.index];
        if (!extraLine) continue;
        const label = extra.kind === "price_in_words" ? /p\.?\s*u\.?\s*e\.?\s*t\.?\s*l\.?\s*:?|en\s+toutes\s+lettres\s*:?/iu : /marque\s+et\s+produit\s+propos[ée]s?\s*:?/iu;
        add(extra.kind, rowId, extraLine.sourceRef.page, dottedArea(extraLine, label));
      }
      return;
    }
    // Carry-overs and the total of the bordereau.
    const kind = subtotalKindOf(draft.description);
    if (kind === null || draft.kind === "item") return;
    const line = lines[draft.sourceLineIndexes[0]];
    if (!line) return;
    const pageNumber = line.sourceRef.page ?? null;
    const page = pageNumber ? pageOf.get(pageNumber) : undefined;
    if (!page) return;
    const dotted = cellsOf(line).filter((cell) => isDottedField(cell.text));
    const area = dotted.length > 0 ? union(dotted.map((cell) => cell.box)) : kind === "total" && !isBlankTotal(line) ? null : zoneFromColumn(line, "total", page);
    // A « Total » without a fill-in field is a printed total (an existing quote document), not a zone to fill.
    if (!area) return;
    add(kind === "carry_forward" ? "carry_forward" : kind === "carried" ? "carried" : "total", null, pageNumber, area);
  });
  return zones;
}
