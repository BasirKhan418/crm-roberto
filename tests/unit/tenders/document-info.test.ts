/**
 * Test report v3 (C11, I14): prices and VAT read from a Word tender, and the document's header, summary and
 * conditions hidden from the quote lines but kept as document information.
 */
import { describe, expect, it } from "vitest";

import { dateIn, detectDocumentInfo, labelledValues, paymentScheduleIn, subjectFromTitle, trailingAmount, validityDaysIn } from "@/lib/tenders/document-info";
import { detectHeaderRow, headerRole } from "@/lib/tenders/extract/header";
import { parseMoney, parsePercent } from "@/lib/tenders/parse-number";
import { runTenderPipeline } from "@/lib/tenders/pipeline";
import { normalizeUnit } from "@/lib/tenders/units";
import { UNIT_OPTIONS } from "@/lib/units/catalog";
import { APPEL_OFFRES_ITEMS, APPEL_OFFRES_TOTAL_HT, buildAppelOffresDocx } from "@/tests/fixtures/tenders/build-appel-offres";

describe("price columns", () => {
  it.each([
    ["Prix unit. HT", "unitPrice"],
    ["P.U. H.T.", "unitPrice"],
    ["Prix unitaire HT (€)", "unitPrice"],
    ["PU HT €", "unitPrice"],
    ["Total HT", "total"],
    ["Montant H.T.", "total"],
    ["TVA %", "vat"],
    ["Taux de TVA", "vat"],
  ])("%s → %s", (cell, role) => {
    expect(headerRole(cell)).toBe(role);
  });

  it("maps the tester's header row", () => {
    expect(detectHeaderRow(["Désignation", "Qté", "Unité", "Prix unit. HT", "Total HT"])).toEqual({ description: 0, quantity: 1, unit: 2, unitPrice: 3, total: 4 });
  });

  it("reads amounts and rates as written", () => {
    expect(parseMoney("2 600 €")).toBe(2600);
    expect(parseMoney("1 234,50 € HT")).toBe(1234.5);
    expect(parseMoney("€ 12.5")).toBe(12.5);
    expect(parseMoney("abc")).toBeNull();
    expect(parsePercent("17 %")).toBe(17);
    expect(parsePercent("8,5")).toBe(8.5);
    expect(parsePercent("0,17")).toBe(17);
    expect(parsePercent("170 %")).toBeNull();
  });
});

describe("document information", () => {
  it("parses labelled header values on one line", () => {
    expect(labelledValues("Maître d'ouvrage : Jean Dupont Adresse : Esch-sur-Alzette Luxembourg Projet : Extension de maison")).toEqual({
      clientName: "Jean Dupont",
      siteAddress: "Esch-sur-Alzette Luxembourg",
      project: "Extension de maison",
    });
    expect(subjectFromTitle("Appel d'offres – Réfection toiture-terrasse")).toBe("Réfection toiture-terrasse");
    expect(subjectFromTitle("DPGF")).toBeNull();
  });

  it("reads conditions", () => {
    expect(validityDaysIn("Validité de l'offre : 30 jours.")).toBe(30);
    expect(validityDaysIn("Offre valable 3 mois")).toBe(90);
    expect(paymentScheduleIn("30 % à la commande, 40 % en cours de chantier et 30 % à la réception")).toEqual([
      { label: "à la commande", percent: 30 },
      { label: "en cours de chantier", percent: 40 },
      { label: "à la réception", percent: 30 },
    ]);
    expect(paymentScheduleIn("30 % à la commande")).toEqual([]);
    expect(dateIn("Début prévisionnel : mars 2027.", "start")).toBe("2027-03-01");
    expect(dateIn("Livraison souhaitée : juillet 2027.", "end")).toBe("2027-07-31");
    expect(dateIn("Début : 15/03/2027", "start")).toBe("2027-03-15");
    expect(trailingAmount("TVA indicative (17 %) 8 494,22 €")).toBe(8494.22);
    expect(trailingAmount("Total HT 49 966,00 €")).toBe(49966);
  });

  it("detects nothing in a document without any article", () => {
    const { info, hidden } = detectDocumentInfo([
      { kind: "note", number: null, level: 0, description: "Appel d'offres – X" },
      { kind: "section", number: "1.", level: 1, description: "Conditions commerciales" },
    ]);
    expect(hidden.size).toBe(0);
    expect(info.title).toBeNull();
  });

  it("keeps the article's own note visible; hides the sub-total and what follows it (client report B3)", () => {
    const { hidden } = detectDocumentInfo([
      { kind: "section", number: "3", level: 1, description: "MENUISERIES" },
      { kind: "item", number: "3.1", level: 2, description: "Portes", },
      { kind: "note", number: null, level: 2, description: "Quincaillerie comprise dans les prix unitaires" },
      { kind: "subtotal", number: null, level: 2, description: "Sous-total lot 03" },
      { kind: "note", number: null, level: 0, description: "Fin du bordereau" },
    ]);
    expect([...hidden.entries()]).toEqual([
      [3, "document_subtotal"],
      [4, "document_note"],
    ]);
  });
});

describe("pipeline on the tester's Word tender", () => {
  it("imports prices and VAT, hides the header / summary / conditions and returns the document information", async () => {
    const result = await runTenderPipeline({
      sourceType: "docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      fileName: "appel-offres.docx",
      bytes: await buildAppelOffresDocx(),
      aiEnabled: false,
    });
    const items = result.rows.filter((row) => row.kind === "item");
    expect(items).toHaveLength(APPEL_OFFRES_ITEMS.length);
    expect(items.every((row) => !row.hidden && typeof row.unitPriceExcludingTax === "number" && row.vatRate === 17)).toBe(true);
    const totalCents = items.reduce((sum, row) => sum + Math.round((row.quantity ?? 0) * (row.unitPriceExcludingTax ?? 0)), 0);
    expect(totalCents).toBe(APPEL_OFFRES_TOTAL_HT * 100);
    expect(items.find((row) => row.description === "Acier de ferraillage")?.unitPriceExcludingTax).toBe(220);

    const visible = result.rows.filter((row) => !row.hidden).map((row) => row.description);
    expect(visible).toEqual(["Détail des prestations et prix", ...APPEL_OFFRES_ITEMS.map(([description]) => description)]);
    expect(result.rows.filter((row) => row.hidden).every((row) => typeof row.hiddenReason === "string")).toBe(true);

    expect(result.documentInfo).toMatchObject({
      subject: "Extension de maison individuelle de 30 m²",
      clientName: "Jean Dupont",
      siteAddress: "Esch-sur-Alzette Luxembourg",
      validityDays: 30,
      plannedStart: "2027-03-01",
      plannedEnd: "2027-07-31",
      totals: { excludingTax: APPEL_OFFRES_TOTAL_HT, vatRate: 17, includingTax: 11618.1 },
    });
    expect(result.documentInfo.paymentSchedule.map((step) => step.percent)).toEqual([30, 40, 30]);
    expect(result.rows.find((row) => row.description === "Évacuation des terres")?.issues).not.toContain("unit_unknown");
  });
});

describe("shared unit list", () => {
  it("every suggested unit is a known unit", () => {
    for (const option of UNIT_OPTIONS) {
      expect(normalizeUnit(option.fr)).toBe(option.code);
      expect(normalizeUnit(option.en)).toBe(option.code);
    }
  });
});

describe("client named by the document (v3 I14)", () => {
  it("builds the client to create from the maître d'ouvrage", async () => {
    const { clientPayloadFromName } = await import("@/lib/tenders/document-info");
    expect(clientPayloadFromName("M. Jean Dupont")).toEqual({ clientType: "individual", firstName: "Jean", lastName: "Dupont" });
    expect(clientPayloadFromName("Madame Marie Claire Weber")).toEqual({ clientType: "individual", firstName: "Marie", lastName: "Claire Weber" });
    expect(clientPayloadFromName("Résidence Les Tilleuls")).toEqual({ clientType: "company", companyName: "Résidence Les Tilleuls" });
    expect(clientPayloadFromName("Bati Lux S.à r.l.")).toEqual({ clientType: "company", companyName: "Bati Lux S.à r.l." });
    expect(clientPayloadFromName("Batiplus")).toEqual({ clientType: "company", companyName: "Batiplus" });
  });

  it("compares names without case, accents, civility or word order", async () => {
    const { sameClientName } = await import("@/lib/tenders/document-info");
    expect(sameClientName("M. Jean Dupont", "Dupont Jean")).toBe(true);
    expect(sameClientName("Hélène Müller", "helene muller")).toBe(true);
    expect(sameClientName("Jean Dupont", "Jeanne Dupont")).toBe(false);
    expect(sameClientName("", "")).toBe(false);
  });
});
