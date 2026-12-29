/** Client report 27 Dec 2026 BUG-04 (BC-2026-004): a long e-mail address stays inside its box of the purchase order. */
import React from "react";
import type { DocumentProps } from "@react-pdf/renderer";
import { describe, expect, it } from "vitest";

import { breakLongWords, helveticaWidth } from "@/lib/pdf/break-long-words";
import { PurchaseOrderPdfTemplate, type PurchaseOrderPdfData } from "@/lib/pdf/PurchaseOrderPdfTemplate";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import { readPdfTextItems } from "@/lib/tenders/extract/pdf-text";

const EMAIL = "service.commandes.professionnelles@materiaux-etancheite-luxembourg.example";

describe("breakLongWords", () => {
  it("breaks a long address after a separator, without adding a character", () => {
    const broken = breakLongWords(EMAIL, 140, 10);
    const parts = broken.split("\n");
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join("")).toBe(EMAIL);
    for (const part of parts) expect(helveticaWidth(part, 10)).toBeLessThanOrEqual(140);
    expect(parts.slice(0, -1).every((part) => /[@.\-]$/.test(part))).toBe(true);
  });

  it("leaves ordinary texts alone, and cuts a word without separator", () => {
    expect(breakLongWords("12, rue de l'Église\nL-1234 Luxembourg", 140, 10)).toBe("12, rue de l'Église\nL-1234 Luxembourg");
    const word = "X".repeat(60);
    const parts = breakLongWords(word, 140, 10).split("\n");
    expect(parts.join("")).toBe(word);
    expect(Math.max(...parts.map((part) => helveticaWidth(part, 10)))).toBeLessThanOrEqual(140);
  });
});

describe("purchase order PDF", () => {
  it("keeps every supplier text left of the delivery box", async () => {
    const labels = new Proxy({}, { get: (_target, key) => (typeof key === "string" ? key : undefined) }) as PurchaseOrderPdfData["labels"];
    const data: PurchaseOrderPdfData = {
      number: "BC-2026-004",
      date: "27/12/2026",
      expectedDelivery: null,
      company: { name: "Toitures Test SARL", rows: ["1, rue du Test", "contact@toitures.example"], logoUrl: null },
      supplier: { name: "Matériaux", rows: [EMAIL] },
      deliveryAddress: "12, rue du Chantier",
      deliveryTarget: "Chantier",
      deliveryContact: "Jean Dupont – +352 621 000 000",
      project: null,
      lines: [{ description: "REFERENCE-TRES-LONGUE-SANS-ESPACE-POUR-UNE-MEMBRANE-BITUMINEUSE-SBS-4MM", quantity: "100", unit: "m²", unitPrice: "9,00 €", vat: "17 %", total: "900,00 €" }],
      totals: { totalExclTax: "900,00 €", totalVat: "153,00 €", totalInclTax: "1 053,00 €" },
      notes: null,
      labels,
    };
    const pdf = await renderPdfToBuffer(React.createElement(PurchaseOrderPdfTemplate, { data }) as unknown as React.ReactElement<DocumentProps>);
    const [page] = await readPdfTextItems(new Uint8Array(pdf));
    const site = page.items.find((item) => item.text.includes("Jean"));
    const parts = page.items.filter((item) => item.text.trim() && EMAIL.includes(item.text.trim()) && item.text.trim().length > 5);
    expect(site).toBeDefined();
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map((item) => item.text.trim()).join("")).toBe(EMAIL);
    for (const part of parts) expect(part.x + helveticaWidth(part.text, 10)).toBeLessThan(site!.x);
  });
});
