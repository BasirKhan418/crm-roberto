/**
 * M04: tender (bill of quantities) constants shared by the model, the repository, the routes and the UI.
 * Client-safe (no server imports).
 */
export const TENDER_STATUSES = ["uploaded", "queued", "extracting", "review", "validated", "failed", "archived"] as const;
export type TenderStatus = (typeof TENDER_STATUSES)[number];

export const TENDER_SOURCE_TYPES = ["xlsx", "csv", "docx", "pdf_text", "pdf_scan", "image"] as const;
export type TenderSourceType = (typeof TENDER_SOURCE_TYPES)[number];

export const TENDER_ROW_KINDS = ["section", "item", "note", "subtotal"] as const;
export type TenderRowKind = (typeof TENDER_ROW_KINDS)[number];

export const TENDER_ISSUE_CODES = [
  "numbering_gap",
  "unit_unknown",
  "qty_unparsed",
  "text_mismatch",
  "low_ocr_confidence",
  "unassigned",
] as const;
export type TenderIssueCode = (typeof TENDER_ISSUE_CODES)[number];

/** A BOQ above this many rows is refused with a clear message (M04 §4.1). */
export const MAX_TENDER_ROWS = 5000;

/** Upload limit of a tender original (M04/B2). */
export const TENDER_MAX_UPLOAD_BYTES = 30 * 1024 * 1024;

export const TENDER_ALLOWED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "image/jpeg",
  "image/png",
  "image/heic",
  "image/webp",
] as const;

/** Extensions accepted by the upload dialog (`accept` attribute) and used when the browser gives no MIME type. */
export const TENDER_EXTENSIONS: Record<string, (typeof TENDER_ALLOWED_MIME_TYPES)[number]> = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  csv: "text/csv",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
  webp: "image/webp",
};

export const TENDER_ACCEPT_ATTRIBUTE = [...Object.keys(TENDER_EXTENSIONS).map((extension) => `.${extension}`), ...TENDER_ALLOWED_MIME_TYPES].join(",");

/** Statuses during which the UI polls GET /api/tenders/[id]/status. */
export const TENDER_POLLING_STATUSES: readonly TenderStatus[] = ["uploaded", "queued", "extracting"];

/** Source type from the MIME type (PDFs are refined to pdf_text / pdf_scan by inspecting the text layer). */
export function sourceTypeForMime(mimeType: string): TenderSourceType | "pdf" | null {
  switch (mimeType) {
    case "application/pdf":
      return "pdf";
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    case "application/vnd.ms-excel":
      return "xlsx";
    case "text/csv":
      return "csv";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return "docx";
    case "image/jpeg":
    case "image/png":
    case "image/heic":
    case "image/webp":
      return "image";
    default:
      return null;
  }
}
