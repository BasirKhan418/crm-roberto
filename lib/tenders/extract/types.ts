/**
 * M04/B3: output of every extraction engine: the lines of the source IN SOURCE ORDER, never reordered and never
 * dropping a non-empty line (a detected table header row is not a BOQ line: it becomes the column map instead).
 */
export type ColumnRole = "number" | "description" | "unit" | "quantity" | "unitPrice" | "total" | "vat";

export type SourceRef = {
  page?: number | null;
  sheet?: string | null;
  cell?: string | null;
  line?: number | null;
  /** [x, y, width, height] in page units (PDF points or image pixels) for the review highlight. */
  bbox?: number[];
};

export type RawLine = {
  /** Visible text of the whole line (cells joined by a space), whitespace collapsed. */
  text: string;
  /** Non-empty cell texts in column order (grids, PDF/OCR column segments). */
  cells?: string[];
  /** Cells mapped to their role through the detected header (grids and PDFs with a header row). */
  columns?: Partial<Record<ColumnRole, string>>;
  /** Raw numeric value of the quantity cell when the source stores numbers (XLSX). */
  quantityValue?: number | null;
  /** Raw numeric values of the unit price / total / VAT cells when the source stores numbers (XLSX). */
  unitPriceValue?: number | null;
  totalValue?: number | null;
  vatValue?: number | null;
  /** Left edge of the line / of its description, used to merge wrapped continuation lines (PDF, OCR). */
  x?: number | null;
  /** Left edge of each cell (same order as `cells`), physical lines only. */
  cellX?: number[];
  /**
   * Client spec 21 Dec 2026 §2.3: box of each cell ([x, y, width, height], same order as `cells`, top-left origin, page
   * units) and the x range of the price columns under the current header, to place the price zones of the original.
   */
  cellBoxes?: number[][];
  roleSpans?: Partial<Record<ColumnRole, [number, number | null]>>;
  /** Right edge of the printed heading of each column. */
  roleTextRights?: Partial<Record<ColumnRole, number>>;
  /** Physical line (PDF/OCR) vs logical row (XLSX/CSV/DOCX table): only physical lines can wrap. */
  physical?: boolean;
  sourceRef: SourceRef;
  /** 0–1, OCR only. */
  ocrConfidence?: number;
};

export type ColumnMap = Partial<Record<ColumnRole, string>>;

export type EngineResult = {
  lines: RawLine[];
  /** Column of each role (XLSX letters, CSV/DOCX indexes, PDF x ranges) plus the header text per sheet/table. */
  columnMap: Record<string, unknown> | null;
  /** Repeated page headers / footers removed from PDFs (text, once). */
  removedHeaders: string[];
  headerDetected: boolean;
  ocrMeanConfidence: number | null;
  method: string[];
  /** Client spec 21 Dec 2026 §2.3: size of each page (PDF points; pixels for the OCR engine). */
  pages?: Array<{ page: number; width: number; height: number }>;
};

/** Whitespace normalisation only (M04 §9: never change source text): trims and collapses runs of spaces. */
export function normalizeSpaces(text: string): string {
  return text.replace(/[\s   ]+/g, " ").trim();
}
