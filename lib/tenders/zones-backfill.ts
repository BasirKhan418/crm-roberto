/**
 * Client list 23 Dec 2026 §1: price positions of tenders imported before zones-fill.ts existed (scans, photos and
 * bordereaux without price columns had none), computed from the stored rows: no new OCR, no re-import. Server only.
 */
import { randomUUID } from "crypto";

import { PDFDocument } from "pdf-lib";

import TenderDocument from "@/db/models/TenderDocument";
import type { TenderRecord } from "@/db/repository/tender";
import { readStoredObject } from "@/lib/chat/storage";
import { imageSize } from "@/lib/tenders/extract/ocr";
import { uprightImage } from "@/lib/tenders/original-image";
import type { TenderZone } from "@/lib/tenders/zones";
import { fillMissingZones, hasPriceZone } from "@/lib/tenders/zones-fill";

const ORIGINAL_MAX_BYTES = 60 * 1024 * 1024;

const isImage = (tender: TenderRecord) => tender.original.mimeType.startsWith("image/");
const isPdf = (tender: TenderRecord) => tender.original.mimeType === "application/pdf";

/** Page sizes as displayed (rotation applied). */
export async function originalPageSizes(bytes: Uint8Array, mimeType: string): Promise<Array<{ page: number; width: number; height: number }>> {
  if (mimeType.startsWith("image/")) {
    const size = imageSize((await uprightImage(bytes, mimeType)).bytes);
    return size ? [{ page: 1, ...size }] : [];
  }
  const document = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  return document.getPages().map((page, index) => {
    const { width, height } = page.getCropBox();
    const turned = Math.abs(page.getRotation().angle) % 180 === 90;
    return { page: index + 1, width: turned ? height : width, height: turned ? width : height };
  });
}

/** Priced options of the original: their price is already printed, nothing is written for them. */
export async function printedOptionIds(tender: TenderRecord): Promise<Set<string>> {
  if (!tender.rows.some((row) => row.option && !row.addedByUser)) return new Set();
  const stored = await TenderDocument.findOne({ _id: tender._id, companyId: tender.companyId }).select("rowsOriginal").lean<Pick<TenderRecord, "rowsOriginal"> | null>();
  const originals = new Map((stored?.rowsOriginal ?? []).map((row) => [row.rowId, row]));
  return new Set(
    tender.rows
      .filter((row) => row.option && typeof originals.get(row.rowId)?.unitPriceExcludingTax === "number" && originals.get(row.rowId)?.unitPriceExcludingTax === row.unitPriceExcludingTax)
      .map((row) => row.rowId)
  );
}

/** The tender with a position for every article; stored, without touching updatedAt (no false edit conflict). */
export async function ensureTenderZones(tender: TenderRecord, original?: Uint8Array): Promise<TenderRecord> {
  if (!isPdf(tender) && !isImage(tender)) return tender;
  const zones = (tender.zones ?? []) as TenderZone[];
  const printed = await printedOptionIds(tender);
  const missing = tender.rows.some((row) => row.kind === "item" && !row.hidden && !row.addedByUser && !printed.has(row.rowId) && !hasPriceZone(zones, row.rowId));
  let added: TenderZone[] = [];
  if (missing) {
    const bytes = original ?? new Uint8Array(await readStoredObject(tender.original.storageKey, ORIGINAL_MAX_BYTES));
    added = fillMissingZones({
      rows: tender.rows,
      zones,
      columnMap: tender.extraction?.columnMap ?? null,
      pages: await originalPageSizes(bytes, tender.original.mimeType),
      sourceType: tender.sourceType,
      printedRowIds: printed,
      makeId: randomUUID,
    });
  }
  await TenderDocument.updateOne(
    { _id: tender._id, companyId: tender.companyId },
    { $set: { zonesFilledAt: new Date() }, ...(added.length ? { $push: { zones: { $each: added } } } : {}) },
    { timestamps: false }
  );
  return added.length ? { ...tender, zones: [...zones, ...added] } : tender;
}
