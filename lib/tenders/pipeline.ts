/**
 * M04: extraction pipeline of one tender original: engine by source type → deterministic classification →
 * optional AI structuring (lib/tenders/ai-structure.ts) checked by the deterministic validator
 * (lib/tenders/validate.ts) → rows in the SOURCE order (ids, original order, parents). Pure with respect to the
 * database: the job runner (lib/tenders/process.ts) loads the tender, calls this and stores the result.
 */
import { randomUUID } from "crypto";

import type { TenderRowRecord } from "@/db/repository/tender";
import { shouldUseAi, structureWithAi } from "@/lib/tenders/ai-structure";
import { classifyLines, finalizeRows, type DraftRow } from "@/lib/tenders/classify";
import { detectDocumentInfo, type TenderDocumentInfo } from "@/lib/tenders/document-info";
import type { TenderSourceType } from "@/lib/tenders/constants";
import { TenderExtractionError } from "@/lib/tenders/errors";
import { extractCsv } from "@/lib/tenders/extract/csv";
import { extractDocx } from "@/lib/tenders/extract/docx";
import { extractOcr } from "@/lib/tenders/extract/ocr";
import { extractPdfText } from "@/lib/tenders/extract/pdf-text";
import type { TenderZone } from "@/lib/tenders/zones";
import { fillMissingZones, zoneUnitScale } from "@/lib/tenders/zones-fill";
import { detectZones, quantityLine } from "@/lib/tenders/zones-detect";
import { labelZones, totalLineIndex } from "@/lib/tenders/zones-labels";
import type { EngineResult } from "@/lib/tenders/extract/types";
import { extractXlsx } from "@/lib/tenders/extract/xlsx";
import { mergeAiRows, type ValidationReport } from "@/lib/tenders/validate";

export type PipelineInput = {
  sourceType: TenderSourceType;
  mimeType: string;
  fileName: string;
  bytes: Buffer;
  aiEnabled: boolean;
  onProgress?: (percent: number) => Promise<void> | void;
  /** For the AI quota / consumption of the company. */
  companyId?: string | null;
};

export type PipelineResult = {
  rows: TenderRowRecord[];
  method: string[];
  columnMap: Record<string, unknown> | null;
  removedHeaders: string[];
  ocrMeanConfidence: number | null;
  aiModel: string | null;
  /** Present when the AI step ran: what the validator accepted / refused. */
  aiReport?: ValidationReport & { failedChunks: number };
  /** v3 I14: header / totals / conditions found in the document (their rows are hidden). */
  documentInfo: TenderDocumentInfo;
  /** Client spec 21 Dec 2026 §2.3: price zones on the pages of the original (PDFs with a text layer). */
  zones: TenderZone[];
};

/**
 * v3 I14 + C11: hides the header / totals / conditions rows (kept, restorable, with the reason) and gives the
 * articles without a VAT rate the document's rate ("TVA (17 %)"). Pure.
 */
export function applyDocumentInfo(rows: TenderRowRecord[], sourceTexts?: ReadonlyArray<string | null>): { rows: TenderRowRecord[]; documentInfo: TenderDocumentInfo } {
  // Client report B4: a total printed in the amount column is only in the whole source line.
  const { info, hidden } = detectDocumentInfo(rows.map((row, index) => ({ ...row, text: sourceTexts?.[index] ?? null })));
  const vatRate = info.totals.vatRate;
  return {
    documentInfo: info,
    rows: rows.map((row, index) => {
      const reason = hidden.get(index);
      const next: TenderRowRecord = reason ? { ...row, hidden: true, hiddenReason: reason } : row;
      if (next.kind === "item" && next.vatRate === null && vatRate !== null) return { ...next, vatRate };
      return next;
    }),
  };
}

/** Runs the engine of `sourceType`; reading progress is reported between 5 and 80 %. */
export async function runEngine(input: PipelineInput): Promise<EngineResult> {
  const pageProgress = async (page: number, total: number) => {
    await input.onProgress?.(5 + (75 * page) / Math.max(1, total));
  };
  try {
    switch (input.sourceType) {
      case "xlsx":
        return extractXlsx(input.bytes);
      case "csv":
        return extractCsv(input.bytes);
      case "docx":
        return await extractDocx(input.bytes);
      case "pdf_text":
        return await extractPdfText(input.bytes, pageProgress);
      case "pdf_scan":
        return await extractOcr(input.bytes, "application/pdf", pageProgress);
      case "image":
        return await extractOcr(input.bytes, input.mimeType, pageProgress);
      default:
        throw new TenderExtractionError("unsupported_source", String(input.sourceType));
    }
  } catch (error) {
    if (error instanceof TenderExtractionError) throw error;
    throw new TenderExtractionError("file_unreadable", error instanceof Error ? error.message : String(error));
  }
}

/**
 * Client report 24 Dec 2026: every line of a row on the original, in the units of its pages, to strike it when it is
 * taken out of the offer (§3), and the page of its quantity (carry-overs, P1-03).
 */
export function withSourceBoxes(rows: TenderRowRecord[], drafts: readonly DraftRow[], engine: Pick<EngineResult, "lines">, sourceType: string): TenderRowRecord[] {
  const scale = zoneUnitScale(sourceType);
  return rows.map((row, index) => {
    const draft = drafts[index];
    const lines = [...new Set([...draft.sourceLineIndexes, ...(draft.consumedLines ?? [])])].sort((a, b) => a - b).map((position) => engine.lines[position]);
    const boxes = lines.flatMap((line) => (line?.sourceRef.page && line.sourceRef.bbox ? [[line.sourceRef.page, ...line.sourceRef.bbox.slice(0, 4).map((value) => Math.round(value * scale * 100) / 100)]] : []));
    if (boxes.length === 0) return row;
    const quantityPage = row.kind === "item" ? (quantityLine(draft, engine.lines)?.sourceRef.page ?? null) : null;
    return { ...row, sourceRef: { ...row.sourceRef, boxes, ...(quantityPage ? { quantityPage } : {}) } };
  });
}

/** The detected fields and columns, then a position for every article left (client list 23 Dec 2026 §1). */
function priceZones(params: { engine: EngineResult; drafts: DraftRow[]; rows: TenderRowRecord[]; sourceType: string; pages: NonNullable<EngineResult["pages"]> }): TenderZone[] {
  const { engine, drafts, rows, sourceType } = params;
  // OCR boxes are pixels of the rendered page: the zones are stored in the units of the original's pages.
  const scale = zoneUnitScale(sourceType);
  const detected = detectZones({ lines: engine.lines, drafts, rowIds: rows.map((row) => row.rowId), pages: params.pages, makeId: randomUUID }).map((zone) => ({
    ...zone,
    bbox: zone.bbox.map((value) => Math.round(value * scale * 100) / 100) as TenderZone["bbox"],
  }));
  const filled = fillMissingZones({
    // A wrapped article: its price goes on the line of its quantity.
    rows: rows.map((row, index) => (row.kind === "item" ? { ...row, sourceRef: quantityLine(drafts[index], engine.lines)?.sourceRef ?? row.sourceRef } : row)),
    zones: detected,
    columnMap: engine.columnMap,
    pages: params.pages.map((page) => ({ page: page.page, width: page.width * scale, height: page.height * scale })),
    sourceType,
    printedRowIds: new Set(rows.filter((row) => row.option && row.unitPriceExcludingTax !== null).map((row) => row.rowId)),
    occupied: engine.lines.filter((line) => line.columns?.quantity || line.columns?.unit).map((line) => line.sourceRef),
    totalPrinted: totalLineIndex(engine.lines, rows) !== null,
    makeId: randomUUID,
  });
  const placed = [...detected, ...filled];
  // Client report 27 Dec 2026 P1-03: the fields whose label is followed by a line, a blank or dots further down.
  return [...placed, ...labelZones({ lines: engine.lines, rows, zones: placed, pages: params.pages, scale, makeId: randomUUID })];
}

export async function runTenderPipeline(input: PipelineInput): Promise<PipelineResult> {
  await input.onProgress?.(5);
  const engine = await runEngine(input);
  await input.onProgress?.(80);
  const hasNumberColumn = engine.lines.some((line) => line.columns?.number !== undefined);
  let drafts = classifyLines(engine.lines, { hasNumberColumn });
  const method = [...engine.method];
  let aiModel: string | null = null;
  let aiReport: PipelineResult["aiReport"];

  if (shouldUseAi({ aiEnabled: input.aiEnabled, sourceType: input.sourceType, drafts, headerDetected: engine.headerDetected })) {
    const ai = await structureWithAi(engine.lines, async (done, total) => {
      await input.onProgress?.(80 + (15 * done) / Math.max(1, total));
    }, input.companyId ?? null);
    aiModel = ai.model;
    if (ai.chunks.length > 0) {
      const merged = mergeAiRows({ lines: engine.lines, deterministic: drafts, chunks: ai.chunks });
      drafts = merged.rows;
      aiReport = { ...merged.report, failedChunks: ai.failedChunks };
      method.push("ai_structure");
    } else {
      method.push("ai_unavailable");
    }
  }

  await input.onProgress?.(95);
  const sourceTexts = drafts.map((draft) => draft.sourceLineIndexes.map((index) => engine.lines[index]?.text ?? "").join(" ") || null);
  const { rows, documentInfo } = applyDocumentInfo(withSourceBoxes(finalizeRows(drafts), drafts, engine, input.sourceType), sourceTexts);
  const zones = engine.pages?.length ? priceZones({ engine, drafts, rows, sourceType: input.sourceType, pages: engine.pages }) : [];
  return {
    rows,
    documentInfo,
    zones,
    method,
    columnMap: engine.columnMap,
    removedHeaders: engine.removedHeaders,
    ocrMeanConfidence: engine.ocrMeanConfidence,
    aiModel,
    ...(aiReport ? { aiReport } : {}),
  };
}
