/**
 * Client report 17 Dec 2026 B3/B4: a realistic answer of the tender AI step (lib/tenders/ai-structure.ts) for the
 * complex tender, used to mock callOpenAIJson. Built from the deterministic reading of the same lines, with what the
 * AI got wrong for the tester: lot titles as sections WITHOUT a number (« LOT 01 — INSTALLATION DE CHANTIER »), no
 * option flag (the AI schema has none), a « PM » line without quantity and the moins-value with its negative price.
 * Client report 18 Dec 2026 B3/B4: an « Inclus » line has no quantity and no price either (the AI schema has no
 * mention), so the tests prove the mention comes from the document, not from the AI.
 */
import { classifyLines } from "@/lib/tenders/classify";
import type { RawLine } from "@/lib/tenders/extract/types";
import { LOT_TITLE_PATTERN } from "@/lib/tenders/classify";
import { normalizeSpaces } from "@/lib/tenders/extract/types";
import type { AiRow } from "@/lib/tenders/validate";

export function complexTenderAiRows(lines: readonly RawLine[]): AiRow[] {
  const hasNumberColumn = lines.some((line) => line.columns?.number !== undefined);
  return classifyLines(lines, { hasNumberColumn }).map((draft) => {
    const source = normalizeSpaces(draft.sourceLineIndexes.map((index) => lines[index]?.text ?? "").join(" "));
    const lot = draft.kind === "section" && LOT_TITLE_PATTERN.test(`${draft.number ?? ""} ${draft.description}`.trim());
    if (lot) return { sourceLineIndexes: draft.sourceLineIndexes, kind: "section", number: null, description: source, unit: null, quantity: null, unitPrice: null };
    const item = draft.kind === "item";
    return {
      sourceLineIndexes: draft.sourceLineIndexes,
      kind: draft.kind,
      number: draft.number,
      description: draft.description,
      unit: item ? draft.unit : null,
      // « PM » (pour mémoire): the AI gives no quantity.
      quantity: item && !draft.memo && !draft.mention ? draft.quantity : null,
      unitPrice: item && !draft.memo && !draft.mention ? draft.unitPrice : null,
    };
  });
}

/** callOpenAIJson stand-in: the rows of the lines sent in this chunk (indexes read from the user prompt). */
export function mockTenderAiAnswer(rows: readonly AiRow[], user: string): { rows: AiRow[] } {
  const json = user.slice(user.indexOf("\n") + 1);
  const indexes = new Set((JSON.parse(json) as Array<{ i: number }>).map((line) => line.i));
  return { rows: rows.filter((row) => row.sourceLineIndexes.every((index) => indexes.has(index))) };
}
