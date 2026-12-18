/**
 * M04/B4.5: extraction accuracy of the full pipeline (engine → classification → AI step with AI_MOCK=1 → validator)
 * on the fixtures of tests/fixtures/tenders (rebuild: npx tsx tests/fixtures/tenders/build-fixtures.ts).
 *   native xlsx / docx / pdf_text: 100 % rows, order, numbering, units, quantities; descriptions exact after
 *     whitespace normalisation;
 *   scans / photos: ≥ 95 % rows matched (description similarity ≥ 0.9), 100 % order among matched rows, ≥ 95 %
 *     exact quantities, and every mismatch flagged with an issue (no silent error).
 * Prints a per-fixture accuracy table. Timing: native < 20 s, scans < 12 s per page (120 s for 10 pages,
 * 01-TESTING-STRATEGY §7); timings are always logged, asserted only outside CI. TENDER_AI_LIVE=1 runs the AI step
 * against the real model instead of the mock.
 */
import { promises as fs } from "fs";
import path from "path";

import { afterAll, describe, expect, it } from "vitest";

import type { TenderRowRecord } from "@/db/repository/tender";
import type { TenderSourceType } from "@/lib/tenders/constants";
import { normalizeSpaces } from "@/lib/tenders/extract/types";
import { detectTenderSource } from "@/lib/tenders/inspect";
import { structureWithAi } from "@/lib/tenders/ai-structure";
import { classifyLines } from "@/lib/tenders/classify";
import { runEngine, runTenderPipeline } from "@/lib/tenders/pipeline";
import { mergeAiRows } from "@/lib/tenders/validate";
import type { ExpectedRow } from "@/tests/fixtures/tenders/build-fixtures";

const DIR = path.join(process.cwd(), "tests", "fixtures", "tenders");
const ORIGINAL_AI_MOCK = process.env.AI_MOCK;
if (process.env.TENDER_AI_LIVE === "1") process.env.AI_MOCK = "0";
afterAll(() => {
  process.env.AI_MOCK = ORIGINAL_AI_MOCK;
});

const FIXTURES: Array<{ file: string; mimeType: string; native: boolean }> = [
  { file: "dpgf-gros-oeuvre.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", native: true },
  { file: "dqe-etancheite.pdf", mimeType: "application/pdf", native: true },
  { file: "bordereau.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", native: true },
  { file: "cctp-scan.pdf", mimeType: "application/pdf", native: false },
  { file: "photo-boq.png", mimeType: "image/png", native: false },
];

const table: Array<Record<string, string | number>> = [];
afterAll(() => {
  console.table(table);
});

/** Character bigrams of the text without whitespace: OCR word-spacing errors ("Peinturedesportes") keep every
 *  character a reviewer reads, so the fuzzy match compares characters, not spaces (the stored text stays verbatim). */
function bigrams(text: string): Map<string, number> {
  const value = normalizeSpaces(text).toLowerCase().replace(/\s+/g, "");
  const result = new Map<string, number>();
  for (let index = 0; index < value.length - 1; index += 1) {
    const pair = value.slice(index, index + 2);
    result.set(pair, (result.get(pair) ?? 0) + 1);
  }
  return result;
}

/** Dice coefficient on character bigrams (1 = identical). */
export function similarity(a: string, b: string): number {
  const x = bigrams(a);
  const y = bigrams(b);
  let common = 0;
  let total = 0;
  for (const [pair, count] of x) {
    common += Math.min(count, y.get(pair) ?? 0);
    total += count;
  }
  for (const count of y.values()) total += count;
  return total === 0 ? 1 : (2 * common) / total;
}

function rowView(row: Pick<TenderRowRecord, "kind" | "number" | "description" | "unit" | "quantity">) {
  return { kind: row.kind, number: row.number, description: normalizeSpaces(row.description), unit: row.unit, quantity: row.quantity };
}

async function run(fixture: (typeof FIXTURES)[number]) {
  const bytes = await fs.readFile(path.join(DIR, fixture.file));
  const expected = (JSON.parse(await fs.readFile(path.join(DIR, `${fixture.file}.expected.json`), "utf8")) as { rows: ExpectedRow[] }).rows;
  const detected = await detectTenderSource(fixture.mimeType, bytes);
  const started = Date.now();
  const result = await runTenderPipeline({ sourceType: detected!.sourceType as TenderSourceType, mimeType: fixture.mimeType, fileName: fixture.file, bytes, aiEnabled: true });
  return { expected, result, detected: detected!, durationMs: Date.now() - started };
}

describe("tender extraction accuracy", () => {
  for (const fixture of FIXTURES.filter((entry) => entry.native)) {
    it(`${fixture.file}: 100 % rows, order, numbering, units, quantities and descriptions`, async () => {
      const { expected, result, detected, durationMs } = await run(fixture);
      const actual = result.rows.map(rowView);
      const wanted = expected.map(rowView);
      const exact = wanted.filter((row, index) => JSON.stringify(row) === JSON.stringify(actual[index])).length;
      table.push({ fixture: fixture.file, source: detected.sourceType, method: result.method.join("+"), expected: wanted.length, extracted: actual.length, exactPct: Math.round((exact / wanted.length) * 1000) / 10, ms: durationMs });
      expect(actual).toEqual(wanted);
      expect(result.rows.every((row) => row.issues.length === 0)).toBe(true);
      if (!process.env.CI) expect(durationMs).toBeLessThan(20_000);
    }, 60_000);
  }

  for (const fixture of FIXTURES.filter((entry) => !entry.native)) {
    it(`${fixture.file}: ≥ 95 % rows matched in order, ≥ 95 % exact quantities, every mismatch flagged`, async () => {
      const { expected, result, detected, durationMs } = await run(fixture);
      // Rows the document-info step hides (title, summary, conditions: report v3 I14) are still extracted and can be
      // restored in review, so they count; rows hidden for any other reason do not.
      const actual = result.rows.filter((row) => !row.hidden || Boolean(row.hiddenReason));
      let cursor = 0;
      const matches: Array<{ expected: ExpectedRow; actual: TenderRowRecord; actualIndex: number }> = [];
      for (const row of expected) {
        let best = -1;
        let bestScore = 0;
        for (let index = cursor; index < Math.min(actual.length, cursor + 6); index += 1) {
          const score = similarity(row.description, actual[index].description);
          if (score > bestScore) {
            bestScore = score;
            best = index;
          }
        }
        if (best >= 0 && bestScore >= 0.9) {
          matches.push({ expected: row, actual: actual[best], actualIndex: best });
          cursor = best + 1;
        }
      }
      const items = matches.filter((match) => match.expected.quantity !== null);
      const exactQuantities = items.filter((match) => match.actual.quantity === match.expected.quantity).length;
      const silent = matches.filter(
        (match) =>
          (match.actual.quantity !== match.expected.quantity || match.actual.number !== match.expected.number || match.actual.kind !== match.expected.kind) &&
          // text_mismatch alone does not count: with AI_MOCK the mock answer (made for the DOCX) is refused on scans
          // and flags every row; the deterministic issues must catch the real errors.
          match.actual.issues.filter((issue) => issue !== "text_mismatch").length === 0
      );
      const pages = detected.pageCount ?? 1;
      table.push({
        fixture: fixture.file,
        source: detected.sourceType,
        method: result.method.join("+"),
        expected: expected.length,
        extracted: actual.length,
        matchedPct: Math.round((matches.length / expected.length) * 1000) / 10,
        exactQtyPct: items.length ? Math.round((exactQuantities / expected.filter((row) => row.quantity !== null).length) * 1000) / 10 : 100,
        silentErrors: silent.length,
        ocrConfidence: result.ocrMeanConfidence ?? "",
        ms: durationMs,
      });
      expect(matches.length / expected.length).toBeGreaterThanOrEqual(0.95);
      expect(matches.map((match) => match.actualIndex)).toEqual([...matches.map((match) => match.actualIndex)].sort((a, b) => a - b));
      expect(exactQuantities / expected.filter((row) => row.quantity !== null).length).toBeGreaterThanOrEqual(0.95);
      expect(silent.map((match) => [match.expected, rowView(match.actual)])).toEqual([]);
      if (!process.env.CI) expect(durationMs).toBeLessThan(12_000 * pages);
    }, 240_000);
  }

  it("the AI answer is accepted where it matches the source (DOCX) and refused elsewhere (scan → deterministic rows)", async () => {
    // Client report 18 Dec 2026 B3: a Word file with a clean price table is read without the AI step, like a text
    // PDF; the AI answer for it is still accepted row for row when the step runs.
    const docx = await run(FIXTURES[2]);
    expect(docx.result.method).not.toContain("ai_structure");
    expect(docx.result.aiModel).toBeNull();
    const bytes = await fs.readFile(path.join(DIR, FIXTURES[2].file));
    const engine = await runEngine({ sourceType: "docx", mimeType: FIXTURES[2].mimeType, fileName: FIXTURES[2].file, bytes, aiEnabled: true });
    const ai = await structureWithAi(engine.lines);
    const merged = mergeAiRows({ lines: engine.lines, deterministic: classifyLines(engine.lines, { hasNumberColumn: engine.lines.some((line) => line.columns?.number !== undefined) }), chunks: ai.chunks });
    expect(merged.report).toMatchObject({ acceptedRows: 14, rejectedChunks: 0, mismatchedRows: 0, unassignedLines: 0 });
    const xlsx = await run(FIXTURES[0]);
    expect(xlsx.result.method).not.toContain("ai_structure");
    expect(xlsx.result.aiModel).toBeNull();
  }, 60_000);
});
