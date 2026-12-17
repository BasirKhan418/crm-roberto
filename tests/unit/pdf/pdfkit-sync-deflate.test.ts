/**
 * KI-004 (M09): the quote PDF of the m04/import-xlsx spec (the 125-row DPGF, 4 pages) no longer needs one event-loop
 * round trip per PDF operator. Before the fix @react-pdf/pdfkit wrote ~33 000 chunks into async zlib streams, so the
 * render waited for thousands of event-loop turns (and threadpool jobs); on a busy CI server that took 8–10 s.
 * lib/pdf/pdfkit-sync-deflate.ts compresses each PDF stream once, synchronously, with the same zlib defaults.
 *
 * The tests run in this order on purpose: the first renders use the stock pdfkit (nothing installed yet).
 * "Same PDF" = the same indirect objects byte for byte (dictionaries and compressed stream bytes) and the same size:
 * only the ORDER of the objects in the file differs (the stock path appended each compressed stream when its async
 * deflate finished; now every object is written when it ends, like pdfkit's uncompressed mode), so the xref offsets
 * differ while every object is identical.
 */
import zlib from "zlib";

import { Font, renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import React from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { QuotePdfTemplate } from "@/lib/pdf/QuotePdfTemplate";
import { disablePdfHyphenation, installPdfkitSyncDeflate } from "@/lib/pdf/pdfkit-sync-deflate";
import { renderPdfSpec, type PdfDocumentSpec } from "@/lib/pdf/delivery";
import { computeQuoteLine } from "@/lib/quote-calculations";
import dpgf from "@/tests/fixtures/tenders/dpgf-gros-oeuvre.xlsx.expected.json";
import { extractPdfText } from "@/tests/setup/pdf-text";

type Row = { kind: string; number: string | null; description: string; unit: string | null; quantity: number | null };

/** The quote the spec sends: every DPGF row, three priced items, as the send route builds the PDF props. */
function dpgfQuoteSpec(): PdfDocumentSpec {
  const prices: Record<string, number> = { "1.1.1": 1000, "1.1.2": 2000, "1.1.3": 500 };
  const lineItems = (dpgf.rows as Row[]).map((row) => {
    const price = (row.number && prices[row.number]) || 0;
    const computed = computeQuoteLine({ kind: row.kind as never, quantity: row.quantity ?? 0, unitPriceExcludingTax: price, baseUnitPriceExcludingTax: price, discountPercentage: 0, vatRate: 17 });
    return { name: row.description, ...computed, kind: row.kind, number: row.number, level: row.number ? row.number.split(".").length - 1 : 0, unit: row.unit };
  });
  return {
    template: "quote",
    props: {
      locale: "en",
      company: { companyName: "Alpha Bâtiment", ownerName: "Alpha", address: "1 rue de la Gare, L-1611 Luxembourg", phone: "+352 000", businessEmail: "admin@alpha.test", vatNumber: "LU12345678", logoUrl: null },
      quote: {
        quoteNumber: "DEV-2026-042",
        date: new Date("2026-12-04T00:00:00Z"),
        status: "draft",
        clientSnapshot: { fullName: "Alpha Bâtiment Client 1", email: "client1@alpha-clients.test" },
        lineItems,
        totalExcludingTaxBeforeDiscount: 56220,
        totalDiscountExcludingTax: 0,
        totalExcludingTax: 56220,
        totalVat: 9557,
        totalIncludingTax: 65777,
        notes: null,
        validityDays: 30,
      },
    },
  };
}

/** The indirect objects of a PDF (`N 0 obj … endobj`), keyed by object number, as raw bytes. */
function pdfObjects(buffer: Buffer): Map<string, string> {
  const objects = new Map<string, string>();
  for (const match of buffer.toString("latin1").matchAll(/(\d+) 0 obj\n([\s\S]*?)endobj/g)) objects.set(match[1], match[2]);
  return objects;
}

function quoteElement(spec: PdfDocumentSpec) {
  return React.createElement(QuotePdfTemplate, spec.props as React.ComponentProps<typeof QuotePdfTemplate>) as unknown as React.ReactElement<DocumentProps>;
}

/** Event-loop turns and async zlib writes that happen while `render` runs. */
async function measure(render: () => Promise<Buffer>) {
  let turns = 0;
  let stop = false;
  const tick = () => {
    if (stop) return;
    turns += 1;
    setImmediate(tick);
  };
  const proto = zlib.Deflate.prototype as unknown as { write: (...args: unknown[]) => boolean };
  const write = proto.write;
  let zlibWrites = 0;
  proto.write = function countedWrite(this: unknown, ...args: unknown[]) {
    zlibWrites += 1;
    return write.apply(this, args);
  };
  setImmediate(tick);
  try {
    const buffer = await render();
    return { buffer, turns, zlibWrites };
  } finally {
    stop = true;
    proto.write = write;
  }
}

describe("KI-004: pdfkit streams are deflated synchronously", () => {
  beforeAll(() => {
    // pdfkit puts the creation date in the document info and its file ID: freeze it to compare bytes.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
    // Client report 17 Dec 2026 I13/R27: every server render keeps words whole (renderPdfToBuffer); the stock render
    // compared below must lay the text out the same way.
    disablePdfHyphenation();
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  let stock: { buffer: Buffer; turns: number; zlibWrites: number };

  it("stock pdfkit: one async zlib write per PDF operator, thousands of event-loop turns (the cause)", async () => {
    stock = await measure(() => renderToBuffer(quoteElement(dpgfQuoteSpec())));
    expect(stock.zlibWrites).toBeGreaterThan(20_000);
    expect(stock.turns).toBeGreaterThan(1_000);
  });

  it("after install: byte-identical PDF, no async zlib write, a few event-loop turns", async () => {
    expect(installPdfkitSyncDeflate()).toBe(true);
    expect(installPdfkitSyncDeflate()).toBe(true); // idempotent

    const fixed = await measure(() => renderToBuffer(quoteElement(dpgfQuoteSpec())));
    expect(fixed.zlibWrites).toBe(0);
    expect(fixed.turns).toBeLessThan(stock.turns / 20);
    expect(fixed.buffer.length).toBe(stock.buffer.length);
    const stockObjects = pdfObjects(stock.buffer);
    expect(stockObjects.size).toBeGreaterThan(20);
    expect(pdfObjects(fixed.buffer)).toEqual(stockObjects);

    const pages = await extractPdfText(fixed.buffer);
    expect(pages).toEqual(await extractPdfText(stock.buffer));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.join("\n")).toContain("DEV-2026-042");
    expect(pages.join("\n")).toContain("Sous-total 4");
  });

  it("Client report 17 Dec 2026 I13/R27: hyphenation is disabled (no 'intem-péries' in a PDF)", () => {
    expect(Font.getHyphenationCallback()?.("intempéries")).toEqual(["intempéries"]);
  });

  it("renderPdfSpec (send routes, document-delivery worker) installs it and renders the same bytes", async () => {
    const viaSpec = await measure(() => renderPdfSpec(dpgfQuoteSpec()));
    expect(viaSpec.zlibWrites).toBe(0);
    expect(viaSpec.buffer.length).toBe(stock.buffer.length);
    expect(pdfObjects(viaSpec.buffer)).toEqual(pdfObjects(stock.buffer));
  });
});
