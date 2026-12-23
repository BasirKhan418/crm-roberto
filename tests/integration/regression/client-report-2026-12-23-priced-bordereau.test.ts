/**
 * Client list 23 Dec 2026 §1: « Despite pricing all 16 items, the exported document remains empty. » Every priced
 * article must be found, on its own page and line, in the exported PDF; the answer never claims a success otherwise.
 */
import { readFileSync } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

import { readPdfTextItems } from "@/lib/tenders/extract/pdf-text";
import { runTenderPipeline } from "@/lib/tenders/pipeline";
import { buildPricedFile, pricedCoverage } from "@/lib/tenders/priced-file";
import { formatEuros } from "@/lib/tenders/pricing";
import { buildPlainBoq, PLAIN_BOQ_COUNT } from "@/tests/fixtures/tenders/plain-boq";

const squash = (value: string) => value.replace(/\s/g, "");
const fixture = (name: string) => readFileSync(path.join(process.cwd(), "tests", "fixtures", "tenders", name));

async function priceAndExport(bytes: Uint8Array, sourceType: "pdf_text" | "pdf_scan" | "image", mimeType: string, fileName: string) {
  const extracted = await runTenderPipeline({ sourceType, mimeType, fileName, bytes: Buffer.from(bytes), aiEnabled: false });
  const printedRowIds = new Set(extracted.rows.filter((row) => row.option && row.unitPriceExcludingTax).map((row) => row.rowId));
  let price = 1234;
  const rows = extracted.rows.map((row) => (row.kind === "item" && !row.mention && !printedRowIds.has(row.rowId) ? { ...row, unitPriceExcludingTax: (price += 111) } : row));
  const file = await buildPricedFile({ bytes: new Uint8Array(bytes), mimeType, fileName, rows: rows as never, zones: extracted.zones, columnMap: extracted.columnMap, printedRowIds });
  return { rows, file, zones: extracted.zones, coverage: pricedCoverage({ rows: rows as never, printedRowIds }, file.writtenRowIds) };
}

describe("priced bordereau: every priced article is in the exported PDF", () => {
  for (const rotated of [false, true]) {
    it(`16 articles without any price column${rotated ? ", rotated page" : ""}`, async () => {
      const bytes = await buildPlainBoq({ rotated });
      const { rows, file, coverage } = await priceAndExport(bytes, "pdf_text", "application/pdf", "plain.pdf");
      const items = rows.filter((row) => row.kind === "item");
      expect(items).toHaveLength(PLAIN_BOQ_COUNT);
      expect(coverage).toMatchObject({ pricedCount: PLAIN_BOQ_COUNT, missing: [] });
      const read = await readPdfTextItems(new Uint8Array(file.bytes));
      const text = squash(read[0].items.map((item) => item.text).join(" "));
      for (const row of items) {
        const total = Math.round((row.quantity ?? 0) * (row.unitPriceExcludingTax ?? 0));
        expect(text).toContain(squash(formatEuros(row.unitPriceExcludingTax!)));
        expect(text).toContain(squash(formatEuros(total)));
      }
      // Each price sits on the line of its article.
      for (const row of items) {
        const label = read[0].items.find((item) => squash(item.text) === row.number || squash(item.text).startsWith(`${row.number}F`))!;
        const amount = read[0].items.find((item) => squash(item.text).includes(squash(formatEuros(row.unitPriceExcludingTax!))))!;
        expect(Math.abs(amount.y - label.y)).toBeLessThan(8);
        expect(amount.x).toBeGreaterThan(label.x);
      }
    });
  }

  it.each(["demo-dpgf-etancheite.pdf", "dqe-etancheite.pdf", "complex-tender.pdf", "bordereau-soumission-etancheite.pdf"])("%s", async (name) => {
    const { coverage } = await priceAndExport(fixture(name), "pdf_text", "application/pdf", name);
    expect(coverage.pricedCount).toBeGreaterThan(0);
    expect(coverage.missing).toEqual([]);
  });

  it("a photo (OCR)", async () => {
    const { coverage } = await priceAndExport(fixture("photo-boq.png"), "image", "image/png", "photo-boq.png");
    expect(coverage.pricedCount).toBeGreaterThan(0);
    expect(coverage.missing).toEqual([]);
  }, 120_000);

  it("an article without a position is reported as missing, not as written", async () => {
    const bytes = await buildPlainBoq();
    const extracted = await runTenderPipeline({ sourceType: "pdf_text", mimeType: "application/pdf", fileName: "plain.pdf", bytes: Buffer.from(bytes), aiEnabled: false });
    const rows = extracted.rows.map((row) => (row.kind === "item" ? { ...row, unitPriceExcludingTax: 1000 } : row));
    const file = await buildPricedFile({ bytes, mimeType: "application/pdf", fileName: "plain.pdf", rows: rows as never, zones: [], columnMap: null });
    expect(file.writtenRowIds.size).toBe(0);
    expect(pricedCoverage({ rows: rows as never }, file.writtenRowIds).missing).toHaveLength(PLAIN_BOQ_COUNT);
  });
});
