/** Client report 27 Dec 2026 BUG-08: what does not look like this supplier's invoice. */
import { describe, expect, it } from "vitest";

import { checkOcrDocument, detectDocumentType } from "@/lib/expenses/ocr-document-check";

const supplier = { names: ["Matériaux du Nord SA"], vatNumber: "LU 1234 5678" };
const company = { names: ["Toitures Test SARL"], vatNumber: "LU87654321" };
const invoice = [
  "MATERIAUX DU NORD SA",
  "12, rue de l'Industrie L-1234 Luxembourg",
  "TVA LU12345678",
  "Facture N° F-2026-118",
  "Date : 20/12/2026",
  "Client : Toitures Test SARL",
  "Votre bon de commande n° BC-2026-004",
  "Membrane SBS 4 mm 100 m² 9,00 € 900,00 €",
  "Total HT 900,00 €",
].join("\n");

const codes = (input: Partial<Parameters<typeof checkOcrDocument>[0]>) => checkOcrDocument({ text: invoice, readSupplierName: "Matériaux du Nord SA", supplier, company, ...input }).map((warning) => warning.code);

describe("document type", () => {
  it("an invoice that mentions our order, our name and a delivery note stays an invoice", () => {
    expect(detectDocumentType(invoice)).toBe("invoice");
    expect(codes({ amountExclVatCents: 90_000, order: { number: "BC-2026-004", expectedCents: [90_000] } })).toEqual([]);
  });

  it("recognises a purchase order, a quotation and an invoice draft", () => {
    expect(detectDocumentType("Toitures Test SARL\nBON DE COMMANDE\nBC-2026-004\nFacture à envoyer à compta@test.example")).toBe("purchase_order");
    expect(detectDocumentType("Matériaux du Nord\nDevis N° D-55\nOffre valable 30 jours")).toBe("quote");
    expect(detectDocumentType("Matériaux du Nord\nOffre de prix 4512")).toBe("quote");
    expect(detectDocumentType("Matériaux du Nord\nFACTURE PRO FORMA 12")).toBe("invoice_draft");
    expect(detectDocumentType("BROUILLON\nFacture")).toBe("invoice_draft");
    expect(detectDocumentType("Restaurant du Port\nTable 4\nTotal 25,00")).toBe("unknown");
  });
});

describe("issuer", () => {
  it("our own purchase order scanned as an invoice: type and issuer", () => {
    const text = "Toitures Test SARL\nBON DE COMMANDE BC-2026-004\nFournisseur : Matériaux du Nord SA\nLivrer à : 12, rue du Chantier, L-4000 Esch-sur-Alzette\nMembrane bitumineuse SBS 4 mm";
    expect(codes({ text, readSupplierName: "Toitures Test" })).toEqual(["looks_like_purchase_order", "issuer_is_own_company"]);
  });

  it("another supplier than the one selected, and nothing when the name or the VAT number is on the document", () => {
    const other = checkOcrDocument({ text: invoice.replace("MATERIAUX DU NORD SA", "ZINGUERIE MARTIN SARL").replace("LU12345678", "LU99999999"), readSupplierName: "Zinguerie Martin SARL", supplier, company });
    expect(other).toEqual([{ code: "issuer_mismatch", read: "Zinguerie Martin SARL", supplier: "Matériaux du Nord SA" }]);
    expect(codes({ readSupplierName: "Materiaux Nord" })).toEqual([]);
    expect(codes({ readSupplierName: null, supplier: { names: ["MDN Négoce"], vatNumber: "LU12345678" } })).toEqual([]);
    expect(codes({ supplier: null, readSupplierName: "Zinguerie Martin" })).toEqual([]);
  });
});

describe("amount against the order", () => {
  const order = { number: "BC-2026-004", expectedCents: [90_000, 45_000] };
  it("warns when it matches neither the order nor the delivery; a few cents or no amount do not", () => {
    expect(codes({ amountExclVatCents: 900, order })).toEqual(["amount_mismatch"]);
    expect(codes({ amountExclVatCents: 45_050, order })).toEqual([]);
    expect(codes({ amountExclVatCents: 90_002, order })).toEqual([]);
    expect(codes({ amountExclVatCents: 0, order })).toEqual([]);
    expect(codes({ amountExclVatCents: 900, order: { number: "BC", expectedCents: [0, -5] } })).toEqual([]);
  });
});
