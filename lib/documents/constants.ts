/**
 * M03/B4: Business Center documents (versioned files) and the project decision log.
 */
/**
 * Categories a person may set on an upload or an edit. M04/B5 (M04-D22): "tender_original" (appended) is set
 * only by the server (tender validated into a project, quote → project), so the "Original tender" badge
 * cannot be forged by an upload.
 */
export const USER_DOCUMENT_CATEGORIES = ["contract", "plan", "photo", "quote", "invoice", "report", "admin", "other"] as const;
export const DOCUMENT_CATEGORIES = [...USER_DOCUMENT_CATEGORIES, "tender_original"] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

/**
 * Client spec 21 Dec 2026 §2.6: the company's administrative documents (RC / decennial insurance, AED / ACD / CCSS
 * certificates…), with an expiry date: reminded 30 and 7 days before, attached to a tender answer in one click.
 */
export const ADMIN_DOCUMENT_TYPES = ["insurance_rc", "insurance_decennale", "cert_vat_aed", "cert_tax_acd", "cert_social_ccss", "other"] as const;
export type AdminDocumentType = (typeof ADMIN_DOCUMENT_TYPES)[number];
export const ADMIN_DOCUMENT_REMINDER_DAYS = [30, 7] as const;

/** Versions are append-only; a document keeps at most this many (M03 §4.4). */
export const MAX_DOCUMENT_VERSIONS = 100;

/** sha256 + real size are computed server-side by streaming the stored object (≤ the documents upload limit). */
export const DOCUMENT_HASH_MAX_BYTES = 25 * 1024 * 1024;

/** A decision can be edited (and deleted) by its author during this window; administrators may soft-delete later. */
export const DECISION_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Roles that may soft-delete any decision at any time (audited). */
export const DECISION_ADMIN_ROLES = new Set(["administrator", "super_admin"]);

export function decisionEditable(createdAt: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!createdAt) return false;
  const created = new Date(createdAt).getTime();
  return Number.isFinite(created) && now.getTime() - created < DECISION_EDIT_WINDOW_MS;
}

/** Original file name from a documents storage key (`…/<uuid>-<name>`), used when the client sends none. */
export function fileNameFromStorageKey(key: string): string {
  const last = key.split("/").pop() ?? "file";
  const match = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-(.+)$/i.exec(last);
  return match ? match[1] : last;
}

/** File extension → MIME type, used when the browser/client gives none (client-safe, M03/F5). */
export const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  txt: "text/plain",
  csv: "text/csv",
  zip: "application/zip",
  dwg: "image/vnd.dwg",
  dxf: "application/dxf",
  // Garage sector (§9): imported e-mails.
  eml: "message/rfc822",
  msg: "application/vnd.ms-outlook",
};

export function guessDocumentMimeType(fileName: string): string | null {
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXTENSION[extension] ?? null;
}
