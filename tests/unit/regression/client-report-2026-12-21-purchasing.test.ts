/**
 * Client spec 21 Dec 2026 §5 (purchasing & stock): packs and the « 22 tubes · 0 palette + 22 » display, quote → purchase
 * quantity (250 m² + 10 % in 10 m² rolls = 28 rolls), the minimum refill rounded to a full pallet, the offer badges
 * (« Le plus rapide » / « Le moins cher » / « Trop tard »), the offer read from a supplier PDF, the price-list import.
 */
import { describe, expect, it } from "vitest";

import { formatPackBreakdown, packsToBase, purchaseQuantity, roundUpToPacks, splitPacks, suggestedRefill } from "@/lib/materials/packs";
import { parseOfferText } from "@/lib/purchasing/offer-extract";
import { answeredCount, daysBetween, offerBadges, offerTotal } from "@/lib/purchasing/offers";
import { guessSupplierCatalogueMapping, parsePackaging, supplierCatalogueRow } from "@/lib/purchasing/supplier-catalogue-import";

const PALLET = { label: "palette", contentQty: 24 };

describe("§5.2 packs and stock", () => {
  it("« 3 palettes » in = 72 pieces", () => {
    expect(packsToBase(3, PALLET)).toBe(72);
  });

  it("72 − 50 = « 22 tubes · 0 palette + 22 tubes »; 50 = « 50 tubes · 2 palettes + 2 tubes »", () => {
    expect(splitPacks(22, PALLET)).toEqual({ packs: 0, rest: 22 });
    expect(formatPackBreakdown(22, "tube", PALLET, "fr")).toBe("22 tubes · 0 palette + 22 tubes");
    expect(formatPackBreakdown(50, "tube", PALLET, "fr")).toBe("50 tubes · 2 palettes + 2 tubes");
    expect(formatPackBreakdown(50, "tube", null, "fr")).toBe("50 tubes");
  });

  it("quote → purchase: 250 m² + 10 % in rolls of 10 m² = 28 rolls (280 m²)", () => {
    expect(purchaseQuantity(250, 10, { label: "rouleau", contentQty: 10 })).toEqual({ packs: 28, baseQty: 280 });
    expect(purchaseQuantity(250, 0, null)).toEqual({ packs: null, baseQty: 250 });
  });

  it("the suggested order goes back to the minimum, rounded up to a full pallet", () => {
    expect(suggestedRefill({ available: 22, reorderLevel: 24, packaging: PALLET })).toBe(24);
    expect(suggestedRefill({ available: 0, reorderLevel: 30, packaging: PALLET })).toBe(48);
    expect(roundUpToPacks(25, PALLET)).toBe(48);
  });
});

describe("§5.3 offer comparison badges", () => {
  const quantities = [250];
  const entries = [
    { supplierId: "a", status: "answered", offer: { unitPrices: [8.4], totalExclTax: 2100, deliveryDate: "2027-01-05" } },
    { supplierId: "b", status: "answered", offer: { unitPrices: [8], totalExclTax: null, deliveryDate: "2027-01-10" } },
    { supplierId: "c", status: "answered", offer: { unitPrices: [8.8], totalExclTax: null, deliveryDate: "2027-01-03" } },
  ];

  it("cheapest (blue), fastest (green) and too late (red, after « Besoin pour le ») — the CRM never chooses", () => {
    const badges = offerBadges(entries, quantities, "2027-01-08");
    expect(badges.get("b")).toMatchObject({ cheapest: true, fastest: false, tooLate: true, total: 2000 });
    expect(badges.get("c")).toMatchObject({ cheapest: false, fastest: true, tooLate: false, total: 2200 });
    expect(badges.get("a")).toMatchObject({ cheapest: false, fastest: false, tooLate: false, total: 2100 });
  });

  it("one offer alone gets no comparison badge; a declined offer never does", () => {
    const one = offerBadges([entries[0], { supplierId: "x", status: "sent", offer: null }], quantities, null);
    expect(one.get("a")).toMatchObject({ cheapest: false, fastest: false });
    const declined = offerBadges([entries[0], { ...entries[1], status: "declined" }, entries[2]], quantities, null);
    expect(declined.get("b")).toMatchObject({ cheapest: false, fastest: false });
    expect(declined.get("a")?.cheapest).toBe(true);
  });

  it("« Envoyée (0/3 réponses) » counts the cards holding an offer; totals and lead days", () => {
    expect(answeredCount([{ offer: null }, { offer: null }, { offer: null }])).toBe(0);
    expect(answeredCount(entries)).toBe(3);
    expect(offerTotal({ unitPrices: [8.4, 2], totalExclTax: null, deliveryDate: null }, [250, 10])).toBe(2120);
    expect(daysBetween("2027-01-01", "2027-01-08")).toBe(7);
  });
});

describe("§5.3 offer read from the supplier PDF (a proposal the user checks)", () => {
  it("reads the unit price, total, lead time and validity", () => {
    const text = ["Offre n° 4512", "Membrane SBS 4 mm : 250 m² x 8,40 € = 2100,00 €", "Total HT : 2100,00 €", "Délai de livraison : 7 jours", "Offre valable jusqu'au 31/01/2027"].join("\n");
    const proposal = parseOfferText(text, [{ description: "Membrane SBS 4 mm", quantity: 250, unit: "m²" }], "2027-01-01");
    expect(proposal.unitPrices).toEqual([8.4]);
    expect(proposal.totalExclTax).toBe(2100);
    expect(proposal.leadDays).toBe(7);
    expect(proposal.deliveryDate).toBe("2027-01-08");
    expect(proposal.validUntil).toBe("2027-01-31");
  });
});

describe("§5.1 supplier price-list import", () => {
  it("maps the usual columns and reads the pack", () => {
    const mapping = guessSupplierCatalogueMapping(["Réf. fournisseur", "Désignation", "Unité", "Conditionnement", "Prix tarif", "Catégorie"]);
    expect(mapping).toEqual(["reference", "name", "unit", "packaging", "listPrice", "category"]);
    const { body, issues } = supplierCatalogueRow(["SBS-4", "Membrane SBS 4 mm", "m²", "Rouleau 10 m²", "8,40", "Étanchéité"], mapping);
    expect(issues).toEqual([]);
    expect(body).toMatchObject({ reference: "SBS-4", name: "Membrane SBS 4 mm", unit: "m²", packaging: { label: "Rouleau", contentQty: 10 }, listPriceExclTax: 8.4, category: "Étanchéité" });
  });

  it("« Palette de 24 » → Palette × 24; a row without designation is reported", () => {
    expect(parsePackaging("Palette de 24")).toEqual({ label: "Palette", contentQty: 24 });
    expect(parsePackaging("")).toBeNull();
    const mapping = guessSupplierCatalogueMapping(["Réf", "Désignation", "Prix"]);
    expect(supplierCatalogueRow(["X1", "", "abc"], mapping).issues).toEqual(["nameMissing", "invalidPrice"]);
  });
});
