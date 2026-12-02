/**
 * M04: user-safe extraction failures. The stored `extraction.error` is an i18n key (tenders.errors.<code>), never
 * a stack trace or a library message.
 */
import { createI18nKey } from "@/lib/i18n/messages";

export const TENDER_ERROR_CODES = [
  "unsupported_source",
  "file_unreadable",
  "original_missing",
  "too_many_rows",
  "no_rows",
  "queue_unavailable",
  "extraction_failed",
] as const;
export type TenderErrorCode = (typeof TENDER_ERROR_CODES)[number];

export class TenderExtractionError extends Error {
  readonly code: TenderErrorCode;

  constructor(code: TenderErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "TenderExtractionError";
    this.code = code;
  }
}

export function tenderErrorKey(code: TenderErrorCode): string {
  return createI18nKey(`tenders.errors.${code}`);
}

/** Any thrown value → the stored, user-safe error key. */
export function userSafeTenderError(error: unknown): string {
  return tenderErrorKey(error instanceof TenderExtractionError ? error.code : "extraction_failed");
}
