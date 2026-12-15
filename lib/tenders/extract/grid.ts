/**
 * M04/B3: grid sources (XLSX sheets, CSV, DOCX tables) → RawLines. The header row (detected in the first
 * HEADER_SCAN_ROWS rows) becomes the column map; every other non-empty row becomes one line in order, the rows
 * below the header with their cells mapped to roles. Without a header, rows keep their cells in order (classification reads the text). Pure.
 */
import { detectHeaderRow } from "@/lib/tenders/extract/header";
import { normalizeSpaces, type ColumnRole, type RawLine, type SourceRef } from "@/lib/tenders/extract/types";

export const HEADER_SCAN_ROWS = 40;

export type GridCell = { text: string; value?: number | null; ref?: string };
export type GridRow = { cells: GridCell[]; sourceRef: SourceRef };

export type GridResult = {
  lines: RawLine[];
  header: { rowIndex: number; columns: Partial<Record<ColumnRole, number>>; labels: string[] } | null;
};

export function gridToLines(rows: readonly GridRow[]): GridResult {
  let header: GridResult["header"] = null;
  for (let index = 0; index < Math.min(rows.length, HEADER_SCAN_ROWS); index += 1) {
    const texts = rows[index].cells.map((cell) => normalizeSpaces(cell.text));
    const columns = detectHeaderRow(texts);
    if (columns) {
      header = { rowIndex: index, columns, labels: texts };
      break;
    }
  }

  const lines: RawLine[] = [];
  rows.forEach((row, index) => {
    if (header && index === header.rowIndex) return;
    const texts = row.cells.map((cell) => normalizeSpaces(cell.text));
    const nonEmpty = texts.filter(Boolean);
    if (nonEmpty.length === 0) return;
    // A header repeated further down the sheet (printed tables) is not a BOQ line either.
    if (header && index > header.rowIndex && detectHeaderRow(texts)) return;

    const line: RawLine = { text: nonEmpty.join(" "), cells: nonEmpty, sourceRef: row.sourceRef, physical: false };
    // Rows above the header (titles, preamble) are kept as plain lines; only the table rows are column-mapped.
    if (header && index > header.rowIndex) {
      const columns: Partial<Record<ColumnRole, string>> = {};
      for (const [role, column] of Object.entries(header.columns) as Array<[ColumnRole, number]>) {
        const text = texts[column] ?? "";
        if (text) columns[role] = text;
      }
      // Text in columns the header does not map (e.g. a wrapped title in an unnamed column) joins the description.
      const mapped = new Set(Object.values(header.columns));
      const extra = texts.filter((text, column) => text && !mapped.has(column));
      if (extra.length > 0) columns.description = [columns.description, ...extra].filter(Boolean).join(" ");
      line.columns = columns;
      const numericCell = (role: ColumnRole): number | undefined => {
        const column = header?.columns[role];
        const cell = column !== undefined ? row.cells[column] : undefined;
        return cell && typeof cell.value === "number" ? cell.value : undefined;
      };
      const quantityValue = numericCell("quantity");
      if (quantityValue !== undefined) line.quantityValue = quantityValue;
      const unitPriceValue = numericCell("unitPrice");
      if (unitPriceValue !== undefined) line.unitPriceValue = unitPriceValue;
      const totalValue = numericCell("total");
      if (totalValue !== undefined) line.totalValue = totalValue;
      const vatValue = numericCell("vat");
      if (vatValue !== undefined) line.vatValue = vatValue;
      const cellRef = header.columns.description !== undefined ? row.cells[header.columns.description]?.ref : undefined;
      if (cellRef) line.sourceRef = { ...line.sourceRef, cell: cellRef };
    }
    lines.push(line);
  });
  return { lines, header };
}
