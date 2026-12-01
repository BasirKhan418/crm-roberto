/**
 * M04: extraction pipeline of one tender original: engine by source type → deterministic classification →
 * rows in the SOURCE order (ids, original order, parents). Pure with respect to the database: the job runner
 * (lib/tenders/process.ts) loads the tender, calls this and stores the result. The optional AI structuring step
 * and its deterministic validator are added in M04/B4.
 */
import type { TenderRowRecord } from "@/db/repository/tender";
import { classifyLines, finalizeRows } from "@/lib/tenders/classify";
import type { TenderSourceType } from "@/lib/tenders/constants";
import { TenderExtractionError } from "@/lib/tenders/errors";
import { extractCsv } from "@/lib/tenders/extract/csv";
import { extractDocx } from "@/lib/tenders/extract/docx";
import { extractOcr } from "@/lib/tenders/extract/ocr";
import { extractPdfText } from "@/lib/tenders/extract/pdf-text";
import type { EngineResult } from "@/lib/tenders/extract/types";
import { extractXlsx } from "@/lib/tenders/extract/xlsx";

export type PipelineInput = {
  sourceType: TenderSourceType;
  mimeType: string;
  fileName: string;
  bytes: Buffer;
  aiEnabled: boolean;
  onProgress?: (percent: number) => Promise<void> | void;
};

export type PipelineResult = {
  rows: TenderRowRecord[];
  method: string[];
  columnMap: Record<string, unknown> | null;
  removedHeaders: string[];
  ocrMeanConfidence: number | null;
  aiModel: string | null;
};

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

export async function runTenderPipeline(input: PipelineInput): Promise<PipelineResult> {
  await input.onProgress?.(5);
  const engine = await runEngine(input);
  await input.onProgress?.(80);
  const hasNumberColumn = engine.lines.some((line) => line.columns?.number !== undefined);
  const drafts = classifyLines(engine.lines, { hasNumberColumn });
  await input.onProgress?.(95);
  return {
    rows: finalizeRows(drafts),
    method: engine.method,
    columnMap: engine.columnMap,
    removedHeaders: engine.removedHeaders,
    ocrMeanConfidence: engine.ocrMeanConfidence,
    aiModel: null,
  };
}
