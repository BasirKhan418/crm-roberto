/**
 * Client report 27 Dec 2026 P1-03: the fields a bordereau announces with a LABEL, whatever is printed after it — dots,
 * a drawn line (invisible in the text layer), dots on the next line, or nothing:
 *  - « P.u.e.t.l. : » → the unit price in words, « Marque et produit proposé (fiche technique à joindre) : » → the
 *    product, both of the article printed above;
 *  - « À REPORTER », « REPORT », « TOTAL … » → the amount, under the « Montant » fields of the articles.
 *
 * Completes lib/tenders/zones-detect.ts (which reads the dots) and zones-fill.ts: a field that already has a zone is
 * never touched. Only the lines and the place of the articles are read, so a tender imported earlier is completed the
 * same way (zones-backfill.ts). Pure.
 */
import type { RawLine } from "@/lib/tenders/extract/types";
import { clampZoneBox, isCarryLabel, isDottedField, isTotalLabel, PRICE_IN_WORDS_PATTERN, PROPOSED_PRODUCT_PATTERN, subtotalKindOf, type TenderZone, type TenderZoneKind } from "@/lib/tenders/zones";
import { cellsOf, type Box, type Cell } from "@/lib/tenders/zones-cells";
import { hasPriceZone } from "@/lib/tenders/zones-fill";

export type LabelRow = {
  rowId: string;
  kind: string;
  number?: string | null;
  hidden?: boolean;
  addedByUser?: boolean;
  sourceRef?: { page?: number | null; bbox?: number[] | null; boxes?: number[][] | null } | null;
};
type PageSize = { page: number; width: number; height: number };

const GAP = 3;
const PAGE_MARGIN = 28;
/** A place narrower than this cannot hold a price in words or a product name. */
const TEXT_MIN_WIDTH = 90;
const AMOUNT_WIDTH = 74;
const AMOUNT_MIN_WIDTH = 34;
const AMOUNT_PATTERN = /\d[\d\s.\u00a0\u202f]*,\d{2}\b|\d+\.\d{2}\b/;

const right = (box: Box) => box[0] + box[2];
const bottom = (box: Box) => box[1] + box[3];
const onlyPunctuation = (text: string) => /^[\s:.\-–—()]*$/.test(text) && !isDottedField(text);

/** The free or dotted place after the label cell of a line, up to the next printed text. */
function placeAfter(cells: readonly Cell[], index: number, pageWidth: number): { box: Box; dotted: boolean } | null {
  let labelRight = right(cells[index].box);
  let limit = pageWidth - PAGE_MARGIN;
  const dotted: Box[] = [];
  for (const cell of cells.slice(index + 1)) {
    if (isDottedField(cell.text)) dotted.push(cell.box);
    else if (dotted.length === 0 && onlyPunctuation(cell.text)) labelRight = right(cell.box);
    else {
      limit = Math.min(limit, cell.box[0] - GAP);
      break;
    }
  }
  const height = cells[index].box[3];
  const top = cells[index].box[1];
  if (dotted.length > 0) {
    const left = Math.min(...dotted.map((box) => box[0]));
    return { dotted: true, box: [left, top, Math.max(...dotted.map(right)) - left, height] };
  }
  const left = labelRight + GAP;
  return limit > left ? { dotted: false, box: [left, top, limit - left, height] } : null;
}

/**
 * One total for the bordereau: a lone « TOTAL … », or the general one. The totals of several chapters are not it, nor
 * a total that is already printed.
 */
export function totalLineIndex(lines: readonly RawLine[], rows: ReadonlyArray<Pick<LabelRow, "kind" | "number">>): number | null {
  const roots = new Set(rows.filter((row) => row.kind === "item" && row.number).map((row) => (row.number as string).trim().split(/[.\-\s]/)[0]));
  const labels = lines.flatMap((line, index) => cellsOf(line).flatMap((cell) => (isTotalLabel(cell.text) && !AMOUNT_PATTERN.test(line.text) ? [{ index, text: cell.text }] : [])));
  const general = labels.filter((entry) => isTotalLabel(entry.text, { general: true }));
  if (general.length > 0) return general[general.length - 1].index;
  return labels.length === 1 && roots.size <= 1 ? labels[0].index : null;
}

export function labelZones(params: {
  lines: readonly RawLine[];
  rows: readonly LabelRow[];
  zones: readonly TenderZone[];
  /** Sizes in the units of `lines`. */
  pages: readonly PageSize[];
  /** Points per unit of `lines` (OCR lines are in pixels; the zones and the boxes of the rows are not). */
  scale?: number;
  makeId: () => string;
}): TenderZone[] {
  const { lines, rows, zones, makeId } = params;
  const scale = params.scale ?? 1;
  const pageOf = new Map(params.pages.map((page) => [page.page, page]));
  const added: TenderZone[] = [];
  const all = () => [...zones, ...added];
  const inLines = (zone: TenderZone): Box => zone.bbox.map((value) => value / scale) as Box;
  const add = (kind: TenderZoneKind, rowId: string | null, page: PageSize, box: Box) => {
    const size = { width: page.width * scale, height: page.height * scale };
    added.push({ zoneId: makeId(), rowId, kind, page: page.page, bbox: clampZoneBox(box.map((value) => value * scale), size), userPlaced: false, fontSize: null, text: null });
  };

  // The articles in reading order, by the place of their first line.
  const starts = rows
    .flatMap((row) => {
      if (row.kind !== "item" || row.addedByUser) return [];
      const stored = row.sourceRef?.boxes?.[0];
      if (stored && stored.length >= 5) return [{ row, page: stored[0], top: stored[2] / scale }];
      const { page, bbox } = row.sourceRef ?? {};
      return page && bbox && bbox.length >= 4 ? [{ row, page, top: bbox[1] }] : [];
    })
    .sort((a, b) => a.page - b.page || a.top - b.top);
  const ownerOf = (page: number, top: number) => starts.filter((start) => start.page < page || (start.page === page && start.top <= top + 2)).pop()?.row ?? null;

  // Where the amounts of the articles are written: the column of the carry-overs and of the total.
  const amountColumn = (page: number): { left: number; width: number } | null => {
    const totals = all().filter((zone) => zone.kind === "line_total" && zone.rowId);
    const own = totals.filter((zone) => zone.page === page);
    const boxes = (own.length > 0 ? own : totals).map(inLines).sort((a, b) => a[0] - b[0]);
    const middle = boxes[Math.floor(boxes.length / 2)];
    return middle ? { left: middle[0], width: middle[2] } : null;
  };
  const taken = (kinds: readonly TenderZoneKind[], page: number, box: Box) =>
    all().some((zone) => {
      if (zone.page !== page || !kinds.includes(zone.kind)) return false;
      const other = inLines(zone);
      return other[1] < bottom(box) + 2 && box[1] < bottom(other) + 2;
    });

  const totalLine = zones.some((zone) => zone.kind === "total") ? null : totalLineIndex(lines, rows);

  lines.forEach((line, lineIndex) => {
    const page = line.sourceRef.page ? pageOf.get(line.sourceRef.page) : undefined;
    if (!page) return;
    const cells = cellsOf(line);
    cells.forEach((cell, index) => {
      const words = PRICE_IN_WORDS_PATTERN.test(cell.text);
      const product = !words && PROPOSED_PRODUCT_PATTERN.test(cell.text);
      if (words || product) {
        const kind: TenderZoneKind = words ? "price_in_words" : "proposed_product";
        const row = ownerOf(page.page, cell.box[1]);
        if (!row || row.hidden || all().some((zone) => zone.rowId === row.rowId && zone.kind === kind)) return;
        // Nothing to write in words for an article that has no price of its own on the document.
        if (words && !hasPriceZone(all(), row.rowId)) return;
        const next = lines[lineIndex + 1];
        const nextCells = next && next.sourceRef.page === page.page ? cellsOf(next) : [];
        const nextBox = nextCells.length > 0 ? nextCells[0].box : null;
        const close = nextBox !== null && nextBox[1] - cell.box[1] <= cell.box[3] * 2.6;
        // « … (fiche technique à » / « joindre) : »: the label ends on the next line.
        const opened = (cell.text.match(/\(/g) ?? []).length > (cell.text.match(/\)/g) ?? []).length;
        const wrapped = opened && close && /\)/.test(nextCells[0].text);
        const own = wrapped ? null : placeAfter(cells, index, page.width);
        if (own?.dotted) return add(kind, row.rowId, page, own.box);
        // The dots alone on the next line.
        if (close && !wrapped && nextCells.every((entry) => isDottedField(entry.text))) {
          const left = nextCells[0].box[0];
          return add(kind, row.rowId, page, [left, nextCells[0].box[1], right(nextCells[nextCells.length - 1].box) - left, nextCells[0].box[3]]);
        }
        const place = wrapped ? placeAfter(nextCells, 0, page.width) : own;
        if (place && (place.dotted || place.box[2] >= TEXT_MIN_WIDTH)) return add(kind, row.rowId, page, place.box);
        // No room beside the label: under it, when nothing is printed there.
        const under: Box = [cell.box[0], bottom(cell.box) + 1, page.width - PAGE_MARGIN - cell.box[0], cell.box[3]];
        if (!nextBox || nextBox[1] >= bottom(under)) return add(kind, row.rowId, page, under);
        if (place && place.box[2] >= AMOUNT_MIN_WIDTH) add(kind, row.rowId, page, place.box);
        return;
      }

      const carry = isCarryLabel(cell.text) ? subtotalKindOf(cell.text) : null;
      const kind: TenderZoneKind | null = carry === "carry_forward" || carry === "carried" ? carry : lineIndex === totalLine && isTotalLabel(cell.text) ? "total" : null;
      if (!kind || taken([kind], page.page, cell.box)) return;
      const after = placeAfter(cells, index, page.width);
      if (after?.dotted) return add(kind, null, page, after.box);
      // An amount already printed on the line (a filled document): nothing to write.
      if (cells.slice(index + 1).some((entry) => /\d/.test(entry.text)) || AMOUNT_PATTERN.test(cell.text)) return;
      const column = amountColumn(page.page);
      if (column && column.left >= right(cell.box)) return add(kind, null, page, [column.left, cell.box[1], column.width, cell.box[3]]);
      if (after && after.box[2] >= AMOUNT_MIN_WIDTH) {
        // Against the right edge of the amounts when it is known, else right after the label.
        const edge = column ? Math.min(column.left + column.width, right(after.box)) : right(after.box);
        const width = Math.min(AMOUNT_WIDTH, edge - after.box[0]);
        if (width >= AMOUNT_MIN_WIDTH) add(kind, null, page, [column ? edge - width : after.box[0], cell.box[1], width, cell.box[3]]);
      }
    });
  });
  return added;
}
