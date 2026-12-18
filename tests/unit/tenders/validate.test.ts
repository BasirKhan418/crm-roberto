/** M04/B4: the deterministic guard of the AI step (lib/tenders/validate.ts) and the AI step's chunking rules. */
import { describe, expect, it } from "vitest";

import { chunkRanges, shouldUseAi } from "@/lib/tenders/ai-structure";
import { classifyLines } from "@/lib/tenders/classify";
import type { RawLine } from "@/lib/tenders/extract/types";
import { checkAiRow, descriptionAgreement, mergeAiRows, quantitiesIn, type AiRow } from "@/lib/tenders/validate";

const lines: RawLine[] = [
  "1 TERRASSEMENTS",
  "1.1 Décapage de la terre végétale m² 125,50",
  "1.2 Fouilles en rigole m3 1 234,50",
  "Évacuation comprise",
].map((text, index) => ({ text, cells: [text], sourceRef: { line: index + 1 }, physical: false }));
const deterministic = classifyLines(lines, { hasNumberColumn: false });

const good: AiRow[] = [
  { sourceLineIndexes: [0], kind: "section", number: "1", description: "TERRASSEMENTS", unit: null, quantity: null },
  { sourceLineIndexes: [1], kind: "item", number: "1.1", description: "Décapage de la terre végétale", unit: "m²", quantity: 125.5 },
  { sourceLineIndexes: [2], kind: "item", number: "1.2", description: "Fouilles en rigole", unit: "m3", quantity: 1234.5 },
  { sourceLineIndexes: [3], kind: "note", number: null, description: "Évacuation comprise", unit: null, quantity: null },
];

function summary(rows: ReturnType<typeof mergeAiRows>["rows"]) {
  return rows.map((row) => [row.kind, row.number, row.description, row.quantity, row.issues]);
}

describe("mergeAiRows", () => {
  it("accepts an answer that only regroups source text", () => {
    const { rows, report } = mergeAiRows({ lines, deterministic, chunks: [{ start: 0, end: 4, rows: good }] });
    expect(report).toEqual({ acceptedRows: 4, rejectedChunks: 0, mismatchedRows: 0, unassignedLines: 0 });
    expect(summary(rows)).toEqual([
      ["section", "1", "TERRASSEMENTS", null, []],
      ["item", "1.1", "Décapage de la terre végétale", 125.5, []],
      ["item", "1.2", "Fouilles en rigole", 1234.5, []],
      ["note", null, "Évacuation comprise", null, []],
    ]);
  });

  it("rejects a reordered chunk as a whole (deterministic rows, no flag)", () => {
    const reordered = [good[1], good[0], good[2], good[3]];
    const { rows, report } = mergeAiRows({ lines, deterministic, chunks: [{ start: 0, end: 4, rows: reordered }] });
    expect(report.rejectedChunks).toBe(1);
    expect(summary(rows)).toEqual(summary(deterministic));
  });

  it("refuses invented, translated or corrected text and flags the deterministic row text_mismatch", () => {
    const invented = [good[0], { ...good[1], description: "Topsoil stripping" }, { ...good[2], description: "Fouilles en rigole béton" }, good[3]];
    const { rows, report } = mergeAiRows({ lines, deterministic, chunks: [{ start: 0, end: 4, rows: invented }] });
    expect(report.mismatchedRows).toBe(2);
    // Row 3 also keeps its own deterministic flag: "1 234,50" without a total is an ambiguous grouping.
    expect(rows.map((row) => row.issues)).toEqual([[], ["text_mismatch"], ["qty_unparsed", "text_mismatch"], []]);
    expect(rows[1].description).toBe("Décapage de la terre végétale");
  });

  it("refuses a number, unit or quantity that is not in the source", () => {
    expect(checkAiRow({ ...good[1], number: "1.9" }, lines).ok).toBe(false);
    expect(checkAiRow({ ...good[1], unit: "ml" }, lines).ok).toBe(false);
    expect(checkAiRow({ ...good[1], quantity: 12.5 }, lines).ok).toBe(false);
    expect(checkAiRow({ ...good[1], quantity: -125.5 }, lines).ok).toBe(false);
    expect(checkAiRow({ ...good[1], description: "  " }, lines).ok).toBe(false);
    expect(checkAiRow(good[2], lines).ok).toBe(true);
  });

  it("turns a line dropped by the AI into a note flagged unassigned", () => {
    const withoutNote = good.slice(0, 3);
    const lone = classifyLines(lines.slice(0, 3), { hasNumberColumn: false });
    const { rows, report } = mergeAiRows({ lines, deterministic: lone, chunks: [{ start: 0, end: 4, rows: withoutNote }] });
    expect(report.unassignedLines).toBe(1);
    expect(rows[3]).toMatchObject({ kind: "note", description: "Évacuation comprise", issues: ["unassigned"] });
  });

  it("deduplicates the overlap of two chunks and never covers a line twice", () => {
    const { rows, report } = mergeAiRows({
      lines,
      deterministic,
      chunks: [
        { start: 0, end: 3, rows: good.slice(0, 3) },
        { start: 2, end: 4, rows: [good[2], { ...good[3], sourceLineIndexes: [2, 3], description: "Fouilles en rigole Évacuation comprise" }] },
      ],
    });
    expect(report.acceptedRows).toBe(3);
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.sourceLineIndexes)).toEqual([[0], [1], [2], [3]]);
  });

  it("keeps OCR confidence as the ceiling of an AI row's confidence", () => {
    const ocrLines = lines.map((line) => ({ ...line, ocrConfidence: 0.6 }));
    const { rows } = mergeAiRows({ lines: ocrLines, deterministic: classifyLines(ocrLines), chunks: [{ start: 0, end: 4, rows: good }] });
    expect(rows.every((row) => row.confidence === 0.6 && row.issues.includes("low_ocr_confidence"))).toBe(true);
  });
});

describe("token agreement and quantities", () => {
  it("measures description tokens against the source without number, unit and price tokens", () => {
    expect(descriptionAgreement({ description: "Décapage de la terre végétale", number: "1.1", unit: "m²" }, "1.1 Décapage de la terre végétale m² 125,50 18,40 2 309,20")).toEqual({ similarity: 1, allWordsInSource: true });
    expect(descriptionAgreement({ description: "Regard 40x40", number: null, unit: "U" }, "Regard 40x40 U 3").similarity).toBe(1);
    expect(descriptionAgreement({ description: "Décapage terre", number: null, unit: null }, "Décapage de la terre").similarity).toBeLessThan(0.97);
  });

  it("lists every quantity a source line can hold, thousands groups included", () => {
    expect(quantitiesIn("Fouilles m3 1 234,50 18,40")).toEqual(expect.arrayContaining([1, 234.5, 1234.5, 18.4]));
  });
});

describe("AI step rules", () => {
  it("chunks by 250 lines with 10 lines of overlap", () => {
    expect(chunkRanges(0)).toEqual([]);
    expect(chunkRanges(100)).toEqual([{ start: 0, end: 100 }]);
    expect(chunkRanges(600)).toEqual([
      { start: 0, end: 250 },
      { start: 240, end: 490 },
      { start: 480, end: 600 },
    ]);
  });

  it("runs only with the feature on and for scans, photos, files without a header or > 10 % rows with issues", () => {
    const clean = deterministic.map((row) => ({ ...row, issues: [] }));
    const noisy = clean.map((row, index) => ({ ...row, issues: index === 0 ? (["unit_unknown"] as never[]) : [] }));
    expect(shouldUseAi({ aiEnabled: false, sourceType: "image", drafts: clean, headerDetected: false })).toBe(false);
    for (const sourceType of ["pdf_scan", "image"] as const) expect(shouldUseAi({ aiEnabled: true, sourceType, drafts: clean, headerDetected: true })).toBe(true);
    // Client report 18 Dec 2026 B3: a Word file with a clean price table is read like a text PDF, without the AI.
    expect(shouldUseAi({ aiEnabled: true, sourceType: "docx", drafts: clean, headerDetected: true })).toBe(false);
    expect(shouldUseAi({ aiEnabled: true, sourceType: "docx", drafts: clean, headerDetected: false })).toBe(true);
    expect(shouldUseAi({ aiEnabled: true, sourceType: "docx", drafts: noisy, headerDetected: true })).toBe(true);
    expect(shouldUseAi({ aiEnabled: true, sourceType: "xlsx", drafts: clean, headerDetected: true })).toBe(false);
    expect(shouldUseAi({ aiEnabled: true, sourceType: "xlsx", drafts: clean, headerDetected: false })).toBe(true);
    expect(shouldUseAi({ aiEnabled: true, sourceType: "pdf_text", drafts: noisy, headerDetected: true })).toBe(true);
  });
});
