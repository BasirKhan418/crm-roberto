import { NextResponse } from "next/server";

import { DEFAULT_PRESIGN_EXPIRES_SECONDS, getStorageDriver } from "@/lib/storage/driver";
import { missingFileResponse } from "@/lib/storage/missing-file";
import { createI18nKey } from "@/lib/i18n/messages";

/** Presigned download URLs never live longer than this (00-GROUND-RULES §3.6). */
export const MAX_DOWNLOAD_URL_SECONDS = DEFAULT_PRESIGN_EXPIRES_SECONDS;

export type FileDownloadResult =
  | { ok: true; url: string; expiresIn: number; response: NextResponse }
  | { ok: false; response: NextResponse };

function notFound(): FileDownloadResult {
  return {
    ok: false,
    response: NextResponse.json({ success: false, message: createI18nKey("serverMessages.attachmentNotFound") }, { status: 404 }),
  };
}

/**
 * M01/B6 authorized download: the file record must belong to the caller's company (else 404, never
 * revealing existence) and have a storage key; returns a redirect to a presigned GET URL valid at most
 * 300 s, with Content-Disposition built from the original file name.
 * `companyId` comes from the session (authorizer / accountant session), never from the request.
 */
export async function authorizeFileDownload(params: {
  companyId: unknown;
  fileRecord: { companyId?: unknown } | null | undefined;
  key: string | null | undefined;
  fileName?: string | null;
  contentType?: string | null;
  disposition?: "inline" | "attachment";
  expiresIn?: number;
}): Promise<FileDownloadResult> {
  const sessionCompanyId = params.companyId ? String(params.companyId) : "";
  const recordCompanyId = params.fileRecord?.companyId ? String(params.fileRecord.companyId) : "";
  const key = String(params.key ?? "").trim();

  if (!params.fileRecord || !sessionCompanyId || !recordCompanyId || recordCompanyId !== sessionCompanyId || !key) {
    return notFound();
  }

  const expiresIn = Math.min(
    MAX_DOWNLOAD_URL_SECONDS,
    Math.max(1, Math.floor(params.expiresIn ?? MAX_DOWNLOAD_URL_SECONDS))
  );
  // Client report 29 Dec 2026: checked before the browser is sent to the storage, whose error page is raw XML.
  if (!(await getStorageDriver().exists(key))) return { ok: false, response: await missingFileResponse() };
  const url = await getStorageDriver().presignGet({
    key,
    expiresIn,
    downloadFileName: params.fileName || "attachment",
    disposition: params.disposition ?? "inline",
    contentType: params.contentType || undefined,
  });

  const response = NextResponse.redirect(url, 302);
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return { ok: true, url, expiresIn, response };
}
