/**
 * Client report 29 Dec 2026: a stored file that is not there (the storage account that held the older files was blocked).
 * The record stays right and only the file is missing, so nobody may see a storage error page or « internal server error »:
 * the API answers 404 with code « file_missing », and a file opened in a browser tab gets a readable page.
 */
import { NextResponse } from "next/server";

import { createI18nKey, translate, type TranslationLocale } from "@/lib/i18n/messages";

export const FILE_MISSING_CODE = "file_missing";
export const FILE_MISSING_MESSAGE = "fileRecovery.missing.message";

export class StoredFileMissingError extends Error {
  readonly code = FILE_MISSING_CODE;
  constructor(readonly storageKey: string) {
    super("Stored file missing");
    this.name = "StoredFileMissingError";
  }
}

export function isMissingFile(error: unknown): error is StoredFileMissingError {
  return error instanceof StoredFileMissingError || (error as { name?: string } | null)?.name === "StoredFileMissingError";
}

/** The error of a storage that does not hold the object (S3: NoSuchKey / NotFound; local folder: ENOENT). */
export function isNotFoundInStorage(error: unknown): boolean {
  const value = error as { name?: string; code?: string; $metadata?: { httpStatusCode?: number } } | null;
  return value?.name === "NoSuchKey" || value?.name === "NotFound" || value?.code === "ENOENT" || value?.$metadata?.httpStatusCode === 404;
}

export function missingFileJson(): NextResponse {
  return NextResponse.json({ success: false, code: FILE_MISSING_CODE, message: createI18nKey(FILE_MISSING_MESSAGE) }, { status: 404, headers: { "Cache-Control": "no-store" } });
}

const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character] as string);

export function missingFilePage(locale: TranslationLocale): NextResponse {
  const text = (key: string) => escapeHtml(translate(locale, `fileRecovery.missing.${key}`));
  const html = `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${text("title")}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f8fb;color:#0f172a;font:16px/1.5 system-ui,sans-serif}main{max-width:32rem;margin:16px;padding:32px;background:#fff;border:1px solid #dbe1ea;border-radius:16px}h1{margin:0 0 8px;font-size:22px}p{margin:0 0 12px;color:#334155}</style></head><body><main><h1>${text("title")}</h1><p>${text("message")}</p><p>${text("safe")}</p></main></body></html>`;
  return new NextResponse(html, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } });
}

/** A page when a browser opens the address (tab, frame), JSON for everything else. */
export async function missingFileResponse(): Promise<NextResponse> {
  try {
    const { headers } = await import("next/headers");
    const list = await headers();
    const target = list.get("sec-fetch-dest");
    const opened = target ? target === "document" || target === "iframe" : (list.get("accept") ?? "").includes("text/html");
    if (opened) return missingFilePage(/^en\b/i.test(list.get("accept-language") ?? "") ? "en" : "fr");
  } catch {
    // Outside a request (scripts, tests): the JSON answer.
  }
  return missingFileJson();
}
