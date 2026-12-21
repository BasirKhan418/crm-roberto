/**
 * M04/B3: XLSX / XLS engine. Sheets in workbook order; each sheet is a grid (formatted text `w`, raw numeric `v`);
 * merged cells keep the top-left value only (the other cells of the merge are empty in the file). sourceRef
 * {sheet, cell: "B12"}. Server only (xlsx).
 */
import * as XLSX from "xlsx";

import { gridToLines, type GridRow } from "@/lib/tenders/extract/grid";
import type { EngineResult, RawLine } from "@/lib/tenders/extract/types";

export function extractXlsx(bytes: Uint8Array): EngineResult {
  const workbook = XLSX.read(bytes, { type: "array", cellDates: false, cellNF: false, cellText: true });
  const lines: RawLine[] = [];
  const columnMap: Record<string, unknown> = {};
  let headerDetected = false;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet || !sheet["!ref"]) continue;
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    const rows: GridRow[] = [];
    for (let r = range.s.r; r <= range.e.r; r += 1) {
      const cells = [];
      for (let c = range.s.c; c <= range.e.c; c += 1) {
        const address = XLSX.utils.encode_cell({ r, c });
        const cell = sheet[address] as XLSX.CellObject | undefined;
        const text = cell ? String(cell.w ?? (cell.v ?? "")) : "";
        cells.push({ text, value: cell && cell.t === "n" && typeof cell.v === "number" ? cell.v : null, ref: address });
      }
      rows.push({ cells, sourceRef: { sheet: sheetName, cell: XLSX.utils.encode_cell({ r, c: range.s.c }), line: r + 1 } });
    }
    const grid = gridToLines(rows);
    if (grid.header) {
      headerDetected = true;
      columnMap[sheetName] = {
        ...Object.fromEntries(Object.entries(grid.header.columns).map(([role, column]) => [role, XLSX.utils.encode_col(range.s.c + (column as number))])),
        // Client spec 21 Dec 2026 §2.4: where to add the price columns of a sheet that has none (priced-file.ts).
        headerLine: rows[grid.header.rowIndex]?.sourceRef.line ?? null,
        lastColumn: XLSX.utils.encode_col(range.e.c),
      };
    }
    lines.push(...grid.lines);
  }

  return { lines, columnMap: Object.keys(columnMap).length ? columnMap : null, removedHeaders: [], headerDetected, ocrMeanConfidence: null, method: ["xlsx"] };
}
