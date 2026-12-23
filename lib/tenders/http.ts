/**
 * M04: shared helpers of the tender routes. The storage key of the original never leaves the server (downloads go
 * through GET /api/tenders/[id]/original); the extraction snapshot (rowsOriginal) is internal.
 */
import { NextResponse } from "next/server";

import type { TenderRecord } from "@/db/repository/tender";
import { tenderResponseView, type TenderResponseView } from "@/db/repository/tender-response";
import { createI18nKey } from "@/lib/i18n/messages";
import { pricedFingerprint } from "@/lib/tenders/priced-fingerprint";

type StoredFileView = { fileName: string; mimeType: string; sizeBytes: number; generatedAt: Date | null; /** Priced file only: prices or positions changed since it was made. */ stale?: boolean } | null;

export type TenderView = Omit<
  TenderRecord,
  "rowsOriginal" | "deletedAt" | "original" | "response" | "pricedFile" | "offerLetter" | "acceptance" | "closure" | "responseHistory" | "answerSendId" | "responseStatus"
> & {
  original: Omit<TenderRecord["original"], "storageKey">;
  /** Client spec 21 Dec 2026 §2 (AO): the answer, without any storage key. */
  responseView: TenderResponseView;
  pricedFile: StoredFileView;
  offerLetter: StoredFileView;
};

const storedFileView = (file: TenderRecord["pricedFile"]): StoredFileView =>
  file?.storageKey ? { fileName: file.fileName, mimeType: file.mimeType, sizeBytes: file.sizeBytes ?? 0, generatedAt: file.generatedAt ?? null } : null;

export function toTenderView(tender: TenderRecord): TenderView {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { rowsOriginal, deletedAt, original, response, pricedFile, offerLetter, acceptance, closure, responseHistory, answerSendId, responseStatus, ...rest } = tender;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { storageKey, ...publicOriginal } = original;
  const priced = storedFileView(pricedFile);
  const pricedView = priced ? { ...priced, stale: Boolean(pricedFile?.fingerprint) && pricedFile?.fingerprint !== pricedFingerprint(tender) } : null;
  return { ...rest, original: publicOriginal, responseView: tenderResponseView(tender), pricedFile: pricedView, offerLetter: storedFileView(offerLetter) };
}

export function tenderNotFound(): NextResponse {
  return NextResponse.json({ success: false, message: createI18nKey("tenders.notFound") }, { status: 404 });
}

/** Repository failure → JSON (adds `details`: rowIds of the rows at fault, the quoteId of a validated tender…). */
export function tenderFailureResponse(failure: { status: number; message: string; field?: string; details?: Record<string, unknown> }): NextResponse {
  const body: Record<string, unknown> = { success: false, message: failure.message, ...(failure.details ?? {}) };
  if (failure.field) {
    body.field = failure.field;
    if (failure.status === 400) {
      body.errors = [{ field: failure.field, message: failure.message, code: "custom" }];
      body.fieldErrors = { [failure.field]: [failure.message] };
      body.missingFields = [];
    }
  }
  return NextResponse.json(body, { status: failure.status });
}
