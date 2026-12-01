/**
 * M04: extraction pipeline of one tender original: engine by source type → classification → (optional AI
 * structuring + deterministic validation) → rows in the SOURCE order. Pure with respect to the database: the job
 * runner (lib/tenders/process.ts) loads the tender, calls this and stores the result.
 * B2 registers no engine yet: every source type fails with "unsupported_source" until B3/B4 add them.
 */
import type { TenderSourceType } from "@/lib/tenders/constants";
import { TenderExtractionError } from "@/lib/tenders/errors";
import type { TenderRowRecord } from "@/db/repository/tender";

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

export async function runTenderPipeline(input: PipelineInput): Promise<PipelineResult> {
  throw new TenderExtractionError("unsupported_source", input.sourceType);
}
