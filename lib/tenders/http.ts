/**
 * M04: shared helpers of the tender routes. The storage key of the original never leaves the server (downloads go
 * through GET /api/tenders/[id]/original); the extraction snapshot (rowsOriginal) is internal.
 */
import { NextResponse } from "next/server";

import type { TenderRecord } from "@/db/repository/tender";
import { createI18nKey } from "@/lib/i18n/messages";

export type TenderView = Omit<TenderRecord, "rowsOriginal" | "deletedAt" | "original"> & {
  original: Omit<TenderRecord["original"], "storageKey">;
};

export function toTenderView(tender: TenderRecord): TenderView {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { rowsOriginal, deletedAt, original, ...rest } = tender;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { storageKey, ...publicOriginal } = original;
  return { ...rest, original: publicOriginal };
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
