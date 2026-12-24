/**
 * M04/B4: optional AI structuring of extracted lines. Used only when the company has aiTenderImport AND (the source
 * is a scan or a photo, OR the deterministic pass left more than 10 % of its rows with issues, OR no table header
 * was detected). Client report 18 Dec 2026 B3: a Word document with a clean price table is read like a text PDF,
 * without the AI step (the same path in production as in the tests, and the same result for Word and PDF). Lines are sent in chunks of at most 250 with 10 lines of overlap through
 * callOpenAIJson (AI_MOCK=1 → tests/fixtures/ai/tender_rows.json). The answer is never trusted as is:
 * lib/tenders/validate.ts merges it with the deterministic rows.
 */
import { callOpenAIJson } from "@/lib/ai/openai";
import type { DraftRow } from "@/lib/tenders/classify";
import type { TenderSourceType } from "@/lib/tenders/constants";
import type { RawLine } from "@/lib/tenders/extract/types";
import { buildTenderUserPrompt, TENDER_ROWS_JSON_SCHEMA, TENDER_ROWS_SCHEMA_NAME, TENDER_STRUCTURE_SYSTEM_PROMPT } from "@/lib/tenders/prompts";
import type { AiChunk, AiRow } from "@/lib/tenders/validate";

export const AI_CHUNK_LINES = 250;
export const AI_CHUNK_OVERLAP = 10;
export const AI_ISSUE_RATIO = 0.1;

export function tenderAiModel(): string {
  return process.env.TENDER_AI_MODEL || process.env.EXPENSE_OCR_MODEL || "gpt-4.1-mini";
}

export function shouldUseAi(params: { aiEnabled: boolean; sourceType: TenderSourceType; drafts: readonly DraftRow[]; headerDetected: boolean }): boolean {
  if (!params.aiEnabled) return false;
  if (params.sourceType === "pdf_scan" || params.sourceType === "image") return true;
  const withIssues = params.drafts.filter((row) => row.issues.length > 0).length;
  // Client report 24 Dec 2026 P1-02: a bordereau without column titles whose positions were all read by their own shape
  // (number … unit and quantity) needs no AI.
  const items = params.drafts.filter((row) => row.kind === "item");
  const readByShape = items.length > 0 && items.every((row) => row.quantityLineIndex !== undefined);
  if (!params.headerDetected && !readByShape) return true;
  return params.drafts.length > 0 && withIssues / params.drafts.length > AI_ISSUE_RATIO;
}

/** [start, end) ranges of at most `size` lines overlapping by `overlap`. */
export function chunkRanges(count: number, size = AI_CHUNK_LINES, overlap = AI_CHUNK_OVERLAP): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  if (count <= 0) return ranges;
  const step = Math.max(1, size - overlap);
  for (let start = 0; start < count; start += step) {
    const end = Math.min(count, start + size);
    ranges.push({ start, end });
    if (end === count) break;
  }
  return ranges;
}

function sanitizeRows(value: unknown): AiRow[] {
  const rows = (value as { rows?: unknown })?.rows;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
    .map((row) => ({
      sourceLineIndexes: Array.isArray(row.sourceLineIndexes) ? row.sourceLineIndexes.filter((index): index is number => typeof index === "number") : [],
      kind: (["section", "item", "note", "subtotal"].includes(String(row.kind)) ? row.kind : "note") as AiRow["kind"],
      number: typeof row.number === "string" ? row.number : null,
      description: typeof row.description === "string" ? row.description : "",
      unit: typeof row.unit === "string" ? row.unit : null,
      quantity: typeof row.quantity === "number" ? row.quantity : null,
      unitPrice: typeof row.unitPrice === "number" ? row.unitPrice : null,
    }));
}

/** Calls the AI per chunk. A failed chunk is skipped (its lines keep the deterministic rows). */
export async function structureWithAi(lines: readonly RawLine[], onProgress?: (done: number, total: number) => Promise<void> | void, companyId?: string | null): Promise<{ chunks: AiChunk[]; failedChunks: number; model: string }> {
  const model = tenderAiModel();
  const ranges = chunkRanges(lines.length);
  const chunks: AiChunk[] = [];
  let failedChunks = 0;
  for (let position = 0; position < ranges.length; position += 1) {
    const { start, end } = ranges[position];
    const input = lines.slice(start, end).map((line, offset) => ({ index: start + offset, text: line.text, cells: line.cells, page: line.sourceRef.page ?? null }));
    try {
      const answer = await callOpenAIJson({
        system: TENDER_STRUCTURE_SYSTEM_PROMPT,
        user: buildTenderUserPrompt(input),
        schemaName: TENDER_ROWS_SCHEMA_NAME,
        jsonSchema: TENDER_ROWS_JSON_SCHEMA,
        model,
        companyId: companyId ?? null,
      });
      chunks.push({ start, end, rows: sanitizeRows(answer) });
    } catch (error) {
      failedChunks += 1;
      console.error("[tender-ai] chunk failed", start, end, error instanceof Error ? error.message : error);
    }
    await onProgress?.(position + 1, ranges.length);
  }
  return { chunks, failedChunks, model };
}
