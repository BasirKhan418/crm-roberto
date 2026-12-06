/** DEMO / TEST watermark (lib/trial/watermark.ts): drawn into every page; only TEST-numbered invoices are stamped. */
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { applyTrialWatermark, TRIAL_WATERMARK_TEXT, watermarkTestInvoicePdf } from "@/lib/trial/watermark";

async function twoPagePdf(): Promise<Buffer> {
  const document = await PDFDocument.create();
  document.addPage([595, 842]);
  document.addPage([842, 595]);
  return Buffer.from(await document.save());
}

describe("applyTrialWatermark", () => {
  it("keeps every page, grows each page's content and marks the metadata", async () => {
    const source = await twoPagePdf();
    const stamped = await applyTrialWatermark(source);
    const document = await PDFDocument.load(stamped);
    expect(document.getPageCount()).toBe(2);
    expect(document.getSubject()).toBe(TRIAL_WATERMARK_TEXT);
    expect(document.getKeywords()).toContain("TEST");
    expect(stamped.length).toBeGreaterThan(source.length);
  });
});

describe("watermarkTestInvoicePdf", () => {
  it("stamps TEST invoices only", async () => {
    const source = await twoPagePdf();
    expect(await watermarkTestInvoicePdf("2026-001", source)).toBe(source);
    const stamped = await watermarkTestInvoicePdf("TEST-2026-001", source);
    expect(stamped).not.toBe(source);
    expect((await PDFDocument.load(stamped)).getSubject()).toBe(TRIAL_WATERMARK_TEXT);
  });
});
