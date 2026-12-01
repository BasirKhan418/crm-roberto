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
