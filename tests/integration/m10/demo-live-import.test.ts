/**
 * M10 §9 (min 3–9): the live-import tender tests/fixtures/tenders/demo-live-import.xlsx (a transcription of a real
 * public DPGF, SOURCES.md) is read by the M04 pipeline WITHOUT the AI step (AI_MOCK=1, aiTenderImport on): every row,
 * order, number, unit and quantity equals its .expected.json, with no issue, so the review screen shows it clean.
 */
import { promises as fs } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

import { normalizeSpaces } from "@/lib/tenders/extract/types";
import { detectTenderSource } from "@/lib/tenders/inspect";
import { runTenderPipeline } from "@/lib/tenders/pipeline";
import type { ExpectedRow } from "@/tests/fixtures/tenders/build-fixtures";

const DIR = path.join(process.cwd(), "tests", "fixtures", "tenders");
const MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe("M10 demo live-import tender (XLSX)", () => {
  it("is extracted deterministically with the right rows (no AI step, no issue)", async () => {
    const bytes = await fs.readFile(path.join(DIR, "demo-live-import.xlsx"));
    const expected = (JSON.parse(await fs.readFile(path.join(DIR, "demo-live-import.xlsx.expected.json"), "utf8")) as { rows: ExpectedRow[] }).rows;
    const source = await detectTenderSource(MIME, bytes);
    expect(source?.sourceType).toBe("xlsx");
    const result = await runTenderPipeline({ sourceType: "xlsx", mimeType: MIME, fileName: "demo-live-import.xlsx", bytes, aiEnabled: true });

    expect(result.method).not.toContain("ai_structure");
    expect(result.rows).toHaveLength(14);
    expect(result.rows).toHaveLength(expected.length);
    expect(result.rows.map((row) => [row.kind, row.number ?? null, normalizeSpaces(row.description), row.unit ?? null, row.quantity ?? null])).toEqual(
      expected.map((row) => [row.kind, row.number, normalizeSpaces(row.description), row.unit, row.quantity])
    );
    expect(result.rows.filter((row) => row.kind === "item")).toHaveLength(11);
    expect(result.rows.every((row) => (row.issues ?? []).length === 0)).toBe(true);
  });
});
